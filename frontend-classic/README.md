# CyberKaaval web UI

React 19, Vite, TypeScript and Tailwind v4. This is one client of the CyberKaaval API in `../backend`. Any other client can use the same API: see [../docs/API.md](../docs/API.md).

```powershell
npm install
npm run dev        # http://localhost:5173, proxies /api to http://127.0.0.1:8000 (override with CK_BACKEND_URL)
npm test           # vitest
npm run typecheck  # tsc -b
npm run lint       # oxlint
npm run build      # static build in dist/ (the backend serves it at / if present)
```

To point a build at a backend on another origin, set `VITE_API_BASE=https://api.example` at build time and add this UI's origin to the backend's `ALLOWED_ORIGINS`.

Layout: `src/lib` (API client, auth, types, formatting), `src/components` (UI kit, shell, evidence viewer), `src/pages` (public, citizen), `src/pages/staff` (queue, workspace tabs, assistant, graph, reports), `src/i18n.ts` (English and Tamil).
