"""Processing, reconciliation and recalculation through the real workflow (no hardcoded answers)."""
from __future__ import annotations

from conftest import FIX, SAMPLE_FILES, login, make_case

from app.services.jobs import run_pending
from app.services.money import format_inr, to_paise


def test_money_helpers():
    assert to_paise("75,000.00") == 7_500_000
    assert to_paise("₹5,000") == 500_000
    assert format_inr(7_400_000) == "₹74,000"
    assert format_inr(1_234_567_800) == "₹1,23,45,678"


def test_sample_case_totals(client):
    h = login(client, "investigator")
    r = client.get("/api/cases/CK-DEMO-001", headers=h)
    assert r.status_code == 200
    t = r.json()["totals"]
    assert t["movement_count"] == 4
    assert t["out_paise"] == 8_000_000
    assert t["in_paise"] == 600_000
    assert t["net_outflow_paise"] == 7_400_000
    assert t["reported_paise"] == 7_500_000
    assert t["difference_paise"] == 100_000
    assert t["receipts_matched_to_statement"] == 2  # E04 and E05 support rows, not counted twice
    assert t["unconfirmed_requests_paise"] == 1_500_000  # the withdrawal fee is a request only
    missing = " ".join(r.json()["missing_information"])
    assert "who controls the receiving account" in missing


def test_source_links_resolve(client):
    h = login(client, "investigator")
    tx = client.get("/api/cases/CK-DEMO-001/transactions", headers=h).json()
    t03 = next(t for t in tx["transactions"] if t["reference"] == "DEMO-T03")
    assert t03["statement_source"]["evidence_id"] == "E03" and t03["statement_source"]["location"] == "row 4"
    assert [x["evidence_id"] for x in t03["receipts"]] == ["E04"]
    ex = client.get("/api/cases/CK-DEMO-001/evidence/E03/excerpts", headers=h).json()["excerpts"]
    assert any(x["loc_index"] == 4 and "DEMO-T03" in x["text"] for x in ex)
    f = client.get("/api/cases/CK-DEMO-001/evidence/E04/file", headers=h)
    assert f.status_code == 200 and f.headers["content-type"] == "image/png"


def test_upload_same_receipt_twice_changes_nothing(client):
    ref = make_case(SAMPLE_FILES)
    h = login(client, "investigator")
    before = client.get(f"/api/cases/{ref}", headers=h).json()["totals"]
    data = (FIX / "CK-DEMO-001/E04_receipt_DEMO-T03.png").read_bytes()
    r = client.post(f"/api/cases/{ref}/evidence", headers=h, files=[("files", ("copy.png", data, "image/png"))], data={"confirm_synthetic": "true"})
    assert r.json()["results"][0]["duplicate"] is True
    run_pending()
    after = client.get(f"/api/cases/{ref}", headers=h).json()["totals"]
    assert after["net_outflow_paise"] == before["net_outflow_paise"] == 7_400_000
    assert after["movement_count"] == 4


def test_missing_statement_means_net_unknown(client):
    ref = make_case(["CK-DEMO-001/E04_receipt_DEMO-T03.png", "CK-DEMO-001/E05_receipt_DEMO-T04.png"])
    h = login(client, "investigator")
    t = client.get(f"/api/cases/{ref}", headers=h).json()
    assert t["totals"]["documented_out_paise"] == 7_500_000
    assert t["totals"]["net_outflow_paise"] is None
    assert any("net outflow is unknown" in m for m in t["missing_information"])


