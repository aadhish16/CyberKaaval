# CyberKaaval UI

The main web UI. React 19 + Vite + TypeScript, no router or state library.

```powershell
npm install
npm run dev      # http://localhost:3000, proxies /api to http://127.0.0.1:8000
npm run build    # typecheck (tsc) + production build into dist/
```

- `API_PROXY=http://host:port` changes the dev proxy target.
- `VITE_API_URL=https://api.example/api` (at build time) calls a backend directly instead of `/api`.
- Docker: `Dockerfile` builds the app and serves it with nginx; `nginx.conf` proxies `/api/` to `backend:8000`.

## How it talks to the backend

The screens (`src/main.tsx`, `src/LinkGraph.tsx`) were designed around a compact UI API:
`/session`, `/cases`, `/cases/{id}`, `/cases/{id}/review` with an `action`, `/cases/{id}/chat`, `/draft`, `/intake`.

`src/api.ts` keeps that `api(path, body)` signature and translates every call to the CyberKaaval REST API
([docs/API.md](../docs/API.md)), so the backend stays a general API that any client can use:

| UI call | Backend endpoints |
|---|---|
| `/session` | `/auth/demo-login`, `/auth/register`, `/auth/login` (Bearer token) |
| `/cases` | `/cases` (staff) or `/my/cases` (citizen) |
| `/cases/{id}` | case overview, evidence + excerpts, transactions, activity, notes, clarifications, threads + messages, reports, merged into one view |
| `/cases/{id}/review` `note`, `flag`, `ask`, `begin`, `reopen`, `reply` | notes, clarifications, case status, citizen answers |
| `…/review` `accept`, `reject`, `correct`, `extract`, `retry`, `cancel` | field review, evidence analysis, jobs |
| `…/review` `submit`, `approve`, `return` | report versions and transitions (submit → in review → pending approval → approved, or returned) |
| `/cases/{id}/chat` | assistant threads and questions; answers become claims with `E03 · rows 4-5` sources |
| `/cases/{id}/threads` | rename, delete, feedback |
| `/cases/{id}/export` | render the report PDF (a job), then download it |
| `/draft`, `/intake`, `POST /cases` | citizen drafts, intake chat, file upload and submission |

Money stays in integer paise from the backend; the UI only formats it.
