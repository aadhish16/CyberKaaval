import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Download, FileUp, MessageCircle, Pencil, Send, Trash2, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { AppShell } from '../components/Shell'
import { Badge, Button, Card, CardBody, CardHeader, CardTitle, EmptyState, ErrorState, Input, Label, Modal, Select, Spinner, Textarea } from '../components/ui'
import { api, ApiError, downloadFile, uploadWithProgress } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { ChatMessage, CitizenCase, Draft, DraftFields } from '../lib/types'
import { cn, formatDate, humanize } from '../lib/utils'

const CATEGORIES = ['investment_fraud', 'job_scam', 'impersonation', 'payment_dispute', 'harassment', 'other']

function StatusBadge({ s }: { s: string }) {
  const { t } = useTranslation()
  const tone = s === 'awaiting_citizen' ? 'amber' : s === 'closed_demo' ? 'neutral' : 'teal'
  return <Badge tone={tone}>{t(`status.${s}`, humanize(s))}</Badge>
}

function DeleteDraftButton({ draftId, onDeleted, label = true }: { draftId: string | number; onDeleted?: () => void; label?: boolean }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const del = useMutation({
    mutationFn: () => api.del<{ ok: boolean }>(`/api/drafts/${draftId}`),
    onSuccess: () => {
      setOpen(false)
      qc.removeQueries({ queryKey: ['draft', String(draftId)] })
      qc.removeQueries({ queryKey: ['intake', String(draftId)] })
      qc.invalidateQueries({ queryKey: ['drafts'] })
      onDeleted?.()
    },
  })
  return (
    <>
      <Button size="sm" variant="outline" className="text-red-700" onClick={() => { del.reset(); setOpen(true) }} aria-label={t('citizen.deleteDraft')} title={t('citizen.deleteDraft')}>
        <Trash2 className="h-3 w-3" aria-hidden />{label && ` ${t('citizen.deleteDraft')}`}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('citizen.deleteDraftTitle')}>
        <p className="text-sm">{t('citizen.deleteDraftBody')}</p>
        {del.error && <div className="mt-3"><ErrorState error={del.error} /></div>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}><Trash2 className="h-4 w-4" aria-hidden /> {t('citizen.deleteDraft')}</Button>
        </div>
      </Modal>
    </>
  )
}

export function MySubmissions() {
  const { t, i18n } = useTranslation()
  const [params, setParams] = useSearchParams()
  const q = useQuery({ queryKey: ['my-cases'], queryFn: () => api.get<CitizenCase[]>('/api/my/cases') })
  const drafts = useQuery({ queryKey: ['drafts'], queryFn: () => api.get<Draft[]>('/api/drafts') })
  return (
    <AppShell>
      <div className="mx-auto max-w-4xl space-y-4 p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold text-navy-900">{t('nav.mySubmissions')}</h1>
          <Button asChild className="ml-auto"><Link to="/my/new">{t('nav.newComplaint')}</Link></Button>
        </div>
        {params.get('deleted') && (
          <div role="status" className="flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-sm">
            <Check className="h-4 w-4 text-teal-700" aria-hidden /> {t('citizen.draftDeleted')}
            <Button size="icon" variant="ghost" className="ml-auto h-7 w-7" aria-label={t('citizen.dismiss')} onClick={() => setParams({}, { replace: true })}><X className="h-4 w-4" aria-hidden /></Button>
          </div>
        )}
        {drafts.data && drafts.data.length > 0 && (
          <Card><CardBody className="space-y-2">
            {drafts.data.map((d) => (
              <div key={d.id} className="flex items-center gap-2 text-sm">
                <Badge tone="amber">{t('status.draft')}</Badge>
                <span className="min-w-0 flex-1 truncate">{d.fields.description?.slice(0, 80) || '—'}</span>
                <Button asChild size="sm" variant="outline"><Link to={`/my/new?draft=${d.id}`}><Pencil className="h-3 w-3" aria-hidden /> {t('citizen.edit')}</Link></Button>
                <DeleteDraftButton draftId={d.id} label={false} />
              </div>
            ))}
          </CardBody></Card>
        )}
        {q.isLoading && <Spinner />}
        {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data?.length === 0 && <EmptyState title={t('citizen.none')}><Button asChild><Link to="/my/new">{t('nav.newComplaint')}</Link></Button></EmptyState>}
        {q.data?.map((c) => (
          <Card key={c.ref}>
            <CardBody className="flex flex-wrap items-center gap-3">
              <div className="min-w-0">
                <div className="font-mono text-sm font-semibold">{c.ref}</div>
                <div className="text-sm text-muted">{t(`category.${c.category}`, humanize(c.category))} · {c.reported_amount} · {formatDate(c.created_at, i18n.language)}</div>
              </div>
              <StatusBadge s={c.status} />
              <Button asChild size="sm" variant="outline" className="ml-auto"><Link to={`/my/cases/${c.ref}`}>{t('nav.track')}</Link></Button>
            </CardBody>
          </Card>
        ))}
      </div>
    </AppShell>
  )
}

