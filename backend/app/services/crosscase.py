"""Cross-case intelligence: identifiers that appear in more than one case the user may open.

Everything here is deterministic and computed on request from current records, so it always follows
the user's present access rights, corrections and rejections. The caller passes only the cases the user
is allowed to see; nothing outside that list is read, counted or hinted at.

A match is a lead. It does not show who operated a phone, an account or an address.
"""
from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Iterable, Iterator
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Case, Evidence, ExtractedField, SourceExcerpt
from .reconcile import loc_label

LABELS = {
    "phone": "Phone number", "email": "Email address", "upi": "UPI ID", "reference": "Payment reference",
    "account": "Bank account number", "website": "Website", "file": "Identical file",
}
ORDER = list(LABELS)
NOTICE = "A shared identifier is a lead to check, not proof that the same person is behind both cases."

# [0-9] rather than \d: \d also matches Tamil and other digits, which would not normalise.
# A bare 12-digit number starting with 91 is left out because UPI reference numbers have the same shape.
PHONE_RE = re.compile(r"(?<![0-9A-Za-z])(?:\+91[\s-]?|91[\s-]|0)?([6-9][0-9]{4})[\s-]?([0-9]{5})(?![0-9A-Za-z])")
EMAIL_RE = re.compile(r"(?<![\w.+*-])([A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})(?![\w@-])")
# A UPI ID has no dot after the @. Masked IDs such as grow****@bank never match: they are not exact.
UPI_RE = re.compile(r"(?<![\w.+*-])([A-Za-z0-9][A-Za-z0-9._-]+@[A-Za-z][A-Za-z0-9]+)(?![\w@-]|\.[A-Za-z0-9])")
REF_RE = re.compile(r"(?:\b(?:UTR|RRN|ref(?:erence)?|txn|transaction)\b)(?:\s*(?:no|number|id)\b)?\.?\s*(?:is\s+)?[:#-]?\s*([A-Za-z0-9][A-Za-z0-9/-]{4,34})", re.I)
ACCOUNT_RE = re.compile(r"(?:\ba/c|\bacct?\b|\baccount)(?:\s*(?:no|number)\b)?\.?\s*(?:is\s+)?[:#-]?\s*([0-9]{9,18})(?![0-9])", re.I)
URL_RE = re.compile(r"(?:https?://|\bwww\.)([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)", re.I)
# Shared by almost everyone, so a match on one of these says nothing.
COMMON_SITES = {"google.com", "whatsapp.com", "wa.me", "t.me", "telegram.org", "facebook.com", "instagram.com", "youtube.com", "cybercrime.gov.in", "bit.ly"}


def _reference(raw: Any) -> str | None:
    v = re.sub(r"\s+", "", str(raw or "")).strip("/-.").upper()
    if len(v) < 5 or not any(ch.isdigit() for ch in v):
        return None
    # Short plain numbers and dates are amounts, cheque counters or days, not references.
    if (v.isdigit() and len(v) < 8) or re.fullmatch(r"[0-9]{1,4}[-/][0-9]{1,2}[-/][0-9]{1,4}", v):
        return None
    return v


