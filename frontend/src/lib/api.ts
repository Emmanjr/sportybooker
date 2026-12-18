// Thin fetch wrapper for the FastAPI backend, plus the background-job poller.

export class ApiError extends Error {}

export async function api<T = unknown>(path: string, body?: unknown, method?: string): Promise<T> {
  const opts: RequestInit =
    body === undefined
      ? { method: method ?? 'GET' }
      : { method: method ?? 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  const r = await fetch(path, opts)
  if (r.status === 204) return null as T
  const data = await r.json().catch(() => ({}))
  if (!r.ok) {
    const d = (data as { detail?: unknown }).detail
    const msg = Array.isArray(d)
      ? d.map((e: { loc?: string[]; msg: string }) => `${e.loc?.slice(-1)[0]}: ${e.msg}`).join('; ')
      : typeof d === 'string' ? d : r.statusText
    throw new ApiError(msg)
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

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
