"""Versioned bilingual draft reports, review workflow and PDF rendering (Playwright Chromium)."""
from __future__ import annotations

import hashlib
import html
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import Case, ChatMessage, ChatThread, Evidence, ExtractedField, ReportVersion, TimelineEvent, Transaction, TxMatch, User
from . import gemini
from .ai_schemas import NarrativeOut
from .money import format_inr
from .reconcile import loc_label, missing_information, totals
from .storage import derived_dir

# Allowed transitions: (from, to) -> role that may perform it
TRANSITIONS: dict[tuple[str, str], str] = {
    ("draft", "submitted"): "investigator",
    ("submitted", "in_review"): "reviewer",
    ("in_review", "awaiting_clarification"): "reviewer",
    ("awaiting_clarification", "in_review"): "investigator",
    ("in_review", "pending_approval"): "reviewer",
    ("pending_approval", "in_review"): "reviewer",
    ("pending_approval", "approved"): "reviewer",
    ("in_review", "returned"): "reviewer",
    ("pending_approval", "returned"): "reviewer",
}
STATUS_LABELS = {
    "draft": ("Draft", "வரைவு"), "submitted": ("Submitted", "சமர்ப்பிக்கப்பட்டது"), "in_review": ("In review", "பரிசீலனையில்"),
    "awaiting_clarification": ("Awaiting clarification", "விளக்கம் எதிர்பார்க்கப்படுகிறது"), "pending_approval": ("Pending approval", "ஒப்புதலுக்காக"),
    "approved": ("Approved for demo", "டெமோவுக்கு ஒப்புதல்"), "returned": ("Returned for revision", "திருத்தத்திற்குத் திருப்பப்பட்டது"),
}


def _narrative(db: Session, case: Case, tot: dict[str, Any], gaps: list[str]) -> dict[str, str]:
    s = get_settings()
    if s.live_ai:
        p = gemini.load_prompt("report_narrative")
        facts = {
            "case": case.case_ref, "category": case.category, "complainant_narrative": case.narrative,
            "reported": format_inr(tot["reported_paise"]), "net_outflow": format_inr(tot["net_outflow_paise"]),
            "out": format_inr(tot["out_paise"]), "in": format_inr(tot["in_paise"]), "movements": tot["movement_count"],
            "unresolved": gaps,
        }
        out, _ = gemini.call_json(p.text, [json.dumps(facts, ensure_ascii=False)], NarrativeOut)
        return {"en": out.summary_en, "ta": out.summary_ta, "source": f"gemini:{p.version}"}
    rep, net = format_inr(tot["reported_paise"]), format_inr(tot["net_outflow_paise"])
    if tot["statement_available"]:
        en = (f"The complainant reports a loss of {rep}. The supplied statement shows {tot['movement_count']} distinct account movements: "
              f"{format_inr(tot['out_paise'])} out and {format_inr(tot['in_paise'])} in, a net outflow of {net}. "
              "Receipts that repeat statement entries are counted once. Payment requests without proof are not counted. "
              "Both the reported and calculated figures are preserved for reviewer confirmation.")
        ta = (f"புகார்தாரர் {rep} இழந்ததாகக் கூறுகிறார். வழங்கப்பட்ட வங்கி அறிக்கையில் {tot['movement_count']} பரிவர்த்தனைகள் உள்ளன: "
              f"வெளியே {format_inr(tot['out_paise'])}, உள்ளே {format_inr(tot['in_paise'])}, நிகர இழப்பு {net}. "
              "வங்கி அறிக்கையை மீண்டும் காட்டும் ரசீதுகள் ஒருமுறை மட்டுமே கணக்கிடப்படுகின்றன. ஆதாரம் இல்லாத கட்டணக் கோரிக்கைகள் சேர்க்கப்படவில்லை. "
              "புகாரில் கூறிய தொகையும் கணக்கிட்ட தொகையும் சரிபார்ப்பிற்காகப் பாதுகாக்கப்படுகின்றன.")
    else:
        en = f"The complainant reports a loss of {rep}. Receipts document {format_inr(tot['documented_out_paise'])} in transfers. Without a bank statement, the full net outflow is unknown."
        ta = f"புகார்தாரர் {rep} இழந்ததாகக் கூறுகிறார். ரசீதுகள் {format_inr(tot['documented_out_paise'])} பரிமாற்றங்களைக் காட்டுகின்றன. வங்கி அறிக்கை இல்லாததால் நிகர இழப்பு தெரியவில்லை."
    return {"en": en, "ta": ta, "source": "local-template-v1"}


