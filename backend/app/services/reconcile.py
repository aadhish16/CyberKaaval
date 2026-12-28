"""Deterministic reconciliation, totals, timeline and link graph.

The application (not the model) owns arithmetic: integer paise only.
A request for money is never a payment. Receipts that repeat a statement row are not counted twice.
"""
from __future__ import annotations

import re
from datetime import date as _date
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..models import Case, Evidence, ExtractedField, TimelineEvent, Transaction, TxMatch
from .money import format_inr


def norm_ref(ref: str | None) -> str | None:
    if not ref:
        return None
    r = re.sub(r"[^A-Z0-9]", "", ref.upper())
    return r or None


def _days_apart(a: str | None, b: str | None) -> int | None:
    if not a or not b:
        return None
    try:
        return abs((_date.fromisoformat(a) - _date.fromisoformat(b)).days)
    except ValueError:
        return None


def loc_label(loc_type: str, a: int, b: int | None = None) -> str:
    plural = {"row": "rows", "message": "messages", "page": "pages", "image": "images", "line": "lines"}[loc_type]
    if b is None or a == b:
        return f"{loc_type} {a}"
    return f"{plural} {a}-{b}"


def _src(codes: dict[int, str], f: ExtractedField) -> dict[str, Any]:
    return {"evidence_id": codes[f.evidence_id], "location": loc_label(f.loc_type, f.loc_index), "field_id": f.id}


def request_followed_by_transfer(f: ExtractedField, txs: list[Transaction]) -> Transaction | None:
    """A request is never a payment, but a same-amount debit on the same/next day is a possible follow-up."""
    d = f.effective
    if d.get("amount_paise") is None:
        return None
    for t in txs:
        if t.direction == "debit" and t.amount_paise == d["amount_paise"]:
            gap = _days_apart(d.get("date"), t.date)
            if gap is not None and gap <= 1:
                return t
    return None


def active_fields(db: Session, case_id: int) -> list[ExtractedField]:
    return [f for f in db.scalars(select(ExtractedField).where(ExtractedField.case_id == case_id).order_by(ExtractedField.id)) if f.review_status != "rejected"]


