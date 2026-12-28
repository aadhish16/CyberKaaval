import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Indian digit grouping, e.g. 7500000 paise -> ₹75,000 */
export function formatINR(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '—'
  const neg = paise < 0
  const abs = Math.abs(paise)
  const rupees = Math.floor(abs / 100)
  const p = abs % 100
  const s = new Intl.NumberFormat('en-IN').format(rupees)
  return `${neg ? '−' : ''}₹${s}${p ? '.' + String(p).padStart(2, '0') : ''}`
}

export function formatDate(iso: string | null | undefined, lang: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat(lang === 'ta' ? 'ta-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: iso.length > 10 ? 'short' : undefined, timeZone: 'Asia/Kolkata' }).format(d)
}

export function humanize(s: string): string {
  return s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

/** Parse "rows 4-5" / "message 8" into a range. */
export function parseLocation(loc: string): { type: string; start: number; end: number } | null {
  const m = /^(row|rows|message|messages|page|pages|image|images|line|lines)\s+(\d+)(?:-(\d+))?$/i.exec(loc.trim())
  if (!m) return null
  const type = m[1].toLowerCase().replace(/s$/, '')
  const start = Number(m[2])
  return { type, start, end: m[3] ? Number(m[3]) : start }
}
