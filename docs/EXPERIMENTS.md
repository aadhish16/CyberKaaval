# Experiments and measurements

This document separates **what was measured** from **what is only a target**. Measured values come from runs on the build machine (Windows 11, Python 3.12, Node 25), with `AI_MODE=local` unless stated otherwise. Live Gemini runs are in section 2.

## 1. Measured

### Automated tests (run 2026-12-28)

| Suite | Result | What it covers |
|---|---|---|
| `backend: pytest -q` | 42 passed | CSV parsing; fixture extraction; reconciliation of CK-DEMO-001 (₹80,000 out, ₹6,000 in, ₹74,000 net, ₹1,000 difference, duplicate receipts counted once); conflict receipt ₹55,000 vs ₹50,000 → conflict; blurred receipt → needs review; the citation validator withholding a wrong amount or out-of-case evidence; prompt-injection screenshot treated as data; Tamil, English and Tanglish detection; answer cache invalidated when data changes; live mode with a fake transport (schema retry, invalid output, timeout, 429, 503, missing key, Tamil-language retry); case isolation (same 404, checked before any model call); CSRF on cookie sessions; self-approval blocked; report state machine; PDF with watermark on every page; worker recovery after a crash; rate-limit `Retry-After`; API-only mode; demo reset after a citizen submission |
| `frontend: vitest` | 7 passed | INR formatting with Indian grouping; location parsing; citation chip → source-panel target; error state with retry |
| `tsc -b`, `oxlint`, `vite build` | Pass | Bundle at first load: 586 KB JS (182 KB gzip). The investigator workspace (pdf.js, charts) and the graph are loaded on demand |

### Assistant answers on CK-DEMO-001, local deterministic mode

Measured with `python -m scripts.measure` against the running server. It asks all six suggested questions in English and in Tamil, using Bearer-token HTTP from the same machine.

| Question | Status | Claims | Cited claims | Withheld |
|---|---|---|---|---|
| Summarize this case (en / ta) | supported | 5 | 4 | 0 |
| Why ₹75,000 reported but ₹74,000 net? (en / ta) | supported | 4 | 4 | 0 |
| Which receipt for this payment? (Tanglish / ta) | supported | 3 | 3 | 0 |
| Which receipts repeat statement entries? (en / ta) | supported | 2 | 2 | 0 |
| Who controls the receiving account? (en / ta) | **insufficient** | 2 | 1 | 0 |
| What still needs verification? (en / ta) | partial | 3 | 0 (gap claims) | 0 |

Round trip: **median 97 ms, max 137 ms** over 12 questions. This is local mode with no network calls, so it measures only the app's own retrieval, validation and storage. It does **not** predict Gemini latency.

The behaviour that matters is the 0 withheld claims and the "insufficient" status for the ownership question: the deterministic engine never cites what it cannot support. The validator's withholding path is covered by the pytest cases that inject wrong amounts.

### Manual browser walk-through (built-in browser, 2026-12-28)

| Flow | Width | Observed |
|---|---|---|
| Demo sign-in → case queue → CK-DEMO-001 overview → Show calculation | ~1200 px | Correct figures; each calculation line cites an E03 row |
| Ask in Tamil → click citation `E03 · rows 4-5` | ~1200 px | Tamil answer with 4 cited claims; rows 4–5 highlighted in the CSV viewer |
| E01 PDF in the source panel | ~1200 px | pdf.js renders the Tamil page; the extracted-text view lists page 1 |
| Transactions, Link graph, Evidence tabs | ~1200 px | Duplicates grouped; solid and dashed edges; accept, correct and reject controls |
| Report: create → submit (Meena) → review → pending → approve v1 → render PDF (Ravi) | ~1200 px | Each transition is recorded. The PDF render job finished in 10–20 s (the first Chromium start is the slow part). The 3-page PDF shows Tamil glyphs, the watermark, and the header and footer on every page |
| Citizen: Tanglish intake → Apply → form shows the same fields → submit | 390 px | Draft autosaved on the server; case `CK-2026-0001` created with a status history |
| Isolation: an investigator opens a case not assigned to them | 768 px | "Case not found or not assigned to you" (the Karthik demo account was removed later; the backend test `test_cross_case_access_denied_before_model` now covers this with a test-only investigator) |

