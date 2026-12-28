"""Word (.docx) output for reports and letters, and .eml output for email drafts."""
from __future__ import annotations

import io
import re
from email.message import EmailMessage
from email.policy import SMTP
from typing import Any

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

from ..models import DocDraft, ReportVersion

MARK = "DRAFT · SYNTHETIC DATA"
INK, RED = RGBColor(0x0B, 0x1F, 0x3A), RGBColor(0xA3, 0x33, 0x33)
# Characters XML 1.0 forbids; one in an uploaded text file would otherwise stop the export.
_BAD = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def _t(x: Any) -> str:
    return _BAD.sub("", "" if x is None else str(x))


def _fonts(rpr) -> None:
    """Latin text in Calibri, Tamil (a complex script) in Nirmala UI, which ships with Windows."""
    f = rpr.get_or_add_rFonts()
    for k in list(f.attrib):
        del f.attrib[k]
    for slot, name in (("ascii", "Calibri"), ("hAnsi", "Calibri"), ("eastAsia", "Calibri"), ("cs", "Nirmala UI")):
        f.set(qn(f"w:{slot}"), name)


def _page_number(p) -> None:
    for kind, text in (("begin", None), (None, "PAGE"), ("end", None)):
        r = p.add_run()._r
        if kind:
            el = OxmlElement("w:fldChar")
            el.set(qn("w:fldCharType"), kind)
        else:
            el = OxmlElement("w:instrText")
            el.text = text
        r.append(el)


def _new(title: str) -> Any:
    d = Document()
    d.core_properties.title, d.core_properties.author, d.core_properties.comments = _t(title), "CyberKaaval demo", MARK
    s = d.sections[0]
    s.page_width, s.page_height = Cm(21), Cm(29.7)
    s.left_margin = s.right_margin = Cm(2)
    s.top_margin = s.bottom_margin = Cm(2)
    for name, size in (("Normal", 10.5), ("Title", 18), ("Heading 1", 13)):
        st = d.styles[name]
        st.font.size = Pt(size)
        _fonts(st.element.get_or_add_rPr())
        if name != "Normal":
            st.font.color.rgb, st.font.bold = INK, True
    d.styles["Normal"].paragraph_format.space_after = Pt(6)
    head, foot = s.header.paragraphs[0], s.footer.paragraphs[0]
    for p, text in ((head, f"{MARK} · CyberKaaval demo · Not an official document"), (foot, "Page ")):
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        r = p.add_run(text)
        r.font.size, r.font.color.rgb = Pt(8.5), RED
    _page_number(foot)
    return d


def _bytes(d: Any) -> bytes:
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def _table(d: Any, head: list[str], rows: list[list[Any]], widths: list[float], right: int | None = None) -> None:
    t = d.add_table(rows=1, cols=len(head))
    t.style, t.autofit = "Table Grid", False
    repeat = OxmlElement("w:tblHeader")
    t.rows[0]._tr.get_or_add_trPr().append(repeat)  # repeat the heading row on each page
    for n, row in enumerate([head, *rows]):
        cells = t.rows[0].cells if n == 0 else t.add_row().cells
        for i, value in enumerate(row):
            cells[i].width = Cm(widths[i])
            p = cells[i].paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            r = p.add_run(_t(value))
            r.font.size, r.bold = Pt(9), n == 0
            if i == right:
                p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    d.add_paragraph().paragraph_format.space_after = Pt(2)


def _bullets(d: Any, items: list[str], empty: str = "None") -> None:
    for x in items or [empty]:
        d.add_paragraph(_t(x), style="List Bullet")


