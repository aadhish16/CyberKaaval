"""Citizen intake, clarification round-trip, review workflow, PDF export and worker recovery."""
from __future__ import annotations

import io

from conftest import FIX, SAMPLE_FILES, login, make_case
from pypdf import PdfReader
from sqlalchemy import select

from app.models import Evidence, Job, ReportVersion
from app.services.jobs import recover_interrupted, run_pending


def test_citizen_intake_to_tracking(client):
    h = login(client, "citizen")
    d = client.post("/api/drafts", headers=h).json()
    m = client.post(f"/api/drafts/{d['id']}/chat", headers=h, json={"message": "Enaku WhatsApp la investment offer vandhuchu. Naan 75000 anupinen."}).json()
    upd = m["payload"]["proposed_updates"]
    assert upd["category"] == "investment_fraud" and upd["platform"] == "WhatsApp" and upd["amount"] == "75000"
    assert "incident_date" not in upd  # never invented
    assert "எப்போது" in m["content"] or "when" in m["content"].lower()  # Arun prefers Tamil
    # the model output did not change the draft by itself
    assert client.get(f"/api/drafts/{d['id']}", headers=h).json()["fields"].get("category") is None
    # user applies, edits one value
    client.patch(f"/api/drafts/{d['id']}", headers=h, json={**{k: v for k, v in upd.items() if k != "currency"}, "amount": "74000"})
    png = (FIX / "CK-DEMO-001/E04_receipt_DEMO-T03.png").read_bytes()
    up = client.post(f"/api/drafts/{d['id']}/files", headers=h, files=[("files", ("receipt.png", png, "image/png"))]).json()
    assert up["results"][0]["ok"]
    assert client.post(f"/api/drafts/{d['id']}/submit", headers=h, json={"confirm_synthetic": False}).status_code == 422
    s1 = client.post(f"/api/drafts/{d['id']}/submit", headers=h, json={"confirm_synthetic": True}).json()
    s2 = client.post(f"/api/drafts/{d['id']}/submit", headers=h, json={"confirm_synthetic": True}).json()
    assert s1["case_ref"] == s2["case_ref"] and s2["duplicate"] is True
    assert client.delete(f"/api/drafts/{d['id']}", headers=h).status_code == 409  # submitted drafts stay
    run_pending()
    mine = client.get(f"/api/my/cases/{s1['case_ref']}", headers=h).json()
    assert mine["reported_amount"] == "₹74,000" and mine["status_history"][0]["status"] == "submitted"
    # routed to the seeded investigator server-side
    hi = login(client, "investigator")
    assert client.get(f"/api/cases/{s1['case_ref']}", headers=hi).status_code == 200


def test_draft_keeps_original_text_language_and_files(client):
    """Everything on the complaint form survives leaving the page: text, language and attached files."""
    h = login(client, "citizen")
    d = client.post("/api/drafts", headers=h).json()
    words = "Oru Telegram group la join panna sonnanga. ₹2,000 anupinen."
    r = client.patch(f"/api/drafts/{d['id']}", headers=h, json={"original_text": words, "writing_language": "Tanglish", "description": "Paid a fee."})
    assert r.status_code == 200
    up = client.post(f"/api/drafts/{d['id']}/files", headers=h, files=[("files", ("note.txt", b"fictional receipt DEMO-77", "text/plain"))])
    assert up.json()["results"][0]["ok"] is True
    again = client.get(f"/api/drafts/{d['id']}", headers=h).json()
    assert again["fields"]["original_text"] == words and again["fields"]["writing_language"] == "Tanglish"
    assert [a["filename"] for a in again["attachments"]] == ["note.txt"]
    assert client.patch(f"/api/drafts/{d['id']}", headers=h, json={"original_text": "x" * 5001}).status_code == 422
    client.delete(f"/api/drafts/{d['id']}", headers=h)


