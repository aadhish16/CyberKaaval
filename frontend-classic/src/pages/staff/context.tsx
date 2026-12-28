import { FileSearch } from 'lucide-react'
import { createContext, useContext } from 'react'
import type { SourceRef } from '../../lib/types'
import { parseLocation } from '../../lib/utils'

export interface OpenSource { evidence_id: string; loc_type: string; start: number; end: number; label: string }

export const SourceCtx = createContext<(s: OpenSource) => void>(() => {})

export function toOpen(s: SourceRef): OpenSource {
  const p = s.loc_type && s.start ? { type: s.loc_type, start: s.start, end: s.end ?? s.start } : parseLocation(s.location)
  return { evidence_id: s.evidence_id, loc_type: p?.type ?? 'image', start: p?.start ?? 1, end: p?.end ?? 1, label: `${s.evidence_id} · ${s.location}` }
}

/** Clickable citation chip: opens the exact source location in the side panel. */
export function SourceChip({ s }: { s: SourceRef }) {
  const open = useContext(SourceCtx)
  return (
    <button
      type="button"
      onClick={() => open(toOpen(s))}
      className="inline-flex items-center gap-1 rounded border border-teal-600/40 bg-teal-50 px-1.5 py-0.5 font-mono text-[11px] text-teal-700 hover:bg-teal-600 hover:text-white"
      aria-label={`Open source ${s.evidence_id} ${s.location}`}
    >
      <FileSearch className="h-3 w-3" aria-hidden /> {s.evidence_id} · {s.location}
    </button>
  )
}
