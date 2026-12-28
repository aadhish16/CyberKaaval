from __future__ import annotations

import pytest
from conftest import OTHER_INV, login, login_email, make_case
from sqlalchemy import select

from app.models import Case, ExtractedField, User
from app.services.crosscase import _snippet, identifiers


@pytest.mark.parametrize(("text", "expected"), [
    ("Call +91 90000 00123 now", {("phone", "+91 90000 00123")}),
    ("call 9000000123 or 09000000123", {("phone", "+91 90000 00123")}),
    ("mail Help.Desk@Example.com.", {("email", "help.desk@example.com")}),
    ("pay growth.demo@fictional.", {("upi", "growth.demo@fictional")}),
    ("To grow****@fictional", set()),  # masked: not an exact identifier
    ("UTR: 412345678901", {("reference", "412345678901")}),
    ("Reference demo-t03 done", {("reference", "DEMO-T03")}),
    ("transaction 50000 on reference 2026-12-14", set()),
    ("paid ₹75,000 on 14 December", set()),
    ("a/c no 123456789012", {("account", "123456789012")}),
    ("see https://www.gold-growth.example/join and wa.me", {("website", "gold-growth.example")}),
    ("order 123456789012345", set()),
])
def test_identifiers(text, expected):
    assert {key for key, _ in identifiers(text)} == expected


def _get(client, h, ref):
    r = client.get(f"/api/cases/{ref}/cross-case", headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def _find(res, kind, value):
    return next((m for m in res["matches"] if m["type"] == kind and m["value"] == value), None)


def _sources(match, ref):
    return {f"{s['evidence_id']} {s['location']}" for c in match["cases"] if c["ref"] == ref for s in c["sources"]}


def test_seeded_cases_share_reference_and_upi_with_citations_to_both(client):
    res = _get(client, login(client, "investigator"), "CK-DEMO-001")
    ref = _find(res, "reference", "DEMO-T03")
    assert _sources(ref, "CK-DEMO-001") == {"E03 row 4", "E04 image 1"}
    assert _sources(ref, "CK-DEMO-003") == {"E01 message 3"}
    assert ref["cases"][0]["ref"] == "CK-DEMO-001"  # the open case comes first
    upi = _find(res, "upi", "growth.demo@fictional")
    assert _sources(upi, "CK-DEMO-003") == {"E01 message 4"} and not upi["same_complainant"]
    assert "not proof" in res["notice"]
    # an identifier that only one case holds is not a match
    assert not _find(res, "phone", "+91 90000 00123")


def test_only_authorised_cases_are_compared(client, db):
    """Another officer's case with the same phone must not appear, be counted, or be hinted at."""
    ref = make_case([])
    phone = "+91 98765 11111"
    mine, inv = db.scalar(select(Case).where(Case.case_ref == ref)), db.scalar(select(User).where(User.email == OTHER_INV))
    mine.narrative = "They rang from 9876511111."
    other = Case(case_ref=f"{ref}-X", title="hidden", category="other", narrative="Caller was 98765 11111", investigator_id=inv.id)
    db.add(other)
    db.commit()
    hi = login(client, "investigator")
    assert not _find(_get(client, hi, ref), "phone", phone)
    allm = client.get("/api/cross-case", headers=hi).json()
    assert f"{ref}-X" not in str(allm) and phone not in str(allm)
    assert allm["cases_checked"] == client.get("/api/cases", headers=hi).json()["total_accessible"]
    assert client.get(f"/api/cases/{ref}-X/cross-case", headers=hi).status_code == 404
    assert client.get("/api/cross-case", headers=login(client, "citizen")).status_code == 403
    assert client.get("/api/cross-case").status_code == 401
    # once it is assigned to the same investigator, the match appears
    other.investigator_id = mine.investigator_id
    db.commit()
    m = _find(_get(client, hi, ref), "phone", phone)
    assert [c["ref"] for c in m["cases"]] == [ref, f"{ref}-X"]
    assert not _find(client.get("/api/cross-case", headers=login_email(client, OTHER_INV)).json(), "phone", phone)


def test_rejected_and_corrected_values_do_not_match(client, db):
    a, b = make_case(["CK-DEMO-001/E04_receipt_DEMO-T03.png"]), make_case(["CK-DEMO-001/E03_statement.csv"])
    hi = login(client, "investigator")
    before = _find(_get(client, hi, a), "reference", "DEMO-T03")
    assert _sources(before, b) == {"E01 row 4"}
    assert before["cases"][0]["ref"] == a
    case_a, case_b = (db.scalar(select(Case.id).where(Case.case_ref == r)) for r in (a, b))
    f = db.scalar(select(ExtractedField).where(ExtractedField.case_id == case_a))
    assert client.post(f"/api/cases/{a}/fields/{f.id}/review", headers=hi, json={"action": "reject", "reason": "unreadable"}).status_code == 200
    assert not _find(_get(client, hi, a), "reference", "DEMO-T03")
    g = db.scalar(select(ExtractedField).where(ExtractedField.case_id == case_b, ExtractedField.loc_index == 4))
    r = client.post(f"/api/cases/{b}/fields/{g.id}/review", headers=hi, json={"action": "correct", "reason": "misread", "corrected": {"date": "2026-12-14", "reference": "DEMO-Z99", "amount": "50000.00", "direction": "debit"}})
    assert r.status_code == 200, r.text
    assert not _find(_get(client, hi, b), "reference", "DEMO-T03")


def test_same_file_and_same_complainant(client):
    a, b = make_case(["CK-DEMO-001/E03_statement.csv"]), make_case(["CK-DEMO-001/E03_statement.csv"])
    m = next(m for m in _get(client, login(client, "investigator"), a)["matches"] if m["type"] == "file")
    assert {a, b} <= {c["ref"] for c in m["cases"]}
    assert m["same_complainant"]  # all of these belong to the demo citizen


def test_quote_shows_the_identifier_even_late_in_a_long_text():
    text = "Paid at a shop. " * 40 + "Reference No. DEMO-T02 sample" + " end" * 80
    (key, at), = identifiers(text)
    assert key == ("reference", "DEMO-T02") and "DEMO-T02" in _snippet(text, at) and len(_snippet(text, at)) <= 242
    assert _snippet("short text", 6) == "short text"