def test_citizen_deletes_draft_with_chat_and_files(client, db):
    from app.models import ChatThread, ComplaintDraft

    h = login(client, "citizen")
    d = client.post("/api/drafts", headers=h).json()
    client.post(f"/api/drafts/{d['id']}/chat", headers=h, json={"message": "Naan 5000 anupinen"})
    png = (FIX / "CK-DEMO-001/E05_receipt_DEMO-T04.png").read_bytes()
    assert client.post(f"/api/drafts/{d['id']}/files", headers=h, files=[("files", ("r.png", png, "image/png"))]).json()["results"][0]["ok"]
    stored = [a["path"] for a in db.get(ComplaintDraft, d["id"]).data["attachments"]]
    db.expire_all()
    from pathlib import Path

    assert stored and all(Path(p).exists() for p in stored)

    assert client.delete(f"/api/drafts/{d['id']}", headers=h).json() == {"ok": True}
    assert client.get(f"/api/drafts/{d['id']}", headers=h).status_code == 404
    assert d["id"] not in [x["id"] for x in client.get("/api/drafts", headers=h).json()]
    assert db.scalar(select(ChatThread).where(ChatThread.draft_id == d["id"])) is None
    assert not any(Path(p).exists() for p in stored)
    # staff cannot reach citizen drafts at all
    assert client.delete(f"/api/drafts/{d['id']}", headers=login(client, "investigator")).status_code in (403, 404)


def test_sensitive_info_warning(client):
    h = login(client, "citizen")
    d = client.post("/api/drafts", headers=h).json()
    m = client.post(f"/api/drafts/{d['id']}/chat", headers=h, json={"message": "my OTP is 123456"}).json()
    assert "never share" in m["content"].lower()


def test_clarification_round_trip_and_private_notes(client):
    hi = login(client, "investigator")
    client.post("/api/cases/CK-DEMO-001/notes", headers=hi, json={"text": "PRIVATE-NOTE-XYZ"})
    q = client.post("/api/cases/CK-DEMO-001/clarifications", headers=hi, json={"question": "Which transfers are included in ₹75,000?"}).json()
    hc = login(client, "citizen")
    mine = client.get("/api/my/cases/CK-DEMO-001", headers=hc).json()
    assert mine["status"] == "awaiting_citizen"
    assert "PRIVATE-NOTE-XYZ" not in str(mine)
    r = client.post(f"/api/my/cases/CK-DEMO-001/clarifications/{q['id']}/answer", headers=hc, json={"answer": "Only the two transfers on 14 December."})
    assert r.status_code == 200
    cl = client.get("/api/cases/CK-DEMO-001/clarifications", headers=hi).json()
    assert cl[-1]["answer"].startswith("Only the two")


