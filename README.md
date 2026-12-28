# CyberKaaval · சைபர்காவல்

**A Gemini-powered cybercrime investigation assistant for Tamil and English. Demo, synthetic data only.**

> **Demo · Synthetic data only · No official complaint is filed.** CyberKaaval is a hackathon prototype. It is not connected to any police, bank, messaging or payment system. Every person, account, reference and file in it is fictional. It does not score guilt. A person decides what goes into a report.

An investigator opens a complaint, two payment receipts, a bank statement and some chat screenshots. The complaint says ₹75,000 was lost, but the statement shows a net outflow of ₹74,000. **Which figure belongs in the report, and why?** CyberKaaval puts the evidence on one timeline and reconciles the money with integer arithmetic. It answers questions in Tamil, English or Tanglish, and every claim opens the exact page, row or message it came from.

*Last updated: 28 December 2026.*


https://github.com/user-attachments/assets/1a3696a2-be64-49fb-9c3a-b4d60de249c8


---

## Repository layout: separate backend and frontend

```
backend/    FastAPI + SQLAlchemy + Alembic + SQLite (FTS5) + Gemini. A self-contained REST API.
frontend/   The main UI (React 19 + Vite + TypeScript). Its src/api.ts adapts the UI's calls to the REST API.
frontend-classic/  The first UI (React 19 + Vite + Tailwind v4), kept as a second client of the same API.
docs/       API guide, 3-minute demo script, experiments and measurements.
compose.yaml   Two-container stack (API + nginx-served UI).
```

The backend does not depend on the frontend. **To plug in a different frontend**, follow [docs/API.md](docs/API.md). In short:

1. Call the JSON API under `/api`. Its OpenAPI schema is at `/api/openapi.json`, and an interactive console is at `/api/docs`.
2. Authenticate in one of two ways:
   - **Browser cookie session.** `POST /api/auth/login` sets an HttpOnly `ck_session` cookie and returns `csrf_token`. Send the token as `X-CSRF-Token` on POST, PATCH and DELETE requests, and use `credentials: 'include'`.
   - **Bearer token.** The same login response includes `token`. Send `Authorization: Bearer <token>`. No CSRF token is needed. Use this for mobile apps, other domains and scripts.
3. Add your frontend's origin to `ALLOWED_ORIGINS` in `backend/.env`.
4. Optionally, set `FRONTEND_DIST=/path/to/your/build` to have the API serve your static build on the same origin. Set it to an empty value to serve only the API.

## Quick start (Windows, macOS, Linux)

Requirements: Python 3.12, and Node 20 or newer. Docker is optional.

```powershell
# 1. Backend
cd backend
py -3.12 -m venv .venv            # macOS/Linux: python3.12 -m venv .venv
.\.venv\Scripts\activate           # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python -m playwright install chromium   # used only for report PDFs
copy .env.example .env             # macOS/Linux: cp .env.example .env
python -m scripts.seed             # creates the 3 fictional demo accounts + 2 sample cases (idempotent)
uvicorn app.main:app --port 8000
```

```powershell
# 2. Frontend (second terminal)
cd frontend
npm install
npm run dev                        # http://localhost:3000  (proxies /api to :8000)
```

Open http://localhost:3000 and choose **Explore sample case** (signs in as Meena and opens CK-DEMO-001), or use **Sign in → Demo accounts**. The classic UI still works against the same backend: `cd frontend-classic; npm install; npm run dev` (http://localhost:5173).

To use live Gemini, set `AI_MODE=live` and `GEMINI_API_KEY=…` in `backend/.env` and restart the backend. The UI shows "Live Gemini" or "Local demo" in the header.

## Demo accounts and workflow

| UI button | Person (fictional) | Email | Can do |
|---|---|---|---|
| Citizen | Arun K | `arun.citizen@demo.cyberkaaval.local` | File a complaint, track it, answer clarification questions |
| Assigned investigator | Meena S | `meena.investigator@demo.cyberkaaval.local` | Check evidence, ask questions, write and submit the report. Every new complaint is assigned to her |
| Reviewing officer | Ravi P | `ravi.reviewer@demo.cyberkaaval.local` | Approve a submitted report or return it with comments |

The password for all three is `demo-password-2026`. Citizens can also create their own fictional account on the Sign in page.

```
Citizen files ──► Investigator checks evidence ──► (clarification ⇄ citizen) ──► Investigator submits report
                                                                                        │
                    Approved ◄── Reviewer approves ◄────────────────────────────────────┤
                                                                                        │
                    Investigator revises (v2) ◄── Reviewer returns with comments ◄──────┘
```

