"""Letter and email templates: the built-in set, the placeholders, and filling them from a case.

Filling is plain substitution from stored records. No model writes these drafts, so an amount or a
reference in a letter is always the one the application calculated or an officer checked.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Case, Evidence, Transaction, User
from .money import format_inr
from .reconcile import missing_information, totals

# name -> what it becomes; also shown in the template editor
PLACEHOLDERS = {
    "case_ref": "Case reference", "case_title": "Case title", "category": "Category", "complainant": "Complainant's name",
    "city": "City", "platform": "Platform", "incident_date": "Incident date", "today": "Today's date",
    "reported_amount": "Amount reported by the complainant", "net_outflow": "Calculated net outflow",
    "difference": "Reported minus calculated", "transactions": "List of transactions", "references": "Payment references",
    "evidence_list": "List of evidence files", "open_items": "Points still to verify",
    "investigator": "Investigator's name", "reviewer": "Reviewer's name", "officer": "Your name",
}
IST = timezone(timedelta(hours=5, minutes=30))  # fixed offset: Windows has no time-zone database
TOKEN = re.compile(r"\{\{\s*([A-Za-z_]+)\s*\}\}")

BUILTIN: list[dict[str, str]] = [
    {"id": "bank_request", "kind": "letter", "name": "Bank: request transaction details", "recipient": "The Nodal Officer\n[Bank name and branch]",
     "subject": "Request for transaction details · Case {{case_ref}}",
     "body": "Sir/Madam,\n\nWe are examining a complaint of {{category}} registered under case reference {{case_ref}}. The complainant, {{complainant}}, reports a loss of {{reported_amount}}.\n\n"
             "The records supplied to us show these transactions:\n{{transactions}}\n\n"
             "For the references above, please provide:\n1. The status of each transaction and the receiving account reference.\n2. The date and time each amount was credited.\n3. Any onward transfer of these amounts recorded by the bank.\n\n"
             "Please quote {{case_ref}} in your reply.\n\nYours faithfully,\n{{officer}}"},
    {"id": "platform_preserve", "kind": "letter", "name": "Platform: preserve records", "recipient": "The Grievance Officer\n[Platform name]",
     "subject": "Request to preserve records · Case {{case_ref}}",
     "body": "Sir/Madam,\n\nCase {{case_ref}} concerns {{category}} reported to have taken place on {{platform}} ({{incident_date}}).\n\n"
             "Please preserve the account details, message records and access logs connected with the accounts listed below, so that they are not deleted while the case is examined:\n[Account names or links]\n\n"
             "This letter asks only for preservation. Any request for disclosure will be made separately.\n\nYours faithfully,\n{{officer}}"},
    {"id": "complainant_status", "kind": "letter", "name": "Complainant: case status", "recipient": "{{complainant}}\n{{city}}",
     "subject": "Status of your complaint · {{case_ref}}",
     "body": "Dear {{complainant}},\n\nYour complaint {{case_ref}} about {{category}} has been received and is being examined. You reported a loss of {{reported_amount}}.\n\n"
             "Files received from you:\n{{evidence_list}}\n\nPlease keep the original messages, receipts and statements safe. No officer will ask you for an OTP, PIN or password.\n\nYours sincerely,\n{{officer}}"},
    {"id": "complainant_status_ta", "kind": "letter", "name": "Complainant: case status (தமிழ்)", "recipient": "{{complainant}}\n{{city}}",
     "subject": "உங்கள் புகாரின் நிலை · {{case_ref}}",
     "body": "அன்புள்ள {{complainant}},\n\nஉங்கள் புகார் {{case_ref}} பெறப்பட்டு ஆய்வு செய்யப்படுகிறது. நீங்கள் {{reported_amount}} இழந்ததாகத் தெரிவித்துள்ளீர்கள்.\n\n"
             "உங்களிடமிருந்து பெறப்பட்ட கோப்புகள்:\n{{evidence_list}}\n\nஅசல் செய்திகள், ரசீதுகள், வங்கி அறிக்கைகளைப் பாதுகாப்பாக வைத்திருக்கவும். எந்த அதிகாரியும் OTP, PIN அல்லது கடவுச்சொல்லைக் கேட்க மாட்டார்கள்.\n\nஇப்படிக்கு,\n{{officer}}"},
    {"id": "email_clarify", "kind": "email", "name": "Complainant: ask for details", "recipient": "",
     "subject": "More information needed for {{case_ref}}",
     "body": "Dear {{complainant}},\n\nThank you for your complaint {{case_ref}}. You reported a loss of {{reported_amount}}. The records we have show a net outflow of {{net_outflow}}.\n\n"
             "Could you tell us which transfers your figure includes, and send any receipt we do not have yet?\n\nTransactions we have on record:\n{{transactions}}\n\nPlease do not send any OTP, PIN or password.\n\nRegards,\n{{officer}}"},
    {"id": "email_handover", "kind": "email", "name": "Reviewer: report ready", "recipient": "",
     "subject": "Report ready for review · {{case_ref}}",
     "body": "Dear {{reviewer}},\n\nThe draft report for {{case_ref}} ({{case_title}}) is ready for your review.\n\nReported: {{reported_amount}}\nNet outflow: {{net_outflow}}\nDifference: {{difference}}\n\n"
             "Points still to verify:\n{{open_items}}\n\nRegards,\n{{officer}}"},
    {"id": "email_status", "kind": "email", "name": "Complainant: short update", "recipient": "",
     "subject": "Update on your complaint {{case_ref}}",
     "body": "Dear {{complainant}},\n\nYour complaint {{case_ref}} is being examined. We will contact you if we need anything else.\n\nPlease keep your original messages and receipts, and do not share any OTP, PIN or password.\n\nRegards,\n{{officer}}"},
]


def today_text() -> str:
    """Today's date in India, wherever the server runs."""
    d = datetime.now(IST)
    return f"{d.day} {d:%B %Y}"