def reconcile(db: Session, case: Case) -> None:
    prev_res = {(m.field_id, m.transaction_id): m.resolution for m in db.scalars(select(TxMatch).where(TxMatch.case_id == case.id)) if m.resolution}
    prev_tx_refs = {t.id: (norm_ref(t.reference), t.amount_paise) for t in db.scalars(select(Transaction).where(Transaction.case_id == case.id))}
    db.execute(delete(TxMatch).where(TxMatch.case_id == case.id))
    db.execute(delete(Transaction).where(Transaction.case_id == case.id))
    db.execute(delete(TimelineEvent).where(TimelineEvent.case_id == case.id))
    db.flush()

    codes = {e.id: e.code for e in db.scalars(select(Evidence).where(Evidence.case_id == case.id))}
    fields = active_fields(db, case.id)
    statement = [f for f in fields if f.field_type == "statement_entry" and f.effective.get("amount_paise") is not None and f.effective.get("direction")]
    receipts = [f for f in fields if f.field_type == "payment_receipt" and f.effective.get("amount_paise") is not None]

    txs: list[Transaction] = []
    for f in statement:
        d = f.effective
        t = Transaction(case_id=case.id, reference=d.get("reference"), date=d.get("date"), direction=d["direction"], amount_paise=d["amount_paise"], currency=d.get("currency") or "INR", basis="statement", statement_field_id=f.id)
        db.add(t)
        txs.append(t)
    db.flush()

    receipt_only: dict[str, Transaction] = {}
    for r in receipts:
        d = r.effective
        ref = norm_ref(d.get("reference"))
        direction = d.get("direction") or "debit"
        same_ref = [t for t in txs if t.basis == "statement" and ref and norm_ref(t.reference) == ref]
        if same_ref:
            t = same_ref[0]
            problems = []
            if t.amount_paise != d["amount_paise"]:
                problems.append(f"amount {format_inr(d['amount_paise'])} vs statement {format_inr(t.amount_paise)}")
            if (d.get("currency") or "INR") != t.currency:
                problems.append("currency differs")
            if t.direction != direction:
                problems.append("direction differs")
            gap = _days_apart(d.get("date"), t.date)
            if gap is not None and gap > 1:
                problems.append(f"dates {gap} days apart")
            if problems:
                db.add(TxMatch(case_id=case.id, transaction_id=t.id, field_id=r.id, match_type="conflict", reason="Same reference but " + "; ".join(problems) + ". Blocked from automatic matching."))
            else:
                db.add(TxMatch(case_id=case.id, transaction_id=t.id, field_id=r.id, match_type="confirmed", reason="Reference, amount, currency, direction and date agree."))
            continue
        if ref is None:
            cands = [t for t in txs if t.basis == "statement" and t.amount_paise == d["amount_paise"] and t.direction == direction and (_days_apart(d.get("date"), t.date) or 0) <= 1]
            if cands:
                for t in cands:
                    db.add(TxMatch(case_id=case.id, transaction_id=t.id, field_id=r.id, match_type="possible", reason="No reference on receipt; amount, direction and date are compatible. Needs review." + (" Several rows qualify." if len(cands) > 1 else "")))
                continue
        # No statement row for this receipt: the receipt documents a transfer by itself.
        key = ref or f"field{r.id}"
        if key in receipt_only:
            t = receipt_only[key]
            if t.amount_paise != d["amount_paise"]:
                db.add(TxMatch(case_id=case.id, transaction_id=t.id, field_id=r.id, match_type="conflict", reason="Two receipts share this reference with different amounts."))
            else:
                db.add(TxMatch(case_id=case.id, transaction_id=t.id, field_id=r.id, match_type="confirmed", reason="Repeats another receipt with the same reference; counted once."))
            continue
        t = Transaction(case_id=case.id, reference=d.get("reference"), date=d.get("date"), direction=direction, amount_paise=d["amount_paise"], currency=d.get("currency") or "INR", basis="receipt_only")
        db.add(t)
        db.flush()
        receipt_only[key] = t
        txs.append(t)
        db.add(TxMatch(case_id=case.id, transaction_id=t.id, field_id=r.id, match_type="unmatched", reason="No statement row available for this receipt."))
    db.flush()

    # re-apply investigator resolutions where the same receipt still matches the same movement
    new_by_key = {t.id: (norm_ref(t.reference), t.amount_paise) for t in txs}
    for m in db.scalars(select(TxMatch).where(TxMatch.case_id == case.id)):
        for (fid, old_tid), res in prev_res.items():
            if fid == m.field_id and old_tid in prev_tx_refs and prev_tx_refs[old_tid] == new_by_key.get(m.transaction_id):
                m.resolution = res

    _build_timeline(db, case, fields, txs, codes)
    case.data_version += 1
    case.summary_stale = True
    db.flush()


def _build_timeline(db: Session, case: Case, fields: list[ExtractedField], txs: list[Transaction], codes: dict[int, str]) -> None:
    by_id = {f.id: f for f in fields}
    matches = list(db.scalars(select(TxMatch).where(TxMatch.case_id == case.id)))

    def add(date, ts, etype, title, amount=None, direction=None, sources=(), certain=True):
        key = int((date or "9999-12-31").replace("-", "")) * 10000 + (int(ts.replace(":", "")) if ts and re.match(r"^\d{2}:\d{2}$", ts) else 0)
        db.add(TimelineEvent(case_id=case.id, date=date, original_timestamp=(f"{date} {ts}" if date and ts else date), date_certain=certain and date is not None, event_type=etype, title=title, amount_paise=amount, direction=direction, sources=list(sources), sort_key=key))

    for f in fields:
        d = f.effective
        if f.field_type == "offer":
            add(d.get("date"), d.get("time"), "offer", "Offer or promise of returns received", sources=[_src(codes, f)], certain=d.get("date") is not None)
        elif f.field_type == "payment_request":
            follow = request_followed_by_transfer(f, txs)
            note = f"a matching transfer {follow.reference or ''} appears in the records" if follow else "payment unconfirmed"
            add(d.get("date"), d.get("time"), "request", f"Payment of {format_inr(d.get('amount_paise'))} requested ({note})", d.get("amount_paise"), None, [_src(codes, f)], d.get("date") is not None)
        elif f.field_type == "reported_loss":
            add(d.get("date"), None, "reported", f"Complainant reports a loss of {format_inr(d.get('amount_paise'))}", d.get("amount_paise"), None, [_src(codes, f)], False)

    for t in txs:
        srcs = []
        if t.statement_field_id and t.statement_field_id in by_id:
            srcs.append(_src(codes, by_id[t.statement_field_id]))
        for m in matches:
            if m.transaction_id == t.id and m.match_type in ("confirmed", "unmatched") and m.field_id in by_id:
                srcs.append(_src(codes, by_id[m.field_id]))
        ts = None
        for m in matches:
            if m.transaction_id == t.id and m.field_id in by_id:
                ts = by_id[m.field_id].effective.get("time") or ts
        label = ("Transfer" if t.direction == "debit" else "Money received") + (f" {t.reference}" if t.reference else "")
        add(t.date, ts, "transfer_out" if t.direction == "debit" else "transfer_in", label, t.amount_paise, t.direction, srcs, t.date is not None)


