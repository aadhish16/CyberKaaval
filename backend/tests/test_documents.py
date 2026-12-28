from __future__ import annotations

import email
import io
from email.policy import default

import pytest
from conftest import READONLY, SAMPLE_FILES, login, login_email, make_case
from docx import Document
from sqlalchemy import select

from app.models import Case, DocDraft
from app.routers.reports import _sign
from app.services.templates import BUILTIN, fill, unknown_placeholders


def _text(data: bytes) -> str:
    d = Document(io.BytesIO(data))
    cells = [c.text for t in d.tables for r in t.rows for c in r.cells]
    return "\n".join([p.text for p in d.paragraphs] + cells)


def _new(client, h, ref, template):
    r = client.post(f"/api/cases/{ref}/documents", headers=h, json={"template_id": template})
    assert r.status_code == 200, r.text
    return r.json()


def test_builtin_templates_use_known_placeholders():
    for t in BUILTIN:
        assert not unknown_placeholders(t["recipient"], t["subject"], t["body"]), t["id"]
    assert fill("{{case_ref}} {{ complainant }} {{city}}", {"case_ref": "A {{city}}", "complainant": "B"}) == "A {{city}} B {{city}}"


@pytest.mark.parametrize("template", [t["id"] for t in BUILTIN])
def test_every_builtin_template_fills_and_downloads(client, template):
    hi = login(client, "investigator")
    x = _new(client, hi, "CK-DEMO-001", template)
    assert "{{" not in x["recipient"] + x["subject"] + x["body"] and "CK-DEMO-001" in x["subject"]
    r = client.get(f"/api/documents/{x['id']}/file", headers=hi)
    assert r.status_code == 200 and "_DRAFT." in r.headers["content-disposition"]


def test_bank_letter_has_real_figures_and_marks_gaps(client):
    hi = login(client, "investigator")
    x = _new(client, hi, "CK-DEMO-001", "bank_request")
    assert "₹75,000" in x["body"] and "DEMO-T03 · debit · ₹50,000" in x["body"] and "Meena S" in x["body"]
    assert x["unfilled"] == ["[Bank name and branch]"]
    x = client.patch(f"/api/documents/{x['id']}", headers=hi, json={"recipient": "The Nodal Officer\nDemo Bank", "body": x["body"] + "\nControl \x01 char and தமிழ்"}).json()
    assert x["unfilled"] == []
    data = client.get(f"/api/documents/{x['id']}/file", headers=hi).content
    text = _text(data)
    assert "Demo Bank" in text and "DEMO-T03" in text and "தமிழ்" in text
    assert "SYNTHETIC DATA" in Document(io.BytesIO(data)).sections[0].header.paragraphs[0].text


def test_missing_figures_stay_as_placeholders(client):
    ref = make_case([])
    x = _new(client, login(client, "investigator"), ref, "email_clarify")
    assert "{{net_outflow}}" in x["unfilled"] and "{{transactions}}" in x["unfilled"]


def test_email_draft_is_unsent_and_headers_cannot_be_injected(client):
    hi = login(client, "investigator")
    x = _new(client, hi, "CK-DEMO-001", "email_clarify")
    client.patch(f"/api/documents/{x['id']}", headers=hi, json={"recipient": "arun@example.com\nBcc: evil@example.com x", "subject": "Hello\r\nBcc: evil@example.com"})
    m = email.message_from_bytes(client.get(f"/api/documents/{x['id']}/file", headers=hi).content, policy=default)
    assert m["Bcc"] is None and m["X-Unsent"] == "1"
    assert "Hello Bcc: evil@example.com" in m["Subject"] and "₹74,000" in m.get_content()


