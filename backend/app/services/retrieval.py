"""Case-scoped retrieval over SQLite FTS5 with a small Tamil/Tanglish/English synonym map."""
from __future__ import annotations

import re

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import Evidence, SourceExcerpt

FTS_DDL = (
    "CREATE VIRTUAL TABLE IF NOT EXISTS excerpts_fts USING fts5("
    "body, keywords, case_id UNINDEXED, excerpt_id UNINDEXED, tokenize='unicode61')"
)

# concept -> surface forms in English, Tamil and Tanglish
SYNONYMS: dict[str, list[str]] = {
    "payment": ["payment", "paid", "pay", "sent", "send", "transfer", "debit", "upi", "பணம்", "அனுப்பினேன்", "அனுப்பிய", "செலுத்த", "panam", "anupinen", "anuppinen", "kaasu", "payment-ku"],
    "receipt": ["receipt", "receipts", "proof", "confirmation", "ரசீது", "rasidhu", "rasithu", "receipt-u"],
    "refund": ["payout", "credit", "returned", "received", "refund", "திரும்ப", "வந்துள்ளது", "thirumba", "vandhuchu"],
    "account": ["account", "owner", "controls", "receiving", "payee", "beneficiary", "கணக்கு", "உரிமையாளர்", "kanakku", "yaaru"],
    "fee": ["fee", "charge", "withdrawal", "கட்டணம்", "kattanam"],
    "offer": ["offer", "investment", "returns", "profit", "plan", "முதலீடு", "லாபம்", "mudhaleedu", "laabam"],
    "loss": ["loss", "lost", "reported", "complaint", "இழந்த", "போனது", "போனதாக", "pochu", "poyiduchu"],
    "statement": ["statement", "bank", "row", "rows", "வங்கி", "vangi"],
    "date": ["date", "when", "december", "dec", "தேதி", "டிசம்பர்", "eppo"],
}
_SURFACE_TO_CONCEPT = {s.lower(): c for c, forms in SYNONYMS.items() for s in forms}
_TOKEN_RE = re.compile(r"[\w\u0B80-\u0BFF]+", re.UNICODE)


def concepts_for(text_: str) -> set[str]:
    found = set()
    low = text_.lower()
    for surface, concept in _SURFACE_TO_CONCEPT.items():
        if surface in low:
            found.add(concept)
    return found


def keywords_for(text_: str) -> str:
    """Stored alongside each excerpt so a Tamil question can hit an English record and vice versa."""
    concepts = concepts_for(text_)
    refs = re.findall(r"DEMO-[A-Z0-9]+", text_.upper())
    return " ".join(sorted(concepts) + [r.replace("-", "") for r in refs])


def ensure_fts(db: Session) -> None:
    db.execute(text(FTS_DDL))


def index_excerpt(db: Session, ex: SourceExcerpt) -> None:
    db.execute(text("DELETE FROM excerpts_fts WHERE excerpt_id = :i"), {"i": ex.id})
    body = ex.text + ("\n" + ex.translation if ex.translation else "")
    db.execute(
        text("INSERT INTO excerpts_fts(body, keywords, case_id, excerpt_id) VALUES (:b, :k, :c, :i)"),
        {"b": body, "k": ex.keywords, "c": ex.case_id, "i": ex.id},
    )


def drop_evidence_index(db: Session, evidence_id: int) -> None:
    ids = db.scalars(select(SourceExcerpt.id).where(SourceExcerpt.evidence_id == evidence_id)).all()
    for i in ids:
        db.execute(text("DELETE FROM excerpts_fts WHERE excerpt_id = :i"), {"i": i})


def location_label(loc_type: str, idx: int) -> str:
    return f"{loc_type} {idx}"


def retrieve(db: Session, case_id: int, question: str, budget: int | None = None) -> list[tuple[SourceExcerpt, Evidence]]:
    """Return relevant excerpts for ONE case only. Falls back to the whole (small) case when keywords miss."""
    budget = budget or get_settings().retrieval_char_budget
    tokens = [t for t in _TOKEN_RE.findall(question) if len(t) > 1]
    concepts = concepts_for(question)
    refs = [r.replace("-", "") for r in re.findall(r"DEMO-[A-Z0-9]+", question.upper())]
    terms = list({*(t.replace('"', "") for t in tokens), *concepts, *refs})
    hit_ids: list[int] = []
    if terms:
        q = " OR ".join(f'"{t}"' for t in terms)
        rows = db.execute(
            text("SELECT excerpt_id FROM excerpts_fts WHERE excerpts_fts MATCH :q AND case_id = :c ORDER BY rank LIMIT 40"),
            {"q": q, "c": case_id},
        ).all()
        hit_ids = [int(r[0]) for r in rows]
    all_rows = db.execute(
        select(SourceExcerpt, Evidence)
        .join(Evidence, Evidence.id == SourceExcerpt.evidence_id)
        .where(SourceExcerpt.case_id == case_id, Evidence.case_id == case_id)
        .order_by(Evidence.code, SourceExcerpt.loc_index)
    ).all()
    by_id = {ex.id: (ex, ev) for ex, ev in all_rows}
    ordered = [by_id[i] for i in hit_ids if i in by_id]
    # bounded case-specific fallback: append the rest of the case in evidence order
    seen = {ex.id for ex, _ in ordered}
    ordered += [(ex, ev) for ex, ev in all_rows if ex.id not in seen]
    out, used = [], 0
    for ex, ev in ordered:
        size = len(ex.text) + len(ex.translation or "")
        if used + size > budget and out:
            break
        out.append((ex, ev))
        used += size
    return out