1. **Citizen** describes the incident in Tamil, English or Tanglish. Gemini suggests category, platform, date and amount; the citizen applies or dismisses each. They attach files, confirm the data is synthetic, and submit. Status: *Submitted*.
2. **Evidence is analysed**: Gemini reads receipts and screenshots, bank-statement CSVs are parsed locally, and totals are computed in integer paise.
3. **Investigator** starts the review (*Investigating*), accepts, corrects or rejects each extracted value with a reason, and asks CyberKaaval questions. Notes and flags are private to staff.
4. If something is unclear, the investigator **requests clarification** (*Awaiting clarification*); the citizen's reply appears in Activity.
5. The investigator writes the report and **submits for review** (*Pending approval*).
6. **Reviewer** approves (*Approved*) or returns it with comments (*Changes requested*); the investigator revises and resubmits as a new version. A reviewer can never approve their own report.
7. After approval, staff can **export the PDF**, and the investigator can reopen the case with a reason. Export PDF downloads through a signed link that lasts two minutes, so the browser saves the file itself.

`python -m scripts.seed --reset` deletes **only** demo data (data belonging to the three demo accounts, and the sample cases) and seeds it again. Citizen accounts you register yourself are not removed.

### Docker (not tested on the build machine)

```powershell
copy backend\.env.example backend\.env   # set SESSION_SECRET
docker compose up --build                # http://localhost:8080
```

The Dockerfiles and `compose.yaml` are included, but Docker was not installed on the machine where this was built, so **the container setup has not been run**. The local setup above was run and checked.

## AI modes: Gemini live or labelled local demo

