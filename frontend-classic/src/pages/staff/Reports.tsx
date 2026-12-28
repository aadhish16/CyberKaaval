import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, Eye, FilePlus2, FileText, GitCompare } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { AppShell } from '../../components/Shell'
import { Badge, Button, Card, CardBody, CardHeader, CardTitle, EmptyState, ErrorState, Label, Spinner, Textarea } from '../../components/ui'
import { api, downloadFile } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import type { CaseBrief, Job, ReportDetail, ReportVersion } from '../../lib/types'
import { formatDate, humanize } from '../../lib/utils'

const TONE: Record<string, 'teal' | 'amber' | 'red' | 'neutral' | 'blue'> = { draft: 'neutral', submitted: 'blue', in_review: 'blue', awaiting_clarification: 'amber', pending_approval: 'amber', approved: 'teal', returned: 'red' }

export function ReportsTab({ caseRef, canEdit }: { caseRef: string; canEdit: boolean }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['reports', caseRef], queryFn: () => api.get<ReportVersion[]>(`/api/cases/${caseRef}/reports`) })
  const [sel, setSel] = useState<number | null>(null)
  useEffect(() => { if (sel === null && list.data?.length) setSel(list.data[0].id) }, [list.data, sel])
  const create = useMutation({ mutationFn: () => api.post<ReportVersion>(`/api/cases/${caseRef}/reports`), onSuccess: (r) => { setSel(r.id); void qc.invalidateQueries({ queryKey: ['reports', caseRef] }); void qc.invalidateQueries({ queryKey: ['report', r.id] }) } })
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {list.data?.map((r) => <Button key={r.id} size="sm" variant={sel === r.id ? 'navy' : 'outline'} onClick={() => setSel(r.id)}>v{r.version} · {t(`status.${r.status}`, humanize(r.status))}</Button>)}
        {canEdit && (!list.data?.length || ['draft', 'approved', 'returned'].includes(list.data[0].status)) && <Button size="sm" className="ml-auto" onClick={() => create.mutate()} loading={create.isPending}><FilePlus2 className="h-4 w-4" aria-hidden /> {list.data?.[0]?.status === 'draft' ? 'Refresh draft from current findings' : 'Create new draft version'}</Button>}
      </div>
      {create.error && <ErrorState error={create.error} />}
      {list.isLoading && <Spinner />}
      {list.data?.length === 0 && <EmptyState title="No report versions yet.">{canEdit && 'Review the findings, add assistant answers with “Add to draft report”, then create a draft.'}</EmptyState>}
      {sel && <ReportPanel reportId={sel} />}
    </div>
  )
}

