import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Calculator, Check, FileUp, GripVertical, Pencil, RefreshCw, X } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Link, useParams, useSearchParams } from 'react-router'
import { EvidenceViewer } from '../../components/EvidenceViewer'
import { AppShell, ModeBadge } from '../../components/Shell'
import { Badge, Button, Card, CardBody, CardHeader, CardTitle, EmptyState, ErrorState, Input, Label, Modal, Select, Spinner, Textarea } from '../../components/ui'
import { api } from '../../lib/api'
import type { Evidence, Field, Job, Overview, TimelineEvent, TxResponse } from '../../lib/types'
import { cn, formatDate, formatINR, humanize } from '../../lib/utils'
import { AskTab } from './Ask'
import { SourceChip, SourceCtx, type OpenSource } from './context'
import { ReportsTab } from './Reports'

const GraphTab = lazy(() => import('./Graph'))
const TABS = ['overview', 'evidence', 'transactions', 'timeline', 'graph', 'ask', 'reports', 'activity'] as const
type Tab = (typeof TABS)[number]

export function CaseWorkspace() {
  const { ref = '' } = useParams()
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const tab = (TABS.includes(params.get('tab') as Tab) ? params.get('tab') : 'overview') as Tab
  const [source, setSource] = useState<OpenSource | null>(null)
  const [panelW, setPanelW] = useState(420)
  const [panelOpen, setPanelOpen] = useState(false)
  const ov = useQuery({ queryKey: ['case', ref], queryFn: () => api.get<Overview>(`/api/cases/${ref}`) })
  const evs = useQuery({ queryKey: ['evidence', ref], queryFn: () => api.get<Evidence[]>(`/api/cases/${ref}/evidence`), refetchInterval: (q) => (q.state.data?.some((e) => ['queued', 'processing', 'pending'].includes(e.state)) ? 1500 : false) })
  const open = useCallback((s: OpenSource) => { setSource(s); setPanelOpen(true) }, [])
  // switching cases clears the active source / chat context
  useEffect(() => { setSource(null); setPanelOpen(false) }, [ref])
  const startDrag = (e: React.PointerEvent) => {
    const x0 = e.clientX, w0 = panelW
    const move = (ev: PointerEvent) => setPanelW(Math.min(800, Math.max(300, w0 - (ev.clientX - x0))))
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  if (ov.isLoading) return <AppShell><Spinner /></AppShell>
  if (ov.error || !ov.data) return <AppShell><div className="p-6"><ErrorState error={ov.error} onRetry={() => ov.refetch()} /><Link to="/cases" className="mt-3 inline-block text-sm text-teal-700 underline">{t('common.back')}</Link></div></AppShell>
  const o = ov.data
  const activeEv = source ? evs.data?.find((e) => e.id === source.evidence_id) : undefined
  const panel = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="text-sm font-semibold text-navy-900">{t('ws.source')}</span>
        {source && <Badge tone="amber">{source.label}</Badge>}
        <Button size="icon" variant="ghost" className="ml-auto" aria-label={t('ws.closeSource')} onClick={() => { setSource(null); setPanelOpen(false) }}><X className="h-4 w-4" /></Button>
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {activeEv ? <EvidenceViewer caseRef={ref} ev={activeEv} highlight={source} /> : <p className="text-sm text-muted">{t('ws.noSource')}</p>}
        {evs.data && (
          <div className="mt-4 flex flex-wrap gap-1 border-t border-line pt-3">
            {evs.data.map((e) => <Button key={e.id} size="sm" variant={e.id === source?.evidence_id ? 'navy' : 'outline'} onClick={() => open({ evidence_id: e.id, loc_type: e.kind === 'csv' ? 'row' : e.kind === 'pdf' ? 'page' : 'image', start: 0, end: 0, label: e.id })}>{e.id}</Button>)}
          </div>
        )}
      </div>
    </div>
  )
  return (
    <SourceCtx.Provider value={open}>
      <AppShell>
        <div className="flex h-[calc(100vh-30px)] min-h-0">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="border-b border-line bg-white px-4 pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <Link to="/cases" aria-label={t('common.back')} className="text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" /></Link>
                <h1 className="font-mono text-lg font-semibold text-navy-900">{o.case.ref}</h1>
                <span className="text-sm text-muted">{o.case.title}</span>
                <Badge tone="teal">{t(`status.${o.case.status}`, humanize(o.case.status))}</Badge>
                {!o.permissions.can_edit && <Badge>read-only</Badge>}
                <span className="ml-auto"><ModeBadge /></span>
              </div>
              <nav className="-mb-px mt-2 flex gap-1 overflow-x-auto" role="tablist" aria-label="Case sections">
                {TABS.map((k) => (
                  <button key={k} role="tab" aria-selected={tab === k} onClick={() => setParams({ tab: k })} className={cn('whitespace-nowrap border-b-2 px-3 py-2 text-sm', tab === k ? 'border-teal-600 font-medium text-teal-700' : 'border-transparent text-muted hover:text-ink')}>
                    {t(`ws.${k}`)}
                  </button>
                ))}
              </nav>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4" role="tabpanel">
              {tab === 'overview' && <OverviewTab o={o} caseRef={ref} />}
              {tab === 'evidence' && <EvidenceTab caseRef={ref} canEdit={o.permissions.can_edit} evs={evs.data} loading={evs.isLoading} error={evs.error} />}
              {tab === 'transactions' && <TransactionsTab caseRef={ref} canEdit={o.permissions.can_edit} />}
              {tab === 'timeline' && <TimelineTab caseRef={ref} />}
              {tab === 'graph' && <Suspense fallback={<Spinner />}><GraphTab caseRef={ref} /></Suspense>}
              {tab === 'ask' && <AskTab caseRef={ref} canEdit={o.permissions.can_edit} />}
              {tab === 'reports' && <ReportsTab caseRef={ref} canEdit={o.permissions.can_edit} />}
              {tab === 'activity' && <ActivityTab caseRef={ref} canEdit={o.permissions.can_edit} />}
            </div>
          </div>
          {panelOpen && (
            <>
              <aside className="relative hidden shrink-0 border-l border-line bg-white xl:block" style={{ width: panelW }} aria-label={t('ws.source')}>
                <div onPointerDown={startDrag} className="absolute -left-2 top-1/2 z-10 cursor-col-resize rounded bg-white p-0.5 shadow" role="separator" aria-orientation="vertical" aria-label="Resize source panel" tabIndex={0} onKeyDown={(e) => { if (e.key === 'ArrowLeft') setPanelW(Math.min(800, panelW + 20)); if (e.key === 'ArrowRight') setPanelW(Math.max(300, panelW - 20)) }}><GripVertical className="h-4 w-4 text-muted" /></div>
                {panel}
              </aside>
              <div className="fixed inset-0 z-50 bg-white xl:hidden" role="dialog" aria-modal="true" aria-label={t('ws.source')}>{panel}</div>
            </>
          )}
          {!panelOpen && <Button variant="outline" size="sm" className="fixed bottom-4 right-4 z-30 shadow" onClick={() => setPanelOpen(true)}>{t('ws.source')}</Button>}
        </div>
      </AppShell>
    </SourceCtx.Provider>
  )
}

