// Thin, framework-free API client. Every backend call goes through here.
// Works with cookie sessions (default) and stores the CSRF token in memory.

export const API_BASE: string = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''

let csrfToken: string | null = null
export function setCsrf(token: string | null) {
  csrfToken = token
}

export class ApiError extends Error {
  status: number
  code: string
  fields?: { loc: string[]; message: string }[]
  retryable?: boolean
  constructor(status: number, code: string, message: string, extra?: { fields?: ApiError['fields']; retryable?: boolean }) {
    super(message)
    this.status = status
    this.code = code
    this.fields = extra?.fields
    this.retryable = extra?.retryable
  }
}

type Json = Record<string, unknown> | unknown[]

async function request<T>(method: string, path: string, body?: Json | FormData, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = {}
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json'
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, 'offline', 'Cannot reach the CyberKaaval server. Check your connection and retry.', { retryable: true })
  }
  if (res.status === 204) return undefined as T
  const ct = res.headers.get('content-type') ?? ''
  if (!res.ok) {
    let err = { code: 'error', message: `Request failed (${res.status})` } as { code: string; message: string; fields?: ApiError['fields']; retryable?: boolean }
    if (ct.includes('json')) {
      const j = await res.json().catch(() => null)
      if (j?.error) err = j.error
    }
    if (res.status === 401) window.dispatchEvent(new CustomEvent('ck:unauthorized', { detail: err.code }))
    throw new ApiError(res.status, err.code, err.message, { fields: err.fields, retryable: err.retryable })
  }
  if (ct.includes('json')) return (await res.json()) as T
  return (await res.blob()) as unknown as T
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, signal),
  post: <T>(path: string, body?: Json | FormData, signal?: AbortSignal) => request<T>('POST', path, body ?? {}, signal),
  patch: <T>(path: string, body: Json) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
  blob: (path: string) => request<Blob>('GET', path),
}

/** Multipart upload with real progress events (fetch has no upload progress). */
export function uploadWithProgress<T>(path: string, form: FormData, onProgress: (pct: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_BASE}${path}`)
    xhr.withCredentials = true
    if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken)
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100))
    xhr.onload = () => {
      let j: { error?: { code: string; message: string } } | null = null
      try { j = JSON.parse(xhr.responseText) } catch { /* not json */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(j as T)
      else reject(new ApiError(xhr.status, j?.error?.code ?? 'error', j?.error?.message ?? `Upload failed (${xhr.status})`))
    }
    xhr.onerror = () => reject(new ApiError(0, 'offline', 'Upload failed: the server could not be reached.', { retryable: true }))
    xhr.send(form)
  })
}

/** Download a protected file (keeps auth) and hand it to the browser. */
export async function downloadFile(path: string, filename: string) {
  const blob = await api.blob(path)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
