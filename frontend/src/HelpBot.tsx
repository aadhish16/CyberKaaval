import { useEffect, useRef, useState } from "react";
import { MessageCircleQuestion, RotateCcw, SendHorizontal, ShieldCheck, X } from "lucide-react";
import { helpChat } from "./api";
import "./help-bot.css";

type Turn = { role: "user" | "assistant"; content: string };

const KEY = "ck-help-chat";

/** Kaaval Thunai: floating help assistant, bottom right. Explains how to use the website. */
export function HelpBot({ ta, page, live }: { ta: boolean; page: string; live: boolean }) {
  const t = (en: string, tm: string) => (ta ? tm : en);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>(() => {
    try {
      return JSON.parse(sessionStorage[KEY] || "[]");
    } catch {
      return [];
    }
  });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState("");
  const [chips, setChips] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);

  const starters = ta
    ? ["புகார் எப்படி அளிப்பது?", "என்ன கோப்புகளை இணைக்கலாம்?", "என் வழக்கை எப்படிக் கண்காணிப்பது?"]
    : ["How do I report an incident?", "What files can I attach?", "How do I track my case?"];

  useEffect(() => {
    sessionStorage[KEY] = JSON.stringify(turns.slice(-20));
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy, open]);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    launcher.current?.focus();
  }

  async function send(message: string) {
    const m = message.trim();
    if (!m || busy) return;
    const history = turns.slice(-8);
    setTurns((x) => [...x, { role: "user", content: m }]);
    setText("");
    setError("");
    setFailed("");
    setChips([]);
    setBusy(true);
    try {
      const r = await helpChat({ message: m, history, language: ta ? "ta" : "en", page });
      setTurns((x) => [...x, { role: "assistant", content: r.reply }]);
      setChips(r.suggestions || []);
    } catch (e) {
      setError(String(e).replace(/^Error:\s*/, ""));
      setFailed(m);
    } finally {
      setBusy(false);
    }
  }

  function retry() {
    const m = failed;
    setTurns((x) => (x.length && x[x.length - 1].role === "user" ? x.slice(0, -1) : x));
    send(m);
  }

  function reset() {
    setTurns([]);
    setChips([]);
    setError("");
    setFailed("");
  }

  return (
    <div className="helpbot" onKeyDown={(e) => e.key === "Escape" && open && close()}>
      {open && (
        <section className="helpbot-panel" role="dialog" aria-label="Kaaval Thunai">
          <div className="helpbot-head">
            <span className="helpbot-avatar" aria-hidden>
              <ShieldCheck size={20} />
            </span>
            <div>
              <strong>Kaaval Thunai</strong>
              <small>{live ? t("Help assistant · Gemini", "உதவி உதவியாளர் · Gemini") : t("Help assistant · Local demo", "உதவி உதவியாளர் · உள்ளூர் மாதிரி")}</small>
            </div>
            {turns.length > 0 && (
              <button className="helpbot-icon" onClick={reset} aria-label={t("Start over", "மீண்டும் தொடங்கு")} title={t("Start over", "மீண்டும் தொடங்கு")}>
                <RotateCcw size={17} />
              </button>
            )}
            <button className="helpbot-icon" onClick={close} aria-label={t("Close help", "உதவியை மூடு")}>
              <X size={19} />
            </button>
          </div>

          <div className="helpbot-list" ref={list} aria-live="polite">
            <p className="helpbot-msg bot">
              {t(
                "Vanakkam! I'm Kaaval Thunai. I can show you how to report an incident, attach files, track your case or answer an investigator's question. Ask in English or Tamil.",
                "வணக்கம்! நான் காவல் துணை. புகார் அளிப்பது, கோப்புகள் இணைப்பது, வழக்கைக் கண்காணிப்பது, விசாரணை அதிகாரியின் கேள்விக்குப் பதில் அளிப்பது பற்றி உதவுவேன்.",
              )}
            </p>
            {turns.map((m, i) => (
              <p key={i} className={"helpbot-msg " + (m.role === "user" ? "me" : "bot")}>
                {m.content}
              </p>
            ))}
            {busy && (
              <p className="helpbot-msg bot helpbot-typing" aria-label={t("Typing", "தட்டச்சு செய்கிறது")}>
                <i />
                <i />
                <i />
              </p>
            )}
            {error && (
              <div className="helpbot-error" role="alert">
                {error}
                <button onClick={retry}>{t("Retry", "மீண்டும் முயல்")}</button>
              </div>
            )}
            {!busy && (turns.length === 0 ? starters : chips).length > 0 && (
              <div className="helpbot-chips">
                {(turns.length === 0 ? starters : chips).map((s) => (
                  <button key={s} onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>

          <form
            className="helpbot-form"
            onSubmit={(e) => {
              e.preventDefault();
              send(text);
            }}
          >
            <input
              ref={input}
              value={text}
              maxLength={1000}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("Ask how to use CyberKaaval…", "CyberKaaval பற்றிக் கேளுங்கள்…")}
              aria-label={t("Your question", "உங்கள் கேள்வி")}
            />
            <button type="submit" disabled={busy || !text.trim()} aria-label={t("Send", "அனுப்பு")}>
              <SendHorizontal size={18} />
            </button>
          </form>
          <small className="helpbot-note">{t("Never share OTPs, PINs or passwords. Real emergency? Call 1930.", "OTP, PIN, கடவுச்சொல் பகிர வேண்டாம். உண்மையான அவசரம்? 1930 அழைக்கவும்.")}</small>
        </section>
      )}
      <button
        ref={launcher}
        className={"helpbot-launcher" + (open ? " is-open" : "")}
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-label={open ? t("Close Kaaval Thunai", "காவல் துணையை மூடு") : t("Open Kaaval Thunai help", "காவல் துணை உதவியைத் திற")}
      >
        {open ? <X size={26} /> : <MessageCircleQuestion size={28} />}
        {!open && <span className="helpbot-label">{t("Need help?", "உதவி வேண்டுமா?")}</span>}
      </button>
    </div>
  );
}