function Kpi({ label, value, kind, hint }: { label: string; value: string; kind: 'allegation' | 'record' | 'calculation'; hint?: string }) {
  const { t } = useTranslation()
  const tone = kind === 'allegation' ? 'amber' : kind === 'record' ? 'blue' : 'teal'
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2"><span className="text-xs text-muted">{label}</span><Badge tone={tone}>{t(`ws.${kind}`)}</Badge></div>
      <div className="mt-1 text-2xl font-semibold text-navy-900">{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </Card>
  )
}

function OverviewTab({ o, caseRef }: { o: Overview; caseRef: string }) {
  const { t } = useTranslation()
  const [calc, setCalc] = useState(false)
  const tt = o.totals
  const tx = useQuery({ queryKey: ['tx', caseRef], queryFn: () => api.get<TxResponse>(`/api/cases/${caseRef}/transactions`) })
  const chart = Object.values(
    (tx.data?.transactions ?? []).reduce<Record<string, { date: string; out: number; in: number }>>((acc, x) => {
      const d = x.date ?? 'undated'
      acc[d] ??= { date: d, out: 0, in: 0 }
      acc[d][x.direction === 'debit' ? 'out' : 'in'] += x.amount_paise / 100
      return acc
    }, {}),
  )
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Kpi label={t('ws.reported')} value={formatINR(tt.reported_paise)} kind="allegation" hint="Complaint E01" />
        <Kpi label={tt.statement_available ? t('ws.out') : 'Documented transfers (receipts)'} value={formatINR(tt.statement_available ? tt.out_paise : tt.documented_out_paise)} kind="record" hint={`${tt.movement_count} distinct movements`} />
        <Kpi label={t('ws.in')} value={formatINR(tt.in_paise)} kind="record" />
        <Kpi label={t('ws.net')} value={tt.net_outflow_paise === null ? 'Unknown' : formatINR(tt.net_outflow_paise)} kind="calculation" hint={tt.difference_paise ? `Differs from reported by ${formatINR(tt.difference_paise)}` : undefined} />
      </div>
      {tt.difference_paise ? (
        <Card className="border-amber-500/50 bg-amber-50/50">
          <CardBody className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-700" aria-hidden />
              <p className="text-sm font-medium">Reported {formatINR(tt.reported_paise)} vs calculated net outflow {formatINR(tt.net_outflow_paise)}: a difference of {formatINR(tt.difference_paise)}. Both figures are kept for reviewer confirmation.</p>
              <Button size="sm" variant="outline" className="ml-auto" onClick={() => setCalc(!calc)} aria-expanded={calc}><Calculator className="h-4 w-4" aria-hidden /> {calc ? t('ws.hideCalc') : t('ws.showCalc')}</Button>
            </div>
            {calc && (
              <table className="w-full max-w-xl text-sm">
                <tbody>
                  {tt.calculation.map((l, i) => {
                    const row = tx.data?.transactions.find((x) => x.statement_source?.field_id === l.field_id)
                    return (
                      <tr key={i} className="border-b border-line">
                        <td className="py-1">{l.label}</td>
                        <td className="py-1">{row?.statement_source && <SourceChip s={row.statement_source} />}</td>
                        <td className={cn('py-1 text-right font-mono', l.paise < 0 && 'text-teal-700')}>{l.paise < 0 ? '−' : '+'}{formatINR(Math.abs(l.paise))}</td>
                      </tr>
                    )
                  })}
                  <tr><td className="py-1 font-semibold">{t('ws.net')}</td><td /><td className="py-1 text-right font-mono font-semibold">{formatINR(tt.net_outflow_paise)}</td></tr>
                </tbody>
              </table>
            )}
          </CardBody>
        </Card>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{t('ws.missing')}</CardTitle></CardHeader>
          <CardBody><ul className="list-disc space-y-1 pl-5 text-sm">{o.missing_information.map((m) => <li key={m}>{m}</li>)}</ul></CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t('ws.next')}</CardTitle></CardHeader>
          <CardBody>
            <ul className="list-disc space-y-1 pl-5 text-sm">{o.next_steps.map((m) => <li key={m}>{m}</li>)}</ul>
            <p className="mt-3 text-xs text-muted">{t('ws.pendingReviews')}: {tt.pending_reviews} · Files: {o.evidence_count} ({o.evidence_pending} need attention) · Data version {tt.data_version}</p>
          </CardBody>
        </Card>
      </div>
      <Card>
        <CardHeader><CardTitle>Complaint narrative (original wording · {o.case.narrative_language})</CardTitle></CardHeader>
        <CardBody><p className="tamil whitespace-pre-wrap text-sm" lang={o.case.narrative_language}>{o.case.narrative}</p><p className="mt-2 text-xs text-muted">{o.case.complainant} · {o.case.city ?? '—'} · {o.case.platform ?? '—'} · Reviewer: {o.case.reviewer ?? '—'}</p></CardBody>
      </Card>
      {chart.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Statement movements by date (₹)</CardTitle></CardHeader>
          <CardBody>
            <div className="h-56" role="img" aria-label="Bar chart of money out and in by date; the same values are in the Transactions tab table.">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart}><CartesianGrid strokeDasharray="3 3" stroke="#dfe3ea" /><XAxis dataKey="date" fontSize={11} /><YAxis fontSize={11} tickFormatter={(v: number) => `₹${(v / 1000).toFixed(0)}k`} /><Tooltip formatter={(v) => formatINR(Number(v) * 100)} /><Legend /><Bar dataKey="out" name="Out" fill="#1b4178" /><Bar dataKey="in" name="In" fill="#0b7a75" /></BarChart>
              </ResponsiveContainer>
            </div>
          </CardBody>
        </Card>
      )}
    </div>
  )
}

