import { useEffect, useRef, useState } from "react";
import { Copy, Download, FilePlus2, Mail, Save, Trash2 } from "lucide-react";
import {
  createDoc, crossCase, deleteDoc, deleteTemplate, docLink, listDocs, listTemplates, saveDoc, saveTemplate,
  type CrossCaseResult, type DocDraft, type DocTemplate,
} from "./api";

type T = (en: string, ta: string) => string;
type Run = (f: () => Promise<void>) => void;

/** Saves a file. The link must be in the page when clicked, or some browsers ignore the click. */
export function saveFile(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const TYPE_TA: Record<string, string> = {
  phone: "தொலைபேசி எண்", email: "மின்னஞ்சல்", upi: "UPI ID", reference: "பணப் பரிவர்த்தனைக் குறிப்பு",
  account: "வங்கிக் கணக்கு எண்", website: "இணையதளம்", file: "ஒரே கோப்பு",
};

/** Identifiers found in more than one case this officer may open. Every source opens the original. */
export function CrossCase({ caseId, t, goTo }: { caseId?: string; t: T; goTo: (ref: string, source: string) => void }) {
  const [data, set] = useState<CrossCaseResult>();
  const [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    crossCase(caseId).then((d) => live && set(d)).catch((e) => live && fail(String(e)));
    return () => {
      live = false;
    };
  }, [caseId]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>{t("Comparing cases…", "வழக்குகள் ஒப்பிடப்படுகின்றன…")}</p>;
  return (
    <>
      <p>
        {t(
          `${data.cases_checked} cases assigned to you were compared. `,
          `உங்களுக்கு ஒதுக்கப்பட்ட ${data.cases_checked} வழக்குகள் ஒப்பிடப்பட்டன. `,
        )}
        {t(data.notice, "பொதுவான அடையாளம் சரிபார்க்க வேண்டிய ஒரு குறிப்பு மட்டுமே; இரண்டிலும் ஒரே நபர் என்பதற்கான ஆதாரம் அல்ல.")}
      </p>
      {!data.matches.length && <p>{t("No shared identifiers found.", "பொதுவான அடையாளங்கள் இல்லை.")}</p>}
      {data.matches.map((m) => (
        <div key={m.type + m.value} className="record">
          <div className="bar">
            {t(m.label, TYPE_TA[m.type] || m.label)}
            <strong className="shared-value">{m.value}</strong>
            {t(`${m.cases.length} cases`, `${m.cases.length} வழக்குகள்`)}
          </div>
          {m.same_complainant && (
            <p>{t("All of these complaints are from the same person, so this may be their own detail.", "இவை அனைத்தும் ஒரே நபரின் புகார்கள்; இது அவருடைய சொந்த விவரமாக இருக்கலாம்.")}</p>
          )}
          <div className="split">
            {m.cases.map((c) => (
              <div key={c.ref} className="shared-case">
                <b>{c.ref}</b> {c.ref === caseId && t("(this case)", "(இந்த வழக்கு)")}
                <small>{c.title} · {c.complainant}</small>
                {c.sources.map((s) => (
                  <div key={s.evidence_id + s.location}>
                    <button className="chip" onClick={() => goTo(c.ref, s.evidence_id === "Complaint" ? "Complaint" : `${s.evidence_id} · ${s.location}`)}>
                      {s.evidence_id} · {s.location}
                    </button>
                    <q>{s.text}</q>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

const BLANK = { id: "", kind: "letter" as DocTemplate["kind"], name: "", subject: "", body: "" };

/** Letters and emails for one case: fill a template, edit, download. Nothing is sent from the app. */
export function Documents({ caseId, t, run, busy, openReports }: { caseId: string; t: T; run: Run; busy: boolean; openReports: () => void }) {
  const [templates, setTemplates] = useState<DocTemplate[]>([]);
  const [tokens, setTokens] = useState<{ name: string; label: string }[]>([]);
  const [docs, setDocs] = useState<DocDraft[]>([]);
  const [chosen, choose] = useState("bank_request");
  const [form, edit] = useState<typeof BLANK>();
  const [fresh, setFresh] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);

  async function load() {
    const [a, b] = await Promise.all([listTemplates(), listDocs(caseId)]);
    setTemplates(a.templates);
    setTokens(a.placeholders);
    setDocs(b);
  }
  useEffect(() => {
    // Not through run() directly: it ignores calls while another action is busy, which would leave this tab empty.
    load().catch((e) => run(() => Promise.reject(e)));
  }, [caseId]);

  const own = templates.filter((x) => !x.builtin);
  const group = (label: string, list: DocTemplate[]) =>
    list.length > 0 && (
      <optgroup label={label}>
        {list.map((x) => (
          <option key={x.id} value={x.id}>{x.name}</option>
        ))}
      </optgroup>
    );
  function insert(name: string) {
    const el = area.current;
    if (!form || !el) return;
    const token = `{{${name}}}`;
    const at = el.selectionStart;
    edit({ ...form, body: form.body.slice(0, at) + token + form.body.slice(el.selectionEnd) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at + token.length, at + token.length);
    });
  }
  return (
    <>
      <article>
        <h3>{t("New letter or email draft", "புதிய கடிதம் அல்லது மின்னஞ்சல் வரைவு")}</h3>
        <p>
          {t(
            "A template is filled from this case's records. Check it, edit it and download it. Nothing is sent from here.",
            "இந்த வழக்கின் பதிவுகளைக் கொண்டு வார்ப்புரு நிரப்பப்படும். சரிபார்த்து, திருத்தி, பதிவிறக்கவும். இங்கிருந்து எதுவும் அனுப்பப்படாது.",
          )}
        </p>
        <label>
          {t("Template", "வார்ப்புரு")}
          <select value={chosen} onChange={(e) => choose(e.target.value)}>
            {group(t("Letters", "கடிதங்கள்"), templates.filter((x) => x.builtin && x.kind === "letter"))}
            {group(t("Emails", "மின்னஞ்சல்கள்"), templates.filter((x) => x.builtin && x.kind === "email"))}
            {group(t("My templates", "என் வார்ப்புருக்கள்"), own)}
          </select>
        </label>
        <div className="bar">
          <button
            disabled={busy || !templates.length}
            onClick={() =>
              run(async () => {
                const d = await createDoc(caseId, chosen);
                setDocs([d, ...docs]);
                setFresh(d.id);
              })
            }
          >
            <FilePlus2 />
            {t("Create draft", "வரைவை உருவாக்கு")}
          </button>
          <button className="link" onClick={openReports}>
            {t("Case report as Word: go to Reports", "வழக்கு அறிக்கை (Word): அறிக்கைகளுக்குச் செல்")}
          </button>
        </div>
      </article>
      {docs.map((d) => (
        <DraftEditor
          key={d.id}
          d={d}
          {...{ t, run, busy }}
          startOpen={d.id === fresh}
          changed={(next) => setDocs((all) => all.map((x) => (x.id === next.id ? next : x)))}
          removed={() => setDocs((all) => all.filter((x) => x.id !== d.id))}
        />
      ))}
      <article>
        <h3>{t("My templates", "என் வார்ப்புருக்கள்")} · {own.length}</h3>
        {own.map((x) => (
          <div key={x.id} className="record bar">
            {x.name} · {x.kind === "email" ? t("Email", "மின்னஞ்சல்") : t("Letter", "கடிதம்")}
            <button className="link" onClick={() => edit({ ...x })}>{t("Edit", "திருத்து")}</button>
            <button
              className="link"
              onClick={() =>
                confirm(t(`Delete the template "${x.name}"?`, `"${x.name}" வார்ப்புருவை நீக்கவா?`)) &&
                run(async () => {
                  await deleteTemplate(x.id);
                  if (chosen === x.id) choose("bank_request");
                  if (form?.id === x.id) edit(undefined);
                  await load();
                })
              }
            >
              {t("Delete", "நீக்கு")}
            </button>
          </div>
        ))}
        {!form ? (
          <div className="bar">
            <button className="outline" onClick={() => edit(BLANK)}>{t("New template", "புதிய வார்ப்புரு")}</button>
            <button
              className="outline"
              onClick={() => {
                const x = templates.find((y) => y.id === chosen);
                if (x) edit({ id: "", kind: x.kind, name: `${x.name} (${t("copy", "நகல்")})`, subject: x.subject, body: x.body });
              }}
            >
              {t("Copy the selected template", "தேர்ந்தெடுத்த வார்ப்புருவை நகலெடு")}
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const x = await saveTemplate(form);
                await load();
                choose(x.id);
                edit(undefined);
              });
            }}
          >
            <div className="split">
              <label>
                {t("Name", "பெயர்")}
                <input required maxLength={120} value={form.name} onChange={(e) => edit({ ...form, name: e.target.value })} />
              </label>
              <label>
                {t("Type", "வகை")}
                <select value={form.kind} onChange={(e) => edit({ ...form, kind: e.target.value as DocTemplate["kind"] })}>
                  <option value="letter">{t("Letter", "கடிதம்")}</option>
                  <option value="email">{t("Email", "மின்னஞ்சல்")}</option>
                </select>
              </label>
            </div>
            <label>
              {t("Subject", "பொருள்")}
              <input maxLength={300} value={form.subject} onChange={(e) => edit({ ...form, subject: e.target.value })} />
            </label>
            <label>
              {t("Text", "உரை")}
              <textarea ref={area} className="draft" required maxLength={20000} value={form.body} onChange={(e) => edit({ ...form, body: e.target.value })} />
            </label>
            <p>{t("Click to insert a value that is filled in from each case:", "ஒவ்வொரு வழக்கிலிருந்தும் நிரப்பப்படும் மதிப்பைச் சேர்க்க அழுத்தவும்:")}</p>
            {tokens.map((x) => (
              <button type="button" key={x.name} className="chip" title={x.label} onClick={() => insert(x.name)}>{x.name}</button>
            ))}
            <div className="bar">
              <button disabled={busy}><Save />{t("Save template", "வார்ப்புருவைச் சேமி")}</button>
              <button type="button" className="outline" onClick={() => edit(undefined)}>{t("Cancel", "ரத்து")}</button>
            </div>
          </form>
        )}
      </article>
    </>
  );
}

function DraftEditor({ d, t, run, busy, startOpen, changed, removed }: {
  d: DocDraft; t: T; run: Run; busy: boolean; startOpen: boolean; changed: (d: DocDraft) => void; removed: () => void;
}) {
  const [v, set] = useState({ recipient: d.recipient, subject: d.subject, body: d.body });
  const [copied, setCopied] = useState(false);
  const dirty = v.recipient !== d.recipient || v.subject !== d.subject || v.body !== d.body;
  const mail = d.kind === "email";
  const save = async () => changed(await saveDoc(d.id, v));
  const put = (k: keyof typeof v) => (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value });
  return (
    <article>
      <details open={startOpen || undefined}>
        <summary>
          {mail ? t("Email", "மின்னஞ்சல்") : t("Letter", "கடிதம்")} · {d.subject || t("No subject", "பொருள் இல்லை")}
          {dirty && ` · ${t("not saved", "சேமிக்கப்படவில்லை")}`}
        </summary>
        <p>
          {d.author} · {new Date(d.updated_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
        </p>
        {d.unfilled.length > 0 && (
          <p><strong>{t("Still to fill in", "நிரப்ப வேண்டியவை")}: {d.unfilled.join(", ")}</strong></p>
        )}
        {d.outdated && (
          <p><strong>{t("The case changed after this draft was made. Check its figures.", "இந்த வரைவுக்குப் பின் வழக்கு மாறியுள்ளது. தொகைகளைச் சரிபார்க்கவும்.")}</strong></p>
        )}
        <label>
          {t("To", "பெறுநர்")}
          {mail ? (
            <input readOnly={!d.can_edit} maxLength={500} placeholder="name@example.com" value={v.recipient} onChange={put("recipient")} />
          ) : (
            <textarea className="recipient" readOnly={!d.can_edit} maxLength={500} value={v.recipient} onChange={put("recipient")} />
          )}
        </label>
        <label>
          {t("Subject", "பொருள்")}
          <input readOnly={!d.can_edit} maxLength={300} value={v.subject} onChange={put("subject")} />
        </label>
        <label>
          {t("Text", "உரை")}
          <textarea className="draft" readOnly={!d.can_edit} maxLength={20000} value={v.body} onChange={put("body")} />
        </label>
        <div className="bar">
          {d.can_edit && (
            <button disabled={busy || !dirty} onClick={() => run(save)}><Save />{t("Save", "சேமி")}</button>
          )}
          <button
            className="outline"
            disabled={busy}
            onClick={() =>
              run(async () => {
                if (dirty) await save(); // the file must match what is on screen
                saveFile(await docLink(d.id), `${d.case_ref}_${d.kind}_${d.id}_DRAFT.${mail ? "eml" : "docx"}`);
              })
            }
          >
            {mail ? <Mail /> : <Download />}
            {mail ? t("Download email draft", "மின்னஞ்சல் வரைவைப் பதிவிறக்கு") : t("Download Word file", "Word கோப்பைப் பதிவிறக்கு")}
          </button>
          <button
            className="outline"
            onClick={() =>
              run(async () => {
                await navigator.clipboard.writeText(`${v.subject}\n\n${v.body}`);
                setCopied(true);
              })
            }
          >
            <Copy />
            {copied ? t("Copied", "நகலெடுக்கப்பட்டது") : t("Copy text", "உரையை நகலெடு")}
          </button>
          {d.can_edit && (
            <button
              className="outline"
              aria-label={t("Delete draft", "வரைவை நீக்கு")}
              onClick={() =>
                confirm(t("Delete this draft? This cannot be undone.", "இந்த வரைவை நீக்கவா? இதைத் திரும்பப் பெற முடியாது.")) &&
                run(async () => {
                  await deleteDoc(d.id);
                  removed();
                })
              }
            >
              <Trash2 />
            </button>
          )}
        </div>
      </details>
    </article>
  );
}
