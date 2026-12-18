// State for one long-running server job (scan + rate, backtest...): idle -> running (with live log) -> done | error.
import { useCallback, useState } from 'react'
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
  return { state, run, set, running: state.status === 'running' }
}
