"""Measure the running API end to end (local or live mode) and print a Markdown table.

    python -m scripts.measure --base http://127.0.0.1:8000

Uses only fictional demo accounts. Prints what was actually observed; nothing is estimated.
"""
from __future__ import annotations

import argparse
import json
import statistics
import time
import urllib.error
import urllib.request

PASSWORD = "demo-password-2026"


def call(base: str, method: str, path: str, token: str | None = None, body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=180) as r:
        raw = r.read()
    return json.loads(raw or b"null"), (time.perf_counter() - t0) * 1000


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8000")
    ap.add_argument("--case", default="CK-DEMO-001")
    ap.add_argument("--delay", type=float, default=0.0, help="seconds between questions (live free-tier quotas)")
    args = ap.parse_args()
    b = args.base
    login, _ = call(b, "POST", "/api/auth/login", body={"email": "meena.investigator@demo.cyberkaaval.local", "password": PASSWORD})
    tok = login["token"]
    cfg, _ = call(b, "GET", "/api/config")
    qs, _ = call(b, "GET", f"/api/cases/{args.case}/suggested-questions", tok)
    th, _ = call(b, "POST", f"/api/cases/{args.case}/threads", tok, {"title": "measurement run"})
    rows, times = [], []
    for q in qs:
        for lang in ("en", "ta"):
            time.sleep(args.delay)
            try:
                msg, ms = call(b, "POST", f"/api/threads/{th['id']}/ask", tok, {"question": q[lang]})
            except urllib.error.HTTPError as e:
                err = json.loads(e.read() or b"{}").get("error", {})
                rows.append(f"| {q[lang][:48]} | ERROR {e.code} {err.get('code', '')} | - | - | - | - | - |")
                continue
            p = msg["payload"]
            cited = sum(1 for c in p["claims"] if c["citations"])
            times.append(ms)
            rows.append(f"| {q[lang][:48]} | {p['status']} | {len(p['claims'])} | {cited} | {len(p['withheld'])} | {p['cached']} | {ms:.0f} |")
    call(b, "DELETE", f"/api/threads/{th['id']}", tok)
    print(f"Mode: {cfg.get('ai_mode')} · model: {cfg.get('model')} · case {args.case}\n")
    print("| Question | Status | Claims | Cited claims | Withheld | Cached | Round trip ms |")
    print("|---|---|---|---|---|---|---|")
    print("\n".join(rows))
    if not times:
        return 1
    print(f"\nRound trip ms: median {statistics.median(times):.0f}, max {max(times):.0f} over {len(times)} questions")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