export function TrackCase() {
  const { ref = '' } = useParams()
  const { t, i18n } = useTranslation()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['my-case', ref], queryFn: () => api.get<CitizenCase>(`/api/my/cases/${ref}`) })
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const answer = useMutation({
    mutationFn: ({ id, text }: { id: number; text: string }) => api.post<CitizenCase>(`/api/my/cases/${ref}/clarifications/${id}/answer`, { answer: text }),
    onSuccess: (d) => qc.setQueryData(['my-case', ref], d),
  })
  if (q.isLoading) return <AppShell><Spinner /></AppShell>
  if (q.error || !q.data) return <AppShell><div className="p-6"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div></AppShell>
  const c = q.data
  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-4 p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-mono text-xl font-semibold text-navy-900">{c.ref}</h1>
          <StatusBadge s={c.status} />
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => downloadFile(`/api/my/cases/${c.ref}/acknowledgement`, `${c.ref}_acknowledgement.html`)}><Download className="h-4 w-4" aria-hidden /> {t('citizen.ack')}</Button>
        </div>
        {c.clarifications.filter((x) => !x.answer).map((x) => (
          <Card key={x.id} className="border-amber-500/50">
            <CardHeader><CardTitle>{t('status.awaiting_citizen')}</CardTitle></CardHeader>
            <CardBody className="space-y-2">
              <p className="text-sm">{x.question}</p>
              <Label htmlFor={`a-${x.id}`} className="sr-only">Reply</Label>
              <Textarea id={`a-${x.id}`} rows={3} value={answers[x.id] ?? ''} onChange={(e) => setAnswers({ ...answers, [x.id]: e.target.value })} />
              {answer.error && <ErrorState error={answer.error} />}
              <Button disabled={!answers[x.id]?.trim()} loading={answer.isPending} onClick={() => answer.mutate({ id: x.id, text: answers[x.id] })}><Send className="h-4 w-4" aria-hidden /> {t('citizen.reply')}</Button>
            </CardBody>
          </Card>
        ))}
        <Card>
          <CardHeader><CardTitle>{t('citizen.history')}</CardTitle></CardHeader>
          <CardBody>
            <ol className="space-y-3 border-l-2 border-teal-600/40 pl-4">
              {c.status_history.map((h, i) => (
                <li key={i}><div className="text-sm font-medium">{t(`status.${h.status}`, humanize(h.status))}</div><div className="text-xs text-muted">{formatDate(h.at, i18n.language)}</div>{h.note && <div className="text-sm">{h.note}</div>}</li>
              ))}
            </ol>
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t('citizen.yourComplaint')}</CardTitle></CardHeader>
          <CardBody className="space-y-2 text-sm">
            <p className="whitespace-pre-wrap tamil">{c.description}</p>
            <p className="text-muted">{t(`category.${c.category}`, humanize(c.category))} · {c.platform ?? '—'} · {c.incident_date ?? '—'} · {c.reported_amount}</p>
            <p className="text-muted">{t('citizen.files')}: {c.files.map((f) => `${f.id} ${f.filename}`).join(', ') || '—'}</p>
            {c.clarifications.filter((x) => x.answer).map((x) => <p key={x.id} className="rounded bg-surface p-2"><b>Q:</b> {x.question}<br /><b>A:</b> {x.answer}</p>)}
          </CardBody>
        </Card>
      </div>
    </AppShell>
  )
}