def test_own_templates_are_reusable_private_and_checked(client):
    hi, hr = login(client, "investigator"), login(client, "reviewer")
    body = {"kind": "letter", "name": "Short note", "subject": "Re {{case_ref}}", "body": "Loss {{reported_amount}}."}
    assert client.post("/api/doc-templates", headers=hi, json={**body, "body": "{{secret}}"}).json()["error"]["code"] == "unknown_placeholder"
    t = client.post("/api/doc-templates", headers=hi, json=body).json()
    assert _new(client, hi, "CK-DEMO-001", t["id"])["body"] == "Loss ₹75,000."
    assert _new(client, hi, "CK-DEMO-003", t["id"])["body"] == "Loss ₹12,000."
    assert t["id"] not in [x["id"] for x in client.get("/api/doc-templates", headers=hr).json()["templates"]]
    assert client.patch(f"/api/doc-templates/{t['id']}", headers=hr, json=body).status_code == 404
    assert client.post("/api/cases/CK-DEMO-001/documents", headers=hr, json={"template_id": t["id"]}).status_code == 404
    assert client.patch(f"/api/doc-templates/{t['id']}", headers=hi, json={**body, "body": "New"}).json()["body"] == "New"
    assert client.delete(f"/api/doc-templates/{t['id']}", headers=hi).status_code == 200
    assert client.post("/api/cases/CK-DEMO-001/documents", headers=hi, json={"template_id": "nope"}).status_code == 404


def test_access_to_drafts(client, db):
    ref = make_case([])
    hi, hr, hc = (login(client, a) for a in ("investigator", "reviewer", "citizen"))
    x = _new(client, hi, ref, "complainant_status")
    url = f"/api/documents/{x['id']}"
    assert client.get(url + "/file", headers=hr).status_code == 200  # the assigned reviewer may read it
    assert client.patch(url, headers=hr, json={"body": "changed"}).status_code == 403
    assert client.delete(url, headers=hr).status_code == 403
    assert client.get(url + "/file", headers=hc).status_code == 403
    assert client.get(f"/api/cases/{ref}/documents", headers=hc).status_code == 403
    ro = login_email(client, READONLY)
    assert client.get(url + "/file", headers=ro).status_code == 404
    assert client.post("/api/cases/CK-DEMO-001/documents", headers=ro, json={"template_id": "bank_request"}).status_code == 403
    link = client.post(url + "/link", headers=hi).json()["url"]
    assert client.get(link).status_code == 200
    # access is checked again when the link is used
    case = db.scalar(select(Case).where(Case.case_ref == ref))
    owner, case.investigator_id = case.investigator_id, None
    db.commit()
    assert client.get(link).status_code == 404
    case.investigator_id = owner
    db.commit()
    assert client.delete(url, headers=hi).status_code == 200
    assert db.get(DocDraft, x["id"]) is None


def test_report_docx_and_signed_link(client):
    ref = make_case(SAMPLE_FILES)
    hi = login(client, "investigator")
    rv = client.post(f"/api/cases/{ref}/reports", headers=hi, json={"text": "Line one\nLine two"}).json()
    direct = client.get(f"/api/reports/{rv['id']}/docx", headers=hi)
    assert direct.status_code == 200 and "_DRAFT.docx" in direct.headers["content-disposition"]
    text = _text(direct.content)
    for part in ("₹75,000", "₹74,000", "₹1,000", "DEMO-T03", "Line two", "E03 row 4", rv["content"]["narrative"]["ta"]):
        assert part in text, part
    url = client.post(f"/api/reports/{rv['id']}/docx-link", headers=hi).json()["url"]
    assert client.get(url).status_code == 200
    assert client.get(url[:-1] + ("A" if url[-1] != "A" else "B")).status_code == 403
    # a link for one kind of file cannot be reused for the other, and it expires
    assert client.get(url.replace("report.", "document.")).status_code == 403
    uid = url.split(".")[2]
    old = f"report.{rv['id']}.{uid}.1000"
    assert client.get(f"/api/downloads/{old}.{_sign(old)}").status_code == 403
    assert client.get("/api/downloads/nonsense").status_code == 403
    assert client.post(f"/api/reports/{rv['id']}/docx-link", headers=login(client, "citizen")).status_code == 403