def build_content(db: Session, case: Case, author: User) -> dict[str, Any]:
    tot = totals(db, case)
    gaps = missing_information(db, case, tot)
    evs = list(db.scalars(select(Evidence).where(Evidence.case_id == case.id).order_by(Evidence.code)))
    codes = {e.id: e.code for e in evs}
    fields = {f.id: f for f in db.scalars(select(ExtractedField).where(ExtractedField.case_id == case.id))}
    txs = list(db.scalars(select(Transaction).where(Transaction.case_id == case.id)))
    matches = list(db.scalars(select(TxMatch).where(TxMatch.case_id == case.id)))
    tx_rows = []
    for t in sorted(txs, key=lambda t: (t.date or "", t.id)):
        srcs = []
        if t.statement_field_id in fields:
            f = fields[t.statement_field_id]
            srcs.append(f"{codes[f.evidence_id]} {loc_label(f.loc_type, f.loc_index)}")
        for m in matches:
            if m.transaction_id == t.id and m.field_id in fields:
                f = fields[m.field_id]
                srcs.append(f"{codes[f.evidence_id]} ({m.match_type})")
        tx_rows.append({"date": t.date, "reference": t.reference, "direction": t.direction, "amount": format_inr(t.amount_paise), "basis": t.basis, "sources": srcs})
    events = [
        {"date": e.date or "undated", "title": e.title, "certain": e.date_certain, "sources": [f"{s['evidence_id']} {s['location']}" for s in e.sources]}
        for e in db.scalars(select(TimelineEvent).where(TimelineEvent.case_id == case.id).order_by(TimelineEvent.sort_key, TimelineEvent.id))
    ]
    corrections = [
        {"evidence": codes[f.evidence_id], "location": loc_label(f.loc_type, f.loc_index), "status": f.review_status, "reason": f.review_reason, "before": f.data, "after": f.corrected_data}
        for f in fields.values() if f.review_status in ("corrected", "rejected")
    ]
    pinned = []
    for msg in db.scalars(select(ChatMessage).join(ChatThread).where(ChatThread.case_id == case.id, ChatMessage.role == "assistant")):
        if msg.payload and msg.payload.get("pinned"):
            pinned.append({"question": msg.payload.get("question"), "claims": msg.payload.get("claims", []), "data_version": msg.payload.get("data_version"), "mode": msg.mode})
    return {
        "case": {"ref": case.case_ref, "title": case.title, "category": case.category, "city": case.city, "platform": case.platform, "incident_date": case.incident_date, "complainant": case.complainant_name},
        "complaint": {"narrative": case.narrative, "language": case.narrative_language},
        "amounts": {"reported": format_inr(tot["reported_paise"]), "out": format_inr(tot["out_paise"]), "in": format_inr(tot["in_paise"]), "net_outflow": format_inr(tot["net_outflow_paise"]), "documented_out": format_inr(tot["documented_out_paise"]), "difference": format_inr(tot["difference_paise"]), "statement_available": tot["statement_available"], "movement_count": tot["movement_count"]},
        "calculation": [{"label": c["label"], "amount": format_inr(c["paise"])} for c in tot["calculation"]],
        "narrative": _narrative(db, case, tot, gaps),
        "transactions": tx_rows,
        "timeline": events,
        "evidence": [{"id": e.code, "file": e.filename, "description": e.description, "sha256": e.sha256, "state": e.state, "origin": e.origin} for e in evs],
        "corrections": corrections,
        "findings": pinned,
        "unresolved": gaps,
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "data_version": case.data_version,
        "author": author.name,
    }