function useDraft() {
  const [params, setParams] = useSearchParams()
  const qc = useQueryClient()
  const id = params.get('draft')
  const created = useRef(false)
  useEffect(() => {
    if (id || created.current) return
    created.current = true
    api.post<Draft>('/api/drafts').then((d) => setParams({ draft: String(d.id) }, { replace: true }))
  }, [id, setParams])
  const q = useQuery({ queryKey: ['draft', id], queryFn: () => api.get<Draft>(`/api/drafts/${id}`), enabled: !!id })
  const setDraft = (d: Draft) => qc.setQueryData(['draft', String(d.id)], d)
  return { id, q, setDraft }
}

export function NewComplaint() {
  const { t } = useTranslation()
  const { config } = useAuth()
  const nav = useNavigate()
  const { id, q, setDraft } = useDraft()
  const [step, setStep] = useState<'describe' | 'upload' | 'review'>('describe')
  const [mode, setMode] = useState<'chat' | 'form'>('chat')
  const [fields, setFields] = useState<DraftFields>({})
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const loaded = useRef(false)
  useEffect(() => {
    if (q.data && !loaded.current) {
      setFields(q.data.fields)
      loaded.current = true
    }
  }, [q.data])
  // autosave (debounced) — chat and manual entry edit the same draft
  const dirty = useRef(false)
  useEffect(() => {
    if (!id || !dirty.current) return
    const h = setTimeout(async () => {
      setSaveState('saving')
      try {
        setDraft(await api.patch<Draft>(`/api/drafts/${id}`, fields as Record<string, unknown>))
        setSaveState('saved')
        dirty.current = false
      } catch {
        setSaveState('error')
      }
    }, 700)
    return () => clearTimeout(h)
  }, [fields, id, setDraft])
  const update = (patch: Partial<DraftFields>) => {
    dirty.current = true
    setFields((f) => ({ ...f, ...patch }))
  }
  if (!id || q.isLoading) return <AppShell><Spinner /></AppShell>
  if (q.error || !q.data) return <AppShell><div className="p-6"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div></AppShell>
  const steps = [['describe', t('citizen.describe')], ['upload', t('citizen.upload')], ['review', t('citizen.reviewSubmit')]] as const
  return (
    <AppShell>
      <div className="mx-auto max-w-6xl space-y-4 p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold text-navy-900">{t('nav.newComplaint')}</h1>
          <span className="text-xs text-muted" aria-live="polite">{saveState === 'saving' ? t('citizen.saving') : saveState === 'saved' ? t('citizen.saved') : saveState === 'error' ? 'Not saved — retrying on next edit' : ''}</span>
          <div className="ml-auto"><DeleteDraftButton draftId={id} onDeleted={() => { dirty.current = false; nav('/my?deleted=1', { replace: true }) }} /></div>
        </div>
        <ol className="flex flex-wrap gap-2" aria-label="Steps">
          {steps.map(([k, label], i) => (
            <li key={k}><Button variant={step === k ? 'navy' : 'outline'} size="sm" onClick={() => setStep(k)} aria-current={step === k ? 'step' : undefined}>{i + 1}. {label}</Button></li>
          ))}
        </ol>
        {step === 'describe' && (
          <>
            <div className="flex gap-2 md:hidden" role="tablist">
              <Button role="tab" aria-selected={mode === 'chat'} variant={mode === 'chat' ? 'default' : 'outline'} size="sm" onClick={() => setMode('chat')}><MessageCircle className="h-4 w-4" aria-hidden /> {t('citizen.chat')}</Button>
              <Button role="tab" aria-selected={mode === 'form'} variant={mode === 'form' ? 'default' : 'outline'} size="sm" onClick={() => setMode('form')}><Pencil className="h-4 w-4" aria-hidden /> {t('citizen.manual')}</Button>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className={cn(mode !== 'chat' && 'hidden md:block')}><IntakeChat draftId={id} onApply={(u) => update(u)} onEdit={(u) => { update(u); setMode('form') }} /></div>
              <div className={cn(mode !== 'form' && 'hidden md:block')}><ComplaintForm fields={fields} update={update} /></div>
            </div>
            <div className="flex justify-end"><Button onClick={() => setStep('upload')}>{t('citizen.upload')} →</Button></div>
          </>
        )}
        {step === 'upload' && <Uploads draft={q.data} setDraft={setDraft} maxMb={config?.limits.max_file_mb ?? 10} onNext={() => setStep('review')} />}
        {step === 'review' && <ReviewSubmit draft={q.data} fields={fields} onDone={(ref) => nav(`/my/cases/${ref}?new=1`)} />}
      </div>
    </AppShell>
  )
}

