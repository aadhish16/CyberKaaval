"""Money helpers. All amounts are integer paise; never floats, never model arithmetic."""
from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation


def to_paise(value: str | int | Decimal | None) -> int | None:
    if value is None:
        return None
    if isinstance(value, int):
        return value * 100
    s = str(value).strip().replace(",", "").replace("₹", "").replace("INR", "").replace("Rs.", "").replace("Rs", "").strip()
    if not s:
        return None
    try:
        d = Decimal(s)
    except InvalidOperation:
        return None
    return int((d * 100).to_integral_value())


def format_inr(paise: int | None) -> str:
    """Indian digit grouping: 7500000 paise -> ₹75,000; 12345678900 -> ₹12,34,56,789."""
    if paise is None:
        return "unknown"
    neg = paise < 0
    paise = abs(paise)
    rupees, p = divmod(paise, 100)
    s = str(rupees)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups) + "," + tail
    out = f"₹{s}" + (f".{p:02d}" if p else "")
    return f"-{out}" if neg else out


_AMOUNT_RE = re.compile(r"(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)", re.IGNORECASE)


def amounts_in_text(text: str) -> list[int]:
    """Find currency amounts written in a claim (₹75,000 / Rs 5000 / INR 6,000.00)."""
    return [p for m in _AMOUNT_RE.finditer(text) if (p := to_paise(m.group(1))) is not None]
