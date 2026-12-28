import { useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  Copy,
  FileText,
  FileSpreadsheet,
  Image,
  MessageSquare,
  Network,
  ReceiptText,
  Search,
  Table2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  X,
  FolderSearch,
  CircleHelp,
} from "lucide-react";
import type { Detail, Entry, Evidence } from "./api";
import "./link-graph.css";

type RecordNode = { s: string; e: Entry; f: Evidence };
type Support = RecordNode & { duplicate: boolean };
type Branch = { records: RecordNode[]; links: Support[] };
type Props = {
  entries: RecordNode[];
  rows: Detail["ledger"]["rows"];
  source: (s: string) => void;
  selected: string;
  t: (en: string, ta: string) => string;
  money: (amount: number | null) => string;
};

// Keep ledger matches attached to their origin even when a search matches only the receipt.
function relationships(entries: RecordNode[], rows: Props["rows"]) {
  const accepted = entries.filter((n) => n.e.decision !== "rejected");
  const nodes = new Map(accepted.map((n) => [n.s, n]));
  const links = new Map<string, Support[]>();
  const attached = new Set<string>();
  for (const row of rows) {
    if (!nodes.has(row.source)) continue;
    const matches: Support[] = [];
    for (const [duplicate, refs] of [
      [false, row.receipts],
      [true, row.duplicates],
    ] as const) {
      for (const ref of refs) {
        const node = nodes.get(ref);
        if (!node || row.source === ref) continue;
        matches.push({ ...node, duplicate });
        attached.add(ref);
      }
    }
    if (matches.length) links.set(row.source, matches);
  }
  return accepted
    .filter((n) => !attached.has(n.s) || links.has(n.s))
    .map((n) => ({ node: n, links: links.get(n.s) ?? [] }));
}

function fileIcon(name: string) {
  if (/\.csv$/i.test(name)) return FileSpreadsheet;
  if (/\.(png|jpe?g)$/i.test(name)) return Image;
  return FileText;
}

