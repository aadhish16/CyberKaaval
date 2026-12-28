import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { AppShell, ModeBadge } from '../../components/Shell'
import { Badge, Button, Card, EmptyState, ErrorState, Input, Label, Select, Spinner } from '../../components/ui'
import { api } from '../../lib/api'
import type { CaseList } from '../../lib/types'
import { formatDate, humanize } from '../../lib/utils'

export function CaseQueue() {
  const { t, i18n } = useTranslation()
  const [params, setParams] = useSearchParams()
  const qs = params.toString()
  const q = useQuery({ queryKey: ['cases', qs], queryFn: () => api.get<CaseList>(`/api/cases${qs ? `?${qs}` : ''}`) })
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params)
    if (v) p.set(k, v)
    else p.delete(k)
    setParams(p, { replace: true })
  }
  const d = q.data
  return (
    <AppShell>
      <div className="space-y-4 p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold text-navy-900">{t('nav.cases')}</h1>
          <ModeBadge />
        </div>
        {d && (
          <div className="flex flex-wrap gap-2" aria-label="Counts by status">
            {Object.entries(d.counts).map(([s, n]) => (
              <button key={s} onClick={() => set('status', params.get('status') === s ? '' : s)} className={`rounded-md border px-3 py-1.5 text-xs ${params.get('status') === s ? 'border-teal-600 bg-teal-50' : 'border-line bg-white'}`}>
                {t(`status.${s}`, humanize(s))} <b className="ml-1">{n}</b>
              </button>
            ))}
          </div>
        )}
        <Card className="grid gap-3 p-3 md:grid-cols-5" role="search">
          <div className="md:col-span-2">
            <Label htmlFor="q-search">{t('common.search')}</Label>
            <div className="relative"><Search className="absolute left-2 top-3 h-4 w-4 text-muted" aria-hidden /><Input id="q-search" className="pl-8" defaultValue={params.get('q') ?? ''} onChange={(e) => set('q', e.target.value)} placeholder="CK-DEMO-001, Chennai…" /></div>
          </div>
          <div><Label htmlFor="q-cat">Category</Label><Select id="q-cat" value={params.get('category') ?? ''} onChange={(e) => set('category', e.target.value)}><option value="">All</option>{d?.categories.map((c) => <option key={c} value={c}>{t(`category.${c}`, humanize(c))}</option>)}</Select></div>
          <div><Label htmlFor="q-off">Officer</Label><Select id="q-off" value={params.get('officer') ?? ''} onChange={(e) => set('officer', e.target.value)}><option value="">All</option>{d?.officers.map((o) => <option key={o}>{o}</option>)}</Select></div>
          <div><Label htmlFor="q-from">From</Label><Input id="q-from" type="date" value={params.get('date_from') ?? ''} onChange={(e) => set('date_from', e.target.value)} /></div>
          {qs && <Button variant="ghost" size="sm" className="md:col-span-5 justify-self-start" onClick={() => setParams({}, { replace: true })}>{t('ws.reset')}</Button>}
        </Card>
        {q.isLoading && <Spinner />}
        {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {d && d.items.length === 0 && <EmptyState title={t('ws.empty')}>{qs && <Button variant="outline" onClick={() => setParams({})}>{t('ws.reset')}</Button>}</EmptyState>}
        {d && d.items.length > 0 && (
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs text-muted"><tr><th className="px-3 py-2">Case</th><th className="px-3 py-2">Title</th><th className="px-3 py-2">Category</th><th className="px-3 py-2">Reported</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Officer</th><th className="px-3 py-2">Received</th></tr></thead>
              <tbody>
                {d.items.map((c) => (
                  <tr key={c.ref} className="border-t border-line hover:bg-surface">
                    <td className="px-3 py-2 font-mono"><Link className="text-teal-700 underline" to={`/cases/${c.ref}`}>{c.ref}</Link></td>
                    <td className="px-3 py-2">{c.title}{c.is_sample && <Badge className="ml-2">sample</Badge>}</td>
                    <td className="px-3 py-2">{t(`category.${c.category}`, humanize(c.category))}</td>
                    <td className="px-3 py-2">{c.reported_amount}</td>
                    <td className="px-3 py-2"><Badge tone={c.status === 'awaiting_citizen' ? 'amber' : 'teal'}>{t(`status.${c.status}`, humanize(c.status))}</Badge></td>
                    <td className="px-3 py-2">{c.investigator ?? '—'}</td>
                    <td className="px-3 py-2 text-xs text-muted">{formatDate(c.created_at, i18n.language)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    </AppShell>
  )
}
