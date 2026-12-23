// State for one long-running server job (scan + rate, backtest...): idle -> running (with live log) -> done | error.
import { useCallback, useEffect, useState } from 'react'
import { errorText, runJob, type JobProgress } from './api'

export type JobState<T> =
  | { status: 'idle' }
  | { status: 'running'; progress: JobProgress | string }
  | { status: 'error'; error: string }
  | { status: 'done'; data: T }

export function useJob<T>() {
  const [state, setState] = useState<JobState<T>>({ status: 'idle' })
  const run = useCallback(async (path: string, body: unknown, title: string): Promise<T | null> => {
    setState({ status: 'running', progress: { title, elapsed: 0, log: [] } })
    try {
      const data = await runJob<T>(path, body, title, (progress) => setState({ status: 'running', progress }))
      setState({ status: 'done', data })
      return data
    } catch (e) {
      setState({ status: 'error', error: errorText(e) })
      return null
    }
  }, [])
  const set = useCallback((data: T) => setState({ status: 'done', data }), [])
  const reset = useCallback(() => setState({ status: 'idle' }), [])
  return { state, run, set, reset, running: state.status === 'running' }
}

/** Seconds since `running` turned on, counted here in the browser. Hosted jobs run inside one request and
 *  send no progress, so the server's own elapsed time would sit at 0s the whole time. */
export function useElapsed(running: boolean): number {
  const [start, setStart] = useState<number | null>(null)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!running) { setStart(null); return }
    setStart(Date.now())
    const id = window.setInterval(() => tick((n) => n + 1), 1000)
    return () => window.clearInterval(id)
  }, [running])
  return start == null ? 0 : Math.round((Date.now() - start) / 1000)
}