def test_review_workflow_and_pdf(client, db):
    ref = make_case(SAMPLE_FILES)
    hi, hr = login(client, "investigator"), login(client, "reviewer")
    th = client.post(f"/api/cases/{ref}/threads", headers=hi, json={}).json()
    msg = client.post(f"/api/threads/{th['id']}/ask", headers=hi, json={"question": "Why is ₹75,000 reported but ₹74,000 shown as net outflow?"}).json()
    assert client.post(f"/api/messages/{msg['id']}/pin", headers=hi, json={"pinned": True}).status_code == 200
    rv = client.post(f"/api/cases/{ref}/reports", headers=hi).json()
    assert rv["status"] == "draft" and rv["content"]["findings"]
    assert rv["content"]["amounts"]["net_outflow"] == "₹74,000"

    def go(h, to, comment=""):
        return client.post(f"/api/reports/{rv['id']}/transition", headers=h, json={"to": to, "comment": comment})

    assert go(hr, "submitted").status_code == 403  # wrong role
    assert go(hi, "approved").status_code == 409  # invalid jump
    assert go(hi, "submitted").status_code == 200
    assert go(hr, "in_review").status_code == 200
    assert go(hr, "returned").status_code == 422  # needs comment
    assert go(hr, "returned", "Confirm which transfers are included.").status_code == 200
    rv2 = client.post(f"/api/cases/{ref}/reports", headers=hi).json()
    assert rv2["version"] == 2
    rid = rv2["id"]
    for h, to in ((hi, "submitted"), (hr, "in_review"), (hr, "pending_approval"), (hr, "in_review"), (hr, "pending_approval")):
        r = client.post(f"/api/reports/{rid}/transition", headers=h, json={"to": to})
        assert r.status_code == 200, (to, r.text)
    # self-approval is blocked even for a reviewer
    rec = db.get(ReportVersion, rid)
    original_author = rec.author_id
    from app.models import User

    rec.author_id = db.scalar(select(User.id).where(User.role == "reviewer", User.email.like("ravi%")))
    db.commit()
    assert client.post(f"/api/reports/{rid}/transition", headers=hr, json={"to": "approved"}).json()["error"]["code"] == "self_approval"
    rec.author_id = original_author
    db.commit()
    assert client.post(f"/api/reports/{rid}/transition", headers=hr, json={"to": "approved"}).status_code == 200
    # approved versions are immutable: a new draft is a new version
    rv3 = client.post(f"/api/cases/{ref}/reports", headers=hi, json={"text": "Investigator note: confirm which transfers the ₹75,000 includes."}).json()
    assert rv3["version"] == 3 and rv3["content"]["investigator_text"].startswith("Investigator note")
    assert "Investigator note" in client.get(f"/api/reports/{rv3['id']}/preview", headers=hi).text
    diff = client.get(f"/api/reports/{rid}/diff", headers=hr).json()
    assert diff["previous_version"] == 1
    # PDF
    client.post(f"/api/reports/{rid}/render", headers=hr)
    run_pending()
    pdf = client.get(f"/api/reports/{rid}/pdf", headers=hr)
    assert pdf.status_code == 200, pdf.text
    reader = PdfReader(io.BytesIO(pdf.content))
    assert len(reader.pages) >= 2
    for page in reader.pages:
        assert "DRAFT" in (page.extract_text() or "")
    text = " ".join(p.extract_text() or "" for p in reader.pages)
    assert "74,000" in text and "DEMO-T03" in text
    # A signed link lets the browser save the PDF itself; it needs no sign-in header, but it is
    # tied to one user and report, checked again on use, and expires.
    assert "_DRAFT" not in pdf.headers["content-disposition"]  # this version is approved
    url = client.post(f"/api/reports/{rid}/pdf-link", headers=hr).json()["url"]
    got = client.get(url)
    assert got.status_code == 200 and got.content == pdf.content
    assert got.headers["content-disposition"].startswith("attachment")
    assert client.get(url[:-1] + ("A" if url[-1] != "A" else "B")).status_code == 403
    from app.routers.reports import _sign

    rid_s, uid_s, _, _ = url.rsplit("/", 1)[1].split(".")
    expired = f"{rid_s}.{uid_s}.1000"
    assert client.get(f"/api/reports/pdf/{expired}.{_sign(expired)}").status_code == 403
    assert client.get("/api/reports/pdf/not-a-token").status_code == 403


def test_worker_restart_resumes(client, db):
    ref = make_case(["CK-DEMO-001/E03_statement.csv"])
    ev = db.scalar(select(Evidence).order_by(Evidence.id.desc()).limit(1))
    job = Job(case_id=ev.case_id, kind="analyze_evidence", target_id=ev.id, status="running", attempts=1)
    ev.state = "processing"
    db.add(job)
    db.commit()
    assert recover_interrupted(db) >= 1
    db.refresh(job)
    assert job.status == "queued"
    run_pending()
    db.refresh(job)
    db.refresh(ev)
    assert job.status == "done" and ev.state == "done"
    h = login(client, "investigator")
    assert client.get(f"/api/cases/{ref}", headers=h).json()["totals"]["movement_count"] == 4  # idempotent, no duplicates


def test_timestamps_carry_utc_offset(client):
    """Browsers read a bare ISO timestamp as local time; every API time must say it is UTC."""
    h = login(client, "citizen")
    d = client.post("/api/drafts", headers=h).json()
    assert d["updated_at"].endswith("+00:00")
    again = client.get(f"/api/drafts/{d['id']}", headers=h).json()  # read back from SQLite
    assert again["updated_at"].endswith("+00:00")
    client.delete(f"/api/drafts/{d['id']}", headers=h)