export function ReportPanel({ reportId }: { reportId: number }) {
  const { t, i18n } = useTranslation()
  const { user } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['report', reportId], queryFn: () => api.get<ReportDetail>(`/api/reports/${reportId}`) })
  const [comment, setComment] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [diff, setDiff] = useState<{ previous_version: number | null; changes: { section: string }[] } | null>(null)
  const [jobId, setJobId] = useState<number | null>(null)
  const inv = () => { void qc.invalidateQueries({ queryKey: ['report', reportId] }); void qc.invalidateQueries({ predicate: (x) => x.queryKey[0] === 'reports' || x.queryKey[0] === 'review-queue' }) }
  const move = useMutation({ mutationFn: (to: string) => api.post(`/api/reports/${reportId}/transition`, { to, comment }), onSuccess: () => { setComment(''); inv() } })
  const render = useMutation({ mutationFn: () => api.post<Job>(`/api/reports/${reportId}/render`), onSuccess: (j) => setJobId(j.id) })
  const job = useQuery({
    queryKey: ['report-job', jobId], enabled: !!jobId && !!q.data,
    queryFn: async () => (await api.get<Job[]>(`/api/cases/${q.data!.case.ref}/jobs`)).find((j) => j.id === jobId) ?? null,
    refetchInterval: (x) => (x.state.data && ['done', 'failed'].includes(x.state.data.status) ? false : 1000),
  })
  useEffect(() => { if (job.data?.status === 'done') inv() }, [job.data?.status]) // eslint-disable-line react-hooks/exhaustive-deps
  if (q.isLoading) return <Spinner />
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const r = q.data
  const isInv = user?.role === 'investigator'
  const isRev = user?.role === 'reviewer' && !user.read_only
  const actions: { to: string; label: string; needsComment?: boolean; variant?: 'default' | 'outline' | 'danger' }[] = []
  if (isInv && r.status === 'draft' && !user?.read_only) actions.push({ to: 'submitted', label: 'Send for review' })
  if (isInv && r.status === 'awaiting_clarification' && !user?.read_only) actions.push({ to: 'in_review', label: 'Clarification provided → back to review' })
  if (isRev && r.status === 'submitted') actions.push({ to: 'in_review', label: 'Start review' })
  if (isRev && r.status === 'in_review') actions.push({ to: 'pending_approval', label: 'Mark pending approval' }, { to: 'awaiting_clarification', label: 'Request clarification', needsComment: true, variant: 'outline' }, { to: 'returned', label: 'Return for revision', needsComment: true, variant: 'danger' })
  if (isRev && r.status === 'pending_approval') { if (r.can_approve) actions.push({ to: 'approved', label: `Approve exact version v${r.version}` }); actions.push({ to: 'in_review', label: 'Back to review', variant: 'outline' }, { to: 'returned', label: 'Return for revision', needsComment: true, variant: 'danger' }) }
  const c = r.content!
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
      <Card>
        <CardHeader className="flex flex-wrap items-center gap-2">
          <CardTitle>{r.case.ref} · report v{r.version}</CardTitle>
          <Badge tone={TONE[r.status] ?? 'neutral'}>{t(`status.${r.status}`, humanize(r.status))}</Badge>
          {r.stale && <Badge tone="amber">case changed since this version</Badge>}
          <span className="ml-auto font-mono text-[10px] text-muted">hash {r.content_hash.slice(0, 12)}</span>
        </CardHeader>
        <CardBody className="space-y-4 text-sm">
          <div className="grid gap-2 sm:grid-cols-4">
            {[['Reported', c.amounts.reported], ['Total out', c.amounts.out], ['Total in', c.amounts.in], ['Net outflow', c.amounts.net_outflow]].map(([k, v]) => <div key={String(k)} className="rounded border border-line p-2"><div className="text-xs text-muted">{k}</div><div className="font-semibold">{String(v)}</div></div>)}
          </div>
          <section><h4 className="font-semibold">Summary</h4><p>{c.narrative.en}</p><p className="tamil mt-1" lang="ta">{c.narrative.ta}</p><p className="text-[10px] text-muted">source: {c.narrative.source}</p></section>
          <section><h4 className="font-semibold">Assistant findings ({c.findings.length})</h4>
            {c.findings.map((f, i) => <div key={i} className="mt-1 rounded bg-surface p-2"><p className="text-xs text-muted">Q: {f.question}</p><ul className="list-disc pl-4">{f.claims.map((cl, j) => <li key={j}>{cl.text} <span className="font-mono text-[10px] text-teal-700">[{cl.citations.map((x) => `${x.evidence_id} ${x.location}`).join('; ')}]</span></li>)}</ul></div>)}
          </section>
          <section><h4 className="font-semibold">Unresolved questions</h4><ul className="list-disc pl-4">{c.unresolved.map((u) => <li key={u}>{u}</li>)}</ul></section>
          <section><h4 className="font-semibold">Evidence manifest</h4><ul className="text-xs">{c.evidence.map((e) => <li key={e.id}><b>{e.id}</b> {e.file} · <span className="font-mono">{e.sha256.slice(0, 20)}…</span></li>)}</ul></section>
          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <Button size="sm" variant="outline" onClick={async () => { const b = await api.blob(`/api/reports/${reportId}/preview`); setPreview(await b.text()) }}><Eye className="h-4 w-4" aria-hidden /> Preview print layout</Button>
            <Button size="sm" variant="outline" onClick={() => render.mutate()} loading={render.isPending || (!!job.data && !['done', 'failed'].includes(job.data.status))}><FileText className="h-4 w-4" aria-hidden /> {r.pdf_status === 'ready' ? 'Re-render PDF' : 'Render PDF'}</Button>
            {r.pdf_status === 'ready' && <Button size="sm" onClick={() => downloadFile(`/api/reports/${reportId}/pdf`, `${r.case.ref}_report_v${r.version}_DRAFT.pdf`)}><Download className="h-4 w-4" aria-hidden /> Download PDF</Button>}
            <Button size="sm" variant="ghost" onClick={async () => setDiff(await api.get(`/api/reports/${reportId}/diff`))}><GitCompare className="h-4 w-4" aria-hidden /> Changes vs previous</Button>
          </div>
          {job.data && <p className="text-xs text-muted" role="status">PDF job: {job.data.status} · {job.data.message}{job.data.error ? ` · ${job.data.error}` : ''}</p>}
          {r.pdf_status === 'failed' && <p className="text-xs text-red-700">PDF rendering failed. Check that Playwright Chromium is installed on the server, then retry.</p>}
          {diff && <div className="rounded bg-surface p-2 text-xs">{diff.previous_version ? <>Compared with v{diff.previous_version}: changed sections — {diff.changes.map((x) => x.section).join(', ') || 'none'}</> : 'This is the first version.'}</div>}
          {preview && <iframe title="Report preview" sandbox="" srcDoc={preview} className="h-[70vh] w-full rounded border border-line bg-white" />}
        </CardBody>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader><CardTitle>Workflow</CardTitle></CardHeader>
          <CardBody className="space-y-2">
            <p className="text-xs text-muted">Draft → Submitted → In review → (Awaiting clarification → In review) → Pending approval → Approved for demo. Approvals are immutable; later edits create a new version.</p>
            {actions.length > 0 && (
              <>
                <Label htmlFor="wf-comment" className="text-xs">Comment</Label>
                <Textarea id="wf-comment" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
                {actions.map((a) => <Button key={a.to + a.label} className="w-full" variant={a.variant ?? 'default'} disabled={a.needsComment && !comment.trim()} loading={move.isPending && move.variables === a.to} onClick={() => move.mutate(a.to)}>{a.label}</Button>)}
              </>
            )}
            {isRev && r.status === 'pending_approval' && !r.can_approve && <p className="text-xs text-amber-700">You authored this report, so you cannot approve it.</p>}
            {move.error && <ErrorState error={move.error} />}
            {r.approved_at && <p className="text-xs text-teal-700">Approved {formatDate(r.approved_at, i18n.language)} (demo approval only).</p>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>History</CardTitle></CardHeader>
          <CardBody><ol className="space-y-2 text-xs">{r.actions.length === 0 && <li className="text-muted">No actions yet.</li>}{r.actions.map((a, i) => <li key={i}><b>{humanize(a.from)} → {humanize(a.to)}</b> · {a.actor} · {formatDate(a.at, i18n.language)}{a.comment && <p className="mt-0.5 rounded bg-surface p-1">{a.comment}</p>}</li>)}</ol></CardBody>
        </Card>
      </div>
    </div>
  )
}