Bugs found during the walk-through and fixed: login state lost after a cache reset; a blank page caused by newer Chromium returning a Promise from `scrollIntoView` inside a React effect; page "0" when opening a whole PDF; the graph rendering dark because React Flow 13 follows the system colour scheme; the source panel crowding medium-width screens; `seed --reset` failing once a demo citizen had submitted a complaint (draft → case foreign key).

## 2. Live Gemini runs (`AI_MODE=live`, `gemini-3.5-flash-lite`, 28 Dec 2026)

These are single runs on a free-tier key against the fictional case CK-DEMO-001, so treat them as a smoke test, not a benchmark. `gemini-2.5-flash` returned 404 ("no longer available to new users"), so the default model is now `gemini-3.5-flash-lite`.

### 2.1 Q&A: three iterations

`python -m scripts.measure --delay 5` asks the 6 suggested questions in English and Tamil (12 calls). The answer cache was cleared before each run, and every answer below is uncached.

| Run | Change before the run | Answered | Median / max round trip | Withheld claims | Tamil questions answered in Tamil |
|---|---|---|---|---|---|
| 1 | none (prompt v3) | 10 of 12 (2 × Google 503 "high demand") | 3.1 s / 7.3 s | 5 (all "no citation supplied") | 6 of 7 |
| 2 | one logged retry on Google 500/503; an explicit `ANSWER LANGUAGE` line; one corrective retry when a Tamil question gets no Tamil script | 12 of 12 | 2.8 s / 8.1 s | 5 | 7 of 7 |
| 3 | every computed total now carries the `[cite: …]` locations it is computed from (prompt v4) | 12 of 12 | 3.1 s / 8.2 s | 1 | 7 of 7 |

What the runs showed:
- All 5 claims withheld in runs 1–2 restated application totals (₹74,000 net, ₹15,000 unconfirmed requests, 2 duplicate receipts) without a citation. The validator kept them hidden as designed. Run 3 gave the model the source rows behind each total, and withheld claims dropped to 1 ("0 of 13 fields confirmed", which has no source document).
- Ownership questions ("Who controls the receiving account?", English and Tamil) never named an owner. The answers were "insufficient", or "partial" with a cited record of the masked payee handle plus a gap claim.
- Calculation claims kept the application's numbers. Amounts that do not match a source are withheld by the validator.

### 2.2 Extraction: live output vs labelled fixtures

The extractor was called in-process against a **copy** of the database, so the demo data was not changed. Each file was confirmed as synthetic first, as the app requires.

| File | Live latency | Fixture fields → live | Amounts (paise) match the fixture | Difference |
|---|---|---|---|---|
| E01 complaint PDF | 8.6 s | 2 → 1 | yes (₹75,000) | live returned only the reported loss |
| E02 chat screenshot | 3.5 s | 2 → 3 | no | also tagged the ₹5,000 inside the offer message (message 3) besides the request (message 4) |
| E04 receipt | 4.7 s | 1 → 1 | yes (₹50,000, DEMO-T03) | — |
| E05 receipt | 3.6 s | 1 → 1 | yes (₹25,000, DEMO-T04) | — |
| E06 chat screenshot | 4.5 s | 3 → 3 | yes (₹15,000, ₹25,000, ₹50,000) | message numbers differ from the fixture's |

Live extraction proposes candidate fields that a reviewer accepts, corrects or rejects. The E02 and E06 differences are the kind of thing that step is there to catch.

## 3. Not measured yet (targets and how to measure)

| Question | Target | How to measure |
|---|---|---|
| Live extraction accuracy beyond the sample case | ≥ 90 % of fields exact (amount, date, reference) | A larger labelled synthetic set; diff as in 2.2 |
| Tamil answer quality | Reviewed by a Tamil speaker | A blind rating of 12 answers, Tamil vs English pairs |
| Usability | A first-time citizen submits in < 5 min | Five-person hallway test at 390 px |

None of these targets have been checked yet. They are listed so that nobody reads them as results.