function ComplaintForm({ fields, update }: { fields: DraftFields; update: (p: Partial<DraftFields>) => void }) {
  const { t } = useTranslation()
  return (
    <Card>
      <CardHeader><CardTitle>{t('citizen.manual')}</CardTitle></CardHeader>
      <CardBody className="space-y-3">
        <div><Label htmlFor="f-cat">Category</Label>
          <Select id="f-cat" value={fields.category ?? ''} onChange={(e) => update({ category: e.target.value || undefined })}>
            <option value="">{t('citizen.unknown')}</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{t(`category.${c}`)}</option>)}
          </Select></div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label htmlFor="f-date">{t('citizen.date')}</Label><Input id="f-date" type="date" value={fields.incident_date ?? ''} onChange={(e) => update({ incident_date: e.target.value })} /></div>
          <div><Label htmlFor="f-time">Time</Label><Input id="f-time" type="time" value={fields.incident_time ?? ''} onChange={(e) => update({ incident_time: e.target.value })} /></div>
        </div>
        <div><Label htmlFor="f-desc">{t('citizen.describe')}</Label><Textarea id="f-desc" rows={6} className="tamil" value={fields.description ?? ''} onChange={(e) => update({ description: e.target.value })} /></div>
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2"><Label htmlFor="f-amt">{t('citizen.amount')}</Label><Input id="f-amt" inputMode="decimal" placeholder="75000" value={fields.amount ?? ''} onChange={(e) => update({ amount: e.target.value.replace(/[^\d.]/g, '') })} /></div>
          <div><Label htmlFor="f-cur">Currency</Label><Select id="f-cur" value={fields.currency ?? 'INR'} onChange={(e) => update({ currency: e.target.value })}><option>INR</option><option>USD</option></Select></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label htmlFor="f-plat">{t('citizen.platform')}</Label><Input id="f-plat" placeholder="WhatsApp" value={fields.platform ?? ''} onChange={(e) => update({ platform: e.target.value })} /></div>
          <div><Label htmlFor="f-lang">Language / மொழி</Label><Select id="f-lang" value={fields.preferred_language ?? 'en'} onChange={(e) => update({ preferred_language: e.target.value as 'en' | 'ta' })}><option value="en">English</option><option value="ta">தமிழ்</option></Select></div>
        </div>
        <p className="text-xs text-muted">Do not enter passwords, OTPs, PINs, card numbers or real identity documents.</p>
      </CardBody>
    </Card>
  )
}