def test_blurred_receipt_goes_to_manual_review(client):
    ref = make_case(["CK-DEMO-001/E03_statement.csv", "test_variants/blurred_receipt.png"])
    h = login(client, "investigator")
    evs = client.get(f"/api/cases/{ref}/evidence", headers=h).json()
    blurred = next(e for e in evs if e["kind"] == "image")
    assert blurred["state"] == "needs_review"
    assert blurred["fields"] == []
    # manual entry with a reason completes it and feeds reconciliation
    r = client.post(f"/api/cases/{ref}/evidence/{blurred['id']}/fields", headers=h, json={"field_type": "payment_receipt", "loc_type": "image", "loc_index": 1, "amount": "50000", "reference": "DEMO-T03", "date": "2026-12-14", "direction": "debit", "reason": "Transcribed from the original by investigator"})
    assert r.status_code == 200, r.text
    tx = client.get(f"/api/cases/{ref}/transactions", headers=h).json()
    t03 = next(t for t in tx["transactions"] if t["reference"] == "DEMO-T03")
    assert t03["receipts"][0]["match_type"] == "confirmed"


def test_conflicting_reference_blocks_auto_match(client):
    ref = make_case(["CK-DEMO-001/E03_statement.csv", "test_variants/conflict_receipt_DEMO-T03.png"])
    h = login(client, "investigator")
    tx = client.get(f"/api/cases/{ref}/transactions", headers=h).json()
    assert len(tx["conflicts"]) == 1
    assert tx["conflicts"][0]["receipts"][0]["match_type"] == "conflict"
    assert tx["totals"]["net_outflow_paise"] == 7_400_000  # the conflicting receipt is not added


def test_correction_recalculates_downstream(client):
    ref = make_case(SAMPLE_FILES)
    h = login(client, "investigator")
    evs = client.get(f"/api/cases/{ref}/evidence", headers=h).json()
    stmt = next(e for e in evs if e["id"] == "E03")
    row5 = next(f for f in stmt["fields"] if f["loc_index"] == 5)
    v0 = client.get(f"/api/cases/{ref}", headers=h).json()["totals"]["data_version"]
    r = client.post(f"/api/cases/{ref}/fields/{row5['id']}/review", headers=h, json={"action": "correct", "reason": "Test: changed amount", "corrected": {"amount": "20000"}})
    assert r.status_code == 200, r.text
    ov = client.get(f"/api/cases/{ref}", headers=h).json()
    assert ov["totals"]["out_paise"] == 7_500_000
    assert ov["totals"]["net_outflow_paise"] == 6_900_000
    assert ov["totals"]["data_version"] > v0
    assert ov["case"]["summary_stale"] is True
    # E05 (₹25,000) no longer agrees with the corrected row -> conflict, not silently merged
    tx = client.get(f"/api/cases/{ref}/transactions", headers=h).json()
    assert any(x["match_type"] == "conflict" for t in tx["transactions"] for x in t["receipts"])
    # the assistant answer follows the new numbers
    th = client.post(f"/api/cases/{ref}/threads", headers=h, json={}).json()
    a = client.post(f"/api/threads/{th['id']}/ask", headers=h, json={"question": "Why is ₹75,000 reported but ₹74,000 shown as net outflow?"}).json()
    assert "₹69,000" in a["content"]


def test_reject_requires_reason(client):
    ref = make_case(["CK-DEMO-001/E03_statement.csv"])
    h = login(client, "investigator")
    f = client.get(f"/api/cases/{ref}/evidence", headers=h).json()[0]["fields"][0]
    r = client.post(f"/api/cases/{ref}/fields/{f['id']}/review", headers=h, json={"action": "reject", "reason": ""})
    assert r.status_code == 422


def test_timeline_and_graph(client):
    h = login(client, "investigator")
    tl = client.get("/api/cases/CK-DEMO-001/timeline", headers=h).json()
    dates = [e["date"] for e in tl["dated"]]
    assert dates == sorted(dates)
    assert any(e["event_type"] == "reported" for e in tl["uncertain"])
    fee = next(e for e in tl["dated"] if e["date"] == "2026-12-16")
    assert "unconfirmed" in fee["title"]
    g = client.get("/api/cases/CK-DEMO-001/graph", headers=h).json()
    styles = {e["style"] for e in g["edges"]}
    assert styles == {"verified", "possible"}
    assert all(e["sources"] for e in g["edges"])
