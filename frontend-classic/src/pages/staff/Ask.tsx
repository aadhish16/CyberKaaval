import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, FilePlus2, MessageSquarePlus, Pencil, RotateCcw, Send, Square, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge, Button, Card, EmptyState, ErrorState, Input, Label, Spinner, Textarea } from '../../components/ui'
import { api, ApiError } from '../../lib/api'
import type { AnswerPayload, ChatMessage, Thread } from '../../lib/types'
import { cn, formatINR } from '../../lib/utils'
import { SourceChip } from './context'

const KIND_TONE = { reported: 'amber', record: 'blue', calculation: 'teal', association: 'neutral', gap: 'red' } as const
const KIND_LABEL = { reported: 'allegation', record: 'record', calculation: 'calculation', association: 'hypothesis', gap: 'gap' } as const

export function AskTab({ caseRef, canEdit }: { caseRef: string; canEdit: boolean }) {
  const { t, i18n } = useTranslation()
  const qc = useQueryClient()
  const threads = useQuery({ queryKey: ['threads', caseRef], queryFn: () => api.get<Thread[]>(`/api/cases/${caseRef}/threads`) })
  const suggested = useQuery({ queryKey: ['suggested', caseRef], queryFn: () => api.get<{ en: string; ta: string }[]>(`/api/cases/${caseRef}/suggested-questions`) })
  const [active, setActive] = useState<number | null>(null)
  useEffect(() => {
    if (active === null && threads.data?.length) setActive(threads.data[0].id)
  }, [threads.data, active])
  // switching cases clears the active conversation
  useEffect(() => { setActive(null) }, [caseRef])
  const [pendingQ, setPendingQ] = useState<string | null>(null)
  const create = useMutation({ mutationFn: (_q?: string) => api.post<Thread>(`/api/cases/${caseRef}/threads`, {}), onSuccess: (th, q) => { setPendingQ(q ?? null); void qc.invalidateQueries({ queryKey: ['threads', caseRef] }); setActive(th.id) } })
  const [renaming, setRenaming] = useState<number | null>(null)
  const [name, setName] = useState('')
  const rename = useMutation({ mutationFn: ({ id, title }: { id: number; title: string }) => api.patch(`/api/threads/${id}`, { title }), onSuccess: () => { setRenaming(null); void qc.invalidateQueries({ queryKey: ['threads', caseRef] }) } })
  const del = useMutation({ mutationFn: (id: number) => api.del(`/api/threads/${id}`), onSuccess: () => { setActive(null); void qc.invalidateQueries({ queryKey: ['threads', caseRef] }) } })
  return (
    <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
      <Card className="h-fit p-2">
        <Button size="sm" className="mb-2 w-full" onClick={() => create.mutate()} loading={create.isPending}><MessageSquarePlus className="h-4 w-4" aria-hidden /> {t('ws.newThread')}</Button>
        {threads.isLoading && <Spinner />}
        <ul className="space-y-1">
          {threads.data?.map((th) => (
            <li key={th.id} className={cn('group flex items-center gap-1 rounded px-2 py-1 text-sm', active === th.id ? 'bg-teal-50' : 'hover:bg-surface')}>
              {renaming === th.id ? (
                <form className="flex flex-1 gap-1" onSubmit={(e) => { e.preventDefault(); rename.mutate({ id: th.id, title: name }) }}>
                  <Input aria-label="Thread name" className="h-7" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
                </form>
              ) : (
                <button className="flex-1 truncate text-left" onClick={() => setActive(th.id)} aria-current={active === th.id}>{th.title}</button>
              )}
              <button aria-label="Rename thread" className="opacity-60 hover:opacity-100" onClick={() => { setRenaming(th.id); setName(th.title) }}><Pencil className="h-3 w-3" /></button>
              <button aria-label="Delete thread" className="opacity-60 hover:opacity-100" onClick={() => window.confirm(t('common.confirmDelete')) && del.mutate(th.id)}><Trash2 className="h-3 w-3" /></button>
            </li>
          ))}
        </ul>
      </Card>
      {active ? (
        <Conversation key={active} threadId={active} caseRef={caseRef} canEdit={canEdit} initialQuestion={pendingQ} onConsumed={() => setPendingQ(null)} suggestions={(suggested.data ?? []).map((s) => (i18n.language === 'ta' ? s.ta : s.en))} />
      ) : (
        <EmptyState title="Start a conversation about this case.">
          <div className="flex flex-wrap justify-center gap-2">{(suggested.data ?? []).map((s) => { const q = i18n.language === 'ta' ? s.ta : s.en; return <Button key={s.en} size="sm" variant="outline" onClick={() => create.mutate(q)}>{q}</Button> })}</div>
          <Button onClick={() => create.mutate()}>{t('ws.newThread')}</Button>
        </EmptyState>
      )}
    </div>
  )
}