function FieldRow({ f, caseRef, canEdit }: { f: Field; caseRef: string; canEdit: boolean }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [mode, setMode] = useState<null | 'reject' | 'correct'>(null)
  const [reason, setReason] = useState('')
  const [vals, setVals] = useState<Record<string, string>>({})
  const m = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post(`/api/cases/${caseRef}/fields/${f.id}/review`, body),
    onSuccess: () => { setMode(null); setReason(''); void qc.invalidateQueries({ predicate: (q) => q.queryKey.includes(caseRef) }) },
  })
  const eff = f.effective as Record<string, string | number | null>
  const tone = f.review_status === 'accepted' ? 'teal' : f.review_status === 'rejected' ? 'red' : f.review_status === 'corrected' ? 'blue' : 'amber'
  return (
    <div className="rounded-md border border-line p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{humanize(f.field_type)}</Badge>
        <SourceChip s={{ evidence_id: f.evidence_id, location: f.location, loc_type: f.loc_type, start: f.loc_index, end: f.loc_index }} />
        <Badge tone={tone}>{t(`status.${f.review_status}`)}</Badge>
        <span className="text-xs text-muted">origin: {f.origin}</span>
        {f.uncertain.length > 0 && <Badge tone="amber">uncertain: {f.uncertain.join(', ')}</Badge>}
      </div>
      <p className="mt-1 text-xs text-muted tamil">“{f.visible_text}”</p>
      <dl className="mt-1 flex flex-wrap gap-x-4 text-xs">
        {f.amount && <div><dt className="inline text-muted">Amount </dt><dd className="inline font-medium">{f.amount}</dd></div>}
        {eff.date && <div><dt className="inline text-muted">Date </dt><dd className="inline">{String(eff.date)} {eff.time ? String(eff.time) : ''}</dd></div>}
        {eff.reference && <div><dt className="inline text-muted">Ref </dt><dd className="inline font-mono">{String(eff.reference)}</dd></div>}
        {eff.direction && <div><dt className="inline text-muted">Direction </dt><dd className="inline">{String(eff.direction)}</dd></div>}
        {eff.counterparty_alias && <div><dt className="inline text-muted">Counterparty </dt><dd className="inline">{String(eff.counterparty_alias)}</dd></div>}
        <div><dt className="inline text-muted">Account owner </dt><dd className="inline">unknown</dd></div>
      </dl>
      {f.review_reason && <p className="mt-1 text-xs">Reason: {f.review_reason}</p>}
      {canEdit && !mode && (
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="outline" onClick={() => m.mutate({ action: 'accept' })} loading={m.isPending}><Check className="h-3 w-3" aria-hidden /> {t('ws.accept')}</Button>
          <Button size="sm" variant="outline" onClick={() => { setMode('correct'); setVals({ amount: eff.amount_paise != null ? String(Number(eff.amount_paise) / 100) : '', date: String(eff.date ?? ''), reference: String(eff.reference ?? '') }) }}><Pencil className="h-3 w-3" aria-hidden /> {t('ws.correct')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setMode('reject')}><X className="h-3 w-3" aria-hidden /> {t('ws.reject')}</Button>
        </div>
      )}
      {mode && (
        <form className="mt-2 space-y-2 rounded bg-surface p-2" onSubmit={(e) => { e.preventDefault(); m.mutate(mode === 'reject' ? { action: 'reject', reason } : { action: 'correct', reason, corrected: vals }) }}>
          {mode === 'correct' && (
            <div className="grid grid-cols-3 gap-2">
              {['amount', 'date', 'reference'].map((k) => <div key={k}><Label htmlFor={`c-${f.id}-${k}`} className="text-xs">{humanize(k)}</Label><Input id={`c-${f.id}-${k}`} value={vals[k] ?? ''} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} /></div>)}
            </div>
          )}
          <Label htmlFor={`r-${f.id}`} className="text-xs">{t('ws.reason')} *</Label>
          <Input id={`r-${f.id}`} value={reason} onChange={(e) => setReason(e.target.value)} required />
          {m.error && <ErrorState error={m.error} />}
          <div className="flex gap-2"><Button size="sm" type="submit" disabled={!reason.trim()} loading={m.isPending}>{t('common.save')}</Button><Button size="sm" variant="ghost" type="button" onClick={() => setMode(null)}>{t('common.cancel')}</Button></div>
        </form>
      )}
    </div>
  )
}

