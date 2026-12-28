"""Evidence analysis: CSV parsed locally; images/PDFs via Gemini (live) or labelled fixtures (local)."""
from __future__ import annotations

import csv
import io
import json
import re
from functools import lru_cache
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..config import BACKEND_DIR, get_settings
from ..models import Evidence, ExtractedField, SourceExcerpt
from . import gemini
from .ai_schemas import ExtractionOut
from .money import to_paise
from .retrieval import drop_evidence_index, index_excerpt, keywords_for
from .storage import safe_read

FIXTURE_OUTPUTS = BACKEND_DIR / "fixtures" / "sample_cases" / "fixture_outputs.json"
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class NeedsReview(Exception):
    """Processing finished but a human must supply or confirm fields."""


@lru_cache
def _fixture_index() -> dict:
    if FIXTURE_OUTPUTS.exists():
        return json.loads(FIXTURE_OUTPUTS.read_text(encoding="utf-8"))
    return {}


def fixture_for(sha: str) -> dict | None:
    entry = _fixture_index().get(sha)
    return entry["extraction"] if entry and entry.get("extraction") else None


def _clear_previous(db: Session, ev: Evidence) -> None:
    drop_evidence_index(db, ev.id)
    db.execute(delete(SourceExcerpt).where(SourceExcerpt.evidence_id == ev.id))
    # keep manual fields and anything a reviewer already decided on
    db.execute(
        delete(ExtractedField).where(
            ExtractedField.evidence_id == ev.id,
            ExtractedField.origin != "manual",
            ExtractedField.review_status == "pending",
        )
    )


def _add_excerpt(db: Session, ev: Evidence, loc_type: str, idx: int, text_: str, lang: str | None, translation: str | None) -> SourceExcerpt:
    ex = SourceExcerpt(
        case_id=ev.case_id,
        evidence_id=ev.id,
        loc_type=loc_type,
        loc_index=idx,
        text=text_,
        language=lang,
        translation=translation,
        keywords=keywords_for(text_ + " " + (translation or "")),
    )
    db.add(ex)
    db.flush()
    index_excerpt(db, ex)
    return ex


def parse_csv(db: Session, ev: Evidence) -> int:
    raw = safe_read(ev.storage_path).decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(raw)))
    header = [h.strip().lower() for h in rows[0]]
    _add_excerpt(db, ev, "row", 1, ",".join(rows[0]), "en", None)
    col = {name: header.index(name) for name in header}
    amount_col = next((c for c in ("amount_inr", "amount") if c in col), None)
    count = 0
    for i, row in enumerate(rows[1:], start=2):  # row 1 is the header
        if not any(cell.strip() for cell in row):
            continue
        _add_excerpt(db, ev, "row", i, ",".join(row), "en", None)

        def get(name: str, row: list[str] = row) -> str | None:
            j = col.get(name)
            return row[j].strip() if j is not None and j < len(row) and row[j].strip() else None

        uncertain = []
        date = get("date")
        if date and not DATE_RE.match(date):
            uncertain.append("date")
        amount = to_paise(get(amount_col)) if amount_col else None
        if amount is None:
            uncertain.append("amount")
        direction = (get("direction") or "").lower() or None
        if direction not in ("debit", "credit"):
            uncertain.append("direction")
            direction = None
        db.add(
            ExtractedField(
                case_id=ev.case_id,
                evidence_id=ev.id,
                field_type="statement_entry",
                loc_type="row",
                loc_index=i,
                visible_text=",".join(row),
                data={
                    "date": date if date and DATE_RE.match(date) else None,
                    "amount_paise": amount,
                    "currency": (get("currency") or "INR").upper(),
                    "reference": get("reference"),
                    "direction": direction,
                },
                origin="csv",
                # locally parsed structured rows are deterministic; still reviewable
                review_status="pending",
                uncertain=uncertain,
            )
        )
        count += 1
    return count