def test_citizen_edits_case_with_history(client):
    """A complainant can correct their complaint until the report is being written; old values are kept."""
    h = login(client, "citizen")
    d = client.post("/api/drafts", headers=h).json()
    client.patch(f"/api/drafts/{d['id']}", headers=h, json={"category": "job_scam", "description": "Paid a fee.", "amount": "2000", "platform": "Telegram"})
    ref = client.post(f"/api/drafts/{d['id']}/submit", headers=h, json={"confirm_synthetic": True}).json()["case_ref"]

    r = client.patch(f"/api/my/cases/{ref}", headers=h, json={"amount": "2500", "description": "Paid a fee twice.", "reason": "Found a second receipt"})
    assert r.status_code == 200, r.text
    b = r.json()
    assert b["editable"] is True and b["reported_amount_paise"] == 250_000 and b["description"] == "Paid a fee twice."
    ch = b["revisions"][-1]["changes"]
    assert ch["amount"] == {"from": "₹2,000", "to": "₹2,500"} and ch["description"]["from"] == "Paid a fee."
    assert "platform" not in ch and b["revisions"][-1]["reason"] == "Found a second receipt"
    # no-op edit adds no revision
    assert len(client.patch(f"/api/my/cases/{ref}", headers=h, json={"platform": "Telegram"}).json()["revisions"]) == 1
    assert client.patch(f"/api/my/cases/{ref}", headers=h, json={"amount": "abc"}).status_code == 422
    assert client.patch(f"/api/my/cases/{ref}", headers=h, json={"category": "nope"}).status_code == 422

    # investigator sees the change and its old values
    hi = login(client, "investigator")
    revs = client.get(f"/api/cases/{ref}/revisions", headers=hi).json()
    assert revs[-1]["changes"]["amount"]["from"] == "₹2,000"
    assert client.get(f"/api/cases/{ref}", headers=hi).json()["case"]["reported_amount_paise"] == 250_000

    # another citizen cannot edit it; staff cannot use the citizen route
    assert client.patch(f"/api/my/cases/{ref}", headers=hi, json={"amount": "1"}).status_code == 403

    # once the report is being written, editing and adding files lock
    client.post(f"/api/cases/{ref}/status", headers=hi, json={"status": "under_review"})
    client.post(f"/api/cases/{ref}/status", headers=hi, json={"status": "report_in_progress"})
    hc = login(client, "citizen")
    locked = client.patch(f"/api/my/cases/{ref}", headers=hc, json={"amount": "9"})
    assert locked.status_code == 409 and locked.json()["error"]["code"] == "edit_locked"
    up = client.post(f"/api/my/cases/{ref}/files", headers=hc, data={"confirm_synthetic": "true"}, files=[("files", ("n.txt", b"fictional", "text/plain"))])
    assert up.status_code == 409
    assert client.get(f"/api/my/cases/{ref}", headers=hc).json()["editable"] is False


def test_citizen_adds_file_after_submission(client):
    h = login(client, "citizen")
    d = client.post("/api/drafts", headers=h).json()
    client.patch(f"/api/drafts/{d['id']}", headers=h, json={"category": "other", "description": "Fictional test."})
    ref = client.post(f"/api/drafts/{d['id']}/submit", headers=h, json={"confirm_synthetic": True}).json()["case_ref"]
    up = client.post(f"/api/my/cases/{ref}/files", headers=h, data={"confirm_synthetic": "true"}, files=[("files", ("later.txt", b"fictional later note DEMO-9", "text/plain"))]).json()
    assert up["results"][0]["ok"] and [f["filename"] for f in up["case"]["files"]] == ["later.txt"]
    assert any("added 1 file" in x["note"] for x in up["case"]["status_history"])


def test_empty_file_refused_in_draft(client):
    """An empty file must be refused at upload, not accepted and then block submission."""
    h = login(client, "citizen")
    d = client.post("/api/drafts", headers=h).json()
    r = client.post(f"/api/drafts/{d['id']}/files", headers=h, files=[("files", ("empty.txt", b"", "text/plain"))]).json()
    assert r["results"][0]["ok"] is False and r["results"][0]["error"]["code"] == "empty_file"
    assert r["draft"]["attachments"] == []
    client.delete(f"/api/drafts/{d['id']}", headers=h)