function EvidenceTab({ caseRef, canEdit, evs, loading, error }: { caseRef: string; canEdit: boolean; evs?: Evidence[]; loading: boolean; error: unknown }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [upOpen, setUpOpen] = useState(false)
  const [manual, setManual] = useState<Evidence | null>(null)
  const jobs = useQuery({ queryKey: ['jobs', caseRef], queryFn: () => api.get<Job[]>(`/api/cases/${caseRef}/jobs`), refetchInterval: 2000 })
  const reanalyze = useMutation({ mutationFn: (code: string) => api.post(`/api/cases/${caseRef}/evidence/${code}/analyze`, { confirm_synthetic: true }), onSuccess: () => qc.invalidateQueries({ queryKey: ['evidence', caseRef] }) })
  if (loading) return <Spinner />
  if (error) return <ErrorState error={error} />
  return (
    <div className="space-y-4">
      {canEdit && <div className="flex gap-2"><Button onClick={() => setUpOpen(true)}><FileUp className="h-4 w-4" aria-hidden /> {t('citizen.upload')}</Button></div>}
      {evs?.length === 0 && <EmptyState title="No evidence files yet." />}
      {evs?.map((e) => {
        const job = jobs.data?.find((j) => j.kind === 'analyze_evidence' && j.target_id === e.db_id)
        return (
          <Card key={e.id}>
            <CardHeader className="flex flex-wrap items-center gap-2">
              <Badge tone="navy">{e.id}</Badge>
              <CardTitle className="mr-auto">{e.description || e.filename}</CardTitle>
              <span className="text-xs text-muted">{e.filename} · {e.kind} · {e.language ?? '—'} · <span className="font-mono" title={e.sha256}>{e.sha256.slice(0, 12)}…</span></span>
              <Badge tone={e.state === 'done' ? 'teal' : e.state === 'failed' ? 'red' : 'amber'}>{t(`status.${e.state}`, humanize(e.state))}{job && ['queued', 'running'].includes(job.status) ? ` · ${job.progress}%` : ''}</Badge>
              <SourceChip s={{ evidence_id: e.id, location: e.kind === 'csv' ? 'row 1' : e.kind === 'pdf' ? 'page 1' : 'image 1' }} />
            </CardHeader>
            <CardBody className="space-y-2">
              {e.error && <p className="flex items-center gap-2 rounded bg-amber-50 p-2 text-sm text-amber-700"><AlertTriangle className="h-4 w-4" aria-hidden /> {e.error}</p>}
              {job?.status === 'failed' && <p className="text-sm text-red-700">{job.message}</p>}
              {canEdit && (e.state === 'failed' || e.state === 'needs_review') && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => reanalyze.mutate(e.id)} loading={reanalyze.isPending}><RefreshCw className="h-3 w-3" aria-hidden /> {t('common.retry')}</Button>
                  <Button size="sm" variant="outline" onClick={() => setManual(e)}><Pencil className="h-3 w-3" aria-hidden /> Enter fields manually</Button>
                </div>
              )}
              {e.fields.length === 0 && e.state === 'done' && <p className="text-sm text-muted">No money-related fields found in this file.</p>}
              {e.fields.map((f) => <FieldRow key={f.id} f={f} caseRef={caseRef} canEdit={canEdit} />)}
            </CardBody>
          </Card>
        )
      })}
      <UploadModal open={upOpen} onClose={() => setUpOpen(false)} caseRef={caseRef} />
      {manual && <ManualFieldModal ev={manual} caseRef={caseRef} onClose={() => setManual(null)} />}
    </div>
  )
}