function Conversation({ threadId, caseRef, canEdit, suggestions, initialQuestion, onConsumed }: { threadId: number; caseRef: string; canEdit: boolean; suggestions: string[]; initialQuestion?: string | null; onConsumed?: () => void }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const msgs = useQuery({ queryKey: ['messages', threadId], queryFn: () => api.get<ChatMessage[]>(`/api/threads/${threadId}/messages`) })
  const [text, setText] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const [stage, setStage] = useState(0)
  const ask = useMutation({
    mutationFn: (question: string) => {
      abortRef.current = new AbortController()
      return api.post<ChatMessage>(`/api/threads/${threadId}/ask`, { question }, abortRef.current.signal)
    },
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['messages', threadId] }); void qc.invalidateQueries({ queryKey: ['threads', caseRef] }) },
  })
  useEffect(() => {
    if (!ask.isPending) return setStage(0)
    const steps = [1, 2, 3]
    const timers = steps.map((s, i) => setTimeout(() => setStage(s), 400 + i * 900))
    return () => timers.forEach(clearTimeout)
  }, [ask.isPending])
  const asked = useRef(false)
  useEffect(() => {
    if (initialQuestion && !asked.current) {
      asked.current = true
      ask.mutate(initialQuestion)
      onConsumed?.()
    }
  }, [initialQuestion]) // eslint-disable-line react-hooks/exhaustive-deps
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [msgs.data?.length, ask.isPending])
  const submit = (q: string) => { if (q.trim()) { ask.mutate(q.trim()); setText('') } }
  const lastUser = [...(msgs.data ?? [])].reverse().find((m) => m.role === 'user')
  const err = ask.error as ApiError | null
  return (
    <Card className="flex min-h-[60vh] flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite">
        {msgs.isLoading && <Spinner />}
        {msgs.data?.length === 0 && (
          <div className="flex flex-wrap gap-2">{suggestions.map((s) => <Button key={s} size="sm" variant="outline" onClick={() => submit(s)}>{s}</Button>)}</div>
        )}
        {msgs.data?.map((m) => m.role === 'user' ? (
          <div key={m.id} className="ml-auto max-w-[80%] rounded-lg bg-navy-900 px-3 py-2 text-sm text-white tamil">{m.content}</div>
        ) : (
          <Answer key={m.id} m={m} canEdit={canEdit} threadId={threadId} />
        ))}
        {ask.isPending && (
          <div role="status" className="rounded-lg border border-line bg-surface p-3 text-sm text-muted">
            <p>{t('ws.thinking')}</p>
            <ol className="mt-1 text-xs">
              <li className={cn(stage >= 1 && 'text-teal-700')}>{stage >= 1 ? '✓' : '○'} Permission check and case-scoped retrieval</li>
              <li className={cn(stage >= 2 && 'text-teal-700')}>{stage >= 2 ? '✓' : '○'} Answer drafted from cited excerpts and computed totals</li>
              <li className={cn(stage >= 3 && 'text-teal-700')}>{stage >= 3 ? '…' : '○'} Validating every citation and amount</li>
            </ol>
          </div>
        )}
        {err && err.name !== 'AbortError' && <ErrorState error={err} onRetry={err.retryable || err.code === 'offline' ? () => lastUser && ask.mutate(lastUser.content) : undefined} />}
        <div ref={endRef} />
      </div>
      <div className="border-t border-line p-3">
        <div className="mb-2 flex flex-wrap gap-1">{suggestions.map((s) => <button key={s} className="rounded-full border border-line px-2 py-0.5 text-xs hover:bg-surface" onClick={() => submit(s)} disabled={ask.isPending}>{s}</button>)}</div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(text) }}>
          <Label htmlFor="ask-q" className="sr-only">Question</Label>
          <Textarea id="ask-q" rows={3} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(text) } }} placeholder="Ask in Tamil, English or Tanglish… (Ctrl+Enter to send)" />
          <div className="flex flex-col gap-2">
            {ask.isPending ? (
              <Button type="button" variant="outline" onClick={() => abortRef.current?.abort()}><Square className="h-4 w-4" aria-hidden /> {t('ws.stop')}</Button>
            ) : (
              <Button type="submit" disabled={!text.trim()}><Send className="h-4 w-4" aria-hidden /> {t('ws.send')}</Button>
            )}
            {lastUser && !ask.isPending && <Button type="button" variant="ghost" size="sm" onClick={() => ask.mutate(lastUser.content)}><RotateCcw className="h-3 w-3" aria-hidden /> {t('ws.retry')}</Button>}
          </div>
        </form>
      </div>
    </Card>
  )
}