def content_hash(content: dict[str, Any]) -> str:
    c = {k: v for k, v in content.items() if k != "generated_at"}
    return hashlib.sha256(json.dumps(c, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def create_version(db: Session, case: Case, author: User, text: str | None = None) -> ReportVersion:
    """`text` is optional free text written by the investigator; it is stored with the version and printed as is."""
    latest = db.scalar(select(ReportVersion).where(ReportVersion.case_id == case.id).order_by(ReportVersion.version.desc()).limit(1))
    if latest and latest.status not in ("approved", "returned", "draft"):
        raise HTTPException(409, detail={"code": "report_in_review", "message": f"Version {latest.version} is {latest.status}; wait for the reviewer before creating a new version."})
    content = build_content(db, case, author)
    if text and text.strip():
        content["investigator_text"] = text.strip()
    if latest and latest.status == "draft":
        # a draft is still editable: refresh it in place
        latest.content, latest.content_hash, latest.pdf_status, latest.pdf_path = content, content_hash(content), "none", None
        return latest
    n = (db.scalar(select(func.max(ReportVersion.version)).where(ReportVersion.case_id == case.id)) or 0) + 1
    rv = ReportVersion(case_id=case.id, version=n, status="draft", author_id=author.id, content=content, content_hash=content_hash(content))
    db.add(rv)
    db.flush()
    return rv


def check_transition(rv: ReportVersion, to: str, actor: User, case: Case) -> None:
    role = TRANSITIONS.get((rv.status, to))
    if role is None:
        raise HTTPException(409, detail={"code": "invalid_transition", "message": f"Cannot move a report from {rv.status} to {to}."})
    if actor.role != role:
        raise HTTPException(403, detail={"code": "forbidden_role", "message": f"Only the {role} can move a report from {rv.status} to {to}."})
    if role == "reviewer" and case.reviewer_id != actor.id:
        raise HTTPException(403, detail={"code": "not_assigned", "message": "You are not the assigned reviewer."})
    if role == "investigator" and case.investigator_id != actor.id:
        raise HTTPException(403, detail={"code": "not_assigned", "message": "You are not the assigned investigator."})
    if to == "approved" and rv.author_id == actor.id:
        raise HTTPException(403, detail={"code": "self_approval", "message": "The author of a report cannot approve it."})


# ----------------------------------------------------------------------------- PDF

def _e(x: Any) -> str:
    return html.escape("" if x is None else str(x))


def render_html(rv: ReportVersion) -> str:
    c = rv.content
    en, ta = STATUS_LABELS.get(rv.status, (rv.status, rv.status))
    a = c["amounts"]
    rows_tx = "".join(f"<tr><td>{_e(t['date'])}</td><td>{_e(t['reference'])}</td><td>{_e(t['direction'])}</td><td class='r'>{_e(t['amount'])}</td><td>{_e(t['basis'])}</td><td>{_e(', '.join(t['sources']))}</td></tr>" for t in c["transactions"])
    rows_tl = "".join(f"<tr><td>{_e(e['date'])}{'' if e['certain'] else ' (uncertain)'}</td><td>{_e(e['title'])}</td><td>{_e(', '.join(e['sources']))}</td></tr>" for e in c["timeline"])
    rows_ev = "".join(f"<tr><td>{_e(e['id'])}</td><td>{_e(e['file'])}<br><small>{_e(e['description'])}</small></td><td class='mono'>{_e(e['sha256'])}</td><td>{_e(e['origin'])}</td></tr>" for e in c["evidence"])
    rows_calc = "".join(f"<tr><td>{_e(x['label'])}</td><td class='r'>{_e(x['amount'])}</td></tr>" for x in c["calculation"])
    corr = "".join(f"<li>{_e(x['evidence'])} {_e(x['location'])}: {_e(x['status'])} — {_e(x['reason'])}</li>" for x in c["corrections"]) or "<li>None</li>"
    finds = "".join(
        f"<li><b>Q:</b> {_e(f['question'])}<ul>" + "".join(f"<li>{_e(cl['text'])} <span class='cite'>[{_e('; '.join(ci['evidence_id'] + ' ' + ci['location'] for ci in cl['citations']))}]</span></li>" for cl in f["claims"]) + f"</ul><small>mode: {_e(f['mode'])}, data v{_e(f['data_version'])}</small></li>"
        for f in c["findings"]
    ) or "<li>No assistant answers were added.</li>"
    gaps = "".join(f"<li>{_e(g)}</li>" for g in c["unresolved"])
    return f"""<!doctype html><html><head><meta charset="utf-8"><style>
@page {{ size: A4; margin: 20mm 14mm 20mm 14mm; }}
body {{ font-family: 'Noto Sans Tamil','Nirmala UI','Latha','Noto Sans','Segoe UI',Arial,sans-serif; font-size: 10.5pt; color:#111; }}
h1 {{ font-size: 17pt; margin: 0 0 4px; color:#0b1f3a }} h2 {{ font-size: 12.5pt; margin: 18px 0 6px; color:#0b1f3a; border-bottom:1px solid #ccd; padding-bottom:3px; break-after: avoid; }}
table {{ width:100%; border-collapse: collapse; margin: 4px 0; }} th,td {{ border:1px solid #bbc; padding:4px 6px; text-align:left; vertical-align:top; word-break: break-word; }}
th {{ background:#eef2f7 }} tr {{ break-inside: avoid; }} .r {{ text-align:right; white-space:nowrap }} .mono {{ font-family: Consolas, monospace; font-size:7.5pt }}
.wm {{ position: fixed; top: 42%; left: 2%; width: 100%; text-align:center; font-size: 46pt; color: rgba(200,30,30,.13); transform: rotate(-28deg); z-index: -1; }}
.band {{ background:#fff4e0; border:1px solid #e0a030; padding:6px 10px; font-weight:bold; }}
.grid {{ display:grid; grid-template-columns: repeat(4, 1fr); gap:8px; }} .kpi {{ border:1px solid #ccd; padding:8px; border-radius:4px }} .kpi b {{ display:block; font-size:13pt }}
.cite {{ color:#0b6e69; font-size:9pt }} small {{ color:#555 }}
</style></head><body><div class="wm">DRAFT · SYNTHETIC DATA</div>
<div class="band">DRAFT · SYNTHETIC DATA · வரைவு · கற்பனைத் தரவு — CyberKaaval demo. Not an official report.</div>
<h1>CyberKaaval · Case report {_e(c['case']['ref'])} · v{rv.version}</h1>
<small>Status: {_e(en)} / {_e(ta)} · Generated {_e(c['generated_at'])} · Data version {_e(c['data_version'])} · Prepared by {_e(c['author'])} · Content hash {_e(rv.content_hash[:16])}</small>
<h2>Case · வழக்கு</h2>
<table><tr><th>Title</th><td>{_e(c['case']['title'])}</td><th>Category</th><td>{_e(c['case']['category'])}</td></tr>
<tr><th>Complainant (fictional)</th><td>{_e(c['case']['complainant'])}</td><th>City</th><td>{_e(c['case']['city'])}</td></tr>
<tr><th>Platform</th><td>{_e(c['case']['platform'])}</td><th>Incident date</th><td>{_e(c['case']['incident_date'])}</td></tr></table>
<h2>Complaint narrative (original wording) · புகார் விவரம்</h2><p>{_e(c['complaint']['narrative'])}</p>
<h2>Reported vs calculated · கூறப்பட்டது / கணக்கிடப்பட்டது</h2>
<div class="grid"><div class="kpi">Reported by complainant<b>{_e(a['reported'])}</b></div><div class="kpi">Total out (statement)<b>{_e(a['out'])}</b></div><div class="kpi">Total in (statement)<b>{_e(a['in'])}</b></div><div class="kpi">Net outflow<b>{_e(a['net_outflow'])}</b></div></div>
<p>Difference between reported and net outflow: <b>{_e(a['difference'])}</b>. Both figures are preserved for reviewer confirmation.</p>
<table><tr><th>Calculation line</th><th class="r">Amount (₹)</th></tr>{rows_calc}<tr><th>Net</th><th class="r">{_e(a['net_outflow'])}</th></tr></table>
<h2>Summary · சுருக்கம்</h2><p>{_e(c['narrative']['en'])}</p><p>{_e(c['narrative']['ta'])}</p><small>Narrative source: {_e(c['narrative']['source'])}</small>
{f"<h2>Investigator's report text · விசாரணை அதிகாரியின் குறிப்பு</h2><p style='white-space:pre-wrap'>{_e(c['investigator_text'])}</p>" if c.get('investigator_text') else ''}
<h2>Transactions · பரிவர்த்தனைகள்</h2><table><tr><th>Date</th><th>Reference</th><th>Direction</th><th class="r">Amount</th><th>Basis</th><th>Sources</th></tr>{rows_tx}</table>
<h2>Chronology · காலவரிசை</h2><table><tr><th>Date</th><th>Event</th><th>Sources</th></tr>{rows_tl}</table>
<h2>Assistant findings added by the investigator</h2><ul>{finds}</ul>
<h2>Reviewer corrections · திருத்தங்கள்</h2><ul>{corr}</ul>
<h2>Unresolved questions · தீர்க்கப்படாத கேள்விகள்</h2><ul>{gaps}</ul>
<h2>Evidence manifest · சான்றுப் பட்டியல்</h2><table><tr><th>ID</th><th>File</th><th>SHA-256</th><th>Origin</th></tr>{rows_ev}</table>
<p><small>A file digest detects changes since intake; it cannot prove a screenshot was genuine. Shared identifiers suggest leads only; they do not establish who operated an account.</small></p>
</body></html>"""


def render_pdf(db: Session, rv: ReportVersion) -> Path:
    from playwright.sync_api import sync_playwright

    out = derived_dir(rv.case_id) / f"report_v{rv.version}_{rv.content_hash[:10]}.pdf"
    footer = ("<div style='font-size:8px;width:100%;text-align:center;color:#a33;font-family:Arial'>"
              "DRAFT · SYNTHETIC DATA · CyberKaaval demo · page <span class='pageNumber'></span>/<span class='totalPages'></span></div>")
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.set_content(render_html(rv), wait_until="load")
        page.pdf(path=str(out), format="A4", print_background=True, display_header_footer=True,
                 header_template="<div style='font-size:8px;width:100%;text-align:center;color:#a33;font-family:Arial'>DRAFT · SYNTHETIC DATA</div>",
                 footer_template=footer, margin={"top": "20mm", "bottom": "18mm", "left": "14mm", "right": "14mm"})
        browser.close()
    rv.pdf_path = str(out)
    return out