function UploadModal({ open, onClose, caseRef }: { open: boolean; onClose: () => void; caseRef: string }) {
  const qc = useQueryClient()
  const [files, setFiles] = useState<FileList | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [desc, setDesc] = useState('')
  const [result, setResult] = useState<{ filename: string; ok: boolean; duplicate?: boolean; error?: { message: string } }[] | null>(null)
  const m = useMutation({
    mutationFn: async () => {
      const fd = new FormData()
      Array.from(files ?? []).forEach((f) => fd.append('files', f))
      fd.append('confirm_synthetic', String(confirm))
      fd.append('description', desc)
      return api.post<{ results: NonNullable<typeof result> }>(`/api/cases/${caseRef}/evidence`, fd)
    },
    onSuccess: (r) => { setResult(r.results); void qc.invalidateQueries({ queryKey: ['evidence', caseRef] }) },
  })
  return (
    <Modal open={open} onClose={onClose} title="Upload fictional evidence">
      <div className="space-y-3">
        <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.txt,.csv" onChange={(e) => setFiles(e.target.files)} aria-label="Choose files" />
        <div><Label htmlFor="up-desc">Description</Label><Input id="up-desc" value={desc} onChange={(e) => setDesc(e.target.value)} /></div>
        <label className="flex items-start gap-2 rounded bg-amber-50 p-2 text-xs"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> These files are synthetic. In Live Gemini mode they may be sent to Google for analysis.</label>
        {result && <ul className="text-xs">{result.map((r) => <li key={r.filename} className={r.ok ? 'text-teal-700' : 'text-red-700'}>{r.filename}: {r.ok ? (r.duplicate ? 'exact duplicate — already in case, totals unchanged' : 'queued for analysis') : r.error?.message}</li>)}</ul>}
        {m.error && <ErrorState error={m.error} />}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => { setResult(null); onClose() }}>Close</Button><Button disabled={!files?.length} loading={m.isPending} onClick={() => m.mutate()}>Upload</Button></div>
      </div>
    </Modal>
  )
}

