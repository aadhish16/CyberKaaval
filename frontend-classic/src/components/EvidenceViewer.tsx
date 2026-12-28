import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Languages, ZoomIn, ZoomOut } from 'lucide-react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import type { Evidence, Excerpt } from '../lib/types'
import { cn } from '../lib/utils'
import { Badge, Button, ErrorState, Spinner } from './ui'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface Highlight { loc_type: string; start: number; end: number }

function inRange(h: Highlight | null | undefined, type: string, idx: number) {
  return !!h && h.loc_type === type && idx >= h.start && idx <= h.end
}

function useBlobUrl(path: string) {
  const q = useQuery({ queryKey: ['blob', path], queryFn: () => api.blob(path), staleTime: Infinity })
  const url = useMemo(() => (q.data ? URL.createObjectURL(q.data) : null), [q.data])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  return { ...q, url }
}

export function EvidenceViewer({ caseRef, ev, highlight }: { caseRef: string; ev: Evidence; highlight?: Highlight | null }) {
  const { t } = useTranslation()
  const file = useBlobUrl(`/api/cases/${caseRef}/evidence/${ev.id}/file`)
  const ex = useQuery({ queryKey: ['excerpts', caseRef, ev.id, ev.state], queryFn: () => api.get<{ excerpts: Excerpt[] }>(`/api/cases/${caseRef}/evidence/${ev.id}/excerpts`) })
  const [showTr, setShowTr] = useState(false)
  const hlRef = useRef<HTMLElement | null>(null)
  useEffect(() => { hlRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, [highlight, file.data, ex.data])
  if (file.isLoading) return <Spinner />
  if (file.error) return <ErrorState error={file.error} onRetry={() => file.refetch()} />
  const excerpts = ex.data?.excerpts ?? []
  const hasTr = excerpts.some((x) => x.translation)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge tone="navy">{ev.id}</Badge>
        <span className="truncate font-medium">{ev.filename}</span>
        <span className="font-mono text-[10px] text-muted" title="SHA-256 of the original bytes">{ev.sha256.slice(0, 16)}…</span>
        {hasTr && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setShowTr(!showTr)} aria-pressed={showTr}><Languages className="h-3 w-3" aria-hidden /> {showTr ? t('ws.original') : t('ws.translation')}</Button>}
      </div>
      {ev.kind === 'csv' && file.data && <CsvView blob={file.data} highlight={highlight} hlRef={hlRef} />}
      {ev.kind === 'txt' && file.data && <TxtView blob={file.data} highlight={highlight} hlRef={hlRef} />}
      {ev.kind === 'image' && file.url && <ImageView url={file.url} alt={ev.description || ev.filename} />}
      {ev.kind === 'pdf' && file.data && <PdfView blob={file.data} page={highlight?.loc_type === 'page' ? Math.max(1, highlight.start) : 1} />}
      {(ev.kind === 'image' || ev.kind === 'pdf') && excerpts.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted">Extracted text by location ({ev.origin === 'fixture' ? 'labelled fixture' : ev.origin ?? '—'})</p>
          {excerpts.map((x) => {
            const on = inRange(highlight, x.loc_type, x.loc_index)
            return (
              <div key={x.id} ref={on ? (el) => { if (el) hlRef.current = el } : undefined} className={cn('rounded border p-2 text-sm', on ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-500/40' : 'border-line bg-white')}>
                <span className="mr-2 font-mono text-[10px] text-muted">{x.loc_type} {x.loc_index}</span>
                <span className={cn(x.language === 'ta' && 'tamil')} lang={showTr ? 'en' : x.language ?? undefined}>{showTr && x.translation ? x.translation : x.text}</span>
                {showTr && x.translation && <p className="mt-1 text-[11px] text-muted tamil">{t('ws.original')}: {x.text}</p>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ImageView({ url, alt }: { url: string; alt: string }) {
  const [z, setZ] = useState(1)
  return (
    <div>
      <div className="mb-1 flex gap-1">
        <Button size="icon" variant="outline" aria-label="Zoom out" onClick={() => setZ(Math.max(0.5, z - 0.25))}><ZoomOut className="h-4 w-4" /></Button>
        <Button size="icon" variant="outline" aria-label="Zoom in" onClick={() => setZ(Math.min(3, z + 0.25))}><ZoomIn className="h-4 w-4" /></Button>
        <span className="self-center text-xs text-muted">{Math.round(z * 100)}%</span>
      </div>
      <div className="max-h-[60vh] overflow-auto rounded border border-line bg-surface">
        <img src={url} alt={alt} style={{ width: `${z * 100}%`, maxWidth: 'none' }} />
      </div>
    </div>
  )
}

function PdfView({ blob, page: initial }: { blob: Blob; page: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(initial)
  const [z, setZ] = useState(1.2)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setPage(initial) }, [initial])
  useEffect(() => {
    let cancelled = false
    blob.arrayBuffer().then((buf) => pdfjs.getDocument({ data: new Uint8Array(buf) }).promise).then((d) => { if (!cancelled) setDoc(d) }).catch((e) => setErr(String(e)))
    return () => { cancelled = true }
  }, [blob])
  useEffect(() => {
    if (!doc || !canvas.current) return
    let task: pdfjs.RenderTask | null = null
    void doc.getPage(Math.min(page, doc.numPages)).then((p) => {
      const vp = p.getViewport({ scale: z })
      const c = canvas.current!
      c.width = vp.width
      c.height = vp.height
      task = p.render({ canvas: c, viewport: vp })
    })
    return () => task?.cancel()
  }, [doc, page, z])
  if (err) return <ErrorState error={{ message: `PDF could not be displayed: ${err}` }} />
  return (
    <div>
      <div className="mb-1 flex items-center gap-1 text-xs">
        <Button size="icon" variant="outline" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
        <span>Page {page} / {doc?.numPages ?? '…'}</span>
        <Button size="icon" variant="outline" aria-label="Next page" disabled={!doc || page >= doc.numPages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
        <Button size="icon" variant="outline" aria-label="Zoom out" onClick={() => setZ(Math.max(0.6, z - 0.2))}><ZoomOut className="h-4 w-4" /></Button>
        <Button size="icon" variant="outline" aria-label="Zoom in" onClick={() => setZ(Math.min(3, z + 0.2))}><ZoomIn className="h-4 w-4" /></Button>
      </div>
      <div className="max-h-[60vh] overflow-auto rounded border border-line bg-surface"><canvas ref={canvas} aria-label={`PDF page ${page}`} /></div>
    </div>
  )
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') q = false
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((r) => r.some((c) => c.trim()))
}

function CsvView({ blob, highlight, hlRef }: { blob: Blob; highlight?: Highlight | null; hlRef: React.RefObject<HTMLElement | null> }) {
  const [rows, setRows] = useState<string[][] | null>(null)
  useEffect(() => { void blob.text().then((t) => setRows(parseCsv(t.replace(/^\uFEFF/, '')))) }, [blob])
  if (!rows) return <Spinner />
  return (
    <div className="max-h-[60vh] overflow-auto rounded border border-line">
      <table className="w-full text-xs">
        <tbody>
          {rows.map((r, i) => {
            const n = i + 1
            const on = inRange(highlight, 'row', n)
            const Tag = n === 1 ? 'th' : 'td'
            return (
              <tr key={n} ref={on ? (el) => { if (el) hlRef.current = el } : undefined} className={cn(on ? 'bg-amber-50 outline-2 outline-amber-500' : n === 1 ? 'bg-surface' : 'bg-white')}>
                <td className="w-10 border-r border-line px-2 py-1 text-right font-mono text-muted">{n}</td>
                {r.map((c, j) => <Tag key={j} className="border-b border-line px-2 py-1 text-left font-normal">{c}</Tag>)}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function TxtView({ blob, highlight, hlRef }: { blob: Blob; highlight?: Highlight | null; hlRef: React.RefObject<HTMLElement | null> }) {
  const [lines, setLines] = useState<string[] | null>(null)
  useEffect(() => { void blob.text().then((t) => setLines(t.split(/\r?\n/))) }, [blob])
  if (!lines) return <Spinner />
  return (
    <pre className="max-h-[60vh] overflow-auto rounded border border-line bg-white p-2 text-xs">
      {lines.map((l, i) => {
        const on = inRange(highlight, 'line', i + 1)
        return <div key={i} ref={on ? (el) => { if (el) hlRef.current = el } : undefined} className={cn(on && 'bg-amber-50')}><span className="mr-2 text-muted">{i + 1}</span>{l}</div>
      })}
    </pre>
  )
}