def totals(db: Session, case: Case) -> dict[str, Any]:
    txs = list(db.scalars(select(Transaction).where(Transaction.case_id == case.id)))
    matches = list(db.scalars(select(TxMatch).where(TxMatch.case_id == case.id)))
    statement_present = any(t.basis == "statement" for t in txs) or db.scalar(
        select(Evidence.id).where(Evidence.case_id == case.id, Evidence.kind == "csv", Evidence.state == "done")
    ) is not None
    stmt = [t for t in txs if t.basis == "statement"]
    rec_only = [t for t in txs if t.basis == "receipt_only"]
    out_p = sum(t.amount_paise for t in stmt if t.direction == "debit")
    in_p = sum(t.amount_paise for t in stmt if t.direction == "credit")
    documented_out = out_p + sum(t.amount_paise for t in rec_only if t.direction == "debit")
    fields = active_fields(db, case.id)
    pending = sum(1 for f in fields if f.review_status == "pending")
    requests = [f for f in fields if f.field_type == "payment_request"]
    dup_receipts = [m for m in matches if m.match_type == "confirmed"]
    result = {
        "reported_paise": case.reported_amount_paise,
        "statement_available": statement_present,
        "movement_count": len(stmt) if statement_present else len(rec_only),
        "out_paise": out_p if statement_present else None,
        "in_paise": in_p if statement_present else None,
        "net_outflow_paise": (out_p - in_p) if statement_present else None,
        "documented_out_paise": documented_out,
        "receipt_only_count": len(rec_only),
        "receipts_matched_to_statement": len(dup_receipts),
        "conflicts": sum(1 for m in matches if m.match_type == "conflict"),
        "possible_matches": sum(1 for m in matches if m.match_type == "possible" and m.resolution is None),
        "requests_not_counted_paise": sum(f.effective.get("amount_paise") or 0 for f in requests),
        "unconfirmed_requests_paise": sum(f.effective.get("amount_paise") or 0 for f in requests if not request_followed_by_transfer(f, txs)),
        "pending_reviews": pending,
        "data_version": case.data_version,
    }
    if statement_present and case.reported_amount_paise is not None:
        result["difference_paise"] = case.reported_amount_paise - (out_p - in_p)
    else:
        result["difference_paise"] = None
    # Explainable calculation lines (shown by "Show calculation")
    lines = []
    if statement_present:
        for t in sorted(stmt, key=lambda t: (t.date or "", t.id)):
            lines.append({"label": f"{t.date or 'undated'} {t.reference or ''} {t.direction}", "paise": t.amount_paise if t.direction == "debit" else -t.amount_paise, "field_id": t.statement_field_id})
    else:
        for t in rec_only:
            lines.append({"label": f"{t.date or 'undated'} {t.reference or ''} (receipt only)", "paise": t.amount_paise, "field_id": None})
    result["calculation"] = lines
    return result