def report_docx(rv: ReportVersion, status: tuple[str, str]) -> bytes:
    """Same stored content as the PDF for this version, in an editable file."""
    c = rv.content
    k, a = c["case"], c["amounts"]
    d = _new(f"Case report {k['ref']} v{rv.version}")
    d.add_paragraph(_t(f"CyberKaaval · Case report {k['ref']} · v{rv.version}"), style="Title")
    d.add_paragraph(_t(f"Status: {status[0]} / {status[1]} · Generated {c['generated_at']} · Data version {c['data_version']} · Prepared by {c['author']} · Content hash {rv.content_hash[:16]}"))

    def h(text: str) -> None:
        d.add_paragraph(text, style="Heading 1")

    h("Case · வழக்கு")
    _table(d, ["Item", "Detail"], [["Title", k["title"]], ["Category", str(k["category"]).replace("_", " ")], ["Complainant (fictional)", k["complainant"]], ["City", k["city"]], ["Platform", k["platform"]], ["Incident date", k["incident_date"]]], [5, 12])
    h("Complaint narrative (original wording) · புகார் விவரம்")
    d.add_paragraph(_t(c["complaint"]["narrative"]))
    h("Reported vs calculated · கூறப்பட்டது / கணக்கிடப்பட்டது")
    _table(d, ["Figure", "Amount"], [["Reported by complainant", a["reported"]], ["Total out (statement)", a["out"]], ["Total in (statement)", a["in"]], ["Net outflow", a["net_outflow"]], ["Difference", a["difference"]]], [11, 6], right=1)
    d.add_paragraph("Both figures are preserved for reviewer confirmation.")
    h("Calculation")
    _table(d, ["Line", "Amount"], [[x["label"], x["amount"]] for x in c["calculation"]] + [["Net", a["net_outflow"]]], [11, 6], right=1)
    h("Summary · சுருக்கம்")
    d.add_paragraph(_t(c["narrative"]["en"]))
    d.add_paragraph(_t(c["narrative"]["ta"]))
    d.add_paragraph(_t(f"Narrative source: {c['narrative']['source']}"))
    if c.get("investigator_text"):
        h("Investigator's report text · விசாரணை அதிகாரியின் குறிப்பு")
        for line in str(c["investigator_text"]).split("\n"):
            d.add_paragraph(_t(line))
    h("Transactions · பரிவர்த்தனைகள்")
    _table(d, ["Date", "Reference", "Direction", "Amount", "Basis", "Sources"], [[t["date"], t["reference"], t["direction"], t["amount"], t["basis"].replace("_", " "), ", ".join(t["sources"])] for t in c["transactions"]], [2.3, 2.8, 2, 2.4, 2.3, 5.2], right=3)
    h("Chronology · காலவரிசை")
    _table(d, ["Date", "Event", "Sources"], [[e["date"] + ("" if e["certain"] else " (uncertain)"), e["title"], ", ".join(e["sources"])] for e in c["timeline"]], [3, 9.5, 4.5])
    h("Assistant findings added by the investigator")
    _bullets(d, [f"{cl['text']} [{'; '.join(ci['evidence_id'] + ' ' + ci['location'] for ci in cl['citations'])}]" for f in c["findings"] for cl in f["claims"]], "No assistant answers were added.")
    h("Reviewer corrections · திருத்தங்கள்")
    _bullets(d, [f"{x['evidence']} {x['location']}: {x['status']} — {x['reason']}" for x in c["corrections"]])
    h("Unresolved questions · தீர்க்கப்படாத கேள்விகள்")
    _bullets(d, c["unresolved"])
    h("Evidence manifest · சான்றுப் பட்டியல்")
    _table(d, ["ID", "File", "SHA-256", "Origin"], [[e["id"], e["file"], e["sha256"], e["origin"]] for e in c["evidence"]], [1.4, 5.6, 8, 2])
    d.add_paragraph("A file digest detects changes since intake; it cannot prove a screenshot was genuine. Shared identifiers suggest leads only; they do not establish who operated an account.")
    return _bytes(d)


def letter_docx(x: DocDraft, case_ref: str, date: str) -> bytes:
    d = _new(x.subject or f"Letter {case_ref}")
    p = d.add_paragraph(_t(f"Case reference: {case_ref}\nDate: {date}"))
    p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    if x.recipient.strip():
        d.add_paragraph(_t("To\n" + x.recipient.strip()))
    if x.subject.strip():
        d.add_paragraph().add_run(_t("Subject: " + x.subject.strip())).bold = True
    for block in re.split(r"\n\s*\n", x.body.strip()):
        text: list[str] = []
        for line in block.split("\n"):
            if line.startswith("- "):
                if text:
                    d.add_paragraph(_t("\n".join(text)))
                    text = []
                d.add_paragraph(_t(line[2:]), style="List Bullet")
            else:
                text.append(line)
        if text:
            d.add_paragraph(_t("\n".join(text)))
    return _bytes(d)


def email_eml(x: DocDraft) -> bytes:
    """An unsent draft: X-Unsent makes Outlook open it for editing instead of as a received message."""
    m = EmailMessage(policy=SMTP)
    # A line break in a header would let text become extra headers, so fold all whitespace.
    m["Subject"] = " ".join(f"[{MARK}] {_t(x.subject)}".split())
    to = [a for a in re.split(r"[,;\s]+", x.recipient) if re.fullmatch(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+", a)]
    if to:
        m["To"] = ", ".join(to)
    m["X-Unsent"] = "1"
    m.set_content(f"{MARK} · CyberKaaval demo\n\n{_t(x.body)}\n")
    return m.as_bytes()