| `AI_MODE` | What happens | Network |
|---|---|---|
| `local` (default) | Evidence extraction uses **labelled fixture outputs** keyed by file SHA-256. A file with no fixture is marked *needs review*, with no invented data. Q&A uses a deterministic engine over the same cited excerpts and computed totals. Every answer is labelled "Local demo (deterministic)". | None |
| `live` | Gemini (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`) receives evidence files only after the uploader confirms the files are synthetic. It extracts fields into a Pydantic `response_schema`, writes intake chat and narratives, answers questions from retrieved excerpts, and powers the Kaaval Thunai help assistant. Invalid JSON is retried once with validation feedback. | Google Gemini API |

The mode never switches by itself. If a live call fails (missing key, timeout, rate limit, invalid output), the user sees a labelled error with **Retry**. The app does not fall back to fixtures in that case. `GEMINI_API_KEY` stays on the server and must never be committed.

**Status: live mode was smoke-tested against the real Gemini API (`gemini-3.5-flash-lite`) on the sample case.**
- Q&A: 12 of 12 questions answered, median 3.1 s, 1 claim withheld, every Tamil question answered in Tamil.
- Extraction: amounts match the labelled fixtures for 4 of 5 files.
- Details and the misses are in [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md#2-live-gemini-runs-ai_modelive-gemini-35-flash-lite-28-dec-2026).
- The automated tests stay offline. They use a fake transport (`gemini.set_transport`) to cover schema retries, timeouts, 429/503, prompt injection, and the Tamil-language retry.

## What the assistant may and may not say

- **Money comes from code, never from the model.** All amounts are integer paise. Totals, net outflow and duplicate detection are computed deterministically (`backend/app/services/reconcile.py`). The model gets these totals as data.
- **Every claim is checked before it is shown.** A citation must name evidence in *this* case at a location that exists, such as `E03 · rows 4-5`. Every amount in the claim must match the cited records or a computed total. Claims that fail are **withheld** and listed with the reason.
- **Claims are labelled** *Allegation* (what someone says), *Checked record*, *Calculation*, *Hypothesis* or *Gap*.
- **It answers "insufficient" when the records cannot settle a question.** For example, "who controls the receiving account?" gets that answer.
- Evidence text is fenced as untrusted data, so instructions hidden in a screenshot are not followed. The test variant `injection_chat.png` covers this.

## Main features

- **Kaaval Thunai (காவல் துணை, "guardian companion")**: a help chatbot in the bottom-right corner for visitors and citizens (staff don't see it). It explains how to use the website: reporting, attaching files, tracking a case, answering a clarification, signing in. It replies in English, Tamil or Tanglish and offers follow-up question chips. It runs on the same Gemini key (`POST /api/help/chat`, no sign-in, rate-limited) and never receives case data. Fixed guards, independent of the model, warn against sharing OTPs, PINs or passwords, and point real victims to the 1930 helpline and cybercrime.gov.in. In `AI_MODE=local` it answers from a small built-in FAQ, labelled "Local demo".
- **Citizen view**: chat intake in Tamil, English or Tanglish next to a form, with suggestions to apply or dismiss. **The draft saves itself on the server** as the citizen types (shown as "Draft saved · time"): every field, their own words, the writing language, and attached files, which upload as soon as they are chosen. Edits made just before leaving the page are still sent. A **Draft in progress** card on My submissions offers Continue and Delete, and the form has a Delete draft button. The incident date is picked from a **calendar**, with an optional **time picker** (scrolling hours and minutes); future dates can't be chosen, and dates typed by hand in older cases, such as "21/12/2026 12:15 pm", fill the pickers. **After submitting, citizens can still edit their complaint** (category, date, platform, description, amount, with an optional reason) **and add more files**, until the investigator starts the report. Each edit keeps the old values; citizens see "Your changes after submitting", investigators see "Changed by the complainant after submission" with old → new, and the activity log records it. A synthetic-data confirmation, status tracking with history, replies to clarification questions, and a downloadable acknowledgement. Tamil/English switch, larger text and high contrast on every page.
- **Investigator workspace**, with these tabs:
  - Overview: reported loss, net outflow and the difference, plus **Show calculation** and the items still needing review.
  - Evidence: each file's extracted values, with accept, correct or reject (a reason is required) and retry or cancel for analysis.
  - Transactions: the ledger (out − in = net), each row with source chips such as `E03 · row 4` that open the original with that row highlighted.
  - Timeline and Link graph: records linked to the files they came from, as a graph or an accessible table, with a "ledger matches only" filter.
  - **Cross-case**: identifiers that appear in more than one case assigned to the officer, each quoted and cited in every case. It covers phone numbers, email addresses, UPI IDs, payment references, bank account numbers, websites and identical files. For example, the sample cases CK-DEMO-001 and CK-DEMO-003 share the reference `DEMO-T03` and the UPI ID `growth.demo@fictional`. Clicking a source opens the original, also in the other case. The case list shows the same matches for all of the officer's cases. Matching is plain code, not Gemini. It never reads, counts or mentions a case the officer cannot open, it ignores values an investigator rejected or corrected, and it says that a match is a lead, not proof.
  - Ask CyberKaaval: suggested questions, threads you can rename or delete, answers whose every claim is labelled and cited, and helpful/incorrect feedback.
  - **Documents**: letter and email drafts filled from the case records. Seven built-in templates (four letters, one of them in Tamil, and three emails) plus your own reusable templates with placeholders such as `{{case_ref}}`. A draft lists what is still to fill in and warns if the case changed after it was made. Letters download as Word (`.docx`) and emails as an unsent `.eml` draft. The app never sends anything, and every file is marked "DRAFT · SYNTHETIC DATA".
  - Reports: write the report, submit, compare revisions, approve or return, export PDF or **Word (DOCX)**. Activity: the audit history.
- **Review workflow**: Draft → Submitted → In review ⇄ Awaiting clarification → Pending approval → Approved for demo (or Returned). A reviewer cannot approve their own report, and an approval applies to one exact version (content hash). Reports are bilingual and rendered to PDF by headless Chromium, with "DRAFT · SYNTHETIC DATA" on every page.
- **Security**: Argon2 passwords, session plus CSRF or Bearer auth, the same 404 for "missing" and "not yours", rate limits, content sniffing and size, page and pixel limits on uploads, a path-traversal guard, and an audit trail.

## Checks run

| Check | Command | Result |
|---|---|---|
| Backend tests | `cd backend; python -m pytest -q` | **86 passed** |
| Backend lint | `python -m ruff check .` | All checks passed |
| UI typecheck + build | `cd frontend; npm run build` (`tsc && vite build`) | Succeeds |
| UI against the live API | Adapter script in the browser: citizen intake and submission with a file, Gemini extraction, field accept and correct, notes, clarification round trip, Ask with sources, report submit, return, resubmit, approve, PDF export | All steps passed |
| Classic UI tests | `cd frontend-classic; npm test` | **7 passed** |
| Browser walk-through (classic UI) | Main flows at 390, 768 and ~1200 px | See [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md) |

Measurements and their limits are in [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md). The three-minute pitch flow is in [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

## Known limitations

- Cross-case matching is exact after normalising. It does not match masked IDs (`grow****@bank`), a phone number written as 12 digits without a `+` or a space (UPI references look the same), or names.
- Letters and emails are drafts to check and edit. Text is filled from templates, not written by Gemini.
- Live Gemini has been checked on one sample case with a free-tier key, which is a smoke test, not an accuracy benchmark. Google can return 503 under load; the app retries once, then shows a labelled **Retry**.
- Single-process SQLite and one background worker thread. That suits a demo, not concurrent multi-user production.
- Rate limits are kept in memory and reset when the server restarts.
- The local Q&A engine covers the sample-case question intents. Other questions return a "partial" or "insufficient" answer that is honest about the gap but less helpful.
- Docker files are untested (see above).
- In the new UI, citizens see their uploaded file names but cannot reopen the originals; investigators can.
- In live mode the UI asks for confirmation in a browser dialog before sending anything to Gemini.