def missing_information(db: Session, case: Case, tot: dict[str, Any]) -> list[str]:
    items = []
    if not tot["statement_available"]:
        items.append("No bank statement: full net outflow is unknown.")
    items.append("No verified record establishes who controls the receiving account.")
    if tot["unconfirmed_requests_paise"]:
        items.append(f"Requested payments of {format_inr(tot['unconfirmed_requests_paise'])} have no proof of payment and are not counted.")
    if tot["conflicts"]:
        items.append(f"{tot['conflicts']} conflicting receipt match(es) need review.")
    if any(e.state in ("needs_review", "failed") for e in db.scalars(select(Evidence).where(Evidence.case_id == case.id))):
        items.append("Some files need manual review before their contents are used.")
    return items


def graph(db: Session, case: Case) -> dict[str, Any]:
    """Nodes: evidence, aliases, payment references, masked accounts. Solid = verified record match; dashed = possible."""
    codes = {e.id: e for e in db.scalars(select(Evidence).where(Evidence.case_id == case.id).order_by(Evidence.code))}
    fields = active_fields(db, case.id)
    by_id = {f.id: f for f in fields}
    nodes: dict[str, dict] = {}
    edges: list[dict] = []

    def node(nid, kind, label):
        nodes.setdefault(nid, {"id": nid, "kind": kind, "label": label})

    for e in codes.values():
        node(f"ev:{e.code}", "evidence", f"{e.code} · {e.description or e.filename}")

    txs = list(db.scalars(select(Transaction).where(Transaction.case_id == case.id)))
    for t in txs:
        rid = f"ref:{t.reference or t.id}"
        node(rid, "reference", f"{t.reference or 'no reference'} · {format_inr(t.amount_paise)} {t.direction}")
        if t.statement_field_id and t.statement_field_id in by_id:
            f = by_id[t.statement_field_id]
            edges.append({"id": f"e{len(edges)}", "source": f"ev:{codes[f.evidence_id].code}", "target": rid, "style": "verified", "label": f"statement {loc_label('row', f.loc_index)}", "sources": [_src({k: v.code for k, v in codes.items()}, f)]})
    for m in db.scalars(select(TxMatch).where(TxMatch.case_id == case.id)):
        f = by_id.get(m.field_id)
        t = next((t for t in txs if t.id == m.transaction_id), None)
        if not f or not t:
            continue
        style = "verified" if m.match_type in ("confirmed", "unmatched") and m.resolution != "rejected" else "possible"
        if m.resolution == "accepted":
            style = "verified"
        edges.append({"id": f"e{len(edges)}", "source": f"ev:{codes[f.evidence_id].code}", "target": f"ref:{t.reference or t.id}", "style": style, "label": f"receipt · {m.match_type}", "reason": m.reason, "sources": [_src({k: v.code for k, v in codes.items()}, f)]})

    code_map = {k: v.code for k, v in codes.items()}
    accounts: dict[str, list[ExtractedField]] = {}
    aliases: dict[str, list[ExtractedField]] = {}
    for f in fields:
        alias = f.effective.get("counterparty_alias")
        if not alias:
            continue
        if f.field_type == "payment_receipt":
            accounts.setdefault(alias, []).append(f)
        else:
            aliases.setdefault(alias, []).append(f)
    for acc, fs in accounts.items():
        aid = f"acct:{acc}"
        node(aid, "account", f"{acc} (masked payee)")
        for f in fs:
            edges.append({"id": f"e{len(edges)}", "source": f"ev:{code_map[f.evidence_id]}", "target": aid, "style": "verified", "label": "payee shown on receipt", "sources": [_src(code_map, f)]})
    for al, fs in aliases.items():
        lid = f"alias:{al}"
        node(lid, "alias", al)
        for f in fs:
            edges.append({"id": f"e{len(edges)}", "source": f"ev:{code_map[f.evidence_id]}", "target": lid, "style": "verified", "label": f"named in {loc_label(f.loc_type, f.loc_index)}", "sources": [_src(code_map, f)]})
        for acc, afs in accounts.items():
            if acc.split("*")[0].lower()[:4] and al.lower().startswith(acc.split("*")[0].lower()[:4]):
                edges.append({"id": f"e{len(edges)}", "source": lid, "target": f"acct:{acc}", "style": "possible", "label": "similar identifier · hypothesis", "reason": "The requested payee and the masked receipt payee share a prefix. This does not establish they are the same account or who controls it.", "sources": [_src(code_map, fs[0]), _src(code_map, afs[0])]})
    return {"nodes": list(nodes.values()), "edges": edges}