function ManualFieldModal({ ev, caseRef, onClose }: { ev: Evidence; caseRef: string; onClose: () => void }) {
  const qc = useQueryClient()
  const [v, setV] = useState<Record<string, string>>({ field_type: 'payment_receipt', loc_type: ev.kind === 'pdf' ? 'page' : ev.kind === 'csv' ? 'row' : 'image', loc_index: '1', direction: 'debit', currency: 'INR' })
  const m = useMutation({
    mutationFn: () => api.post(`/api/cases/${caseRef}/evidence/${ev.id}/fields`, { ...v, loc_index: Number(v.loc_index), amount: v.amount || null, date: v.date || null, reference: v.reference || null }),
    onSuccess: () => { void qc.invalidateQueries({ predicate: (q) => q.queryKey.includes(caseRef) }); onClose() },
  })
  const inp = (k: string, label: string, type = 'text') => <div><Label htmlFor={`mf-${k}`} className="text-xs">{label}</Label><Input id={`mf-${k}`} type={type} value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></div>
  return (
    <Modal open onClose={onClose} title={`Manual entry · ${ev.id}`}>
      <div className="grid grid-cols-2 gap-2">
        <div><Label htmlFor="mf-type" className="text-xs">Type</Label><Select id="mf-type" value={v.field_type} onChange={(e) => setV({ ...v, field_type: e.target.value })}>{['payment_receipt', 'payment_request', 'offer', 'reported_loss', 'statement_entry', 'other'].map((x) => <option key={x} value={x}>{humanize(x)}</option>)}</Select></div>
        {inp('loc_index', 'Location index', 'number')}
        {inp('amount', 'Amount (₹)')}{inp('date', 'Date', 'date')}{inp('reference', 'Reference')}
        <div><Label htmlFor="mf-dir" className="text-xs">Direction</Label><Select id="mf-dir" value={v.direction} onChange={(e) => setV({ ...v, direction: e.target.value })}><option value="debit">debit</option><option value="credit">credit</option></Select></div>
        <div className="col-span-2">{inp('visible_text', 'Visible text (transcribe)')}</div>
        <div className="col-span-2">{inp('reason', 'Reason (required)')}</div>
      </div>
      {m.error && <div className="mt-2"><ErrorState error={m.error} /></div>}
      <div className="mt-3 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!v.reason} loading={m.isPending} onClick={() => m.mutate()}>Save</Button></div>
    </Modal>
  )
}

