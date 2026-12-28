# CyberKaaval API: integrating any frontend

The backend in `backend/` is a standalone JSON API. The React app in `frontend/` is one client of it. A different web app, a mobile app or a script can use the same endpoints. The live, authoritative schema is served by the backend:

- `GET /api/openapi.json`: the OpenAPI 3 schema (you can generate clients from it)
- `GET /api/docs`: an interactive console

## 1. Connect

| Setting (`backend/.env`) | Purpose |
|---|---|
| `ALLOWED_ORIGINS` | Comma-separated browser origins allowed to call the API with credentials, e.g. `http://localhost:3000,https://my-ui.example` |
| `COOKIE_SECURE` | Set to `true` when the API is served over HTTPS |
| `FRONTEND_DIST` | Optional path to a static build that the API serves at `/`. Empty means the API only. Unset means `../frontend/dist` if it exists |

For local development without CORS, proxy `/api` from your dev server to `http://127.0.0.1:8000`, as `frontend/vite.config.ts` does. The bundled React app can also call a remote API directly if you set `VITE_API_BASE=https://api.example` at build time.

## 2. Authenticate

`POST /api/auth/login` with `{"email": "...", "password": "..."}` returns:

```json
{ "user": { "id": 2, "name": "Meena S (fictional)", "role": "investigator", "preferred_language": "en", "read_only": false },
  "csrf_token": "…", "token": "…" }
```

Choose one way to use it:

**A. Browser cookie session.** This is what the bundled UI uses.
- The response sets an HttpOnly `ck_session` cookie (SameSite=Lax) and a readable `ck_csrf` cookie.
- Send `credentials: 'include'` on every request.
- On POST, PATCH and DELETE, send the header `X-CSRF-Token: <csrf_token>`. You can read the token again at any time from `GET /api/auth/me`.
- SameSite=Lax means the UI and the API must be on the same *site*. Different ports on localhost count as the same site. For a UI on another domain, use option B.

**B. Bearer token.** Use this for mobile apps, other domains, scripts and tests.
- Send `Authorization: Bearer <token>`. No CSRF header is needed.
- `POST /api/auth/logout` with the same header revokes the session.

Other auth routes: `POST /api/auth/demo-login {"account": "citizen|investigator|reviewer"}` (only when `DEMO_MODE=true`), `POST /api/auth/register` (always creates a **citizen**), `GET /api/auth/me` and `PATCH /api/auth/me {"preferred_language": "ta"}`.

## 3. Conventions

- **Errors** always have this shape: `{"error": {"code": "not_found", "message": "Human-readable text", "fields": [...]?, "retryable": true?}}`. Show `message` to the user. Offer a retry when `retryable` is true.
- `401`: not signed in or session expired (`code` = `session_expired` or `not_authenticated`). `403`: wrong role, or a read-only account. `404`: also returned when a case exists but is not assigned to you (deliberately the same response). `409`: workflow conflict. `413` and `415`: file too large or unsupported. `422`: validation error. `429`: rate limited, with a `Retry-After` header. `502` and `503`: a model call failed, with `retryable`.
- **Money** is always sent both as integer paise (`*_paise`) and as a formatted string (`amount`, e.g. `"₹74,000"`). Do arithmetic on paise only.
- **Locations** are strings such as `page 1`, `rows 4-5`, `message 8` or `image 1`. Citations are `{evidence_id: "E03", location: "rows 4-5", loc_type: "row", start: 4, end: 5}`.
- Case references (`ref`) look like `CK-DEMO-001` or `CK-2026-0001`. Evidence codes look like `E01`, `E02`…
- Long work (evidence analysis, PDF rendering) runs as **jobs**. Poll `GET /api/cases/{ref}/jobs`, or the evidence list, until `status` is `done` or `failed`.

## 4. Endpoints

### Public and meta
| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | Liveness |
| GET | `/api/config` | App name, `ai_mode`, model, banner text, upload limits, demo accounts |
| GET | `/api/demo/sample-pack` | ZIP of the fictional CK-DEMO-001 files |

