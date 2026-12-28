"""File intake: content sniffing, limits, hashing and private storage outside any web root."""
from __future__ import annotations

import csv
import hashlib
import io
import re
from dataclasses import dataclass
from pathlib import Path

from fastapi import HTTPException

from ..config import get_settings

EXT_BY_KIND = {"pdf": ".pdf", "png": ".png", "jpeg": ".jpg", "csv": ".csv", "txt": ".txt"}


@dataclass
class SniffResult:
    kind: str  # pdf | image | csv | txt
    mime: str
    ext: str


def _bad(msg: str, code: str = "invalid_file") -> HTTPException:
    return HTTPException(422, detail={"code": code, "message": msg})


def sanitize_filename(name: str) -> str:
    name = Path(name.replace("\\", "/")).name  # drop any directory part
    name = re.sub(r"[^A-Za-z0-9._ \-()]+", "_", name).strip(" .")
    return (name or "file")[:120]


def sniff(data: bytes, filename: str) -> SniffResult:
    """Decide the type from the actual bytes, not the extension or client MIME."""
    s = get_settings()
    if data.startswith(b"%PDF-"):
        from pypdf import PdfReader

        try:
            reader = PdfReader(io.BytesIO(data))
            pages = len(reader.pages)
        except Exception as exc:  # corrupted
            raise _bad(f"The PDF could not be read ({type(exc).__name__}).") from exc
        if pages > s.max_pdf_pages:
            raise _bad(f"PDF has {pages} pages; the limit is {s.max_pdf_pages}.")
        return SniffResult("pdf", "application/pdf", ".pdf")
    if data.startswith(b"\x89PNG\r\n\x1a\n") or data.startswith(b"\xff\xd8\xff"):
        from PIL import Image

        try:
            with Image.open(io.BytesIO(data)) as im:
                im.verify()
            with Image.open(io.BytesIO(data)) as im:
                w, h = im.size
        except Exception as exc:
            raise _bad("The image is corrupted or unsupported.") from exc
        if w * h > s.max_image_pixels:
            raise _bad(f"Image is {w}x{h}; it exceeds the pixel limit.")
        if data.startswith(b"\x89PNG"):
            return SniffResult("image", "image/png", ".png")
        return SniffResult("image", "image/jpeg", ".jpg")
    # Text formats: must be valid UTF-8 with no NUL bytes.
    if b"\x00" in data:
        raise _bad("Unsupported file type. Accepted: PDF, PNG, JPEG, TXT, CSV.", "unsupported_type")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise _bad("Text files must be UTF-8 encoded.", "unsupported_type") from exc
    if filename.lower().endswith(".csv"):
        try:
            rows = list(csv.reader(io.StringIO(text)))
        except csv.Error as exc:
            raise _bad("The CSV could not be parsed.") from exc
        if not rows or len(rows[0]) < 2:
            raise _bad("The CSV needs a header row and at least two columns.")
        return SniffResult("csv", "text/csv", ".csv")
    if filename.lower().endswith(".txt"):
        return SniffResult("txt", "text/plain", ".txt")
    raise _bad("Unsupported file type. Accepted: PDF, PNG, JPEG, TXT, CSV.", "unsupported_type")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def store_original(case_id: int, sha: str, ext: str, data: bytes) -> str:
    base = Path(get_settings().storage_dir) / f"case_{case_id}" / "originals"
    base.mkdir(parents=True, exist_ok=True)
    path = base / f"{sha}{ext}"
    if not path.exists():
        path.write_bytes(data)
    return str(path)


def derived_dir(case_id: int) -> Path:
    p = Path(get_settings().storage_dir) / f"case_{case_id}" / "derived"
    p.mkdir(parents=True, exist_ok=True)
    return p


def safe_read(path: str) -> bytes:
    root = Path(get_settings().storage_dir).resolve()
    p = Path(path).resolve()
    if root not in p.parents:
        raise HTTPException(404, detail={"code": "file_not_found", "message": "File not available."})
    return p.read_bytes()