function TransactionsTab({ caseRef, canEdit }: { caseRef: string; canEdit: boolean }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['tx', caseRef], queryFn: () => api.get<TxResponse>(`/api/cases/${caseRef}/transactions`) })
  const [reason, setReason] = useState('')
  const resolve = useMutation({ mutationFn: ({ id, resolution }: { id: number; resolution: string }) => api.post(`/api/cases/${caseRef}/matches/${id}/resolve`, { resolution, reason }), onSuccess: () => { setReason(''); void qc.invalidateQueries({ predicate: (x) => x.queryKey.includes(caseRef) }) } })
  if (q.isLoading) return <Spinner />
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const d = q.data
  return (
    <div className="space-y-4">
      <Card className="overflow-x-auto">
        <CardHeader><CardTitle>Distinct account movements ({d.transactions.length})</CardTitle></CardHeader>
        <table className="w-full text-sm">
          <thead className="bg-surface text-left text-xs text-muted"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Direction</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Basis</th><th className="px-3 py-2">Statement</th><th className="px-3 py-2">Receipts</th></tr></thead>
          <tbody>
            {d.transactions.map((x) => (
              <tr key={x.id} className="border-t border-line align-top">
                <td className="px-3 py-2">{x.date ?? '—'}</td>
                <td className="px-3 py-2 font-mono">{x.reference ?? '—'}</td>
                <td className="px-3 py-2">{x.direction === 'debit' ? 'Out' : 'In'}</td>
                <td className="px-3 py-2 text-right font-mono">{x.amount}</td>
                <td className="px-3 py-2"><Badge tone={x.basis === 'statement' ? 'blue' : 'amber'}>{x.basis === 'statement' ? 'statement' : 'receipt only'}</Badge></td>
                <td className="px-3 py-2">{x.statement_source && <SourceChip s={x.statement_source} />}</td>
                <td className="space-y-1 px-3 py-2">
                  {x.receipts.map((r) => (
                    <div key={r.match_id} className="flex flex-wrap items-center gap-1">
                      <SourceChip s={{ evidence_id: r.evidence_id, location: r.location }} />
                      <Badge tone={r.match_type === 'confirmed' ? 'teal' : r.match_type === 'conflict' ? 'red' : 'amber'} title={r.reason}>{r.match_type}{r.resolution ? ` · ${r.resolution}` : ''}</Badge>
                    </div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-navy-900 text-sm font-semibold">
            <tr><td className="px-3 py-2" colSpan={3}>Out {d.totals.out_paise === null ? '—' : formatINR(d.totals.out_paise)} · In {d.totals.in_paise === null ? '—' : formatINR(d.totals.in_paise)}</td><td className="px-3 py-2 text-right font-mono">Net {d.totals.net_outflow_paise === null ? 'unknown' : formatINR(d.totals.net_outflow_paise)}</td><td colSpan={3} /></tr>
          </tfoot>
        </table>
      </Card>
      {d.duplicate_groups.length > 0 && (
        <Card><CardHeader><CardTitle>Duplicate groups (counted once)</CardTitle></CardHeader><CardBody><ul className="space-y-1 text-sm">{d.duplicate_groups.map((g, i) => <li key={i}><span className="font-mono">{g.reference}</span> {g.amount}: {g.records.join(' = ')}</li>)}</ul></CardBody></Card>
      )}
      {[...d.conflicts, ...d.possible].length > 0 && (
        <Card className="border-red-300">
          <CardHeader><CardTitle>Needs resolution</CardTitle></CardHeader>
          <CardBody className="space-y-3">
            {[...d.conflicts, ...d.possible].flatMap((x) => x.receipts.filter((r) => ['conflict', 'possible'].includes(r.match_type) && !r.resolution).map((r) => (
              <div key={r.match_id} className="space-y-2 rounded border border-line p-2 text-sm">
                <p><b>{r.evidence_id}</b> vs <span className="font-mono">{x.reference}</span>: {r.reason}</p>
                {canEdit && (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="flex-1"><Label htmlFor={`res-${r.match_id}`} className="text-xs">Reason *</Label><Input id={`res-${r.match_id}`} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
                    <Button size="sm" disabled={!reason} onClick={() => resolve.mutate({ id: r.match_id, resolution: 'accepted' })}>Accept match</Button>
                    <Button size="sm" variant="outline" disabled={!reason} onClick={() => resolve.mutate({ id: r.match_id, resolution: 'rejected' })}>Reject match</Button>
                  </div>
                )}
              </div>
            )))}
          </CardBody>
        </Card>
      )}
      {d.requests_not_counted.length > 0 && (
        <Card><CardHeader><CardTitle>Payment requests (never counted as payments)</CardTitle></CardHeader>
          <CardBody><ul className="space-y-1 text-sm">{d.requests_not_counted.map((f) => <li key={f.id} className="flex flex-wrap items-center gap-2"><span>{f.amount} requested {String(f.effective.date ?? '')}</span><SourceChip s={{ evidence_id: f.evidence_id, location: f.location }} /></li>)}</ul></CardBody>
        </Card>
      )}
    </div>
  )
}

function TimelineTab({ caseRef }: { caseRef: string }) {
  const { i18n } = useTranslation()
  const [type, setType] = useState('')
  const q = useQuery({ queryKey: ['timeline', caseRef, type], queryFn: () => api.get<{ dated: TimelineEvent[]; uncertain: TimelineEvent[]; event_types: string[]; timezone: string }>(`/api/cases/${caseRef}/timeline${type ? `?event_type=${type}` : ''}`) })
  if (q.isLoading) return <Spinner />
  if (q.error || !q.data) return <ErrorState error={q.error} />
  const item = (e: TimelineEvent) => (
    <li key={e.id} className="relative">
      <span className={cn('absolute -left-[23px] top-1.5 h-3 w-3 rounded-full border-2 border-white', e.event_type.startsWith('transfer') ? 'bg-navy-700' : e.event_type === 'request' ? 'bg-amber-500' : 'bg-teal-600')} aria-hidden />
      <div className="text-xs text-muted">{e.original_timestamp ?? 'Date unknown'}{e.date && ` · ${formatDate(e.date, i18n.language)}`}</div>
      <div className="text-sm font-medium">{e.title}{e.amount && <span className="ml-2 font-mono">{e.amount}</span>}</div>
      <div className="mt-1 flex flex-wrap gap-1">{e.sources.map((s) => <SourceChip key={`${s.evidence_id}${s.location}`} s={s} />)}</div>
    </li>
  )
  return (
    <div className="space-y-4">
      <div className="flex items-end gap-3">
        <div className="w-60"><Label htmlFor="tl-type">Event type</Label><Select id="tl-type" value={type} onChange={(e) => setType(e.target.value)}><option value="">All</option>{q.data.event_types.map((x) => <option key={x} value={x}>{humanize(x)}</option>)}</Select></div>
        <p className="text-xs text-muted">Times as shown in sources · {q.data.timezone}</p>
      </div>
      <Card><CardBody><ol className="space-y-4 border-l-2 border-line pl-4">{q.data.dated.map(item)}</ol></CardBody></Card>
      {q.data.uncertain.length > 0 && <Card><CardHeader><CardTitle>Undated or uncertain events (kept separate)</CardTitle></CardHeader><CardBody><ol className="space-y-4 border-l-2 border-dashed border-line pl-4">{q.data.uncertain.map(item)}</ol></CardBody></Card>}
    </div>
  )
}

function ActivityTab({ caseRef, canEdit }: { caseRef: string; canEdit: boolean }) {
  const { t, i18n } = useTranslation()
  const qc = useQueryClient()
  const act = useQuery({ queryKey: ['activity', caseRef], queryFn: () => api.get<{ audit: { id: number; action: string; detail: string; actor: string; at: string }[]; status_history: { status: string; note: string; visible_to_citizen: boolean; actor: string; at: string }[] }>(`/api/cases/${caseRef}/activity`) })
  const notes = useQuery({ queryKey: ['notes', caseRef], queryFn: () => api.get<{ id: number; text: string; kind: string; resolved: boolean; author: string; created_at: string }[]>(`/api/cases/${caseRef}/notes`) })
  const clar = useQuery({ queryKey: ['clar', caseRef], queryFn: () => api.get<{ id: number; question: string; answer: string | null; asked_at: string }[]>(`/api/cases/${caseRef}/clarifications`) })
  const [note, setNote] = useState('')
  const [kind, setKind] = useState('note')
  const [question, setQuestion] = useState('')
  const inv = () => void qc.invalidateQueries({ predicate: (q) => q.queryKey.includes(caseRef) })
  const addNote = useMutation({ mutationFn: () => api.post(`/api/cases/${caseRef}/notes`, { text: note, kind }), onSuccess: () => { setNote(''); inv() } })
  const ask = useMutation({ mutationFn: () => api.post(`/api/cases/${caseRef}/clarifications`, { question }), onSuccess: () => { setQuestion(''); inv() } })
  const resolve = useMutation({ mutationFn: (id: number) => api.post(`/api/cases/${caseRef}/notes/${id}/resolve`), onSuccess: inv })
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader><CardTitle>{t('ws.clarify')}</CardTitle></CardHeader>
        <CardBody className="space-y-3">
          {clar.data?.map((c) => <div key={c.id} className="rounded bg-surface p-2 text-sm"><b>Q:</b> {c.question}<br /><b>A:</b> {c.answer ?? <span className="text-amber-700">awaiting reply</span>}</div>)}
          {canEdit && (<><Label htmlFor="clar-q" className="text-xs">Question visible to the complainant</Label><Textarea id="clar-q" rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} /><Button size="sm" disabled={question.trim().length < 3} loading={ask.isPending} onClick={() => ask.mutate()}>{t('ws.clarify')}</Button></>)}
        </CardBody>
      </Card>
      <Card>
        <CardHeader><CardTitle>{t('ws.notes')}</CardTitle></CardHeader>
        <CardBody className="space-y-3">
          {notes.data?.map((n) => <div key={n.id} className={cn('rounded border p-2 text-sm', n.kind === 'issue' && !n.resolved ? 'border-amber-500 bg-amber-50' : 'border-line')}><div className="text-xs text-muted">{n.author} · {formatDate(n.created_at, i18n.language)} · {n.kind}{n.resolved ? ' · resolved' : ''}</div>{n.text}{canEdit && n.kind === 'issue' && !n.resolved && <Button size="sm" variant="ghost" onClick={() => resolve.mutate(n.id)}>Mark resolved</Button>}</div>)}
          {canEdit && (<div className="space-y-2"><Textarea aria-label={t('ws.note')} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /><div className="flex gap-2"><Select aria-label="Note type" className="w-40" value={kind} onChange={(e) => setKind(e.target.value)}><option value="note">Note</option><option value="issue">Unresolved issue</option></Select><Button size="sm" disabled={!note.trim()} loading={addNote.isPending} onClick={() => addNote.mutate()}>{t('common.save')}</Button></div></div>)}
        </CardBody>
      </Card>
      <Card className="xl:col-span-2">
        <CardHeader><CardTitle>Audit trail</CardTitle></CardHeader>
        <CardBody>
          {act.isLoading && <Spinner />}
          <ul className="max-h-96 space-y-1 overflow-y-auto text-xs">
            {act.data?.status_history.map((h, i) => <li key={`s${i}`}><Badge tone="teal">{humanize(h.status)}</Badge> {h.note} · {h.actor ?? '—'} · {formatDate(h.at, i18n.language)} {h.visible_to_citizen ? '' : '(internal)'}</li>)}
            {act.data?.audit.map((a) => <li key={a.id} className="text-muted">{formatDate(a.at, i18n.language)} · {a.actor ?? 'system'} · {a.action} {a.detail}</li>)}
          </ul>
        </CardBody>
      </Card>
    </div>
  )
}
