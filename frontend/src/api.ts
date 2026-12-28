// Types used by the screens (unchanged from the original UI).
export type Summary = {
  id: string;
  category: string;
  created: string;
  status: string;
  reported: number | null;
  agent?: string;
};
export type Entry = {
  location: string;
  text: string;
  translation: string;
  reference: string;
  date: string | null;
  kind: string;
  direction: string;
  paise: number | null;
  decision: string;
};
export type Evidence = {
  id: number;
  eid: string;
  state: string;
  lang: string;
  hash: string;
  name: string;
  entries: Entry[];
};
export type Claim = { text: string; sources: string[] };
export type Msg = {
  id: number;
  thread: string;
  question: string;
  answer: string;
  feedback?: string;
  revision: number;
};
export type Detail = Summary & {
  revision: number;
  description: string;
  meta: Record<string, string>;
  files: Evidence[];
  messages: Msg[];
  history: { event: string; stamp: string; body: string; actor: string }[];
  versions: {
    version: number;
    text: string;
    comment: string;
    decision: string;
  }[];
  report: string;
  feedback: string;
  /** Citizen only: whether the complaint can still be changed, and its current editable values. */
  editable?: boolean;
  edit?: { category: string; incident_date: string; platform: string; description: string; amount: string };
  /** Changes the complainant made after submitting, oldest first. */
  revisions?: Revision[];
  ledger: {
    issues: string[];
    out: number;
    incoming: number;
    net: number | null;
    gap: number | null;
    rows: (Entry & {
      source: string;
      receipts: string[];
      duplicates: string[];
    })[];
  };
};

export type Revision = { at: string; reason: string; changes: Record<string, { from: string | number | null; to: string | number | null }> };
const revisionsOut = (rs: Json[] = []): Revision[] => rs.map((r) => ({ at: stamp(r.at), reason: r.reason || "", changes: r.changes || {} }));
const FIELD_NAME: Record<string, string> = { category: "Category", incident_date: "Date", platform: "Platform", description: "Description", amount: "Amount" };
export const fieldName = (k: string) => FIELD_NAME[k] || humanize(k);
export const revisionValue = (k: string, v: string | number | null) => (v === null || v === "" ? "(empty)" : k === "category" ? categoryLabel(String(v)) : String(v));

/*
 * Adapter: this UI was designed around a compact "UI API" (`/session`, `/cases/{id}/review`, ...).
 * The CyberKaaval backend exposes a general REST API (see docs/API.md). `api()` keeps the UI's
 * call signature and translates each call to the backend endpoints, so the screens stay unchanged
 * and the backend stays usable by any other client.
 */