### Citizen (role `citizen`)
| Method | Path | Notes |
|---|---|---|
| GET, POST | `/api/drafts` | List or create an autosaved complaint draft |
| GET, PATCH, DELETE | `/api/drafts/{id}` | PATCH any of `category, incident_date, incident_time, description, amount, currency, platform, preferred_language` |
| POST | `/api/drafts/{id}/files` | multipart `files` (multiple allowed). Returns per-file results and the updated draft |
| GET, DELETE | `/api/drafts/{id}/files/{sha}` | Fetch or remove an attachment |
| GET, POST | `/api/drafts/{id}/chat` | Intake assistant. POST `{"message"}`. The reply includes `payload.proposed_updates` for the client to Apply, Edit or Dismiss; the server never applies them on its own |
| POST | `/api/drafts/{id}/submit` | `{"confirm_synthetic": true}`. Idempotent. Returns `{case_ref}` |
| GET | `/api/my/cases`, `/api/my/cases/{ref}` | Tracking, with citizen-visible status history and clarifications. Also `editable` (true while status is submitted, under_review or awaiting_citizen) and `revisions` |
| PATCH | `/api/my/cases/{ref}` | Citizen edits a submitted complaint: any of `category`, `incident_date`, `platform`, `description`, `amount` (rupees, e.g. "2500"), plus optional `reason`. Only changed fields are stored, as a revision `{field: {from, to}}`. 409 `edit_locked` once the report is being written |
| POST | `/api/my/cases/{ref}/clarifications/{cid}/answer` | `{"answer"}` |
| POST | `/api/my/cases/{ref}/files` | Add evidence after submission (multipart `files`, `confirm_synthetic=true`). Same 409 `edit_locked` rule |
| GET | `/api/cases/{ref}/revisions` | Staff: the complainant's edits after submission, oldest first, with previous values |
| GET | `/api/my/cases/{ref}/acknowledgement` | HTML acknowledgement |