def placeholder_values(db: Session, case: Case, officer: User) -> dict[str, str]:
    """Only values that exist. A missing one stays out so the draft shows what to fill in."""
    tot = totals(db, case)
    known = tot["statement_available"]
    txs = sorted(db.scalars(select(Transaction).where(Transaction.case_id == case.id)), key=lambda t: (t.date or "9999", t.id))
    evs = db.scalars(select(Evidence).where(Evidence.case_id == case.id).order_by(Evidence.code))
    people = {u.id: u.name for u in db.scalars(select(User).where(User.id.in_([i for i in (case.investigator_id, case.reviewer_id) if i])))}
    v: dict[str, str | None] = {
        "case_ref": case.case_ref, "case_title": case.title, "category": case.category.replace("_", " "), "complainant": case.complainant_name,
        "city": case.city, "platform": case.platform, "incident_date": case.incident_date, "today": today_text(),
        "reported_amount": format_inr(tot["reported_paise"]) if tot["reported_paise"] is not None else None,
        "net_outflow": format_inr(tot["net_outflow_paise"]) if known and tot["net_outflow_paise"] is not None else None,
        "difference": format_inr(tot["difference_paise"]) if known and tot["difference_paise"] is not None else None,
        "transactions": "\n".join(f"- {t.date or 'undated'} · {t.reference or 'no reference'} · {t.direction} · {format_inr(t.amount_paise)}" for t in txs),
        "references": ", ".join(dict.fromkeys(t.reference for t in txs if t.reference)),
        "evidence_list": "\n".join(f"- {e.code} · {e.filename}" for e in evs),
        "open_items": "\n".join(f"- {g}" for g in missing_information(db, case, tot)) or "- None",
        "investigator": people.get(case.investigator_id), "reviewer": people.get(case.reviewer_id), "officer": officer.name,
    }
    return {k: x for k, x in v.items() if x}


def fill(text: str, values: dict[str, str]) -> str:
    """One pass, so a value that itself contains {{…}} is never expanded."""
    return TOKEN.sub(lambda m: values.get(m[1].lower(), "{{" + m[1].lower() + "}}"), text)


def unfilled(*texts: str) -> list[str]:
    """What the officer still has to complete: leftover {{placeholders}} and [bracketed] notes."""
    found: list[str] = []
    for t in texts:
        found += ["{{" + m[1] + "}}" for m in TOKEN.finditer(t)] + re.findall(r"\[[^\]\n]{3,60}\]", t)
    return list(dict.fromkeys(found))


def unknown_placeholders(*texts: Any) -> list[str]:
    return sorted({m[1] for t in texts for m in TOKEN.finditer(t) if m[1].lower() not in PLACEHOLDERS})
