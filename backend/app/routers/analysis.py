"""Transactions/reconciliation, timeline and link graph (all derived deterministically)."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..db import get_db
from ..models import Evidence, ExtractedField, TimelineEvent, Transaction, TxMatch, User
from ..security import get_case_for, require_role
from ..serializers import event_out, field_out
from ..services.money import format_inr
from ..services.reconcile import graph, loc_label, reconcile, totals

router = APIRouter(prefix="/api/cases", tags=["analysis"])
staff = require_role("investigator", "reviewer")
investigator = require_role("investigator")


@router.get("/{ref}/transactions")
def transactions(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    codes = {e.id: e.code for e in db.scalars(select(Evidence).where(Evidence.case_id == case.id))}
    fields = {f.id: f for f in db.scalars(select(ExtractedField).where(ExtractedField.case_id == case.id))}
    txs = list(db.scalars(select(Transaction).where(Transaction.case_id == case.id)))
    matches = list(db.scalars(select(TxMatch).where(TxMatch.case_id == case.id).order_by(TxMatch.id)))
    rows = []
    for t in sorted(txs, key=lambda t: (t.date or "", t.id)):
        sf = fields.get(t.statement_field_id)
        rows.append({
            "id": t.id, "date": t.date, "reference": t.reference, "direction": t.direction, "amount_paise": t.amount_paise, "amount": format_inr(t.amount_paise),
            "basis": t.basis, "statement_source": {"evidence_id": codes[sf.evidence_id], "location": loc_label(sf.loc_type, sf.loc_index), "field_id": sf.id} if sf else None,
            "receipts": [{"match_id": m.id, "field_id": m.field_id, "evidence_id": codes[fields[m.field_id].evidence_id], "location": loc_label(fields[m.field_id].loc_type, fields[m.field_id].loc_index), "match_type": m.match_type, "reason": m.reason, "resolution": m.resolution} for m in matches if m.transaction_id == t.id and m.field_id in fields],
        })
    reqs = [field_out(f, codes[f.evidence_id]) for f in fields.values() if f.field_type == "payment_request" and f.review_status != "rejected"]
    dup_groups = []
    for t in txs:
        members = [m for m in matches if m.transaction_id == t.id and m.match_type == "confirmed"]
        if members:
            srcs = ([f"{codes[fields[t.statement_field_id].evidence_id]} {loc_label('row', fields[t.statement_field_id].loc_index)}"] if t.statement_field_id in fields else []) + [codes[fields[m.field_id].evidence_id] for m in members]
            dup_groups.append({"reference": t.reference, "amount": format_inr(t.amount_paise), "records": srcs, "counted_once": True})
    tot = totals(db, case)
    return {
        "transactions": rows,
        "conflicts": [r for r in rows if any(x["match_type"] == "conflict" for x in r["receipts"])],
        "possible": [r for r in rows if any(x["match_type"] == "possible" and not x["resolution"] for x in r["receipts"])],
        "duplicate_groups": dup_groups,
        "requests_not_counted": reqs,
        "totals": {**tot, **{k.replace("_paise", ""): format_inr(v) for k, v in tot.items() if k.endswith("_paise") and isinstance(v, int)}},
    }


class ResolveIn(BaseModel):
    resolution: Literal["accepted", "rejected"]
    reason: str = Field(min_length=1, max_length=500)


@router.post("/{ref}/matches/{match_id}/resolve")
def resolve_match(ref: str, match_id: int, body: ResolveIn, user: User = Depends(investigator), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    if case.investigator_id != user.id or user.is_demo_readonly:
        raise HTTPException(403, detail={"code": "forbidden", "message": "Only the assigned investigator can resolve matches."})
    m = db.get(TxMatch, match_id)
    if not m or m.case_id != case.id:
        raise HTTPException(404, detail={"code": "not_found", "message": "Match not found."})
    if m.match_type not in ("possible", "conflict"):
        raise HTTPException(409, detail={"code": "not_ambiguous", "message": "Only possible or conflicting matches need resolution."})
    m.resolution = body.resolution
    m.reason = f"{m.reason} | Investigator {body.resolution}: {body.reason}"
    db.flush()
    reconcile(db, case)
    audit(db, user.id, "resolve_match", case.id, f"{match_id}:{body.resolution}")
    db.commit()
    return {"ok": True, "data_version": case.data_version}


@router.get("/{ref}/timeline")
def timeline(ref: str, event_type: str | None = None, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    q = select(TimelineEvent).where(TimelineEvent.case_id == case.id)
    if event_type:
        q = q.where(TimelineEvent.event_type == event_type)
    evs = list(db.scalars(q.order_by(TimelineEvent.sort_key, TimelineEvent.id)))
    return {"dated": [event_out(e) for e in evs if e.date_certain], "uncertain": [event_out(e) for e in evs if not e.date_certain], "event_types": ["offer", "request", "transfer_out", "transfer_in", "reported"], "timezone": "Asia/Kolkata"}


@router.get("/{ref}/graph")
def link_graph(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    g = graph(db, case)
    g["legend"] = {"verified": "Solid line: verified record match", "possible": "Dashed line: possible association (hypothesis, needs review)"}
    return g