function Answer({ m, canEdit, threadId }: { m: ChatMessage; canEdit: boolean; threadId: number }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const p = m.payload as AnswerPayload | null
  const [copied, setCopied] = useState(false)
  const fb = useMutation({ mutationFn: (value: 'up' | 'down' | null) => api.post(`/api/messages/${m.id}/feedback`, { value }), onSuccess: () => qc.invalidateQueries({ queryKey: ['messages', threadId] }) })
  const pin = useMutation({ mutationFn: (pinned: boolean) => api.post(`/api/messages/${m.id}/pin`, { pinned }), onSuccess: () => qc.invalidateQueries({ queryKey: ['messages', threadId] }) })
  if (!p) return <div className="text-sm">{m.content}</div>
  const tone = p.status === 'supported' ? 'teal' : p.status === 'partial' ? 'amber' : 'red'
  const copy = async () => {
    const text = p.claims.map((c) => `${c.text}${c.citations.length ? ' [' + c.citations.map((x) => `${x.evidence_id} · ${x.location}`).join('; ') + ']' : ''}`).join('\n')
    await navigator.clipboard.writeText(`${text}\n(CyberKaaval · ${p.mode} · ${p.model} · data v${p.data_version})`)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="max-w-[95%] rounded-lg border border-line bg-white p-3 text-sm">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Badge tone={tone}>{t(`ws.${p.status}`)}</Badge>
        <Badge tone={p.mode === 'live' ? 'teal' : 'amber'}>{p.mode === 'live' ? `Gemini · ${p.model}` : 'Local demo (deterministic)'}</Badge>
        {p.cached && <Badge>cached</Badge>}
        <span className="text-[10px] text-muted">{p.prompt_version} · data v{p.data_version}{p.elapsed_ms ? ` · ${p.elapsed_ms} ms` : ''}</span>
      </div>
      <ul className="space-y-2">
        {p.claims.map((c, i) => (
          <li key={i} className="flex flex-col gap-1">
            <div className="flex items-start gap-2">
              <Badge tone={KIND_TONE[c.kind]} className="mt-0.5 shrink-0">{t(`ws.${KIND_LABEL[c.kind]}`)}</Badge>
              <span className={cn('tamil', p.language === 'ta' && 'text-[15px]')} lang={p.language === 'ta' ? 'ta' : 'en'}>{c.text}</span>
            </div>
            {c.citations.length > 0 && <div className="ml-1 flex flex-wrap gap-1">{c.citations.map((s, j) => <SourceChip key={j} s={s} />)}</div>}
          </li>
        ))}
      </ul>
      {p.calculation && p.calculation.length > 0 && (
        <details className="mt-2 rounded bg-surface p-2 text-xs"><summary className="cursor-pointer">{t('ws.showCalc')}</summary>
          <table className="mt-1">{/* reproducible: same numbers as Overview */}<tbody>{p.calculation.map((l, i) => <tr key={i}><td className="pr-4">{l.label}</td><td className="text-right font-mono">{l.paise < 0 ? '−' : '+'}{formatINR(Math.abs(l.paise))}</td></tr>)}</tbody></table>
        </details>
      )}
      {p.withheld.length > 0 && (
        <details className="mt-2 rounded border border-red-200 bg-red-50 p-2 text-xs"><summary className="cursor-pointer text-red-800">{t('ws.withheld')} ({p.withheld.length})</summary>
          <ul className="mt-1 list-disc pl-4">{p.withheld.map((w, i) => <li key={i}><s>{w.text}</s> — {w.reason}</li>)}</ul>
        </details>
      )}
      {p.open_questions.length > 0 && <div className="mt-2 text-xs"><b>For human review:</b><ul className="list-disc pl-4">{p.open_questions.map((q) => <li key={q}>{q}</li>)}</ul></div>}
      <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-line pt-2">
        <Button size="sm" variant="ghost" onClick={copy}><Copy className="h-3 w-3" aria-hidden /> {copied ? 'Copied' : t('ws.copy')}</Button>
        <Button size="icon" variant="ghost" aria-label="Helpful" aria-pressed={m.feedback === 'up'} className={cn(m.feedback === 'up' && 'text-teal-700')} onClick={() => fb.mutate(m.feedback === 'up' ? null : 'up')}><ThumbsUp className="h-3 w-3" /></Button>
        <Button size="icon" variant="ghost" aria-label="Not helpful" aria-pressed={m.feedback === 'down'} className={cn(m.feedback === 'down' && 'text-red-700')} onClick={() => fb.mutate(m.feedback === 'down' ? null : 'down')}><ThumbsDown className="h-3 w-3" /></Button>
        {canEdit && <Button size="sm" variant={p.pinned ? 'navy' : 'outline'} className="ml-auto" onClick={() => pin.mutate(!p.pinned)} loading={pin.isPending}><FilePlus2 className="h-3 w-3" aria-hidden /> {p.pinned ? 'Added to report' : t('ws.addReport')}</Button>}
      </div>
      {pin.error && <ErrorState error={pin.error} />}
    </div>
  )
}
