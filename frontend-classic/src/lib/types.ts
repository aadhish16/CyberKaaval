// Types mirroring the backend JSON contract (see docs/API.md).

export type Role = 'citizen' | 'investigator' | 'reviewer'

export interface User {
  id: number
  email: string
  name: string
  role: Role
  preferred_language: 'en' | 'ta'
  read_only: boolean
}

export interface AppConfig {
  app_name: string
  ai_mode: 'local' | 'live'
  live_ai_configured: boolean
  model: string
  demo_mode: boolean
  banner: string
  limits: { max_file_mb: number; max_files_per_case: number; accepted: string[] }
  demo_accounts: string[]
}

export interface CaseBrief {
  ref: string
  title: string
  category: string
  status: string
  city: string | null
  platform: string | null
  incident_date: string | null
  reported_amount_paise: number | null
  reported_amount: string
  investigator: string | null
  is_sample: boolean
  created_at: string
  updated_at: string
  data_version: number
}

export interface CaseList {
  items: CaseBrief[]
  total_accessible: number
  counts: Record<string, number>
  categories: string[]
  officers: string[]
}

export interface CalcLine {
  label: string
  paise: number
  field_id: number | null
}

export interface Totals {
  reported_paise: number | null
  statement_available: boolean
  movement_count: number
  out_paise: number | null
  in_paise: number | null
  net_outflow_paise: number | null
  documented_out_paise: number
  receipt_only_count: number
  receipts_matched_to_statement: number
  conflicts: number
  possible_matches: number
  unconfirmed_requests_paise: number
  pending_reviews: number
  difference_paise: number | null
  data_version: number
  calculation: CalcLine[]
  [k: string]: unknown
}

export interface Overview {
  case: CaseBrief & { narrative: string; narrative_language: string; complainant: string; reviewer: string | null; summary_stale: boolean }
  totals: Totals
  labels: Record<string, string>
  missing_information: string[]
  evidence_count: number
  evidence_pending: number
  next_steps: string[]
  permissions: { can_edit: boolean; can_review: boolean }
}

export interface Field {
  id: number
  evidence_id: string
  field_type: string
  location: string
  loc_type: string
  loc_index: number
  visible_text: string
  data: Record<string, unknown>
  corrected_data: Record<string, unknown> | null
  effective: Record<string, unknown>
  amount: string | null
  origin: string
  review_status: 'pending' | 'accepted' | 'rejected' | 'corrected'
  review_reason: string | null
  uncertain: string[]
}

export interface Evidence {
  id: string
  db_id: number
  filename: string
  mime: string
  kind: 'pdf' | 'image' | 'csv' | 'txt'
  sha256: string
  size: number
  description: string
  language: string | null
  state: string
  error: string | null
  origin: string | null
  cloud_confirmed: boolean
  created_at: string
  fields: Field[]
  pending_reviews: number
}

export interface Excerpt {
  id: number
  loc_type: string
  loc_index: number
  text: string
  language: string | null
  translation: string | null
}

export interface SourceRef {
  evidence_id: string
  location: string
  loc_type?: string
  start?: number
  end?: number
  field_id?: number
}

export interface ReceiptMatch {
  match_id: number
  field_id: number
  evidence_id: string
  location: string
  match_type: 'confirmed' | 'possible' | 'conflict' | 'unmatched'
  reason: string
  resolution: string | null
}

export interface Tx {
  id: number
  date: string | null
  reference: string | null
  direction: 'debit' | 'credit'
  amount_paise: number
  amount: string
  basis: 'statement' | 'receipt_only'
  statement_source: (SourceRef & { field_id: number }) | null
  receipts: ReceiptMatch[]
}

export interface TxResponse {
  transactions: Tx[]
  conflicts: Tx[]
  possible: Tx[]
  duplicate_groups: { reference: string | null; amount: string; records: string[]; counted_once: boolean }[]
  requests_not_counted: Field[]
  totals: Totals
}

export interface TimelineEvent {
  id: number
  date: string | null
  original_timestamp: string | null
  date_certain: boolean
  event_type: string
  title: string
  amount: string | null
  direction: string | null
  sources: SourceRef[]
  timezone: string
}

export interface GraphData {
  nodes: { id: string; kind: 'evidence' | 'reference' | 'account' | 'alias'; label: string }[]
  edges: { id: string; source: string; target: string; style: 'verified' | 'possible'; label: string; reason?: string; sources: SourceRef[] }[]
  legend: Record<string, string>
}

export interface Claim {
  text: string
  kind: 'reported' | 'record' | 'calculation' | 'association' | 'gap'
  citations: (SourceRef & { loc_type: string; start: number; end: number })[]
}

export interface AnswerPayload {
  language: string
  status: 'supported' | 'partial' | 'insufficient'
  claims: Claim[]
  withheld: { text: string; reason: string }[]
  open_questions: string[]
  mode: 'live' | 'local'
  model: string
  prompt_version: string
  elapsed_ms: number
  data_version: number
  calculation: CalcLine[] | null
  cached?: boolean
  question?: string
  pinned?: boolean
}

export interface ChatMessage {
  id: number
  role: 'user' | 'assistant'
  content: string
  payload: (AnswerPayload & Record<string, unknown>) | null
  mode: string | null
  feedback: 'up' | 'down' | null
  created_at: string
}

export interface Thread {
  id: number
  title: string
  scope: string
  created_at: string
}

export interface Job {
  id: number
  kind: string
  target_id: number | null
  status: string
  attempts: number
  progress: number
  message: string
  error: string | null
  updated_at: string
}

export interface ReportVersion {
  id: number
  version: number
  status: string
  author_id: number
  content_hash: string
  pdf_status: 'none' | 'queued' | 'ready' | 'failed'
  approved_by: number | null
  approved_at: string | null
  created_at: string
  content?: ReportContent
}

export interface ReportContent {
  case: Record<string, string | null>
  complaint: { narrative: string; language: string }
  amounts: Record<string, string | number | boolean>
  calculation: { label: string; amount: string }[]
  narrative: { en: string; ta: string; source: string }
  transactions: { date: string | null; reference: string | null; direction: string; amount: string; basis: string; sources: string[] }[]
  timeline: { date: string; title: string; certain: boolean; sources: string[] }[]
  evidence: { id: string; file: string; description: string; sha256: string; state: string; origin: string | null }[]
  corrections: { evidence: string; location: string; status: string; reason: string | null }[]
  findings: { question: string; claims: Claim[]; data_version: number; mode: string }[]
  unresolved: string[]
  generated_at: string
  data_version: number
  author: string
}

export interface ReportDetail extends ReportVersion {
  case: CaseBrief
  author: string
  actions: { action: string; from: string; to: string; comment: string; actor: string; at: string }[]
  can_approve: boolean
  stale: boolean
}

export interface DraftFields {
  category?: string
  incident_date?: string
  incident_time?: string
  description?: string
  amount?: string
  currency?: string
  platform?: string
  preferred_language?: 'en' | 'ta'
  city?: string
}

export interface Draft {
  id: number
  fields: DraftFields
  attachments: { sha256: string; filename: string; kind: string; mime: string; size: number }[]
  synthetic_confirmed: boolean
  updated_at: string
}

export interface CitizenCase {
  ref: string
  title: string
  category: string
  status: string
  incident_date: string | null
  platform: string | null
  description: string
  reported_amount: string
  created_at: string
  status_history: { status: string; note: string; at: string }[]
  clarifications: { id: number; question: string; answer: string | null; asked_at: string; answered_at: string | null }[]
  files: { id: string; filename: string }[]
}
