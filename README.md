# CyberKaaval Â· à®šà¯ˆà®ªà®°à¯à®•à®¾à®µà®²à¯

**A Gemini-powered cybercrime investigation assistant for Tamil and English. Demo, synthetic data only.**

> **Demo Â· Synthetic data only Â· No official complaint is filed.** CyberKaaval is a hackathon prototype. It is not connected to any police, bank, messaging or payment system. Every person, account, reference and file in it is fictional. It does not score guilt. A person decides what goes into a report.

An investigator opens a complaint, two payment receipts, a bank statement and some chat screenshots. The complaint says â‚¹75,000 was lost, but the statement shows a net outflow of â‚¹74,000. **Which figure belongs in the report, and why?** CyberKaaval puts the evidence on one timeline and reconciles the money with integer arithmetic. It answers questions in Tamil, English or Tanglish, and every claim opens the exact page, row or message it came from.

(This project was specified as "SAANDRU". It was renamed CyberKaaval: the sample case is `CK-DEMO-001`. The original concept README is kept at [docs/SAANDRU_README_original.md](docs/SAANDRU_README_original.md).)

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
python -m scripts.seed             # creates fictional demo accounts + CK-DEMO-001/002 (idempotent)
uvicorn app.main:app --port 8000
```

```powershell
# 2. Frontend (second terminal)
cd frontend
npm install
npm run dev                        # http://localhost:3000  (proxies /api to :8000)
```

Open http://localhost:3000 and choose **Explore sample case**, or sign in with a demo account. The classic UI still works against the same backend: `cd frontend-classic; npm install; npm run dev` (http://localhost:5173).

| Demo account (fictional) | Email | Role |
|---|---|---|
| Arun K | `arun.citizen@demo.cyberkaaval.local` | Citizen (prefers Tamil) |
| Meena S | `meena.investigator@demo.cyberkaaval.local` | Investigator, CK-DEMO-001 |
| Ravi P | `ravi.reviewer@demo.cyberkaaval.local` | Reviewing officer |

The password for all demo accounts is `demo-password-2026`. `python -m scripts.seed --reset` deletes **only** demo data and seeds it again.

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
| `live` | Gemini (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`) receives evidence files only after the uploader confirms the files are synthetic. It extracts fields into a Pydantic `response_schema`, writes intake chat and narratives, and answers questions from retrieved excerpts. Invalid JSON is retried once with validation feedback. | Google Gemini API |

The mode never switches by itself. If a live call fails (missing key, timeout, rate limit, invalid output), the user sees a labelled error with **Retry**. The app does not fall back to fixtures in that case. `GEMINI_API_KEY` stays on the server and must never be committed.

**Status: live mode was smoke-tested against the real Gemini API (`gemini-3.5-flash-lite`) on the sample case.**
- Q&A: 12 of 12 questions answered, median 3.1 s, 1 claim withheld, every Tamil question answered in Tamil.
- Extraction: amounts match the labelled fixtures for 4 of 5 files.
- Details and the misses are in [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md#2-live-gemini-runs-ai_modelive-gemini-35-flash-lite-28-dec-2026).
- The automated tests stay offline. They use a fake transport (`gemini.set_transport`) to cover schema retries, timeouts, 429/503, prompt injection, and the Tamil-language retry.

## What the assistant may and may not say

- **Money comes from code, never from the model.** All amounts are integer paise. Totals, net outflow and duplicate detection are computed deterministically (`backend/app/services/reconcile.py`). The model gets these totals as data.
- **Every claim is checked before it is shown.** A citation must name evidence in *this* case at a location that exists, such as `E03 Â· rows 4-5`. Every amount in the claim must match the cited records or a computed total. Claims that fail are **withheld** and listed with the reason.
- **Claims are labelled** *Allegation* (what someone says), *Checked record*, *Calculation*, *Hypothesis* or *Gap*.
- **It answers "insufficient" when the records cannot settle a question.** For example, "who controls the receiving account?" gets that answer.
- Evidence text is fenced as untrusted data, so instructions hidden in a screenshot are not followed. The test variant `injection_chat.png` covers this.

## Main features

- **Citizen portal** (`/my`): chat intake in Tamil, English or Tanglish, sharing one autosaved draft with a manual form. Suggestions offer **Apply / Edit / Dismiss**. Uploads show progress and previews, and submission needs a synthetic-data confirmation. Citizens get status tracking, can reply to clarification questions and can download an acknowledgement. Settings offer larger text, high contrast and assisted entry.
- **Investigator workspace** (`/cases/:ref`), with these tabs:
  - Overview: the reported figure next to the calculated one, plus **Show calculation**.
  - Evidence: a PDF viewer (pdf.js), image zoom, CSV rows with highlighting, and accept, correct or reject for each extracted field (a reason is required to correct or reject).
  - Transactions: duplicates are counted once and conflicts need a resolution.
  - Timeline: dated events are kept apart from uncertain ones.
  - Link graph: solid lines are verified links and dashed lines are hypotheses, with an accessible table view.
  - Ask CyberKaaval: threads, citation chips that open the source panel, retry, stop, copy with citations, feedback, and add to report.
  - Reports and Activity.
- **Review workflow**: Draft â†’ Submitted â†’ In review â‡„ Awaiting clarification â†’ Pending approval â†’ Approved for demo (or Returned). A reviewer cannot approve their own report, and an approval applies to one exact version (content hash). Reports are bilingual and rendered to PDF by headless Chromium, with "DRAFT Â· SYNTHETIC DATA" on every page.
- **Security**: Argon2 passwords, session plus CSRF or Bearer auth, the same 404 for "missing" and "not yours", rate limits, content sniffing and size, page and pixel limits on uploads, a path-traversal guard, and an audit trail.

## Checks run

| Check | Command | Result |
|---|---|---|
| Backend tests | `cd backend; python -m pytest -q` | **44 passed** |
| Backend lint | `python -m ruff check .` | All checks passed |
| UI typecheck + build | `cd frontend; npm run build` (`tsc && vite build`) | Succeeds |
| UI against the live API | Adapter script in the browser: citizen intake and submission with a file, Gemini extraction, field accept and correct, notes, clarification round trip, Ask with sources, report submit, return, resubmit, approve, PDF export | All steps passed |
| Classic UI tests | `cd frontend-classic; npm test` | **7 passed** |
| Browser walk-through | Main flows at 390, 768 and ~1200 px | See [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md) |

Measurements and their limits are in [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md). The three-minute pitch flow is in [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

## Known limitations

- Live Gemini has been checked on one sample case with a free-tier key, which is a smoke test, not an accuracy benchmark. Google can return 503 under load; the app retries once, then shows a labelled **Retry**.
- Single-process SQLite and one background worker thread. That suits a demo, not concurrent multi-user production.
- Rate limits are kept in memory and reset when the server restarts.
- The local Q&A engine covers the sample-case question intents. Other questions return a "partial" or "insufficient" answer that is honest about the gap but less helpful.
- Docker files are untested (see above).
