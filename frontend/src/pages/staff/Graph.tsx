import { useQuery } from '@tanstack/react-query'
import { Background, Controls, MarkerType, MiniMap, Position, ReactFlow, type Edge, type Node } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useContext, useMemo, useState } from 'react'
import { Badge, Button, Card, CardBody, ErrorState, Spinner } from '../../components/ui'
import { api } from '../../lib/api'
import type { GraphData } from '../../lib/types'
import { SourceChip, SourceCtx, toOpen } from './context'

const KIND_STYLE: Record<string, { bg: string; border: string; col: number }> = {
  evidence: { bg: '#0b1f3a', border: '#0b1f3a', col: 0 },
  alias: { bg: '#fff7e6', border: '#d98a00', col: 1 },
  reference: { bg: '#e7f5f4', border: '#0b7a75', col: 1 },
  account: { bg: '#fdecec', border: '#b42318', col: 2 },
}

export default function GraphTab({ caseRef }: { caseRef: string }) {
  const q = useQuery({ queryKey: ['graph', caseRef], queryFn: () => api.get<GraphData>(`/api/cases/${caseRef}/graph`) })
  const open = useContext(SourceCtx)
  const [show, setShow] = useState({ verified: true, possible: true })
  const [selected, setSelected] = useState<GraphData['edges'][number] | null>(null)
  const [asTable, setAsTable] = useState(false)
  const { nodes, edges } = useMemo(() => {
    if (!q.data) return { nodes: [] as Node[], edges: [] as Edge[] }
    const counters = [0, 0, 0]
    const nodes: Node[] = q.data.nodes.map((n) => {
      const st = KIND_STYLE[n.kind]
      const row = counters[st.col]++
      return {
        id: n.id,
        position: { x: st.col * 330, y: row * 90 },
        data: { label: n.label },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        style: { background: st.bg, color: n.kind === 'evidence' ? '#fff' : '#111', border: `2px solid ${st.border}`, borderRadius: 8, fontSize: 12, width: 260 },
      }
    })
    const edges: Edge[] = q.data.edges.filter((e) => show[e.style]).map((e) => ({
      id: e.id, source: e.source, target: e.target, label: e.style === 'possible' || selected?.id === e.id ? e.label : undefined,
      style: { stroke: e.style === 'verified' ? '#0b7a75' : '#d98a00', strokeWidth: 2, strokeDasharray: e.style === 'possible' ? '6 4' : undefined },
      labelStyle: { fontSize: 10 }, markerEnd: { type: MarkerType.ArrowClosed }, data: e,
    }))
    return { nodes, edges }
  }, [q.data, show, selected])
  if (q.isLoading) return <Spinner />
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />
  const label = (id: string) => q.data.nodes.find((n) => n.id === id)?.label ?? id
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="flex items-center gap-1"><svg width="34" height="6" aria-hidden><line x1="0" y1="3" x2="34" y2="3" stroke="#0b7a75" strokeWidth="2" /></svg> {q.data.legend.verified}</span>
        <span className="flex items-center gap-1"><svg width="34" height="6" aria-hidden><line x1="0" y1="3" x2="34" y2="3" stroke="#d98a00" strokeWidth="2" strokeDasharray="6 4" /></svg> {q.data.legend.possible}</span>
        <label className="flex items-center gap-1"><input type="checkbox" checked={show.verified} onChange={(e) => setShow({ ...show, verified: e.target.checked })} /> verified</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={show.possible} onChange={(e) => setShow({ ...show, possible: e.target.checked })} /> possible</label>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>{asTable ? 'Show graph' : 'Accessible table'}</Button>
      </div>
      {asTable ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm"><caption className="sr-only">Links between evidence, references, aliases and accounts</caption>
            <thead className="bg-surface text-left text-xs"><tr><th className="px-3 py-2">From</th><th className="px-3 py-2">To</th><th className="px-3 py-2">Link</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Sources</th></tr></thead>
            <tbody>{q.data.edges.filter((e) => show[e.style]).map((e) => <tr key={e.id} className="border-t border-line"><td className="px-3 py-2">{label(e.source)}</td><td className="px-3 py-2">{label(e.target)}</td><td className="px-3 py-2">{e.label}</td><td className="px-3 py-2"><Badge tone={e.style === 'verified' ? 'teal' : 'amber'}>{e.style}</Badge></td><td className="px-3 py-2"><div className="flex flex-wrap gap-1">{e.sources.map((s, i) => <SourceChip key={i} s={s} />)}</div></td></tr>)}</tbody>
          </table>
        </Card>
      ) : (
        <div className="h-[520px] rounded-lg border border-line bg-white" aria-label="Link graph. Use the accessible table for a text version.">
          <ReactFlow nodes={nodes} edges={edges} fitView onEdgeClick={(_, e) => { const d = e.data as GraphData['edges'][number]; setSelected(d); if (d.sources[0]) open(toOpen(d.sources[0])) }} nodesConnectable={false}>
            <Background /><Controls showInteractive={false} /><MiniMap pannable zoomable />
          </ReactFlow>
        </div>
      )}
      {selected && (
        <Card><CardBody className="space-y-2 text-sm">
          <p><b>{label(selected.source)}</b> → <b>{label(selected.target)}</b> · {selected.label} <Badge tone={selected.style === 'verified' ? 'teal' : 'amber'}>{selected.style}</Badge></p>
          {selected.reason && <p className="text-muted">{selected.reason}</p>}
          <div className="flex flex-wrap gap-1">{selected.sources.map((s, i) => <SourceChip key={i} s={s} />)}</div>
        </CardBody></Card>
      )}
    </div>
  )
}