def apply_extraction(db: Session, ev: Evidence, out: ExtractionOut, origin: str) -> int:
    """Validate model/fixture output and store it. IDs and review flags stay under app control."""
    max_index = None
    if ev.kind == "image":
        allowed_types = {"image", "message"}
    elif ev.kind == "pdf":
        allowed_types = {"page"}
        from pypdf import PdfReader

        max_index = len(PdfReader(io.BytesIO(safe_read(ev.storage_path))).pages)
    else:
        allowed_types = {"line"}

    seen = set()
    langs = []
    for e in out.excerpts:
        if e.location_type not in allowed_types or (max_index and e.location_index > max_index):
            continue
        key = (e.location_type, e.location_index)
        if key in seen:
            continue
        seen.add(key)
        _add_excerpt(db, ev, e.location_type, e.location_index, e.text, e.language, e.translation_en)
        if e.language:
            langs.append(e.language)

    n = 0
    for c in out.candidates:
        if c.location_type not in allowed_types or (c.location_type, c.location_index) not in seen:
            # a candidate must point at an excerpt we actually stored
            continue
        uncertain = list(c.uncertain_fields)
        date = c.date if c.date and DATE_RE.match(c.date) else None
        if c.date and not date:
            uncertain.append("date")
        amount = to_paise(c.amount) if c.amount else None
        if c.amount and amount is None:
            uncertain.append("amount")
        db.add(
            ExtractedField(
                case_id=ev.case_id,
                evidence_id=ev.id,
                field_type=c.field_type,
                loc_type=c.location_type,
                loc_index=c.location_index,
                visible_text=c.visible_text,
                data={
                    "date": date,
                    "time": c.time,
                    "amount_paise": amount,
                    "currency": (c.currency or ("INR" if amount is not None else None)),
                    "reference": c.reference,
                    "direction": c.direction,
                    "counterparty_alias": c.counterparty_alias,
                    "account_owner": None,  # never inferred
                },
                origin=origin,
                review_status="pending",
                uncertain=sorted(set(uncertain)),
            )
        )
        n += 1
    ev.language = out.document_language or (max(set(langs), key=langs.count) if langs else None)
    return n


def analyze(db: Session, ev: Evidence) -> str:
    """Process one evidence file. Returns a short status message. Raises NeedsReview / GeminiError."""
    _clear_previous(db, ev)
    if ev.kind == "csv":
        n = parse_csv(db, ev)
        ev.origin = "csv"
        ev.language = "en"
        return f"Parsed {n} statement rows locally."

    s = get_settings()
    if s.live_ai:
        if not ev.cloud_confirmed:
            raise NeedsReview("Confirm that this file is synthetic before sending it to Gemini.")
        prompt = gemini.load_prompt("extraction")
        data = safe_read(ev.storage_path)
        if ev.kind == "txt":
            parts = [f"FILE {ev.code} ({ev.filename}) as numbered lines:\n" + "\n".join(f"{i}: {line}" for i, line in enumerate(data.decode('utf-8-sig').splitlines(), 1))]
        else:
            parts = [(data, ev.mime), f"FILE {ev.code} ({ev.filename}, {ev.kind}). Extract per the schema."]
        out, meta = gemini.call_json(prompt.text, parts, ExtractionOut)
        n = apply_extraction(db, ev, out, "gemini")
        ev.origin = "gemini"
        return f"Gemini ({meta['model']}, {prompt.version}) proposed {n} candidate fields."

    fx = fixture_for(ev.sha256)
    if fx is not None:
        n = apply_extraction(db, ev, ExtractionOut.model_validate(fx), "fixture")
        ev.origin = "fixture"
        return f"Local demo: applied {n} labelled fixture fields (not a live model response)."

    # Unknown file in local mode: keep what we can read deterministically, then ask a human.
    if ev.kind == "txt":
        for i, line in enumerate(safe_read(ev.storage_path).decode("utf-8-sig").splitlines(), 1):
            if line.strip():
                _add_excerpt(db, ev, "line", i, line, None, None)
    elif ev.kind == "pdf":
        from pypdf import PdfReader

        for i, page in enumerate(PdfReader(io.BytesIO(safe_read(ev.storage_path))).pages, 1):
            t = (page.extract_text() or "").strip()
            if t:
                _add_excerpt(db, ev, "page", i, t, None, None)
    else:
        _add_excerpt(db, ev, "image", 1, "[Image not read automatically in Local demo mode]", None, None)
    ev.origin = "manual"
    raise NeedsReview("Local demo mode has no fixture output for this file. Enter fields manually or enable Live Gemini.")


def fields_for_case(db: Session, case_id: int) -> list[ExtractedField]:
    return list(db.scalars(select(ExtractedField).where(ExtractedField.case_id == case_id).order_by(ExtractedField.id)))


def fixture_file_path(rel: str) -> Path:
    return BACKEND_DIR / "fixtures" / "sample_cases" / rel