export const base: string = import.meta.env.VITE_API_URL || "/api";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function http<T = Json>(
  method: string,
  path: string,
  body?: object | FormData,
  opts: { blob?: boolean; signal?: AbortSignal; keepalive?: boolean } = {},
): Promise<T> {
  const headers = new Headers();
  if (sessionStorage.token) headers.set("Authorization", "Bearer " + sessionStorage.token);
  if (body && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
  const r = await fetch(base + path, {
    method,
    headers,
    signal: opts.signal,
    keepalive: opts.keepalive,
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  if (r.status === 401 && !path.startsWith("/auth/")) {
    sessionStorage.clear();
    location.reload();
  }
  if (!r.ok) {
    let message = r.statusText;
    try {
      const j = await r.json();
      message = j?.error?.message || j?.detail || message;
    } catch {
      /* not JSON */
    }
    throw new HttpError(r.status, message);
  }
  if (opts.blob) return (await r.blob()) as T;
  const text = await r.text();
  return (text ? JSON.parse(text) : null) as T;
}
const get = <T = Json>(p: string, o?: { blob?: boolean; signal?: AbortSignal }) => http<T>("GET", p, undefined, o);
const post = <T = Json>(p: string, b: object | FormData = {}, o?: { signal?: AbortSignal }) => http<T>("POST", p, b, o);
const patch = <T = Json>(p: string, b: object) => http<T>("PATCH", p, b);
const del = <T = Json>(p: string) => http<T>("DELETE", p);
/** Optional parts of a view: a failing secondary endpoint should not blank the whole case. */
const opt = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

// ---------------------------------------------------------------- labels

const CATEGORY: Record<string, string> = {
  investment_fraud: "Investment fraud",
  job_scam: "Job scam",
  impersonation: "Impersonation",
  payment_dispute: "Payment dispute",
  harassment: "Harassment",
  other: "Other",
};
const humanize = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ") : "");
const categoryLabel = (k: string) => CATEGORY[k] || humanize(k);
const categoryKey = (label: string) =>
  Object.entries(CATEGORY).find(([, v]) => v === label)?.[0] || (label ? label.toLowerCase().replace(/ /g, "_") : "other");

const CASE_STATUS: Record<string, string> = {
  submitted: "Submitted",
  under_review: "Investigating",
  awaiting_citizen: "Awaiting clarification",
  report_in_progress: "In review",
  closed_demo: "Closed",
};
const REPORT_STATUS: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted to reviewer",
  in_review: "In review",
  awaiting_clarification: "Awaiting clarification",
  pending_approval: "Pending approval",
  approved: "Approved",
  returned: "Changes requested",
};
/** The UI shows one status per case; an open report overrides the case status. */
function uiStatus(caseStatus: string, latestReport?: { status: string }) {
  const r = latestReport?.status;
  if (r === "approved") return "Approved";
  if (r === "returned" || r === "awaiting_clarification") return "Changes requested";
  if (r === "submitted" || r === "in_review" || r === "pending_approval") return "Pending approval";
  return CASE_STATUS[caseStatus] || humanize(caseStatus);
}
const stamp = (iso?: string | null) => (iso ? iso.replace("T", " ").slice(0, 16) : "");
const KIND_LABEL: Record<string, string> = {
  reported: "Allegation",
  record: "Checked record",
  calculation: "Calculation",
  association: "Possible link",
  gap: "Not established",
};
const src = (evidenceId: string, location: string) => `${evidenceId} · ${location}`;
const paiseFrom = (formatted?: string | null) => {
  if (!formatted) return null;
  const n = Number(formatted.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

/** The backend's answer payload → the UI's list of claims (kind label, sources, gaps, withheld). */
function claimsFrom(p: Json): Claim[] {
  if (!p) return [];
  const claims: Claim[] = (p.claims || []).map((c: Json) => ({
    text: `${KIND_LABEL[c.kind] ? KIND_LABEL[c.kind] + ": " : ""}${c.text}`,
    sources: (c.citations || []).map((x: Json) => src(x.evidence_id, x.location)),
  }));
  for (const q of p.open_questions || []) claims.push({ text: "Still to verify: " + q, sources: [] });
  if (p.withheld?.length)
    claims.push({
      text: `${p.withheld.length} statement(s) withheld because no supplied record supports them.`,
      sources: [],
    });
  if (p.mode)
    claims.push({
      text: `Answer status: ${p.status} · ${p.mode === "live" ? "Gemini " + (p.model || "") : "local demo engine (not a live model)"}`,
      sources: [],
    });
  return claims;
}

// ---------------------------------------------------------------- per-case lookup tables

/** Filled when a case is loaded; lets UI actions that use list positions reach backend ids. */
const lookup = {
  ref: "",
  codes: new Map<number, string>(), // evidence db id → code (E01)
  fields: new Map<string, number>(), // `${evidenceDbId}:${index}` → extracted field id
};

// ---------------------------------------------------------------- session

const ACCOUNT_FOR_ROLE: Record<string, string> = {
  investigator: "investigator",
  reviewer: "reviewer",
  citizen: "citizen",
};
function uiRole(user: Json, asked?: string) {
  if (user.role === "citizen") return "citizen";
  if (user.role === "reviewer") return "reviewer";
  if (user.read_only) return "sample";
  return asked === "second" ? "second" : "investigator";
}
async function session(body: Json) {
  let res: Json;
  if (typeof body.role === "string") {
    res = await post("/auth/demo-login", { account: ACCOUNT_FOR_ROLE[body.role] || body.role });
  } else {
    const username = String(body.username || "").trim();
    const email = username.includes("@") ? username : `${username.toLowerCase()}@citizen.cyberkaaval-demo.in`;
    if (body.register)
      await post("/auth/register", { email, name: username + " (fictional)", password: body.password, preferred_language: localStorage.lang === "ta" ? "ta" : "en" });
    res = await post("/auth/login", { email, password: body.password });
  }
  sessionStorage.removeItem("draftId"); // a cached draft id belongs to whoever was signed in before
  return { token: res.token, role: uiRole(res.user, body.role), account: res.user.email, name: res.user.name };
}

// ---------------------------------------------------------------- case list and detail

async function caseList(): Promise<Summary[]> {
  if (sessionStorage.role === "citizen") {
    const mine = await get<Json[]>("/my/cases");
    return mine.map((c) => ({
      id: c.ref,
      category: categoryLabel(c.category),
      created: c.created_at,
      status: CASE_STATUS[c.status] || humanize(c.status),
      reported: paiseFrom(c.reported_amount),
    }));
  }
  const r = await get("/cases");
  // Cases with a report in progress take their status from the latest report, as in the case view.
  const latest = await Promise.all(
    r.items.map((c: Json) => (c.status === "report_in_progress" ? opt(get<Json[]>(`/cases/${c.ref}/reports`).then((l) => l[0]), undefined) : undefined)),
  );
  return r.items.map((c: Json, i: number) => ({
    id: c.ref,
    category: categoryLabel(c.category),
    created: c.created_at,
    status: uiStatus(c.status, latest[i]),
    reported: c.reported_amount_paise,
    agent: c.investigator === sessionStorage.name ? sessionStorage.role : c.investigator,
  }));
}

async function citizenDetail(ref: string): Promise<Detail> {
  const c = await get(`/my/cases/${ref}`);
  lookup.ref = ref;
  lookup.codes.clear();
  lookup.fields.clear();
  const history: Detail["history"] = c.status_history.map((h: Json) => ({
    event: CASE_STATUS[h.status] || humanize(h.status),
    stamp: stamp(h.at),
    body: h.note || "",
    actor: "",
  }));
  for (const q of c.clarifications || []) {
    history.push({ event: "ask", stamp: stamp(q.asked_at), body: q.question, actor: "Investigator" });
    if (q.answer) history.push({ event: "reply", stamp: stamp(q.answered_at || q.asked_at), body: q.answer, actor: "You" });
  }
  history.sort((a, b) => a.stamp.localeCompare(b.stamp));
  return {
    id: c.ref,
    category: categoryLabel(c.category),
    created: c.created_at,
    status: CASE_STATUS[c.status] || humanize(c.status),
    reported: paiseFrom(c.reported_amount),
    revision: 0,
    description: c.description || "",
    meta: { platform: c.platform || "", when: c.incident_date || "", language: "" },
    files: (c.files || []).map((f: Json, i: number) => ({ id: -(i + 1), eid: f.id, state: "received", lang: "", hash: "", name: f.filename, entries: [] })),
    messages: [],
    history,
    versions: [],
    report: "",
    feedback: "",
    editable: !!c.editable,
    edit: {
      category: c.category,
      incident_date: c.incident_date || "",
      platform: c.platform || "",
      description: c.description || "",
      amount: c.reported_amount_paise == null ? "" : String(c.reported_amount_paise / 100),
    },
    revisions: revisionsOut(c.revisions),
    ledger: undefined as unknown as Detail["ledger"], // citizens do not see the investigator ledger
  };
}

function entryFromField(f: Json, excerpt?: Json): Entry {
  const e = f.effective || {};
  const kind = f.field_type === "statement_entry" ? "statement" : f.field_type === "payment_receipt" ? "receipt" : "event";
  const direction =
    f.field_type === "payment_request" ? "request" : kind !== "event" && (e.direction === "debit" || e.direction === "credit") ? e.direction : "event";
  return {
    location: f.location,
    text: f.visible_text || excerpt?.text || "",
    translation: excerpt?.translation || "",
    reference: e.reference || "",
    date: e.date || null,
    kind,
    direction,
    paise: e.amount_paise ?? null,
    decision: f.review_status === "accepted" || f.review_status === "corrected" ? "checked" : f.review_status === "rejected" ? "rejected" : "pending",
  };
}

async function staffDetail(ref: string): Promise<Detail> {
  const P = `/cases/${ref}`;
  const [ov, evidence, tx, act, notes, clar, threads, reports, revs] = await Promise.all([
    get(P),
    get<Json[]>(P + "/evidence"),
    opt(get(P + "/transactions"), null),
    opt(get(P + "/activity"), { audit: [], status_history: [] }),
    opt(get<Json[]>(P + "/notes"), []),
    opt(get<Json[]>(P + "/clarifications"), []),
    opt(get<Json[]>(P + "/threads"), []),
    opt(get<Json[]>(P + "/reports"), []),
    opt(get<Json[]>(P + "/revisions"), []),
  ]);
  const excerpts = await Promise.all(evidence.map((e) => opt(get(`${P}/evidence/${e.id}/excerpts`), { excerpts: [] })));
  const threadMsgs = await Promise.all(threads.map((t) => opt(get<Json[]>(`/threads/${t.id}/messages`), [])));
  const reportDetails = await Promise.all(reports.map((r) => opt(get(`/reports/${r.id}`), r)));

  lookup.ref = ref;
  lookup.codes.clear();
  lookup.fields.clear();
  const fieldById = new Map<number, Json>();
  const files: Evidence[] = evidence.map((e, n) => {
    lookup.codes.set(e.db_id, e.id);
    const ex = excerpts[n].excerpts || [];
    const entries = (e.fields || []).map((f: Json, i: number) => {
      lookup.fields.set(`${e.db_id}:${i}`, f.id);
      fieldById.set(f.id, f);
      return entryFromField(f, ex.find((x: Json) => x.loc_type === f.loc_type && x.loc_index === f.loc_index));
    });
    return { id: e.db_id, eid: e.id, state: e.state, lang: e.language || "", hash: e.sha256, name: e.filename, entries };
  });

  // Ledger: distinct statement movements, receipts that corroborate them, totals computed by the backend (paise).
  const totals = ov.totals;
  const issues: string[] = [...(ov.missing_information || [])];
  for (const r of tx?.conflicts || []) issues.push(`Conflict on ${r.reference || "a transfer"}: ${r.receipts.map((x: Json) => x.reason).filter(Boolean).join(" ")}`);
  for (const r of tx?.possible || []) issues.push(`Possible receipt match for ${r.reference || r.amount} needs review.`);
  if (totals.pending_reviews) issues.push(`${totals.pending_reviews} extracted value(s) still need review against their source.`);
  const rows = (tx?.transactions || []).map((t: Json) => {
    const s = t.statement_source;
    const first = t.receipts?.[0];
    const field = s ? fieldById.get(s.field_id) : undefined;
    return {
      location: s?.location || first?.location || "",
      text: `${t.date || "undated"} ${t.reference || ""} ${t.direction} ${t.amount}`.trim(),
      translation: "",
      reference: t.reference || "",
      date: t.date || null,
      kind: t.basis === "statement" ? "statement" : "receipt",
      direction: t.direction,
      paise: t.amount_paise,
      decision: field ? entryFromField(field).decision : "pending",
      source: s ? src(s.evidence_id, s.location) : first ? src(first.evidence_id, first.location) : "",
      receipts: (t.receipts || []).filter((x: Json) => x.resolution !== "rejected" && (s || x !== first)).map((x: Json) => src(x.evidence_id, x.location)),
      duplicates: [] as string[],
    };
  });

  // Ask CyberKaaval history, one entry per answered question.
  const messages: Msg[] = [];
  threads.forEach((t, n) => {
    let lastQuestion = "";
    for (const m of threadMsgs[n]) {
      if (m.role === "user") lastQuestion = m.content;
      else if (m.role === "assistant" && m.payload)
        messages.push({
          id: m.id,
          thread: t.title,
          question: m.payload.question || lastQuestion,
          answer: JSON.stringify(claimsFrom(m.payload)),
          feedback: m.feedback === "up" ? "helpful" : m.feedback === "down" ? "incorrect" : undefined,
          revision: m.payload.data_version ?? 0,
        });
    }
  });

  // Activity: audit trail (without page views), status changes, notes and clarifications.
  const history: Detail["history"] = [
    ...(act.audit || [])
      .filter((a: Json) => !String(a.action).startsWith("view"))
      .map((a: Json) => ({ event: humanize(a.action), stamp: stamp(a.at), body: a.detail || "", actor: a.actor || "" })),
    ...(act.status_history || []).map((h: Json) => ({ event: CASE_STATUS[h.status] || humanize(h.status), stamp: stamp(h.at), body: h.note || "", actor: h.actor || "" })),
    ...notes.map((x: Json) => ({ event: x.kind === "issue" ? "Flagged issue" : "Private note", stamp: stamp(x.created_at || x.at), body: x.text || x.body || "", actor: x.author || x.actor || "" })),
    ...clar.map((x: Json) => ({ event: "ask", stamp: stamp(x.asked_at), body: x.question + (x.answer ? " → " + x.answer : ""), actor: x.author || "" })),
  ].sort((a, b) => a.stamp.localeCompare(b.stamp));

  // Report versions, newest first.
  const versions = reportDetails.map((r: Json) => {
    const last = (r.actions || []).at(-1);
    return {
      version: r.version,
      text: r.content?.investigator_text || r.content?.narrative?.en || "",
      comment: last?.comment || "",
      decision: REPORT_STATUS[r.status] || humanize(r.status),
    };
  });
  const latest = reportDetails[0];
  const returned = reportDetails.find((r: Json) => r.status === "returned");
  const c = ov.case;
  return {
    id: c.ref,
    category: categoryLabel(c.category),
    created: c.created_at,
    status: uiStatus(c.status, latest),
    reported: c.reported_amount_paise,
    agent: ov.permissions?.can_edit && !["reviewer", "sample"].includes(sessionStorage.role) ? sessionStorage.role : c.investigator,
    revision: c.data_version,
    description: c.narrative || "",
    meta: { platform: c.platform || "", when: c.incident_date || "", language: c.narrative_language === "ta" ? "Tamil" : "English", city: c.city || "" },
    files,
    messages,
    history,
    versions,
    report: latest ? latest.content?.investigator_text || "" : "",
    feedback: latest?.status === "returned" && returned ? `Returned for changes: ${(returned.actions || []).at(-1)?.comment || ""}` : "",
    revisions: revisionsOut(revs),
    ledger: {
      issues,
      out: totals.out_paise,
      incoming: totals.in_paise,
      net: totals.statement_available ? totals.net_outflow_paise : null,
      gap: totals.statement_available ? totals.difference_paise : null,
      rows,
    },
  };
}

// ---------------------------------------------------------------- case actions ("/review")

async function latestReport(ref: string) {
  const list = await get<Json[]>(`/cases/${ref}/reports`);
  return list[0];
}
async function walk(reportId: number, from: string, path: string[], comment: string) {
  const i = path.indexOf(from);
  for (const to of path.slice(i + 1)) await post(`/reports/${reportId}/transition`, { to, comment: to === path.at(-1) ? comment : "" });
}
async function jobsFor(ref: string, evidenceDbId: number) {
  const jobs = await get<Json[]>(`/cases/${ref}/jobs`);
  return jobs.filter((j) => j.kind === "analyze_evidence" && j.target_id === evidenceDbId);
}

async function review(ref: string, b: Json) {
  const P = `/cases/${ref}`;
  const text = String(b.text || "").trim();
  const need = (what: string) => {
    if (!text) throw new Error(`Write ${what} first.`);
  };
  const code = b.fid != null ? lookup.codes.get(b.fid) : undefined;
  switch (b.action) {
    case "note":
      need("a note");
      return post(P + "/notes", { text, kind: "note" });
    case "flag":
      need("the issue");
      return post(P + "/notes", { text, kind: "issue" });
    case "ask":
      need("the question for the citizen");
      return post(P + "/clarifications", { question: text });
    case "begin":
      return post(P + "/status", { status: "under_review", note: text || "An investigator is reviewing the files." });
    case "reopen": {
      need("the reason for reopening");
      await post(P + "/reports", {});
      return post(P + "/status", { status: "under_review", note: text });
    }
    case "reply": {
      const mine = await get(`/my/cases/${ref}`);
      const open = (mine.clarifications || []).filter((q: Json) => !q.answer).at(-1);
      if (!open) throw new Error("There is no open question from the investigator.");
      need("your reply");
      return post(`/my/cases/${ref}/clarifications/${open.id}/answer`, { answer: text });
    }
    case "submit": {
      need("the report");
      const rv = await post(P + "/reports", { text });
      return post(`/reports/${rv.id}/transition`, { to: "submitted" });
    }
    case "approve": {
      const rv = await latestReport(ref);
      if (!rv) throw new Error("No report to approve.");
      return walk(rv.id, rv.status, ["submitted", "in_review", "pending_approval", "approved"], text);
    }
    case "return": {
      need("review comments explaining what to change");
      const rv = await latestReport(ref);
      if (!rv) throw new Error("No report to return.");
      if (rv.status === "submitted") await post(`/reports/${rv.id}/transition`, { to: "in_review" });
      return post(`/reports/${rv.id}/transition`, { to: "returned", comment: text });
    }
    case "accept":
    case "reject":
    case "correct": {
      const fieldId = lookup.fields.get(`${b.fid}:${b.index}`);
      if (!fieldId) throw new Error("This record changed. Refresh the case and try again.");
      const body: Json = { action: b.action, reason: text };
      if (b.action === "correct") {
        const e: Entry = b.entry;
        body.corrected = {
          date: e.date || null,
          reference: e.reference || null,
          amount: e.paise == null ? null : (e.paise / 100).toFixed(2),
          direction: e.direction === "debit" || e.direction === "credit" ? e.direction : null,
        };
      }
      return post(`${P}/fields/${fieldId}/review`, body);
    }
    case "extract":
      if (!code) throw new Error("Unknown file.");
      return post(`${P}/evidence/${code}/analyze`, { confirm_synthetic: !!b.confirm });
    case "retry": {
      if (!code) throw new Error("Unknown file.");
      const failed = (await jobsFor(ref, b.fid)).find((j) => j.status === "failed");
      return failed ? post(`/jobs/${failed.id}/retry`) : post(`${P}/evidence/${code}/analyze`, { confirm_synthetic: false });
    }
    case "cancel": {
      const running = (await jobsFor(ref, b.fid)).find((j) => j.status === "queued" || j.status === "running");
      if (!running) return null;
      return post(`/jobs/${running.id}/cancel`);
    }
    default:
      throw new Error(`Unsupported action: ${b.action}`);
  }
}

// ---------------------------------------------------------------- assistant

async function threadByTitle(ref: string, title: string) {
  const list = await get<Json[]>(`/cases/${ref}/threads`);
  return list.find((t) => t.title === title) || (await post(`/cases/${ref}/threads`, { title }));
}

async function chat(ref: string, b: Json, signal?: AbortSignal): Promise<Claim[]> {
  if (b.task === "report") {
    // "Draft from checked records": refresh the draft version from reviewed data and return its sections as text.
    const rv = await post(`/cases/${ref}/reports`, {});
    const c = rv.content;
    const out: Claim[] = [{ text: b.tamil ? c.narrative.ta : c.narrative.en, sources: [] }];
    for (const t of c.transactions) out.push({ text: `${t.date || "undated"} · ${t.reference || "—"} · ${t.direction} · ${t.amount}`, sources: t.sources.map((s: string) => s.replace(" ", " · ")) });
    for (const f of c.findings) for (const cl of f.claims || []) out.push({ text: cl.text, sources: (cl.citations || []).map((x: Json) => src(x.evidence_id, x.location)) });
    for (const g of c.unresolved) out.push({ text: "Unresolved: " + g, sources: [] });
    return out;
  }
  const t = await threadByTitle(ref, b.thread || "General");
  const m = await post(`/threads/${t.id}/ask`, { question: b.text }, { signal });
  return claimsFrom(m.payload);
}

async function threads(ref: string, b: Json) {
  if (b.message != null) return post(`/messages/${b.message}/feedback`, { value: b.feedback === "helpful" ? "up" : "down" });
  const t = await threadByTitle(ref, b.thread);
  if (b.delete) return del(`/threads/${t.id}`);
  if (b.rename) return patch(`/threads/${t.id}`, { title: b.rename });
  return t;
}

// ---------------------------------------------------------------- downloads

/** Renders the report PDF if needed and returns its report version. */
async function readyPdf(ref: string): Promise<Json> {
  const list = await get<Json[]>(`/cases/${ref}/reports`);
  const rv = list.find((r) => r.status === "approved") || list[0];
  if (!rv) throw new Error("No report to export.");
  if (rv.pdf_status !== "ready") {
    await post(`/reports/${rv.id}/render`);
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const now = await get(`/reports/${rv.id}`);
      if (now.pdf_status === "ready") break;
      if (now.pdf_status === "failed") throw new Error("PDF rendering failed. Try again.");
    }
  }
  return rv;
}

async function exportPdf(ref: string): Promise<Blob> {
  const rv = await readyPdf(ref);
  return get<Blob>(`/reports/${rv.id}/pdf`, { blob: true });
}

/**
 * A short-lived download URL for the report PDF. Browsers (and embedded browser views) save a file
 * reliably when they open a URL that answers "attachment", but often ignore a script clicking a link
 * to an in-memory copy, which is how the PDF was downloaded before.
 */
async function exportPdfLink(ref: string): Promise<{ url: string }> {
  const rv = await readyPdf(ref);
  const r = await post(`/reports/${rv.id}/pdf-link`);
  return { url: base.replace(/\/api$/, "") + r.url };
}

async function fileBlob(ref: string, id: number): Promise<Blob> {
  if (sessionStorage.role === "citizen") throw new Error("Your files were received. The investigator opens the originals in the case workspace.");
  const code = lookup.codes.get(id);
  if (!code) throw new Error("Unknown file. Refresh the case.");
  return get<Blob>(`/cases/${ref}/evidence/${code}/file`, { blob: true });
}

// ---------------------------------------------------------------- citizen draft and submission

const LANG_TO = (l?: string) => (l === "Tamil" ? "ta" : "en");
const extrasKey = (id: number | string) => `ck-draft-${id}`;

async function draftId(): Promise<number> {
  if (sessionStorage.draftId) return Number(sessionStorage.draftId);
  const list = await get<Json[]>("/drafts");
  const d = list[0] || (await post("/drafts"));
  sessionStorage.draftId = String(d.id);
  return d.id;
}
/** Runs fn with the current draft id. If that draft is gone (deleted or already submitted
 *  in another tab), forgets the cached id and retries once with the citizen's current draft. */
async function withDraft<T>(fn: (id: number) => Promise<T>): Promise<T> {
  try {
    return await fn(await draftId());
  } catch (e) {
    if (!(e instanceof HttpError) || ![404, 409].includes(e.status)) throw e;
    sessionStorage.removeItem("draftId");
    return fn(await draftId());
  }
}
function draftPatch(d: Record<string, string>) {
  return {
    category: categoryKey(d.category || "Other"),
    incident_date: d.when ? d.when.slice(0, 40) : null,
    description: d.description || null,
    amount: d.amount ? String(d.amount) : null,
    platform: d.platform ? d.platform.slice(0, 80) : null,
    preferred_language: LANG_TO(d.language),
    original_text: d.original ? d.original.slice(0, 5000) : null,
    writing_language: d.language || null,
  };
}
async function loadDraft() {
  return withDraft(async (id) => {
    const d = await get(`/drafts/${id}`);
    const f = d.fields || {};
    const out: Record<string, string> = {};
    const key = JSON.parse(localStorage.getItem(extrasKey(id)) || "{}").key;
    if (key) out.key = key;
    if (f.category) out.category = categoryLabel(f.category);
    if (f.description) out.description = f.description;
    if (f.amount) out.amount = String(f.amount);
    if (f.platform) out.platform = f.platform;
    if (f.incident_date) out.when = f.incident_date;
    if (f.original_text) out.original = f.original_text;
    if (f.writing_language) out.language = f.writing_language;
    else if (f.preferred_language) out.language = f.preferred_language === "ta" ? "Tamil" : "English";
    return out;
  });
}
async function saveDraft(d: Record<string, string>) {
  return withDraft(async (id) => {
    localStorage.setItem(extrasKey(id), JSON.stringify({ key: d.key }));
    return patch(`/drafts/${id}`, draftPatch(d));
  });
}
/** Last-chance save while the page is closing: a keepalive request outlives the page. */
export function flushDraft(d: Record<string, string>) {
  const id = sessionStorage.draftId;
  if (!id) return;
  http("PATCH", `/drafts/${id}`, draftPatch(d), { keepalive: true }).catch(() => undefined);
}

export type DraftFile = { sha: string; name: string; size: number; mime: string };
const draftFiles = (d: Json): DraftFile[] =>
  (d.attachments || []).map((a: Json) => ({ sha: a.sha256, name: a.filename, size: a.size, mime: a.mime }));
async function uploadDraftFiles(form: FormData) {
  return withDraft(async (id) => {
    const r = await post(`/drafts/${id}/files`, form);
    const bad = (r.results || []).filter((x: Json) => !x.ok);
    if (bad.length) throw new Error(bad.map((x: Json) => `${x.filename}: ${x.error?.message || "rejected"}`).join(" "));
    return draftFiles(r.draft);
  });
}
/** The citizen's unsubmitted draft for the "Draft in progress" card, without creating one. */
async function draftSummary() {
  const list = await get<Json[]>("/drafts");
  const d = list[0];
  if (!d) return null;
  const f = d.fields || {};
  const touched = f.description || f.original_text || f.platform || f.amount || f.incident_date || (d.attachments || []).length;
  if (!touched) return null;
  sessionStorage.draftId = String(d.id);
  return {
    id: d.id,
    category: f.category ? categoryLabel(f.category) : "",
    text: (f.description || f.original_text || "").slice(0, 140),
    files: (d.attachments || []).length,
    updated: d.updated_at,
  };
}
async function deleteDraft() {
  const id = sessionStorage.draftId || (await get<Json[]>("/drafts"))[0]?.id;
  if (id) await del(`/drafts/${id}`);
  if (id) localStorage.removeItem(extrasKey(id));
  sessionStorage.removeItem("draftId");
  return null;
}
async function intake(b: Json) {
  const id = await draftId();
  const m = await post(`/drafts/${id}/chat`, { message: b.text });
  const u = m.payload?.proposed_updates || {};
  return {
    reply: m.content,
    category: u.category ? categoryLabel(u.category) : "",
    platform: u.platform || "",
    when: [u.incident_date, u.incident_time].filter(Boolean).join(" "),
    amount: u.amount || "",
    summary: u.description || "",
  };
}
async function submitComplaint(form: FormData) {
  const d = JSON.parse(String(form.get("payload") || "{}"));
  const id = await draftId();
  await patch(`/drafts/${id}`, draftPatch(d));
  const files = form.getAll("files");
  if (files.length) {
    const up = new FormData();
    files.forEach((f) => up.append("files", f));
    const r = await post(`/drafts/${id}/files`, up);
    const bad = (r.results || []).filter((x: Json) => !x.ok);
    if (bad.length) throw new Error(bad.map((x: Json) => x.error?.message || "A file was rejected.").join(" "));
  }
  const s = await post(`/drafts/${id}/submit`, { confirm_synthetic: true });
  localStorage.removeItem(extrasKey(id));
  sessionStorage.removeItem("draftId");
  return { id: s.case_ref };
}

// ---------------------------------------------------------------- router

// Kaaval Thunai help assistant: public, needs no sign-in and never receives case data.
export type HelpReply = { bot: string; reply: string; language: string; suggestions: string[]; mode: "live" | "local" };
/** Citizen: change a submitted complaint. Only the fields that differ are recorded as a revision. */
export function editMyCase(ref: string, body: Record<string, string>) {
  return patch(`/my/cases/${ref}`, body);
}

/** Citizen: add evidence files to a submitted complaint. Returns per-file results. */
export async function addMyCaseFiles(ref: string, files: File[]) {
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  form.append("confirm_synthetic", "true");
  const r = await post(`/my/cases/${ref}/files`, form);
  return (r.results || []) as { filename: string; ok: boolean; duplicate?: boolean; error?: { message?: string } }[];
}

// ---------------------------------------------------------------- cross-case matches, letters and emails

export type CrossCaseResult = {
  cases_checked: number;
  notice: string;
  matches: {
    type: string;
    label: string;
    value: string;
    same_complainant: boolean;
    cases: { ref: string; title: string; complainant: string; sources: { evidence_id: string; location: string; file: string | null; text: string }[] }[];
  }[];
};
/** Shared identifiers across the officer's cases; with a case, only the ones that case holds. */
export const crossCase = (ref?: string) => get<CrossCaseResult>(ref ? `/cases/${ref}/cross-case` : "/cross-case");

export type DocTemplate = { id: string; kind: "letter" | "email"; name: string; subject: string; body: string; builtin: boolean };
export type DocDraft = {
  id: number;
  case_ref: string;
  kind: "letter" | "email";
  recipient: string;
  subject: string;
  body: string;
  author: string;
  can_edit: boolean;
  unfilled: string[];
  outdated: boolean;
  updated_at: string;
};
export const listTemplates = () => get<{ templates: DocTemplate[]; placeholders: { name: string; label: string }[] }>("/doc-templates");
export const saveTemplate = ({ id, kind, name, subject, body }: Omit<DocTemplate, "builtin">) =>
  id ? patch<DocTemplate>(`/doc-templates/${id}`, { kind, name, subject, body }) : post<DocTemplate>("/doc-templates", { kind, name, subject, body });
export const deleteTemplate = (id: string) => del(`/doc-templates/${id}`);
export const listDocs = (ref: string) => get<DocDraft[]>(`/cases/${ref}/documents`);
export const createDoc = (ref: string, template_id: string) => post<DocDraft>(`/cases/${ref}/documents`, { template_id });
export const saveDoc = (id: number, body: { recipient: string; subject: string; body: string }) => patch<DocDraft>(`/documents/${id}`, body);
export const deleteDoc = (id: number) => del(`/documents/${id}`);
const absolute = (url: string) => base.replace(/\/api$/, "") + url;
export const docLink = async (id: number) => absolute((await post(`/documents/${id}/link`)).url);

/** Download URL for the approved report as Word, or the latest version if none is approved. */
async function exportDocxLink(ref: string): Promise<{ url: string }> {
  const list = await get<Json[]>(`/cases/${ref}/reports`);
  const rv = list.find((r) => r.status === "approved") || list[0];
  if (!rv) throw new Error("No report to export.");
  return { url: absolute((await post(`/reports/${rv.id}/docx-link`)).url) };
}

export function helpChat(body: { message: string; history: { role: "user" | "assistant"; content: string }[]; language: "en" | "ta"; page: string }) {
  return http<HelpReply>("POST", "/help/chat", body);
}

export async function api<T>(path: string, body?: object, binary = false, signal?: AbortSignal): Promise<T> {
  const b = body as Json;
  const r = await route(path, b, binary, signal);
  return r as T;
}

async function route(path: string, b: Json, binary: boolean, signal?: AbortSignal): Promise<unknown> {
  if (path === "/config") {
    const c = await get("/config");
    return { demo: !!c.demo_mode, mode: c.ai_mode === "live" ? "Live Gemini" : "Local demo", ready: c.ai_mode !== "live" || !!c.live_ai_configured };
  }
  if (path === "/session") return session(b);
  if (path === "/logout") {
    await opt(post("/auth/logout"), null);
    sessionStorage.removeItem("draftId");
    return null;
  }
  if (path === "/draft") return b ? saveDraft(b) : loadDraft();
  if (path === "/draft/summary") return draftSummary();
  if (path === "/draft/delete") return deleteDraft();
  if (path === "/draft/files") return b instanceof FormData ? uploadDraftFiles(b) : withDraft(async (id) => draftFiles(await get(`/drafts/${id}`)));
  if (path === "/draft/remove-file") return withDraft(async (id) => draftFiles(await del(`/drafts/${id}/files/${b.sha}`)));
  const df = path.match(/^\/draft\/files\/([0-9a-f]+)$/);
  if (df) return withDraft((id) => get(`/drafts/${id}/files/${df[1]}`, { blob: true }));
  if (path === "/intake") return intake(b);
  if (path === "/cases") return b instanceof FormData ? submitComplaint(b) : caseList();

  const m = path.match(/^\/cases\/([^/]+)(?:\/(.+))?$/);
  if (m) {
    const [, ref, rest] = m;
    if (!rest) return sessionStorage.role === "citizen" ? citizenDetail(ref) : staffDetail(ref);
    if (rest === "review") return review(ref, b);
    if (rest === "chat") return chat(ref, b, signal);
    if (rest === "threads") return threads(ref, b);
    if (rest === "export") return exportPdf(ref);
    if (rest === "export-link") return exportPdfLink(ref);
    if (rest === "docx-link") return exportDocxLink(ref);
    if (rest === "acknowledgement") return get(`/my/cases/${ref}/acknowledgement`, { blob: true });
    const f = rest.match(/^files\/(-?\d+)$/);
    if (f && binary) return fileBlob(ref, Number(f[1]));
  }
  throw new Error(`Not available in this build: ${path}`);
}
