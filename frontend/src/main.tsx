import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ShieldCheck,
  Languages,
  UserRound,
  ArrowRight,
  FolderOpen,
  FileText,
  SearchCheck,
  ClipboardCheck,
  FlaskConical,
  ChevronRight,
  ArrowLeft,
  Download,
  LogOut,
  Calculator,
  ScanLine,
  Contrast,
  RefreshCw,
  UploadCloud,
  LayoutDashboard,
  Network,
  History,
  MessagesSquare,
  ListChecks,
  Clock3,
  Files,
  Plus,
  Trash2,
  PencilLine,
  Waypoints,
  FileSignature,
} from "lucide-react";
import "@fontsource-variable/manrope";
import "./style.css";
import { LinkGraph } from "./LinkGraph";
import { HelpBot } from "./HelpBot";
import { CrossCase, Documents, saveFile } from "./CaseTools";
import { addMyCaseFiles, api, editMyCase, fieldName, flushDraft, revisionValue, type Summary, type Detail, type DraftFile, type Revision } from "./api";

const money = (p: number | null) =>
  p == null
    ? "—"
    : "₹" + (p / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const roles = {
  investigator: "Assigned investigator",
  reviewer: "Reviewing officer",
  citizen: "Citizen",
};
const tabIcons: Record<string, typeof Files> = {
  Overview: LayoutDashboard,
  Evidence: Files,
  Transactions: Calculator,
  Timeline: Clock3,
  "Link graph": Network,
  "Ask CyberKaaval": MessagesSquare,
  "Cross-case": Waypoints,
  Documents: FileSignature,
  Reports: ListChecks,
  Activity: History,
};
type DraftCard = { id: number; category: string; text: string; files: number; updated: string };

function App() {
  const [ta, lang] = useState(localStorage.lang === "ta");
  const [large, setLarge] = useState(false);
  const [contrast, setContrast] = useState(false);
  useEffect(() => {
    document.documentElement.lang = ta ? "ta" : "en";
  }, [ta]);
  useEffect(() => {
    document.body.classList.toggle("large", large);
    document.body.classList.toggle("contrast", contrast);
  }, [large, contrast]);
  const t = (en: string, tm: string) => (ta ? tm : en);
  const [page, go] = useState(sessionStorage.role ? "list" : "home"),
    [list, items] = useState<Summary[]>([]),
    [c, select] = useState<Detail>(),
    [busy, wait] = useState(false),
    [error, err] = useState(""),
    [cfg, config] = useState({ demo: true, mode: "", ready: true }),
    [query, filter] = useState(""),
    [status, state] = useState(""),
    [day, daySet] = useState(""),
    [category, cat] = useState(""),
    [agent, assign] = useState(""),
    [draft, draftCard] = useState<DraftCard | null>(null),
    [jump, setJump] = useState<{ ref: string; source: string }>();
  const role = sessionStorage.role as keyof typeof roles;
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);
  const notice = t(
    "Demo · Synthetic data only · No official complaint is filed",
    "மாதிரி · கற்பனைத் தரவு மட்டும் · அதிகாரப்பூர்வ புகார் பதிவு செய்யப்படாது",
  );
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    wait(true);
    err("");
    try {
      await fn();
    } catch (e) {
      err(String(e));
      window.scrollTo(0, 0);
    } finally {
      wait(false);
    }
  }
  async function all() {
    const citizen = sessionStorage.role === "citizen";
    const [cases, draft] = await Promise.all([
      api<Summary[]>("/cases"),
      citizen ? api<DraftCard | null>("/draft/summary").catch(() => null) : null,
    ]);
    items(cases);
    draftCard(draft);
    go("list");
    select(undefined);
  }
  async function open(id: string) {
    select(await api<Detail>("/cases/" + id));
    go("case");
  }
  /** Opens a case at one of its sources, e.g. from a cross-case match. */
  function goTo(ref: string, source: string) {
    run(async () => {
      if (c?.id !== ref) await open(ref);
      setJump({ ref, source });
    });
  }
  useEffect(() => {
    run(async () => {
      config(await api("/config"));
      if (role) await all();
    });
  }, []);
  useEffect(() => {
    if (!c?.files.some((f) => ["queued", "running"].includes(f.state))) return;
    const timer = setTimeout(() => {
      api<Detail>("/cases/" + c.id)
        .then((next) => select((old) => (old === c ? next : old)))
        .catch((e) => err(String(e)));
    }, 1000);
    return () => clearTimeout(timer);
  }, [c]);
  function login(r: string | object, create = false, sample = false) {
    run(async () => {
      const a = await api<{ token: string; role: string; account: string }>(
        "/session",
        typeof r === "string" ? { role: r } : r,
      );
      Object.assign(sessionStorage, a);
      filter("");
      state("");
      cat("");
      assign("");
      daySet("");
      if (create) go("new");
      else if (sample) await open("CK-DEMO-001");
      else await all();
    });
  }
  const newCase = () =>
    role ? go("new") : cfg.demo ? login("citizen", true) : go("login");
  const filtered = list.filter(
    (x) =>
      (!category || category === x.category) &&
      (!agent || agent === x.agent) &&
      (!status || status === x.status) &&
      x.created.startsWith(day) &&
      [x.id, x.category, x.agent]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const text = (v: string) => (ta ? translations[v] || v : v);
  const steps = [
    [
      FileText,
      t("Report an incident", "சம்பவத்தைப் பதிவு செய்க"),
      t(
        "Describe what happened in English, Tamil or Tanglish and attach your files.",
        "தமிழ், ஆங்கிலம் அல்லது தங்கிலீஷில் எழுதி ஆதாரங்களை இணைக்கவும்.",
      ),
    ],
    [
      SearchCheck,
      t("Examine evidence", "ஆதாரங்களை ஆராய்க"),
      t(
        "Trace transactions and check each finding against the original evidence.",
        "பரிவர்த்தனைகளை மூல ஆதாரங்களுடன் சரிபார்க்கவும்.",
      ),
    ],
    [
      ClipboardCheck,
      t("Review the report", "அறிக்கையை மதிப்பாய்வு செய்க"),
      t(
        "A reviewing officer checks the draft and approves it or requests changes.",
        "அதிகாரி அறிக்கைக்கு ஒப்புதல் அளிப்பார் அல்லது திருத்தம் கோருவார்.",
      ),
    ],
  ] as const;
  return (
    <>
      <header>
        <nav>
          <button
            className="brand"
            onClick={() =>
              role
                ? run(all)
                : page === "home"
                  ? window.scrollTo(0, 0)
                  : go("home")
            }
          >
            <ShieldCheck size={34} color="#42dfc7" />
            <span>
              Cyber<em>Kaaval</em>
            </span>
          </button>
          {page === "home" && (
            <div className="nav-links">
              <a href="#how">{t("How it works", "செயல்முறை")}</a>
              <a href="#faq">{t("FAQs", "கேள்விகள்")}</a>
            </div>
          )}
          <button
            className="plain"
            onClick={() => {
              localStorage.lang = ta ? "en" : "ta";
              lang(!ta);
            }}
          >
            <Languages />
            {ta ? "English" : "தமிழ்"}
          </button>
          {role ? (
            <button
              className="signin"
              onClick={() =>
                run(async () => {
                  await api("/logout", {});
                  sessionStorage.clear();
                  select(undefined);
                  items([]);
                  sessionStorage.removeItem("token");
                  go("home");
                })
              }
            >
              <LogOut />
              {t("Sign out", "வெளியேறு")}
            </button>
          ) : page === "login" ? (
            <button className="signin" onClick={() => go("home")}>
              <ArrowLeft />
              {t("Home", "முகப்பு")}
            </button>
          ) : (
            <button className="signin" onClick={() => go("login")}>
              <UserRound />
              {t("Sign in", "உள்நுழைவு")}
            </button>
          )}
        </nav>
      </header>
      {error && (
        <div role="alert">
          {error} <button onClick={() => err("")}>×</button>
        </div>
      )}
      {busy && <progress />}
      {page === "home" ? (
        <>
          <section className="hero">
            <main>
              <div>
                <small>
                  <ScanLine size={17} />
                  {t("Cybercrime investigation", "இணையக் குற்ற விசாரணை")}
                </small>
                <h1>
                  {t("Report an incident.", "சம்பவப் பதிவு.")}
                  <br />
                  <em>{t("Trace the evidence.", "ஆதார ஆய்வு.")}</em>
                </h1>
                <p>
                  {t(
                    "Document cybercrime in English or Tamil, follow transactions and review the evidence behind each finding.",
                    "இணையக் குற்றங்களைப் பதிவு செய்யவும், ஆதாரங்களைச் சரிபார்க்கவும், அறிக்கைகளை ஆய்வு செய்யவும் இருமொழித் தளம்.",
                  )}
                </p>
                <div className="row">
                  <button onClick={newCase}>
                    {t("Report an incident", "மாதிரி புகார்")} <ArrowRight />
                  </button>
                  <button
                    className="outline"
                    disabled={!cfg.demo}
                    onClick={() => login("investigator", false, true)}
                  >
                    <FolderOpen />
                    {t("Explore sample case", "மாதிரி வழக்கு")}
                  </button>
                </div>
                <div className="note">
                  <FlaskConical />
                  {notice}
                </div>
              </div>
              <img src="/trace.svg" alt="" width="640" height="540" />
            </main>
          </section>
          <section className="how" id="how">
            <h2>{t("How it works", "செயல்முறை")}</h2>
            <div className="grid">
              {steps.map(([Icon, title, desc], i) => (
                <article key={i}>
                  <span>
                    <Icon />
                  </span>
                  <b>0{i + 1}</b>
                  <h3>{title}</h3>
                  <p>{desc}</p>
                </article>
              ))}
            </div>
          </section>
          <section className="faq" id="faq">
            <h2>
              {t("Frequently asked questions", "அடிக்கடி கேட்கப்படும் கேள்விகள்")}
            </h2>
            <div>
              {[
                [
                  t(
                    "Does this file an official complaint?",
                    "இது அதிகாரப்பூர்வ புகாரா?",
                  ),
                  t(
                    "No. This is a demonstration. Use only fictional incidents involving adults. Leave out real names, IDs, passwords and one-time codes.",
                    "இல்லை. இது ஒரு மாதிரி மட்டுமே. பெரியவர்கள் தொடர்பான கற்பனைச் சம்பவங்களை மட்டும் பயன்படுத்தவும். உண்மையான பெயர்கள், அடையாள எண்கள் அல்லது கடவுச்சொற்களைச் சேர்க்க வேண்டாம்.",
                  ),
                ],
                [
                  t("What evidence can I attach?", "எந்தக் கோப்புகளை இணைக்கலாம்?"),
                  t(
                    "Attach up to six fictional files in PNG, JPG, PDF, CSV or TXT format. Keep each file under 5 MB.",
                    "PNG, JPG, PDF, CSV அல்லது TXT வடிவில் ஆறு கற்பனைக் கோப்புகள் வரை இணைக்கலாம். ஒவ்வொன்றும் 5 MB க்குக் குறைவாக இருக்க வேண்டும்.",
                  ),
                ],
                [
                  t(
                    "Who can see demo submissions?",
                    "மாதிரி புகார்களை யார் பார்க்கலாம்?",
                  ),
                  t(
                    "The demo citizen account is shared. Anyone using that account can see its submissions. The assigned investigator and reviewer can also see submitted evidence.",
                    "மாதிரி பயனர் கணக்கு பகிரப்பட்டது. அதைப் பயன்படுத்தும் அனைவரும் புகார்களைப் பார்க்கலாம். விசாரணை மற்றும் மதிப்பாய்வு அதிகாரிகளும் ஆதாரங்களைப் பார்க்கலாம்.",
                  ),
                ],
              ].map(([question, answer]) => (
                <details key={question}>
                  <summary>
                    {question}
                    <Plus size={18} />
                  </summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </section>
          <footer>
            <a href="#">
              <ShieldCheck size={22} /> CyberKaaval
            </a>
            {notice}
          </footer>
        </>
      ) : (
        <main className={page === "case" ? "inner wide" : "inner"}>
          <div className="tools">
            {role && (
              <small>
                <UserRound size={16} />
                {text(roles[role])}
              </small>
            )}
            <button
              className="link"
              aria-label={t("Large text", "பெரிய எழுத்து")}
              aria-pressed={large}
              onClick={() => setLarge(!large)}
            >
              A+
            </button>
            <button
              className="link"
              aria-pressed={contrast}
              onClick={() => setContrast(!contrast)}
            >
              <Contrast />
              {t("High contrast", "நிற வேறுபாடு")}
            </button>
            {cfg.mode}
            {!cfg.ready && " · Missing API key"}
          </div>
          {page === "login" && (
            <div className="split accounts">
              <article>
                <UserRound className="account-icon" />
                <h2>{t("Citizen account", "பயனர் கணக்கு")}</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    login({
                      username: fd.get("username"),
                      password: fd.get("password"),
                      register: fd.has("register"),
                    });
                  }}
                >
                  <label>
                    {t("Fictional username", "கற்பனைப் பயனர் பெயர்")}
                    <input
                      name="username"
                      autoComplete="username"
                      placeholder={t(
                        "3–40 letters, digits or underscores",
                        "3–40 ஆங்கில எழுத்துகள், எண்கள் அல்லது _",
                      )}
                      required
                      pattern="[A-Za-z0-9_]{3,40}"
                    />
                  </label>
                  <label>
                    {t("Password", "கடவுச்சொல்")}
                    <input
                      name="password"
                      type="password"
                      placeholder={t(
                        "At least 10 characters",
                        "குறைந்தது 10 எழுத்துகள்",
                      )}
                      minLength={10}
                      required
                    />
                  </label>
                  <label>
                    <input type="checkbox" name="register" />{" "}
                    {t("Create a new citizen account", "புதிய கணக்கை உருவாக்கு")}
                  </label>
                  <button>
                    {t("Continue", "தொடர்க")} <ArrowRight />
                  </button>
                </form>
              </article>
              {cfg.demo && (
                <article>
                  <FlaskConical className="account-icon" />
                  <h2>{t("Demo accounts", "மாதிரி கணக்குகள்")}</h2>
                  {Object.entries(roles).map(([r, label]) => (
                    <button key={r} className="line" onClick={() => login(r)}>
                      <UserRound />
                      {text(label)}
                      <ChevronRight />
                    </button>
                  ))}
                </article>
              )}
            </div>
          )}
          {page === "list" && (
            <>
              <div className="bar">
                <h2>
                  {role === "citizen"
                    ? t("My submissions", "என் புகார்கள்")
                    : t("Case workspace", "வழக்குகள்")}{" "}
                  · {filtered.length}
                </h2>
                {role === "citizen" && (
                  <button onClick={newCase}>
                    <Plus />
                    {t("New complaint", "புதிய புகார்")}
                  </button>
                )}
                <button className="outline" onClick={() => run(all)}>
                  <RefreshCw />
                  {t("Refresh", "புதுப்பி")}
                </button>
              </div>
              {role === "citizen" && draft && (
                <article className="draft-card">
                  <PencilLine />
                  <div>
                    <b>
                      {t("Draft in progress", "நடப்பு வரைவு")}
                      {draft.category && " · " + text(draft.category)}
                    </b>
                    <p>{draft.text || t("No description yet", "விவரம் இன்னும் இல்லை")}</p>
                    <small>
                      {t("Saved", "சேமிக்கப்பட்டது")}{" "}
                      {new Date(draft.updated).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                      {draft.files > 0 && ` · ${draft.files} ${t(draft.files === 1 ? "file" : "files", "கோப்புகள்")}`}
                    </small>
                  </div>
                  <button onClick={() => go("new")}>
                    {t("Continue", "தொடர்")}
                    <ArrowRight />
                  </button>
                  <button
                    className="outline"
                    aria-label={t("Delete draft", "வரைவை நீக்கு")}
                    onClick={() => {
                      if (!confirm(t("Delete this draft and its attached files? This cannot be undone.", "இந்த வரைவையும் இணைத்த கோப்புகளையும் நீக்கவா? இதைத் திரும்பப் பெற முடியாது."))) return;
                      run(async () => {
                        await api("/draft/delete");
                        await all();
                      });
                    }}
                  >
                    <Trash2 />
                  </button>
                </article>
              )}
              <article>
                <div className="filters">
                  <input
                    aria-label={t("Search", "தேடு")}
                    placeholder={t("Search cases", "தேடு")}
                    value={query}
                    onChange={(e) => filter(e.target.value)}
                  />
                  {(["status", "category", "agent"] as const).map((k, i) =>
                    k === "agent" && role === "citizen" ? null : (
                      <select
                        aria-label={text(k)}
                        key={k}
                        value={[status, category, agent][i]}
                        onChange={(e) =>
                          [state, cat, assign][i](e.target.value)
                        }
                      >
                        <option value="">
                          {t("All", "அனைத்தும்")} · {text(k)}
                        </option>
                        {Array.from(new Set(list.map((x) => x[k]))).map((x) => (
                          <option key={x} value={x}>
                            {text(x || "")}
                          </option>
                        ))}
                      </select>
                    ),
                  )}
                  <input
                    aria-label={t("Date", "தேதி")}
                    type="date"
                    value={day}
                    onChange={(e) => daySet(e.target.value)}
                  />
                  <button
                    className="link"
                    onClick={() => {
                      filter("");
                      state("");
                      cat("");
                      assign("");
                      daySet("");
                    }}
                  >
                    {t("Reset", "மீட்டமை")}
                  </button>
                </div>
                {!filtered.length && (
                  <p>{t("No matching cases", "வழக்குகள் இல்லை")}</p>
                )}
                {filtered.map((x) => (
                  <button
                    key={x.id}
                    className="line case-row"
                    onClick={() => run(() => open(x.id))}
                  >
                    <FileText />
                    <span>
                      {text(x.category)}
                      <code>{x.id}</code>
                    </span>
                    <span>{money(x.reported)}</span>
                    <strong>{text(x.status)}</strong>
                    <ChevronRight />
                  </button>
                ))}
              </article>
              {(role === "investigator" || role === "reviewer") && list.length > 1 && (
                <article>
                  <h3>
                    <Waypoints /> {t("Shared across your cases", "உங்கள் வழக்குகளில் பொதுவானவை")}
                  </h3>
                  <CrossCase t={t} goTo={goTo} />
                </article>
              )}
            </>
          )}
          {["case", "new"].includes(page) && (
            <button className="link" onClick={() => run(all)}>
              <ArrowLeft />
              {t("All cases", "வழக்குகள்")}
            </button>
          )}
          {role === "citizen" && (
            <p className="demo-note">
              <FlaskConical size={18} />
              {notice}
            </p>
          )}
          {page === "new" && (
            <Intake
              {...{ t, run, open, busy, live: cfg.mode === "Live Gemini" }}
              back={() => run(all)}
            />
          )}
          {page === "case" && c && (
            <Workspace
              key={c.id}
              {...{
                c,
                role,
                ta,
                t,
                text,
                run,
                open,
                busy,
                live: cfg.mode === "Live Gemini",
                goTo,
                jump: jump?.ref === c.id ? jump.source : undefined,
                jumped: () => setJump(undefined),
              }}
            />
          )}
        </main>
      )}
      {(!role || role === "citizen") && <HelpBot ta={ta} page={page} live={cfg.mode === "Live Gemini"} />}
    </>
  );
}
import { base, type Entry, type Evidence, type Claim, type Msg } from "./api";
type Props = {
  t: (a: string, b: string) => string;
  run: (f: () => Promise<void>) => void;
  open: (id: string) => Promise<void>;
  busy: boolean;
  live: boolean;
};
const translations: Record<string, string> = {
  "Assigned investigator": "விசாரணை அதிகாரி",
  "Reviewing officer": "மதிப்பாய்வு அதிகாரி",
  Citizen: "பயனர்",
  status: "நிலை",
  category: "வகை",
  agent: "அதிகாரி",
  "Investment fraud": "முதலீட்டு மோசடி",
  "Job scam": "வேலைவாய்ப்பு மோசடி",
  Impersonation: "ஆள்மாறாட்டம்",
  "Payment dispute": "பணம் செலுத்துவதில் சிக்கல்",
  Harassment: "துன்புறுத்தல்",
  Other: "மற்றவை",
  Submitted: "சமர்ப்பிக்கப்பட்டது",
  Approved: "ஒப்புதல்",
  "Awaiting clarification": "விளக்கம் தேவை",
  "Pending approval": "ஒப்புதல் நிலுவை",
  Investigating: "விசாரணை",
  "In review": "மதிப்பாய்வில்",
  "Changes requested": "திருத்தம் தேவை",
  Overview: "கண்ணோட்டம்",
  Evidence: "ஆதாரங்கள்",
  Transactions: "பரிவர்த்தனைகள்",
  Timeline: "காலவரிசை",
  "Link graph": "தொடர்புகள்",
  "Ask CyberKaaval": "கேள்வி கேளுங்கள்",
  "Cross-case": "பிற வழக்குகளுடன் தொடர்பு",
  Documents: "ஆவணங்கள்",
  Reports: "அறிக்கைகள்",
  Activity: "செயல்பாடுகள்",
};
const consent = () =>
  confirm(
    "Send these selected fictional inputs to Google Gemini? Do not include real personal data.",
  );
function Intake({ t, run, open, live, busy, back }: Props & { back: () => void }) {
  const [d, set] = useState<Record<string, string>>({}),
    [ready, loaded] = useState(false),
    [files, attach] = useState<DraftFile[]>([]),
    [uploading, setUploading] = useState(false),
    [proposal, suggest] = useState<Record<string, string>>(),
    [review, check] = useState(false),
    [saved, save] = useState("");
  // Autosave bookkeeping: the latest form values, and whether they still need saving.
  const latest = useRef(d),
    pending = useRef(false),
    lastSaved = useRef("");
  useEffect(() => {
    Promise.all([api<Record<string, string>>("/draft"), api<DraftFile[]>("/draft/files")])
      .then(([x, f]) => {
        const start = {
          key: crypto.randomUUID(),
          category: "Other",
          language: localStorage.lang === "ta" ? "Tamil" : "English",
          ...x,
        };
        lastSaved.current = JSON.stringify(start);
        set(start);
        attach(f);
        loaded(true);
      })
      .catch((e) => save(String(e)));
  }, []);
  useEffect(() => {
    latest.current = d;
    if (!ready || JSON.stringify(d) === lastSaved.current) return;
    pending.current = true;
    save(t("Saving…", "சேமிக்கிறது…"));
    const snapshot = JSON.stringify(d);
    const timer = setTimeout(() => {
      api("/draft", d)
        .then(() => {
          lastSaved.current = snapshot;
          if (JSON.stringify(latest.current) === snapshot) {
            pending.current = false;
            save(t("Draft saved", "வரைவு சேமிக்கப்பட்டது") + " · " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
          }
        })
        .catch((e) => save(t("Not saved", "சேமிக்கப்படவில்லை") + ": " + String(e).replace(/^Error:\s*/, "")));
    }, 600);
    return () => clearTimeout(timer);
  }, [d, ready]);
  useEffect(() => {
    // Leaving the form (All cases, sign out) or closing the tab must not drop the last edits.
    const flush = () => pending.current && flushDraft(latest.current);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  if (!ready) return <p>{saved || "Loading…"}</p>;
  function field(k: string, label: string, options?: string[]) {
    if (k === "when")
      return <DateTimeField label={label} value={d.when || ""} onChange={(v) => set({ ...d, when: v })} t={t} />;
    const props = {
      value: d[k] || "",
      onChange: (e: { target: { value: string } }) =>
        set({ ...d, [k]: e.target.value }),
    };
    return (
      <label>
        {label}
        {options ? (
          <select {...props}>
            {options.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        ) : k === "description" || k === "original" ? (
          <textarea
            {...props}
            required={k === "description"}
            maxLength={5000}
          />
        ) : (
          <input
            {...props}
            type={k === "amount" ? "number" : "text"}
            step=".01"
            min="0"
            onWheel={(e) => k === "amount" && e.currentTarget.blur()}
          />
        )}
      </label>
    );
  }
  function add(incoming: FileList | null) {
    const picked = Array.from(incoming || []);
    if (!picked.length) return;
    if (
      files.length + picked.length > 6 ||
      picked.some(
        (f) =>
          f.size > 5000000 ||
          !f.size ||
          !/[.](png|jpg|jpeg|txt|pdf|csv)$/i.test(f.name),
      )
    )
      return alert("Select up to six supported files under 5 MB each.");
    const form = new FormData();
    picked.forEach((f) => form.append("files", f));
    setUploading(true);
    save(t("Uploading files…", "கோப்புகள் பதிவேறுகின்றன…"));
    api<DraftFile[]>("/draft/files", form)
      .then((f) => {
        attach(f);
        save(t("Files saved to your draft", "கோப்புகள் வரைவில் சேமிக்கப்பட்டன"));
      })
      .catch((e) => {
        save("");
        alert(String(e).replace(/^Error:\s*/, ""));
        api<DraftFile[]>("/draft/files").then(attach).catch(() => undefined);
      })
      .finally(() => setUploading(false));
  }
  function removeFile(sha: string) {
    run(async () => attach(await api<DraftFile[]>("/draft/remove-file", { sha })));
  }
  function discard() {
    if (!confirm(t("Delete this draft and its attached files? This cannot be undone.", "இந்த வரைவையும் இணைத்த கோப்புகளையும் நீக்கவா? இதைத் திரும்பப் பெற முடியாது."))) return;
    pending.current = false;
    run(async () => {
      await api("/draft/delete");
      back();
    });
  }
  return (
    <>
      <div className="bar">
        <h2>{t("New complaint", "புதிய புகார்")}</h2>
        <span className="draft-status" aria-live="polite">{saved}</span>
        <button type="button" className="outline" onClick={discard} disabled={busy}>
          <Trash2 />
          {t("Delete draft", "வரைவை நீக்கு")}
        </button>
      </div>
      {!review ? (
        <>
          <article>
            <details>
              <summary>
                {t("Chat with CyberKaaval", "உதவி பெறுக")} ·{" "}
                {live ? "Gemini" : "Local demo"}
              </summary>
              <p>
                Adult fictional scenarios only. Never share passwords, OTPs or
                personal IDs.
              </p>
              {field("original", t("Tell us what happened", "என்ன நடந்தது?"))}
              <button
                disabled={!d.original || busy}
                onClick={() =>
                  run(async () => {
                    if (live && !consent()) return;
                    suggest(
                      await api("/intake", {
                        text: d.original,
                        tamil: d.language === "Tamil",
                        confirm: live,
                      }),
                    );
                  })
                }
              >
                Suggest fields
              </button>
              {proposal && (
                <div className="hint">
                  <p>{proposal.reply}</p>
                  {["category", "platform", "when", "amount", "summary"].map(
                    (k) => (
                      <label key={k}>
                        {k}
                        <input
                          value={proposal[k]}
                          onChange={(e) =>
                            suggest({ ...proposal, [k]: e.target.value })
                          }
                        />
                      </label>
                    ),
                  )}
                  <div className="bar">
                    <button
                      onClick={() => {
                        set({
                          ...d,
                          category: proposal.category || d.category,
                          platform: proposal.platform || d.platform,
                          amount: proposal.amount || d.amount || "",
                          when: proposal.when || d.when || "",
                          description: proposal.summary || d.original,
                        });
                        suggest(undefined);
                      }}
                    >
                      Apply suggestions
                    </button>
                    <button
                      className="outline"
                      onClick={() => suggest(undefined)}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
            </details>
          </article>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              check(true);
            }}
          >
            <article>
              <div className="split">
                {field("category", t("Category", "வகை"), [
                  "Investment fraud",
                  "Job scam",
                  "Impersonation",
                  "Payment dispute",
                  "Harassment",
                  "Other",
                ])}
                {field("language", t("Language", "மொழி"), [
                  "English",
                  "Tamil",
                  "Tanglish",
                ])}
                {field(
                  "when",
                  t("Approximate date and time", "தேதி மற்றும் நேரம்"),
                )}
                {field("platform", t("Platform", "தளம்"))}
              </div>
              {field("description", t("Incident description", "சம்பவ விவரம்"))}
              {field("amount", t("Reported loss in ₹ (optional)", "இழப்பு ₹"))}
            </article>
            <article>
              <label
                className="drop"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  add(e.dataTransfer.files);
                }}
              >
                <UploadCloud size={32} />
                {t("Drop or choose fictional evidence", "ஆதாரங்களை இணைக்கவும்")} ·
                PNG, JPG, PDF, CSV, TXT · 6 × 5 MB
                <input
                  type="file"
                  multiple
                  disabled={uploading}
                  onChange={(e) => {
                    add(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
              {uploading && <p>{t("Uploading…", "பதிவேறுகிறது…")}</p>}
              {files.map((f) => (
                <button
                  type="button"
                  className="line"
                  key={f.sha}
                  onClick={() => removeFile(f.sha)}
                >
                  {f.mime.startsWith("image/") && <Thumb sha={f.sha} />}
                  {f.name} · {t("Remove", "நீக்கு")} ×
                </button>
              ))}
              <a href={base + "/demo/sample-pack"}>
                Download synthetic sample files
              </a>
            </article>
            <button>
              {t("Review submission", "சரிபார்")}
              <ArrowRight />
            </button>
          </form>
        </>
      ) : (
        <article>
          <h2>
            {d.category} · {d.amount ? "₹" + d.amount : "—"}
          </h2>
          {d.when} · {d.platform} · {d.language}
          <p>{d.description}</p>
          <p>{files.map((x) => x.name).join(" · ")}</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const data = new FormData();
                data.append(
                  "payload",
                  JSON.stringify({
                    ...d,
                    request_id: d.key,
                    reported: d.amount
                      ? Math.round(Number(d.amount) * 100)
                      : null,
                  }),
                );
                const r = await api<{ id: string }>("/cases", data);
                await open(r.id);
              });
            }}
          >
            <label>
              <input type="checkbox" required /> I reviewed this adult fictional
              scenario and its files.
            </label>
            <div className="bar">
              <button
                type="button"
                className="outline"
                onClick={() => check(false)}
              >
                Edit
              </button>
              <button disabled={busy}>
                {t("Submit demo incident", "சமர்ப்பி")}
              </button>
            </div>
          </form>
        </article>
      )}
    </>
  );
}
/**
 * Splits a stored date into a calendar date and a time. Reads "YYYY-MM-DD HH:MM" (what the pickers
 * save) and the hand-typed forms older cases have, such as "21/12/2026 12:15 pm" or "28.12.27".
 * Anything else is kept as free text and shown under the pickers.
 */
function splitWhen(v: string) {
  const raw = (v || "").trim();
  const m = raw.match(
    /^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2}))?[ T,]*(?:(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm)?)?$/i,
  );
  if (!raw || !m || (!m[1] && !m[4] && !m[7])) return { date: "", time: "", text: raw };
  const pad = (n: number) => String(n).padStart(2, "0");
  let date = "";
  if (m[1] || m[4]) {
    const y = m[1] ? +m[1] : m[6].length === 2 ? 2000 + +m[6] : +m[6];
    const mo = +(m[2] || m[5]);
    const d = +(m[3] || m[4]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return { date: "", time: "", text: raw };
    date = `${y}-${pad(mo)}-${pad(d)}`;
  }
  let time = "";
  if (m[7]) {
    let h = +m[7];
    const ap = (m[9] || "").toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    if (h > 23 || +m[8] > 59) return { date: "", time: "", text: raw };
    time = `${pad(h)}:${m[8]}`;
  }
  return { date, time, text: "" };
}
const localToday = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
/** Date with a calendar and time with the browser's scrolling hour/minute picker. Stored as "YYYY-MM-DD HH:MM". */
function DateTimeField({ label, value, onChange, t }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  t: (en: string, ta: string) => string;
}) {
  const { date, time, text } = splitWhen(value);
  const put = (d: string, h: string) => onChange([d, h].filter(Boolean).join(" "));
  // Open the picker on any click in the box, not only on its small icon.
  const pick = (e: { currentTarget: HTMLInputElement }) => {
    try {
      e.currentTarget.showPicker?.();
    } catch {
      /* the browser refused (not a user click); typing still works */
    }
  };
  return (
    <div className="datetime" role="group" aria-label={label}>
      <span className="datetime-label">{label}</span>
      <div className="datetime-row">
        <label>
          <span className="sr-only">{t("Date", "தேதி")}</span>
          <input type="date" value={date} max={localToday()} min="2000-01-01" onClick={pick} onChange={(e) => put(e.target.value, time)} />
        </label>
        <label>
          <span className="sr-only">{t("Time (optional)", "நேரம் (விருப்பம்)")}</span>
          <input type="time" step={60} value={time} onClick={pick} onChange={(e) => put(date, e.target.value)} />
        </label>
        {(date || time || text) && (
          <button type="button" className="outline" onClick={() => onChange("")}>
            {t("Clear", "அழி")}
          </button>
        )}
      </div>
      {text && (
        <small>
          {t("Earlier entry", "முன்பு எழுதியது")}: “{text}”. {t("Pick the date above to replace it.", "மாற்ற மேலே தேதியைத் தேர்ந்தெடுக்கவும்.")}
        </small>
      )}
    </div>
  );
}
function Thumb({ sha }: { sha: string }) {
  const [src, set] = useState("");
  useEffect(() => {
    let url = "";
    api<Blob>("/draft/files/" + sha, undefined, true)
      .then((b) => set((url = URL.createObjectURL(b))))
      .catch(() => undefined);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [sha]);
  return src ? (
    <img
      alt=""
      width={64}
      height={48}
      style={{ objectFit: "contain" }}
      src={src}
    />
  ) : null;
}
const CATEGORY_OPTIONS: [string, string, string][] = [
  ["investment_fraud", "Investment fraud", "முதலீட்டு மோசடி"],
  ["job_scam", "Job scam", "வேலை மோசடி"],
  ["impersonation", "Impersonation", "ஆள்மாறாட்டம்"],
  ["payment_dispute", "Payment dispute", "பணப் பிரச்சினை"],
  ["harassment", "Harassment", "துன்புறுத்தல்"],
  ["other", "Other", "மற்றவை"],
];

/** Changes the complainant made after submitting. Shown to the citizen and to staff. */
function Revisions({ list, cit, t }: { list: Revision[]; cit: boolean; t: (en: string, ta: string) => string }) {
  if (!list.length) return null;
  return (
    <article className="revisions">
      <h3>
        {cit ? t("Your changes after submitting", "சமர்ப்பித்த பின் நீங்கள் செய்த மாற்றங்கள்") : "Changed by the complainant after submission"} ·{" "}
        {list.length}
      </h3>
      {list
        .slice()
        .reverse()
        .map((r, i) => (
          <div key={i} className="revision">
            <small>{r.at} UTC</small>
            {Object.entries(r.changes).map(([k, v]) => (
              <p key={k}>
                <strong>{fieldName(k)}</strong>: <s>{revisionValue(k, v.from)}</s> → {revisionValue(k, v.to)}
              </p>
            ))}
            {r.reason && <p className="muted">{t("Reason", "காரணம்")}: {r.reason}</p>}
          </div>
        ))}
    </article>
  );
}

/** Lets a citizen correct their complaint and add files until the report is being written. */
function CaseEdit({
  c,
  t,
  run,
  open,
}: {
  c: Detail;
  t: (en: string, ta: string) => string;
  run: Props["run"];
  open: (id: string) => Promise<void>;
}) {
  const start = c.edit!;
  const [editing, setEditing] = useState(false),
    [form, setForm] = useState(start),
    [reason, setReason] = useState(""),
    [files, setFiles] = useState<File[]>([]),
    [fictional, setFictional] = useState(false),
    [msg, say] = useState("");
  const set = (k: keyof typeof start) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const changed = (Object.keys(start) as (keyof typeof start)[]).filter((k) => form[k].trim() !== start[k].trim());

  if (!c.editable)
    return (
      <article className="case-edit locked">
        <p>
          {t(
            "This complaint can no longer be changed because the investigator is preparing the report or the case is closed. If they need anything, they will ask you here.",
            "புலனாய்வாளர் அறிக்கை தயாரிப்பதால் அல்லது வழக்கு முடிந்ததால் இந்தப் புகாரை இனி மாற்ற முடியாது. தேவைப்பட்டால் அவர்கள் இங்கே கேட்பார்கள்.",
          )}
        </p>
      </article>
    );

  function save() {
    run(async () => {
      const body: Record<string, string> = {};
      changed.forEach((k) => (body[k] = form[k].trim()));
      if (reason.trim()) body.reason = reason.trim();
      await editMyCase(c.id, body);
      setEditing(false);
      setReason("");
      await open(c.id);
    });
  }
  function upload() {
    run(async () => {
      const res = await addMyCaseFiles(c.id, files);
      const bad = res.filter((r) => !r.ok);
      const dup = res.filter((r) => r.ok && r.duplicate);
      say(
        [
          bad.length ? t("Not added: ", "சேர்க்கப்படவில்லை: ") + bad.map((r) => `${r.filename} (${r.error?.message || "error"})`).join(", ") : "",
          dup.length ? t("Already attached: ", "ஏற்கனவே உள்ளது: ") + dup.map((r) => r.filename).join(", ") : "",
        ]
          .filter(Boolean)
          .join(" · "),
      );
      setFiles([]);
      setFictional(false);
      await open(c.id);
    });
  }

  return (
    <article className="case-edit">
      <div className="bar">
        <h3>{t("Need to change something?", "ஏதாவது மாற்ற வேண்டுமா?")}</h3>
        {!editing && (
          <button className="outline" onClick={() => (setForm(start), setEditing(true))}>
            <PencilLine />
            {t("Edit complaint", "புகாரைத் திருத்து")}
          </button>
        )}
      </div>
      <p className="muted">
        {t(
          "You can correct details or add files until the investigator starts the report. Your earlier version is kept and the investigator sees what changed.",
          "புலனாய்வாளர் அறிக்கை தொடங்கும் வரை விவரங்களைத் திருத்தலாம் அல்லது கோப்புகளைச் சேர்க்கலாம். முந்தைய பதிப்பு வைக்கப்படும்; என்ன மாறியது என்பதை புலனாய்வாளர் பார்ப்பார்.",
        )}
      </p>
      {editing && (
        <div className="edit-form">
          <div className="split">
            <label>
              {t("Category", "வகை")}
              <select value={form.category} onChange={set("category")}>
                {CATEGORY_OPTIONS.map(([k, en, ta]) => (
                  <option key={k} value={k}>
                    {t(en, ta)}
                  </option>
                ))}
              </select>
            </label>
            <DateTimeField
              label={t("Approximate date and time", "தேதி மற்றும் நேரம்")}
              value={form.incident_date}
              onChange={(v) => setForm({ ...form, incident_date: v })}
              t={t}
            />
            <label>
              {t("Platform", "தளம்")}
              <input value={form.platform} onChange={set("platform")} maxLength={80} />
            </label>
            <label>
              {t("Reported loss in ₹ (optional)", "இழப்பு ₹ (விருப்பம்)")}
              <input
                value={form.amount}
                onChange={set("amount")}
                inputMode="decimal"
                onWheel={(e) => e.currentTarget.blur()}
                maxLength={20}
              />
            </label>
          </div>
          <label>
            {t("Incident description", "சம்பவ விவரம்")}
            <textarea value={form.description} onChange={set("description")} maxLength={5000} rows={6} />
          </label>
          <label>
            {t("Why are you changing it? (optional)", "ஏன் மாற்றுகிறீர்கள்? (விருப்பம்)")}
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </label>
          <div className="bar">
            <button disabled={!changed.length || !form.description.trim()} onClick={save}>
              {t("Save changes", "மாற்றங்களைச் சேமி")}
              {changed.length > 0 && ` · ${changed.length}`}
            </button>
            <button className="outline" onClick={() => setEditing(false)}>
              {t("Cancel", "ரத்து")}
            </button>
          </div>
        </div>
      )}
      <div className="add-files">
        <label>
          {t("Add more evidence files", "மேலும் ஆதாரக் கோப்புகளைச் சேர்")} · PNG, JPG, PDF, CSV, TXT
          <input
            type="file"
            multiple
            accept=".png,.jpg,.jpeg,.pdf,.csv,.txt"
            onChange={(e) => setFiles([...(e.target.files || [])])}
          />
        </label>
        {files.length > 0 && (
          <>
            <label className="check">
              <input type="checkbox" checked={fictional} onChange={(e) => setFictional(e.target.checked)} />
              {t("These files are fictional demo files", "இவை கற்பனைக் கோப்புகள்")}
            </label>
            <button disabled={!fictional} onClick={upload}>
              {t("Add", "சேர்")} {files.length} {t(files.length === 1 ? "file" : "files", "கோப்பு")}
            </button>
          </>
        )}
        {msg && <p className="muted">{msg}</p>}
      </div>
    </article>
  );
}

function Workspace({
  c,
  role,
  t,
  ta,
  text,
  run,
  open,
  live,
  busy,
  goTo,
  jump,
  jumped,
}: Props & {
  goTo: (ref: string, source: string) => void;
  jump?: string;
  jumped: () => void;
  c: Detail;
  role: string;
  ta: boolean;
  text: (s: string) => string;
}) {
  const path = "/cases/" + c.id,
    staff = c.agent === role,
    edit =
      staff &&
      ["Submitted", "Investigating", "Changes requested", "In review"].includes(
        c.status,
      ),
    cit = role === "citizen",
    l = c.ledger;
  const [tab, change] = useState("Overview"),
    [src, view] = useState(""),
    [url, link] = useState(""),
    [zoom, scale] = useState(1),
    [notes, note] = useState(""),
    [event, filter] = useState(""),
    [report, write] = useState(c.report || ""),
    [thread, setThread] = useState("General"),
    [q, question] = useState(""),
    [ephemeral, add] = useState<Msg[]>([]),
    [controller, control] = useState<AbortController>();
  const entries = c.files.flatMap((f) =>
    (f.entries || []).map((e, i) => ({
      e,
      i,
      f,
      s: f.eid + " · " + e.location,
    })),
  );
  const selected = c.files.find((f) => src.split(" · ")[0] === f.eid);
  useEffect(
    () => () => {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    },
    [url],
  );
  useEffect(() => {
    document
      .querySelector(".viewer .highlight")
      ?.scrollIntoView({ block: "center" });
  }, [src, url]);
  function source(s: string) {
    if (s === "Complaint") {
      change("Overview");
      view("");
      return;
    }
    const file = c.files.find((f) => f.eid === s.split(" · ")[0]);
    if (!file) return;
    run(async () => {
      const blob = await api<Blob>(path + "/files/" + file.id, undefined, true);
      link(
        blob.type.startsWith("text")
          ? "txt:" + (await blob.text())
          : URL.createObjectURL(blob),
      );
      view(s);
      scale(1);
    });
  }
  useEffect(() => {
    // Arrived from a cross-case match: show its source once the case has finished loading.
    if (!jump || busy) return;
    jumped();
    source(jump);
  }, [jump, busy]);
  /** A list of source chips, each source once (a key must be unique among siblings). */
  function chips(list: string[]) {
    return [...new Set(list)].map(chip);
  }
  function chip(s: string) {
    return (
      <button className="chip" key={s} onClick={() => source(s)}>
        {s}
      </button>
    );
  }
  function action(action: string, body: object = {}, value = notes) {
    run(async () => {
      await api(path + "/review", {
        action,
        revision: c.revision,
        text: value,
        ...body,
      });
      note("");
      await open(c.id);
      if (["correct", "accept", "reject", "extract"].includes(action))
        write("");
    });
  }
  function download(route: string, extension: string) {
    run(async () => {
      if (route === "export" || route === "docx") {
        // The server answers this link with the file as an attachment, so every browser saves it.
        const { url } = await api<{ url: string }>(`${path}/${route}-link`);
        saveFile(url, c.id + "." + extension);
        return;
      }
      const href = URL.createObjectURL(
        await api<Blob>(path + "/" + route, undefined, true),
      );
      saveFile(href, c.id + "." + extension);
      setTimeout(() => URL.revokeObjectURL(href), 60000);
    });
  }
  const transcript = (claims: Claim[]) =>
    claims.map((x) => x.text + " " + x.sources.join(", ")).join("\n");
  function ask(value: string, draft = false) {
    if (!value.trim()) return;
    run(async () => {
      if (
        live &&
        !confirm(
          "Send this question and checked case facts to Google Gemini? Fictional data only.",
        )
      )
        return;
      const abort = new AbortController();
      control(abort);
      try {
        const result = await api<Claim[]>(
          path + "/chat",
          {
            text: value,
            tamil: ta,
            thread,
            confirm: live,
            task: draft ? "report" : "ask",
          },
          false,
          abort.signal,
        );
        if (draft) write(transcript(result));
        else {
          question("");
          if (role === "sample")
            add([
              ...ephemeral,
              {
                id: Date.now(),
                question: value,
                thread,
                revision: c.revision,
                answer: JSON.stringify(result),
              },
            ]);
          else await open(c.id);
        }
      } catch (e) {
        if (!abort.signal.aborted) throw e;
      } finally {
        control(undefined);
      }
    });
  }
  const messages = role === "sample" ? ephemeral : c.messages || [];
  function manage(data: object) {
    run(async () => {
      await api(path + "/threads", { thread, ...data });
      await open(c.id);
    });
  }
  const tabs = cit
    ? ["Overview", "Evidence", "Activity"]
    : [
        "Overview",
        "Evidence",
        "Transactions",
        "Timeline",
        "Link graph",
        "Cross-case",
        "Ask CyberKaaval",
        "Documents",
        "Reports",
        "Activity",
      ];
  const history = (
    <article>
      <h3>{text("Activity")} · UTC</h3>
      {c.history
        .slice()
        .reverse()
        .map((x, i) => (
          <div key={i} className="line">
            {x.stamp} · {text(x.event)} {x.body}
          </div>
        ))}
    </article>
  );
  const chronology = entries
    .filter(
      (x) => x.e.decision !== "rejected" && (!event || event === x.e.direction),
    )
    .sort((a, b) => (a.e.date || "z").localeCompare(b.e.date || "z"));
  const kinds = (
    <select
      aria-label="Event type"
      value={event}
      onChange={(e) => filter(e.target.value)}
    >
      <option value="">All event types</option>
      {["debit", "credit", "request", "event"].map((k) => (
        <option key={k}>{k}</option>
      ))}
    </select>
  );
  return (
    <>
      <div className="bar case-title">
        <h2>{text(c.category)}</h2>
        <strong>{text(c.status)}</strong>
        <code>{c.id}</code>
        <button className="link" onClick={() => run(() => open(c.id))}>
          <RefreshCw />
          {t("Refresh", "புதுப்பி")}
        </button>
      </div>
      <select
        className="section-picker"
        aria-label={t("Case section", "வழக்குப் பகுதி")}
        value={tab}
        onChange={(e) => change(e.target.value)}
      >
        {tabs.map((k) => (
          <option key={k} value={k}>
            {text(k)}
          </option>
        ))}
      </select>
      <div className="tabs">
        {tabs.map((k) => {
          const Icon = tabIcons[k] || FileText;
          return (
            <button
              className={tab === k ? "active" : ""}
              aria-pressed={tab === k}
              key={k}
              onClick={() => change(k)}
            >
              <Icon />
              {text(k)}
            </button>
          );
        })}
      </div>
      <div className="desk">
        <section>
          {tab === "Overview" && (
            <>
              {l && (
                <article>
                  <div className="grid">
                    {[
                      [t("Reported", "புகார் தொகை"), c.reported],
                      [t("Net outflow", "நிகர வெளியேற்றம்"), l.net],
                      [t("Difference", "வேறுபாடு"), l.gap],
                    ].map(([k, v], i) => (
                      <div key={i}>
                        {k}
                        <h2 style={{ color: i === 2 ? "#a65e00" : "inherit" }}>
                          {money(v as number | null)}
                        </h2>
                      </div>
                    ))}
                  </div>
                  <div className="bar">
                    <button onClick={() => change("Transactions")}>
                      <Calculator />
                      {t("Show calculation", "கணக்கைக் காண்க")}
                    </button>
                    <button
                      className="outline"
                      onClick={() => change("Ask CyberKaaval")}
                    >
                      {text("Ask CyberKaaval")}
                    </button>
                  </div>
                  <p>
                    {t("Documented outgoing", "செலவு")} {money(l.out)} ·{" "}
                    {t("Incoming", "வரவு")} {money(l.incoming)}
                  </p>
                  {l.issues.length > 0 && (
                    <details>
                      <summary>Review needed · {l.issues.length}</summary>
                      {l.issues.map((v, i) => (
                        <p key={i}>{v}</p>
                      ))}
                    </details>
                  )}
                </article>
              )}
              <article>
                <h3>
                  {t("Complaint narrative", "புகார் விவரம்")} ·{" "}
                  {money(c.reported)}
                </h3>
                {[c.meta.platform, c.meta.when, c.meta.language]
                  .filter(Boolean)
                  .join(" · ")}
                <p>{c.description}</p>
                {c.meta.original && (
                  <details>
                    <summary>Original wording</summary>
                    {c.meta.original}
                  </details>
                )}
                {cit && (
                  <button onClick={() => download("acknowledgement", "html")}>
                    <Download />
                    Acknowledgement
                  </button>
                )}
              </article>
              {cit && c.edit && <CaseEdit key={c.id + (c.revisions?.length || 0) + c.files.length} c={c} t={t} run={run} open={open} />}
              <Revisions list={c.revisions || []} cit={cit} t={t} />
              <article>
                <h3>
                  {text("Evidence")} · {c.files.length}
                </h3>
                {c.files.map((f) => (
                  <button
                    key={f.id}
                    className="line"
                    onClick={() => source(f.eid)}
                  >
                    <FileText />
                    {f.eid} · {f.name} · {f.state}
                    <ChevronRight />
                  </button>
                ))}
              </article>
              {(staff || (cit && c.status === "Awaiting clarification")) && (
                <article>
                  <h3>{cit ? "Respond to investigator" : "Case actions"}</h3>
                  {cit && (
                    <p>
                      {c.history.filter((x) => x.event === "ask").at(-1)?.body}
                    </p>
                  )}
                  <textarea
                    aria-label="Message"
                    value={notes}
                    onChange={(e) => note(e.target.value)}
                  />
                  <div className="bar">
                    {cit ? (
                      <button onClick={() => action("reply")}>
                        Send reply
                      </button>
                    ) : (
                      <>
                        <button onClick={() => action("note")}>
                          Private note
                        </button>
                        <button onClick={() => action("flag")}>
                          Flag issue
                        </button>
                        {edit && !c.id.startsWith("CK-DEMO") && (
                          <button
                            className="outline"
                            onClick={() => action("ask")}
                          >
                            Request clarification
                          </button>
                        )}
                        {c.status === "Submitted" && (
                          <button onClick={() => action("begin")}>
                            Start review
                          </button>
                        )}
                        {c.status === "Approved" && (
                          <button onClick={() => action("reopen")}>
                            Reopen with reason
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </article>
              )}
              {cit && history}
            </>
          )}
          {tab === "Activity" && history}
          {tab === "Evidence" && (
            <>
              {!c.files.length && <p>No evidence attached.</p>}
              {c.files.map((f) => (
                <article key={f.id}>
                  <div className="bar">
                    {chip(f.eid)}
                    {f.name}
                    <strong>{f.state}</strong>
                    {f.lang}
                  </div>
                  <details>
                    <summary>SHA-256</summary>
                    {f.hash}
                  </details>
                  {edit &&
                    (["running", "queued"].includes(f.state) ? (
                      <button onClick={() => action("cancel", { fid: f.id })}>
                        Cancel
                      </button>
                    ) : f.state !== "done" ? (
                      <button onClick={() => action("retry", { fid: f.id })}>
                        Retry
                      </button>
                    ) : (
                      live &&
                      !f.name.endsWith(".csv") && (
                        <button
                          onClick={() =>
                            consent() &&
                            action("extract", { fid: f.id, confirm: true })
                          }
                        >
                          Analyze this file with Gemini
                        </button>
                      )
                    ))}
                  {f.entries?.map((e, i) => (
                    <RecordEditor
                      key={i + e.decision + e.text + c.revision}
                      {...{ e, edit }}
                      chip={chip(f.eid + " · " + e.location)}
                      save={(a, entry, reason) =>
                        action(a, { entry, index: i, fid: f.id }, reason)
                      }
                    />
                  ))}
                </article>
              ))}
            </>
          )}
          {tab === "Transactions" && (
            <article>
              <h3>
                {money(l.out)} − {money(l.incoming)} ={" "}
                {l.net === null ? "Unknown" : money(l.net)}
              </h3>
              <p>
                INR · Receipts corroborate transfers and do not add to totals.
              </p>
              {l.rows.map((x, i) => (
                <div key={x.source + ":" + i} className="record">
                  <div className="bar">
                    {x.date} · {x.reference}
                    <strong>
                      {x.direction} {money(x.paise)}
                    </strong>
                  </div>
                  {chip(x.source)}
                  {chips(x.receipts)}
                  {x.duplicates.length > 0 && (
                    <>Duplicates {chips(x.duplicates)}</>
                  )}
                </div>
              ))}
              {l.issues.map((x, i) => (
                <p key={i}>{x}</p>
              ))}
              {edit && (
                <button onClick={() => change("Evidence")}>
                  Review source records
                </button>
              )}
            </article>
          )}
          {tab === "Timeline" && (
            <article>
              <h3>Chronology · Asia/Kolkata</h3>
              {kinds}
              {chronology.map(({ e, s }, i) => (
                // two values can come from the same page, so the source alone is not a unique key
                <div key={s + ":" + i} className="record">
                  {e.date || "Uncertain date"} · {e.direction} · {e.decision}
                  <p>{e.text}</p>
                  {chip(s)}
                </div>
              ))}
            </article>
          )}
          {tab === "Link graph" && (
            <LinkGraph
              entries={entries}
              rows={l.rows}
              source={source}
              selected={src}
              t={t}
              money={money}
            />
          )}
          {tab === "Cross-case" && (
            <article>
              <h3>{t("Identifiers shared with other cases", "பிற வழக்குகளுடன் பொதுவான அடையாளங்கள்")}</h3>
              <CrossCase caseId={c.id} t={t} goTo={goTo} />
            </article>
          )}
          {tab === "Documents" && (
            <Documents caseId={c.id} {...{ t, run, busy }} openReports={() => change("Reports")} />
          )}
          {tab === "Ask CyberKaaval" && (
            <article>
              <div className="bar">
                <select
                  aria-label="Thread"
                  value={thread}
                  onChange={(e) => setThread(e.target.value)}
                >
                  {Array.from(
                    new Set([thread, ...messages.map((x) => x.thread)]),
                  ).map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
                <button
                  className="link"
                  onClick={() => setThread(prompt("Thread name") || thread)}
                >
                  New thread
                </button>
                {role !== "sample" && (
                  <>
                    <button
                      className="link"
                      onClick={() => {
                        const rename = prompt("Rename");
                        if (rename) {
                          manage({ rename });
                          setThread(rename);
                        }
                      }}
                    >
                      Rename
                    </button>
                    <button
                      className="link"
                      onClick={() =>
                        confirm("Delete this conversation?") &&
                        manage({ delete: true })
                      }
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
              {[
                "Why is there a difference?",
                "Summarize this case in Tamil",
                "Indha payment-ku endha receipt irukku?",
                "Who controls the receiving account?",
                "What still needs verification?",
              ].map((x) => (
                <button key={x} className="chip" onClick={() => ask(x)}>
                  {x}
                </button>
              ))}
              {messages
                .filter((m) => m.thread === thread)
                .map((m) => {
                  const claims = JSON.parse(m.answer) as Claim[];
                  return (
                    <div key={m.id} className="record">
                      <h3>{m.question}</h3>
                      {c.revision !== m.revision && (
                        <strong>Earlier revision · Ask again</strong>
                      )}
                      {claims.map((x, i) => (
                        <div key={i}>
                          <p>{x.text}</p>
                          {chips(x.sources)}
                        </div>
                      ))}
                      <div className="bar">
                        <button
                          className="link"
                          onClick={() =>
                            navigator.clipboard.writeText(transcript(claims))
                          }
                        >
                          Copy
                        </button>
                        <button
                          className="link"
                          onClick={() => ask(m.question)}
                        >
                          Retry
                        </button>
                        {edit && m.revision === c.revision && (
                          <button
                            className="link"
                            onClick={() => {
                              write(report + "\n" + transcript(claims));
                              change("Reports");
                            }}
                          >
                            Add to report
                          </button>
                        )}
                        {role !== "sample" &&
                          (m.feedback ||
                            ["helpful", "incorrect"].map((feedback) => (
                              <button
                                key={feedback}
                                className="link"
                                onClick={() =>
                                  manage({ message: m.id, feedback })
                                }
                              >
                                {feedback}
                              </button>
                            )))}
                      </div>
                    </div>
                  );
                })}
              <textarea
                aria-label="Question"
                placeholder={t("Ask about this case", "கேள்வி கேளுங்கள்")}
                value={q}
                onChange={(e) => question(e.target.value)}
              />
              {controller ? (
                <button onClick={() => controller.abort()}>Stop waiting</button>
              ) : (
                <button onClick={() => ask(q)}>{t("Ask", "கேள்")}</button>
              )}
            </article>
          )}
          {tab === "Reports" && (
            <article>
              <h3>
                {text("Reports")} · {text(c.status)}
              </h3>
              {c.feedback && <p>{c.feedback}</p>}
              {l.issues.length > 0 && (
                <details open>
                  <summary>Unresolved evidence</summary>
                  {l.issues.map((issue, i) => (
                    <p key={i}>{issue}</p>
                  ))}
                </details>
              )}
              {edit ? (
                <>
                  <button
                    className="outline"
                    onClick={() => ask("Draft a neutral report", true)}
                  >
                    Draft from checked records
                  </button>
                  <textarea
                    className="draft"
                    aria-label="Report"
                    value={report}
                    onChange={(e) => write(e.target.value)}
                  />
                  <button
                    disabled={busy || !report.trim()}
                    onClick={() => action("submit", {}, report)}
                  >
                    Submit for review
                  </button>
                </>
              ) : (
                <pre>{c.report || "No submitted report"}</pre>
              )}
              {chips(l.rows.map((x) => x.source))}
              {role === "reviewer" && c.status === "Pending approval" && (
                <>
                  <textarea
                    value={notes}
                    onChange={(e) => note(e.target.value)}
                    placeholder="Review comments"
                  />
                  <div className="bar">
                    <button onClick={() => action("approve")}>
                      Approve v{c.versions[0].version}
                    </button>
                    <button
                      className="outline"
                      onClick={() => action("return")}
                    >
                      Return for changes
                    </button>
                  </div>
                </>
              )}
              {role !== "sample" && c.status === "Approved" && (
                <button onClick={() => download("export", "pdf")}>
                  <Download />
                  Export PDF
                </button>
              )}
              {role !== "sample" && c.versions.length > 0 && (
                <button className="outline" onClick={() => download("docx", "docx")}>
                  <Download />
                  {t("Export Word (DOCX)", "Word (DOCX) பதிவிறக்கு")}
                </button>
              )}
              {c.versions.length > 1 && (
                <details>
                  <summary>Compare latest revisions</summary>
                  <div className="split">
                    {c.versions.slice(0, 2).map((v, i) => (
                      <div key={v.version}>
                        <h3>v{v.version}</h3>
                        {v.text.split("\n").map((line, j) => (
                          <pre
                            key={j}
                            className={
                              c.versions[1 - i].text.split("\n").includes(line)
                                ? ""
                                : "highlight"
                            }
                          >
                            {line}
                          </pre>
                        ))}
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {c.versions.map((v) => (
                <details key={v.version}>
                  <summary>
                    v{v.version} · {v.decision || "Pending"}
                  </summary>
                  <pre>{v.text}</pre>
                  {v.comment}
                </details>
              ))}
            </article>
          )}
        </section>
        {selected && (
          <aside>
            <div className="bar">
              <h3>{src}</h3>
              <button className="link" onClick={() => view("")}>
                {t("Close", "மூடு")} ×
              </button>
            </div>
            {selected.name}
            <input
              aria-label="Source zoom"
              type="range"
              min=".6"
              max="2"
              step=".1"
              value={zoom}
              onChange={(e) => scale(+e.target.value)}
            />
            <div className="viewer">
              <div style={{ zoom }}>
                {url.startsWith("txt:") ? (
                  url
                    .slice(4)
                    .split("\n")
                    .map((x, i) => (
                      <pre
                        className={
                          src.endsWith("row " + (i + 1)) ? "highlight" : ""
                        }
                        key={i}
                      >
                        {i + 1} {x}
                      </pre>
                    ))
                ) : selected.name.toLowerCase().endsWith(".pdf") ? (
                  <object
                    aria-label={selected.name}
                    data={
                      url +
                      "#page=" +
                      (src.split("page ")[1] || 1) +
                      "&view=FitH"
                    }
                    width="100%"
                    height="500"
                  >
                    <a href={url} download={selected.name}>
                      Download PDF
                    </a>
                  </object>
                ) : (
                  <img src={url} alt={selected.name} />
                )}
              </div>
            </div>
            {selected.entries
              ?.filter((e) => src.endsWith(e.location))
              .map((e) => (
                <p key={e.location}>
                  {e.text} {e.translation}
                </p>
              ))}
            <button
              className="outline"
              onClick={() =>
                download(
                  "files/" + selected.id,
                  selected.name.split(".").pop()!,
                )
              }
            >
              Download original
            </button>
          </aside>
        )}
      </div>
    </>
  );
}
function RecordEditor({
  e,
  edit,
  chip,
  save,
}: {
  e: Entry;
  edit: boolean;
  chip: React.ReactNode;
  save: (a: string, v: Entry, r: string) => void;
}) {
  const [v, set] = useState(e),
    [reason, why] = useState("");
  return (
    <div className="record">
      {chip}
      <strong>{e.decision}</strong>
      <p>{e.text || "Manual transcription required"}</p>
      {e.translation && <p>{e.translation}</p>}
      {e.kind !== "event" && (
        <p>
          {e.reference} · {e.date} · {e.direction} · {money(e.paise)}
        </p>
      )}
      {edit && (
        <details>
          <summary>Review or correct</summary>
          <label>
            Text
            <textarea
              value={v.text}
              onChange={(x) => set({ ...v, text: x.target.value })}
            />
          </label>
          <div className="split">
            {(["kind", "direction"] as const).map((k) => (
              <label key={k}>
                {k}
                <select
                  value={v[k]}
                  onChange={(x) => set({ ...v, [k]: x.target.value })}
                >
                  {(k === "kind"
                    ? ["event", "receipt", "statement"]
                    : ["event", "debit", "credit", "request"]
                  ).map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              Reference
              <input
                value={v.reference}
                onChange={(x) => set({ ...v, reference: x.target.value })}
              />
            </label>
            <label>
              Date
              <input
                type="date"
                value={v.date || ""}
                onChange={(x) => set({ ...v, date: x.target.value || null })}
              />
            </label>
            <label>
              INR
              <input
                type="number"
                step=".01"
                defaultValue={v.paise === null ? "" : v.paise / 100}
                onChange={(x) =>
                  set({
                    ...v,
                    paise: x.target.value
                      ? Math.round(+x.target.value * 100)
                      : null,
                  })
                }
              />
            </label>
          </div>
          <label>
            Reason
            <input value={reason} onChange={(x) => why(x.target.value)} />
          </label>
          <div className="bar">
            {["accept", "reject", "correct"].map((a) => (
              <button
                className="outline"
                disabled={!reason.trim()}
                key={a}
                onClick={() => save(a, v, reason)}
              >
                {a}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