interface QueueItem extends ReportVersion { case: CaseBrief; unresolved: number }

export function ReviewQueue() {
  const { t, i18n } = useTranslation()
  const q = useQuery({ queryKey: ['review-queue'], queryFn: () => api.get<QueueItem[]>('/api/review/queue') })
  return (
    <AppShell>
      <div className="space-y-4 p-4 md:p-6">
        <h1 className="text-xl font-semibold text-navy-900">{t('nav.review')}</h1>
        {q.isLoading && <Spinner />}
        {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data?.length === 0 && <EmptyState title="No reports assigned to you yet." />}
        {q.data && q.data.length > 0 && (
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs text-muted"><tr><th className="px-3 py-2">Case</th><th className="px-3 py-2">Version</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Unresolved</th><th className="px-3 py-2">Created</th><th /></tr></thead>
              <tbody>{q.data.map((r) => <tr key={r.id} className="border-t border-line"><td className="px-3 py-2 font-mono">{r.case.ref}</td><td className="px-3 py-2">v{r.version}</td><td className="px-3 py-2"><Badge tone={TONE[r.status] ?? 'neutral'}>{t(`status.${r.status}`, humanize(r.status))}</Badge></td><td className="px-3 py-2">{r.unresolved}</td><td className="px-3 py-2 text-xs">{formatDate(r.created_at, i18n.language)}</td><td className="space-x-2 px-3 py-2"><Link className="text-teal-700 underline" to={`/review/${r.id}`}>Review</Link><Link className="text-teal-700 underline" to={`/cases/${r.case.ref}?tab=evidence`}>Sources</Link></td></tr>)}</tbody>
            </table>
          </Card>
        )}
      </div>
    </AppShell>
  )
}

export function ReviewReport() {
  const { id = '' } = useParams()
  return (
    <AppShell>
      <div className="space-y-3 p-4 md:p-6">
        <Link to="/review" className="text-sm text-teal-700 underline">← Review queue</Link>
        <ReportPanel reportId={Number(id)} />
      </div>
    </AppShell>
  )
}