function IntakeChat({ draftId, onApply, onEdit }: { draftId: string; onApply: (u: Partial<DraftFields>) => void; onEdit: (u: Partial<DraftFields>) => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const hist = useQuery({ queryKey: ['intake', draftId], queryFn: () => api.get<{ messages: ChatMessage[] }>(`/api/drafts/${draftId}/chat`) })
  const [text, setText] = useState('')
  const [dismissed, setDismissed] = useState<Set<number>>(new Set())
  const send = useMutation({
    mutationFn: (message: string) => api.post<ChatMessage>(`/api/drafts/${draftId}/chat`, { message }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['intake', draftId] }),
  })
  const msgs = hist.data?.messages ?? []
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [msgs.length, send.isPending])
  return (
    <Card className="flex h-[560px] flex-col">
      <CardHeader className="flex items-center gap-2"><MessageCircle className="h-4 w-4 text-teal-600" aria-hidden /><CardTitle>{t('citizen.chat')}</CardTitle></CardHeader>
      <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
        {msgs.length === 0 && <p className="text-sm text-muted">Example: “Enaku WhatsApp la investment offer vandhuchu. Naan 75000 anupinen.”</p>}
        {msgs.map((m) => {
          const upd = (m.payload?.proposed_updates ?? {}) as Partial<DraftFields>
          const hasUpd = m.role === 'assistant' && Object.keys(upd).length > 0 && !dismissed.has(m.id)
          return (
            <div key={m.id} className={cn('max-w-[90%] rounded-lg px-3 py-2 text-sm', m.role === 'user' ? 'ml-auto bg-teal-50' : 'bg-surface')}>
              <p className="whitespace-pre-wrap tamil">{m.content}</p>
              {m.role === 'assistant' && m.mode && <p className="mt-1 text-[10px] uppercase text-muted">{m.mode === 'live' ? 'Gemini' : 'Local demo'}</p>}
              {hasUpd && (
                <div className="mt-2 rounded-md border border-teal-600/30 bg-white p-2">
                  <p className="mb-1 text-xs font-medium text-teal-700">{t('citizen.suggested')}</p>
                  <ul className="mb-2 text-xs">{Object.entries(upd).map(([k, v]) => <li key={k}><b>{humanize(k)}:</b> {k === 'category' ? t(`category.${v}`) : String(v)}</li>)}</ul>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => { onApply(upd); setDismissed(new Set(dismissed).add(m.id)) }}><Check className="h-3 w-3" aria-hidden /> {t('citizen.apply')}</Button>
                    <Button size="sm" variant="outline" onClick={() => { onEdit(upd); setDismissed(new Set(dismissed).add(m.id)) }}><Pencil className="h-3 w-3" aria-hidden /> {t('citizen.edit')}</Button>
                    <Button size="sm" variant="ghost" onClick={() => setDismissed(new Set(dismissed).add(m.id))}><X className="h-3 w-3" aria-hidden /> {t('citizen.dismiss')}</Button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
        {send.isPending && <Spinner label="…" />}
        {send.error && <ErrorState error={send.error} onRetry={() => send.variables && send.mutate(send.variables)} />}
        <div ref={endRef} />
      </div>
      <form className="flex gap-2 border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { send.mutate(text.trim()); setText('') } }}>
        <Label htmlFor="intake-msg" className="sr-only">Message</Label>
        <Textarea id="intake-msg" rows={2} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() } }} placeholder="Tamil, English or Tanglish…" />
        <Button type="submit" aria-label="Send" disabled={!text.trim()} loading={send.isPending}><Send className="h-4 w-4" aria-hidden /></Button>
      </form>
    </Card>
  )
}

interface UploadItem { name: string; pct: number; error?: string; preview?: string }

function Uploads({ draft, setDraft, maxMb, onNext }: { draft: Draft; setDraft: (d: Draft) => void; maxMb: number; onNext: () => void }) {
  const { t } = useTranslation()
  const [items, setItems] = useState<UploadItem[]>([])
  const [drag, setDrag] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const [previews, setPreviews] = useState<Map<string, string>>(() => new Map())
  const handle = async (files: FileList | File[]) => {
    const list = Array.from(files)
    for (const f of list) {
      const item: UploadItem = { name: f.name, pct: 0, preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined }
      if (f.size > maxMb * 1024 * 1024) {
        setItems((x) => [...x, { ...item, error: `Larger than ${maxMb} MB` }])
        continue
      }
      setItems((x) => [...x, item])
      const fd = new FormData()
      fd.append('files', f)
      try {
        const r = await uploadWithProgress<{ results: { ok: boolean; sha256?: string; error?: { message: string } }[]; draft: Draft }>(`/api/drafts/${draft.id}/files`, fd, (pct) => setItems((x) => x.map((i) => (i.name === f.name ? { ...i, pct } : i))))
        const res = r.results[0]
        if (res.ok && res.sha256 && item.preview) { const sha = res.sha256, url = item.preview; setPreviews((m) => new Map(m).set(sha, url)) }
        setItems((x) => x.map((i) => (i.name === f.name ? { ...i, pct: 100, error: res.ok ? undefined : res.error?.message } : i)))
        setDraft(r.draft)
      } catch (e) {
        setItems((x) => x.map((i) => (i.name === f.name ? { ...i, error: (e as ApiError).message } : i)))
      }
    }
  }
  const remove = async (sha: string) => setDraft(await api.del<Draft>(`/api/drafts/${draft.id}/files/${sha}`))
  return (
    <Card>
      <CardHeader><CardTitle>{t('citizen.upload')}</CardTitle></CardHeader>
      <CardBody className="space-y-4">
        <div
          role="button" tabIndex={0} aria-label={t('citizen.dropHere')}
          onClick={() => inputRef.current?.click()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); void handle(e.dataTransfer.files) }}
          className={cn('flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-8 text-center text-sm', drag ? 'border-teal-600 bg-teal-50' : 'border-line')}
        >
          <FileUp className="h-8 w-8 text-teal-600" aria-hidden />
          <p>{t('citizen.dropHere')}</p>
          <p className="text-xs text-muted">PDF, PNG, JPEG, TXT, CSV · ≤ {maxMb} MB · fictional files only</p>
          <input ref={inputRef} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.txt,.csv" className="hidden" onChange={(e) => e.target.files && void handle(e.target.files)} />
        </div>
        {items.filter((i) => i.error || i.pct < 100).map((i) => (
          <div key={i.name} className="text-sm">
            <div className="flex justify-between"><span>{i.name}</span><span className={i.error ? 'text-red-700' : 'text-muted'}>{i.error ?? `${i.pct}%`}</span></div>
            {!i.error && <div className="mt-1 h-1.5 rounded bg-surface"><div className="h-1.5 rounded bg-teal-600" style={{ width: `${i.pct}%` }} /></div>}
          </div>
        ))}
        <ul className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          {draft.attachments.map((a) => (
            <li key={a.sha256} className="flex items-center gap-3 rounded-md border border-line p-2">
              {previews.get(a.sha256) ? <img src={previews.get(a.sha256)} alt="" className="h-12 w-12 rounded object-cover" /> : <div className="grid h-12 w-12 place-items-center rounded bg-surface text-xs uppercase">{a.kind}</div>}
              <div className="min-w-0 flex-1 text-xs"><div className="truncate font-medium">{a.filename}</div><div className="text-muted">{Math.round(a.size / 1024)} KB</div></div>
              <Button size="icon" variant="ghost" aria-label={`Remove ${a.filename}`} onClick={() => remove(a.sha256)}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
        <div className="flex justify-end"><Button onClick={onNext}>{t('citizen.reviewSubmit')} →</Button></div>
      </CardBody>
    </Card>
  )
}

function ReviewSubmit({ draft, fields, onDone }: { draft: Draft; fields: DraftFields; onDone: (ref: string) => void }) {
  const { t } = useTranslation()
  const [ok, setOk] = useState(false)
  const submit = useMutation({ mutationFn: () => api.post<{ case_ref: string }>(`/api/drafts/${draft.id}/submit`, { confirm_synthetic: true }), onSuccess: (r) => onDone(r.case_ref) })
  const rows: [string, string | undefined][] = [
    ['Category', fields.category ? t(`category.${fields.category}`) : undefined], [t('citizen.date'), fields.incident_date], [t('citizen.platform'), fields.platform],
    [t('citizen.amount'), fields.amount ? `₹${Number(fields.amount).toLocaleString('en-IN')}` : undefined], ['Files', draft.attachments.map((a) => a.filename).join(', ')],
  ]
  return (
    <Card>
      <CardHeader><CardTitle>{t('citizen.reviewSubmit')}</CardTitle></CardHeader>
      <CardBody className="space-y-4">
        <dl className="grid gap-2 text-sm sm:grid-cols-[160px_1fr]">
          {rows.map(([k, v]) => (<Fragment key={k}><dt className="text-muted">{k}</dt><dd>{v || <span className="text-muted">{t('citizen.unknown')}</span>}</dd></Fragment>))}
          <dt className="text-muted">{t('citizen.describe')}</dt><dd className="whitespace-pre-wrap tamil">{fields.description || '—'}</dd>
        </dl>
        <label className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-sm">
          <input type="checkbox" className="mt-1" checked={ok} onChange={(e) => setOk(e.target.checked)} />
          <span>{t('citizen.confirm')} <b>{t('app.banner')}</b></span>
        </label>
        {submit.error && <ErrorState error={submit.error} />}
        <Button size="lg" disabled={!ok || !fields.category || !fields.description} loading={submit.isPending} onClick={() => submit.mutate()}>{t('citizen.submit')}</Button>
        {(!fields.category || !fields.description) && <p className="text-xs text-red-700">Category and description are required.</p>}
      </CardBody>
    </Card>
  )
}

export function CitizenSettings() {
  const { t, i18n } = useTranslation()
  const [large, setLarge] = useState(document.documentElement.classList.contains('text-large'))
  const [hc, setHc] = useState(document.documentElement.classList.contains('high-contrast'))
  const [assisted, setAssisted] = useState(localStorage.getItem('ck-assisted') === '1')
  const toggle = (cls: string, on: boolean) => {
    document.documentElement.classList.toggle(cls, on)
    localStorage.setItem(`ck-${cls}`, on ? '1' : '0')
  }
  return (
    <AppShell>
      <div className="mx-auto max-w-xl space-y-4 p-4 md:p-6">
        <h1 className="text-xl font-semibold text-navy-900">{t('nav.settings')}</h1>
        <Card><CardBody className="space-y-4">
          <div><Label htmlFor="s-lang">Language / மொழி</Label>
            <Select id="s-lang" value={i18n.language} onChange={(e) => { void i18n.changeLanguage(e.target.value); void api.patch('/api/auth/me', { preferred_language: e.target.value }) }}><option value="en">English</option><option value="ta">தமிழ்</option></Select></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={large} onChange={(e) => { setLarge(e.target.checked); toggle('text-large', e.target.checked) }} /> {t('citizen.larger')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={hc} onChange={(e) => { setHc(e.target.checked); toggle('high-contrast', e.target.checked) }} /> {t('citizen.contrast')}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={assisted} onChange={(e) => { setAssisted(e.target.checked); localStorage.setItem('ck-assisted', e.target.checked ? '1' : '0') }} /> {t('citizen.assisted')}</label>
          {assisted && <p className="rounded bg-teal-50 p-2 text-xs">Assisted entry: read each question aloud to the person you are helping, type their words exactly, and confirm the summary with them before submitting.</p>}
        </CardBody></Card>
      </div>
    </AppShell>
  )
}
