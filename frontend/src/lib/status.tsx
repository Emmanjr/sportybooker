// Model status and the autonomous scan, shared by the sidebar, the predictions page and the scanning panel.
// Polls /api/status every 20 s, every 1.2 s while a scan runs.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errorText } from './api'

export interface ScanStage { label: string; detail: string }
export interface ScanState {
  running: boolean; startedMs: number | null; finishedMs: number | null; stage: number; stages: ScanStage[]
  progress: [number, number] | null; log: string[]; error: string | null; cancelled: boolean
  nextMs: number | null; intervalMin: number
}
export interface ModelStatus {
  scan: ScanState; lastScanMs: number | null; schedule?: string | null; published: number; fixtures: number | null
  calibration: { fitted?: string; matches?: number; a?: number; b?: number } | null; calibrationStale: string | null
  lastSettle: { at: number } | null
}

interface Ctx {
  status: ModelStatus | null
  error: string | null
  /** Changes whenever a scan finishes, so pages know to reload. */
  scanVersion: number | null
  startScan: () => Promise<void>
  cancelScan: () => Promise<void>
  liveCount: number
  setLiveCount: (n: number) => void
}

const StatusCtx = createContext<Ctx>({
  status: null, error: null, scanVersion: null, startScan: async () => {}, cancelScan: async () => {}, liveCount: 0, setLiveCount: () => {},
})

export function StatusProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ModelStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [liveCount, setLiveCount] = useState(0)
  const timer = useRef<number | undefined>(undefined)

  const poll = useCallback(async () => {
    window.clearTimeout(timer.current)
    let running = false
    try {
      const s = await api<ModelStatus>('/api/status')
      setStatus(s); setError(null); running = s.scan.running
    } catch (e) { setError(errorText(e)) }
    timer.current = window.setTimeout(poll, running ? 1200 : 20000)
  }, [])

  useEffect(() => { poll(); return () => window.clearTimeout(timer.current) }, [poll])

  const startScan = useCallback(async () => { await api('/api/scan', {}); await poll() }, [poll])
  const cancelScan = useCallback(async () => { await api('/api/scan/cancel', {}); await poll() }, [poll])

  // Live matches badge: a light check every minute.
  useEffect(() => {
    let stop = false
    const tick = async () => {
      try {
        const d = await api<{ livePredictions?: number; slips: { legsLive: number }[] }>('/api/live')
        if (!stop) setLiveCount((d.livePredictions ?? 0) + d.slips.reduce((n, s) => n + (s.legsLive ? 1 : 0), 0))
      } catch { /* the badge is optional */ }
    }
    tick()
    const id = window.setInterval(tick, 60000)
    return () => { stop = true; window.clearInterval(id) }
  }, [])

  const scanVersion = status ? (status.lastScanMs ?? 0) : null
  return (
    <StatusCtx.Provider value={{ status, error, scanVersion, startScan, cancelScan, liveCount, setLiveCount }}>
      {children}
    </StatusCtx.Provider>
  )
}

export const useStatus = () => useContext(StatusCtx)
