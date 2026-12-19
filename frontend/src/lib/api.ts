// Thin fetch wrapper for the FastAPI backend, plus the background-job poller.

export class ApiError extends Error {
  status: number
  constructor(message: string, status = 0) { super(message); this.status = status }
}

// The signed-in user's access token (set by AuthProvider when accounts are on).
let tokenSource: (() => Promise<string | null>) | null = null
export function setTokenSource(fn: (() => Promise<string | null>) | null) { tokenSource = fn }

export async function api<T = unknown>(path: string, body?: unknown, method?: string): Promise<T> {
  const headers: Record<string, string> = {}
  const token = tokenSource ? await tokenSource() : null
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const opts: RequestInit = {
    method: method ?? (body === undefined ? 'GET' : 'POST'), headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }
  const r = await fetch(path, opts)
  if (r.status === 204) return null as T
  const data = await r.json().catch(() => ({}))
  if (!r.ok) {
    const d = (data as { detail?: unknown }).detail
    const msg = Array.isArray(d)
      ? d.map((e: { loc?: string[]; msg: string }) => `${e.loc?.slice(-1)[0]}: ${e.msg}`).join('; ')
      : typeof d === 'string' ? d : r.statusText
    if (r.status === 401 && opts.method !== 'GET') window.dispatchEvent(new CustomEvent('booker:signin-needed'))
    throw new ApiError(msg, r.status)
  }
  return data as T
}

export interface JobProgress {
  title: string
  elapsed: number
  log: string[]
}

interface JobStatus<T> {
  status: 'running' | 'done' | 'error'
  elapsed: number
  log: string[]
  result?: T
  error?: string
}

/** Start a server job and poll it until it finishes, reporting its log as it goes. */
export async function runJob<T>(
  path: string,
  body: unknown,
  title: string,
  onProgress: (p: JobProgress) => void,
  signal?: AbortSignal,
): Promise<T> {
  const job = await api<{ id: string }>(path, body)
  for (;;) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    const j = await api<JobStatus<T>>(`/api/jobs/${job.id}`)
    if (j.status === 'done') return j.result as T
    if (j.status === 'error') throw new ApiError(j.error ?? 'Job failed')
    onProgress({ title, elapsed: j.elapsed, log: j.log })
    await new Promise((r) => setTimeout(r, 700))
  }
}

/** Download a file from the API with the sign-in token (a plain link can't send it). */
export async function download(path: string, filename: string): Promise<void> {
  const headers: Record<string, string> = {}
  const token = tokenSource ? await tokenSource() : null
  if (token) headers.Authorization = `Bearer ${token}`
  const r = await fetch(path, { headers })
  if (!r.ok) throw new ApiError(r.status === 401 ? 'Sign in to download your data' : r.statusText, r.status)
  const url = URL.createObjectURL(await r.blob())
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// SportyBet failures reach us as "GET https://… -> bizCode 19000: The code is invalid." Show people the
// bookmaker's own sentence, never the internal URL.
export function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  const biz = raw.match(/-> bizCode (\d+): (.*)$/)
  if (biz) {
    if (biz[1] === '19000') return 'SportyBet doesn’t recognise that code. Check the letters and the region, then try again.'
    return biz[2] ? `SportyBet said: ${biz[2].trim()}` : 'SportyBet turned the request down. Try again in a minute.'
  }
  if (/^(GET|POST|PUT|DELETE) https?:\/\//.test(raw)) return 'SportyBet didn’t answer properly. Try again in a minute.'
  return raw
}