### Investigator and reviewer
| Method | Path | Notes |
|---|---|---|
| GET | `/api/cases` | Filters: `q, status, category, officer, date_from, date_to`. Returns `items, counts, categories, officers` |
| GET | `/api/cases/{ref}` | Overview: `case, totals, missing_information, next_steps, permissions` |
| POST | `/api/cases/{ref}/status` | Change case status |
| GET, POST | `/api/cases/{ref}/notes`, `POST …/notes/{id}/resolve` | Internal notes and unresolved issues |
| GET, POST | `/api/cases/{ref}/clarifications` | Questions shown to the citizen |
| GET | `/api/cases/{ref}/activity` | Audit trail and status history |
| GET, POST | `/api/cases/{ref}/evidence` | List, or upload (multipart `files`, `confirm_synthetic`, `description`) |
| GET | `/api/cases/{ref}/evidence/{code}/file` and `/excerpts` | Original bytes, and the text excerpts for each location |
| POST | `/api/cases/{ref}/evidence/{code}/analyze` | Run extraction again |
| POST | `/api/cases/{ref}/fields/{field_id}/review` | `{"action": "accept"}`, `{"action":"reject","reason"}`, or `{"action":"correct","reason","corrected":{…}}` |
| POST | `/api/cases/{ref}/evidence/{code}/fields` | Manual field entry when extraction is not possible |
| GET | `/api/cases/{ref}/jobs`; POST `/api/jobs/{id}/cancel`, `/retry` | Background jobs |
| GET | `/api/cases/{ref}/transactions` | Distinct movements, receipts, duplicate groups, conflicts, requests (which are never counted), totals |
| POST | `/api/cases/{ref}/matches/{id}/resolve` | `{"resolution": "accepted"|"rejected", "reason"}` |
| GET | `/api/cases/{ref}/timeline` | `dated[]`, `uncertain[]`, `event_types`. Optional `?event_type=` |
| GET | `/api/cases/{ref}/graph` | `nodes`, `edges` (`style`: `verified`/`possible`, each with `sources`), `legend` |
| GET | `/api/cases/{ref}/suggested-questions` | `[{en, ta}]` |
| GET, POST | `/api/cases/{ref}/threads`; PATCH, DELETE `/api/threads/{id}` | Assistant conversations |
| GET | `/api/threads/{id}/messages` | |
| POST | `/api/threads/{id}/ask` | `{"question"}`. Returns a message whose `payload` is an **answer** (below) |
| POST | `/api/messages/{id}/feedback` | `{"value": "up"|"down"|null}` |
| POST | `/api/messages/{id}/pin` | `{"pinned": true}` adds the answer to the draft report. Refused if the case data changed since the answer was given |
| Note | Draft fields | `PATCH /api/drafts/{id}` also accepts `original_text` (the citizen's own words, ≤ 5000 chars) and `writing_language` (e.g. "Tanglish"). All API timestamps are ISO 8601 with an explicit `+00:00` (UTC) offset |
| POST | `/api/help/chat` | Kaaval Thunai help assistant. No sign-in. Body `{"message", "history": [{"role", "content"}], "language": "en"\|"ta", "page"}` → `{"bot", "reply", "language", "suggestions", "mode"}`. Never reads case data; 503 with `retryable` if Gemini fails |
| GET, POST | `/api/cases/{ref}/reports` | List, or create or refresh a draft version. Optional body `{"text": "…"}` stores the investigator's own report text with the version and prints it in the PDF |
| GET | `/api/reports/{id}`, `/diff`, `/preview` | Content, changes since the previous version, print HTML |
| POST | `/api/reports/{id}/transition` | `{"to", "comment"}`. Allowed moves depend on role and state. Self-approval is refused |
| POST | `/api/reports/{id}/render`; GET `/api/reports/{id}/pdf` | PDF rendering is a job; download when `pdf_status` is `ready` |
| POST | `/api/reports/{id}/pdf-link` → `{url, expires_in}`; GET `/api/reports/pdf/{token}` | A download URL for the rendered PDF, valid for 120 seconds and signed for this user and report. It needs no sign-in header, so a plain link or browser download can use it; access is checked again when it is used. Invalid or expired → 403 `link_invalid` |
| GET | `/api/cases/{ref}/cross-case`; `/api/cross-case` | Identifiers this case shares with others, or all shared identifiers. Returns `{cases_checked, notice, matches: [{type, label, value, same_complainant, cases: [{ref, title, complainant, sources: [{evidence_id, location, file, text}]}]}]}`. `type` is `phone, email, upi, reference, account, website` or `file`. Only cases the user may open are compared. `evidence_id` is `Complaint` when the match is in the narrative |
| GET, POST | `/api/doc-templates`; PATCH, DELETE `/api/doc-templates/{id}` | Built-in templates, the user's own templates, and the list of `placeholders`. Body `{"kind": "letter"\|"email", "name", "subject", "body"}`. 422 `unknown_placeholder` for a name that does not exist |
| GET, POST | `/api/cases/{ref}/documents` | Letter and email drafts. POST `{"template_id"}` fills a template from the case. A draft has `unfilled` (what still needs completing), `outdated` (the case changed since) and `can_edit` |
| PATCH, DELETE | `/api/documents/{id}` | Author only. PATCH any of `recipient, subject, body` |
| GET | `/api/documents/{id}/file`; `/api/reports/{id}/docx` | Letter or report as `.docx`, email as an unsent `.eml` |
| POST | `/api/documents/{id}/link`; `/api/reports/{id}/docx-link` → `{url, expires_in}` | Signed download URL (`/api/downloads/{token}`), valid for 120 seconds, with the same rules as `pdf-link` |
| GET | `/api/review/queue` | Reviewer queue |

### The answer payload

```json
{
  "status": "supported | partial | insufficient",
  "language": "en | ta | ta-Latn",
  "claims": [
    { "text": "…", "kind": "reported | record | calculation | association | gap",
      "citations": [{ "evidence_id": "E03", "location": "rows 4-5", "loc_type": "row", "start": 4, "end": 5 }] }
  ],
  "withheld": [{ "text": "…", "reason": "amount ₹55,000 not found in cited records" }],
  "open_questions": ["…"],
  "calculation": [{ "label": "2026-12-14 DEMO-T03 debit", "paise": 5000000, "field_id": 12 }],
  "mode": "local | live", "model": "…", "prompt_version": "…", "data_version": 7, "cached": false, "pinned": false
}
```

Show the `kind` label next to each claim, and make each citation open the cited location. Do not show withheld claims as findings.

## 5. Minimal client examples

```js
// Browser, same site, cookie session
const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
const { csrf_token } = await r.json()
await fetch('/api/threads/1/ask', { method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf_token },
  body: JSON.stringify({ question: 'Why is ₹75,000 reported but ₹74,000 shown as net outflow?' }) })
```

```bash
# Any client, bearer token
TOKEN=$(curl -s localhost:8000/api/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"meena.investigator@demo.cyberkaaval.local","password":"demo-password-2026"}' | jq -r .token)
curl -s localhost:8000/api/cases/CK-DEMO-001 -H "Authorization: Bearer $TOKEN" | jq .totals
```

`backend/scripts/measure.py` is a complete Bearer-token client written with the standard library only.