export function LinkGraph({
  entries,
  rows,
  source,
  selected,
  t,
  money,
}: Props) {
  const [query, search] = useState("");
  const [direction, filter] = useState("");
  const [linked, onlyLinked] = useState(false);
  const [table, setTable] = useState(false);
  const [zoom, setZoom] = useState(100);
  const frame = useRef<HTMLDivElement>(null);
  function fitView() {
    const viewport = frame.current;
    const canvas = viewport?.firstElementChild;
    if (!viewport || !canvas) return;
    // Narrow views follow the page vertically. On desktop, also fit the height
    // when possible without making text smaller than the minimum zoom.
    const height = canvas.getBoundingClientRect().height;
    const limit = parseFloat(getComputedStyle(viewport).maxHeight);
    const fit = Number.isFinite(limit)
      ? Math.floor((zoom * (limit - 2)) / height)
      : 100;
    setZoom(Math.min(100, Math.max(70, fit)));
    viewport.scrollTo(0, 0);
  }
  const [expanded, expand] = useState("");
  const types: Record<string, string> = {
    debit: t("Debit", "பற்று"),
    credit: t("Credit", "வரவு"),
    request: t("Request", "கோரிக்கை"),
    event: t("Event", "நிகழ்வு"),
  };
  const label = (e: Entry) => types[e.direction] || e.direction || e.kind;
  const supportLabel = (l: Support) =>
    l.duplicate ? t("Duplicate", "நகல்") : t("Receipt", "ரசீது");
  const needle = query.trim().toLocaleLowerCase();
  const matches = ({ e, s, f }: RecordNode) =>
    [
      s,
      f.name,
      e.reference,
      e.date,
      e.kind,
      e.text,
      e.translation,
      label(e),
      e.paise == null ? "" : e.paise / 100,
      e.paise == null ? "" : money(e.paise),
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(needle);
  const results = relationships(entries, rows).filter(
    ({ node, links }) =>
      (!direction || node.e.direction === direction) &&
      (!linked || links.length) &&
      (!needle || matches(node) || links.some(matches)),
  );
  const groups = new Map<Evidence, Map<string, Branch>>();
  for (const { node, links } of results) {
    if (!groups.has(node.f)) groups.set(node.f, new Map());
    const group = groups.get(node.f)!;
    // Group only unreferenced narrative records. Transfers stay individually addressable.
    const { e } = node;
    const key =
      e.kind === "event" && !e.reference && e.paise == null && !links.length
        ? JSON.stringify([e.direction, e.decision])
        : node.s;
    const branch = group.get(key) ?? { records: [], links };
    branch.records.push(node);
    group.set(key, branch);
  }
  const linkCount = results.reduce((count, r) => count + r.links.length, 0);
  const checked = t("Checked", "சரிபார்க்கப்பட்டது");
  const pending = t("Needs review", "ஆய்வு தேவை");
  const reset = () => {
    search("");
    filter("");
    onlyLinked(false);
    expand("");
  };
  const headings = [
    t("Source file", "மூலக் கோப்பு"),
    t("Record", "பதிவு"),
    t("Linked evidence", "இணைந்த ஆதாரம்"),
  ];
  const title = (n: RecordNode) =>
    [n.s, n.e.date, n.e.reference, n.e.text].filter(Boolean).join(" · ");
  const scene = [...groups].sort(
    ([, a], [, b]) =>
      Number([...b.values()].some((r) => r.links.length)) -
      Number([...a.values()].some((r) => r.links.length)),
  );
  return (
    <article className="links-panel">
      <div className="links-head">
        <div>
          <h3>{t("Evidence links", "ஆதார இணைப்புகள்")}</h3>
          <p aria-live="polite">
            {results.length}{" "}
            {t(results.length === 1 ? "record" : "records", "பதிவுகள்")} ·{" "}
            {linkCount}{" "}
            {t(
              linkCount === 1 ? "ledger match" : "ledger matches",
              "பேரேட்டு இணைப்புகள்",
            )}
          </p>
        </div>
        <div className="links-mode">
          <button aria-pressed={!table} onClick={() => setTable(false)}>
            <Network />
            {t("Graph", "வரைபடம்")}
          </button>
          <button aria-pressed={table} onClick={() => setTable(true)}>
            <Table2 />
            {t("Table", "அட்டவணை")}
          </button>
        </div>
      </div>
      <div className="links-controls">
        <div className="links-search">
          <Search size={17} />
          <input
            aria-label={t("Search evidence", "ஆதாரங்களைத் தேடு")}
            placeholder={t(
              "File, reference, amount or text",
              "கோப்பு, குறிப்பு, தொகை அல்லது உரை",
            )}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {query && (
            <button
              className="link"
              aria-label={t("Clear search", "தேடலை அழி")}
              onClick={() => search("")}
            >
              <X />
            </button>
          )}
        </div>
        <select
          aria-label={t("Record type", "பதிவு வகை")}
          value={direction}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">{t("All record types", "அனைத்து வகைகள்")}</option>
          {Object.entries(types).map(([key, value]) => (
            <option key={key} value={key}>
              {value}
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={linked}
            onChange={(e) => onlyLinked(e.target.checked)}
          />
          {t("Ledger matches only", "பேரேட்டு இணைப்புகள் மட்டும்")}
        </label>
        {(query || linked || direction) && (
          <button className="link" onClick={reset}>
            {t("Reset", "மீட்டமை")}
          </button>
        )}
      </div>
      {!results.length ? (
        <div className="links-empty">
          <FolderSearch size={38} />
          <p>
            {query || linked || direction
              ? t("No records match these filters.", "பொருந்தும் பதிவுகள் இல்லை.")
              : t("No evidence records to display.", "ஆதாரப் பதிவுகள் இல்லை.")}
          </p>
        </div>
      ) : table ? (
        <div className="links-table">
          <table>
            <thead>
              <tr>
                {[...headings, t("Review", "ஆய்வு")].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {results.map(({ node: n, links }, ri) => (
                <tr key={n.s + ":" + ri}>
                  <td>
                    <button className="chip" onClick={() => source(n.s)}>
                      {n.s}
                    </button>
                  </td>
                  <td>
                    {label(n.e)} {n.e.paise != null && money(n.e.paise)}
                    <div>
                      {n.e.reference} {n.e.date}
                    </div>
                  </td>
                  <td>
                    {links.length
                      ? links.map((l, li) => (
                          <button
                            className="chip"
                            key={l.s + ":" + li}
                            onClick={() => source(l.s)}
                          >
                            {supportLabel(l)} · {l.s} ·{" "}
                            {l.e.decision === "checked" ? checked : pending}
                          </button>
                        ))
                      : "—"}
                  </td>
                  <td>{n.e.decision === "checked" ? checked : pending}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="links-toolbar">
            <div className="links-key">
              <span />
              {checked}
              <span />
              {pending}
            </div>
            <div className="links-zoom">
              <button
                className="link"
                aria-label={t("Zoom out", "சிறிதாக்கு")}
                disabled={zoom <= 70}
                onClick={() => setZoom(Math.max(70, zoom - 15))}
              >
                <ZoomOut />
              </button>
              {zoom}%
              <button
                className="link"
                aria-label={t("Zoom in", "பெரிதாக்கு")}
                disabled={zoom >= 160}
                onClick={() => setZoom(Math.min(160, zoom + 15))}
              >
                <ZoomIn />
              </button>
              <button className="link" onClick={fitView}>
                <Maximize2 />
                {t("Fit view", "பொருத்து")}
              </button>
            </div>
          </div>
          <div className="links-frame" ref={frame}>
            <div className="links-canvas" style={{ zoom: zoom / 100 }}>
              <div className="links-headings">
                {headings.map((h) => (
                  <span key={h}>{h}</span>
                ))}
              </div>
              {scene.map(([file, branches]) => {
                const Icon = fileIcon(file.name);
                return (
                  <div className="links-group" key={file.eid}>
                    <button
                      className="ln-node ln-file"
                      aria-pressed={selected === file.eid}
                      onClick={() => source(file.eid)}
                    >
                      <Icon />
                      <span>
                        {file.eid}
                        <small>{file.name}</small>
                      </span>
                    </button>
                    <div className="ln-branches">
                      {[...branches.entries()].map(([branchKey, { records, links }]) => {
                        const first = records[0],
                          { e, s } = first;
                        const grouped = records.length > 1;
                        // a branch is unique by its group key; two branches can start at the same source
                        const id = file.eid + ":" + branchKey;
                        const open = expanded === id;
                        const RecordIcon =
                          (
                            {
                              debit: ArrowUpRight,
                              credit: ArrowDownLeft,
                              request: CircleHelp,
                            } as Record<string, typeof FileText>
                          )[e.direction] || MessageSquare;
                        return (
                          <div className="ln-branch" key={branchKey}>
                            <div
                              className="ln-record"
                              data-review={e.decision !== "checked"}
                            >
                              <button
                                className="ln-node"
                                data-kind={e.direction}
                                title={grouped ? label(e) : title(first)}
                                aria-expanded={grouped ? open : undefined}
                                aria-pressed={
                                  grouped ? undefined : selected === s
                                }
                                onClick={() =>
                                  grouped ? expand(open ? "" : id) : source(s)
                                }
                              >
                                <RecordIcon />
                                <span>
                                  {label(e)}
                                  {e.paise != null && " · " + money(e.paise)}
                                  <small>
                                    {grouped
                                      ? records.length +
                                        " " +
                                        t("records", "பதிவுகள்")
                                      : [e.reference || e.location, e.date]
                                          .filter(Boolean)
                                          .join(" · ")}
                                  </small>
                                </span>
                                {grouped && <ChevronDown />}
                              </button>
                              {grouped && open && (
                                <div className="ln-items">
                                  {records.map((n, ni) => (
                                    <button
                                      className="link"
                                      key={n.s + ":" + ni}
                                      aria-pressed={selected === n.s}
                                      onClick={() => source(n.s)}
                                    >
                                      {n.e.location} · {n.e.text}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                            {!!links.length && (
                              <div className="ln-support">
                                {links.map((l, li) => (
                                  <div
                                    key={l.s + ":" + li}
                                    data-review={
                                      l.e.decision !== "checked" ||
                                      e.decision !== "checked"
                                    }
                                  >
                                    <button
                                      className="ln-node"
                                      title={title(l)}
                                      aria-pressed={selected === l.s}
                                      onClick={() => source(l.s)}
                                    >
                                      {l.duplicate ? <Copy /> : <ReceiptText />}
                                      <span>
                                        {l.f.eid} · {supportLabel(l)}
                                        <small>{l.f.name}</small>
                                      </span>
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </article>
  );
}