def _snippet(text: str, at: int, width: int = 240) -> str:
    """The part of the text around the identifier, so the quote always shows why it matched."""
    start = max(0, at - width // 2) if len(text) > width else 0
    cut = " ".join(text[start:start + width].split())
    return ("…" if start else "") + cut + ("…" if start + width < len(text) else "")


def identifiers(text: str) -> Iterator[tuple[tuple[str, str], int]]:
    """Yield ((type, normalised value), position) for each identifier written in the text."""
    for m in PHONE_RE.finditer(text):
        yield ("phone", f"+91 {m[1]} {m[2]}"), m.start()
    for m in EMAIL_RE.finditer(text):
        yield ("email", m[1].lower()), m.start()
    for m in UPI_RE.finditer(text):
        yield ("upi", m[1].lower()), m.start()
    for m in REF_RE.finditer(text):
        if ref := _reference(m[1]):
            yield ("reference", ref), m.start()
    for m in ACCOUNT_RE.finditer(text):
        yield ("account", m[1]), m.start()
    for m in URL_RE.finditer(text):
        site = m[1].lower().removeprefix("www.")
        if site not in COMMON_SITES:
            yield ("website", site), m.start()


def _field_identifiers(data: dict[str, Any]) -> set[tuple[str, str]]:
    found = {key for key, _ in identifiers(str(data.get("counterparty_alias") or ""))}
    if ref := _reference(data.get("reference")):
        found.add(("reference", ref))
    return found


def find_matches(db: Session, cases: Iterable[Case], focus: Case | None = None) -> list[dict[str, Any]]:
    """Identifiers present in two or more of `cases`; with `focus`, only those also present in that case."""
    by_id = {c.id: c for c in cases}
    ids = list(by_id)
    if len(ids) < 2:
        return []
    evs = {e.id: e for e in db.scalars(select(Evidence).where(Evidence.case_id.in_(ids)))}
    # (type, value) -> case id -> {(evidence id, location): source}
    hits: dict[tuple[str, str], dict[int, dict[tuple, dict[str, Any]]]] = defaultdict(lambda: defaultdict(dict))

    def add(key: tuple[str, str], case_id: int, evidence_id: str, location: str, text: str, file: str | None) -> None:
        hits[key][case_id].setdefault((evidence_id, location), {"evidence_id": evidence_id, "location": location, "file": file, "text": text})

    # Values an investigator rejected or corrected away must not come back through the raw text.
    dropped: set[tuple] = set()
    kept: set[tuple] = set()
    from_fields = []
    for f in db.scalars(select(ExtractedField).where(ExtractedField.case_id.in_(ids)).order_by(ExtractedField.id)):
        place = (f.evidence_id, f.loc_type, f.loc_index)
        # A correction may list only some keys; the rest keep their extracted value.
        current = set() if f.review_status == "rejected" else _field_identifiers({**f.data, **(f.corrected_data or {})})
        kept |= {(*place, k) for k in current}
        dropped |= {(*place, k) for k in _field_identifiers(f.data) - current}
        from_fields += [(key, f) for key in current]
    dropped -= kept

    for x in db.scalars(select(SourceExcerpt).where(SourceExcerpt.case_id.in_(ids)).order_by(SourceExcerpt.id)):
        ev = evs[x.evidence_id]
        for key, at in identifiers(x.text):
            if (x.evidence_id, x.loc_type, x.loc_index, key) not in dropped:
                add(key, x.case_id, ev.code, loc_label(x.loc_type, x.loc_index), _snippet(x.text, at), ev.filename)
    # Added after the excerpts, whose fuller quote is kept when both cite the same place.
    for key, f in from_fields:
        ev = evs[f.evidence_id]
        add(key, f.case_id, ev.code, loc_label(f.loc_type, f.loc_index), _snippet(f.visible_text, 0), ev.filename)
    for c in by_id.values():
        for key, at in identifiers(c.narrative):
            add(key, c.id, "Complaint", "narrative", _snippet(c.narrative, at), None)
    for ev in evs.values():
        add(("file", ev.sha256), ev.case_id, ev.code, "whole file", ev.filename, ev.filename)

    out = []
    for (kind, value), per_case in hits.items():
        if len(per_case) < 2 or (focus is not None and focus.id not in per_case):
            continue
        order = sorted(per_case, key=lambda i: (focus is None or i != focus.id, -i))
        citizens = {by_id[i].citizen_id for i in order}
        out.append({
            "type": kind, "label": LABELS[kind], "value": value if kind != "file" else f"SHA-256 {value[:16]}…",
            # One person's own details naturally repeat across their complaints.
            "same_complainant": len(citizens) == 1 and None not in citizens,
            "cases": [
                {"ref": by_id[i].case_ref, "title": by_id[i].title, "category": by_id[i].category, "status": by_id[i].status,
                 "complainant": by_id[i].complainant_name, "sources": list(per_case[i].values())}
                for i in order
            ],
        })
    out.sort(key=lambda m: (m["same_complainant"], -len(m["cases"]), ORDER.index(m["type"]), m["value"]))
    return out
