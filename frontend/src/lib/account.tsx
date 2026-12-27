// Your settings, Play safe usage and alerts, shared by every page. Also: time on booker (a heartbeat while the
// tab is visible), the reality-check reminder, and browser notifications for new alerts when you turn them on.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from './api'
import { useAuth } from './auth'
import { setDisplayPrefs } from './format'
import { usePoll } from './usePoll'

export type RiskName = 'extra_safe' | 'safe' | 'balanced' | 'greed' | 'gluttony'

export interface Settings {
  onboarded: boolean; adultConfirmedMs: number | null
  bankroll: number | null; risk: RiskName; slipMode: 'acca' | 'singles'; warnPriceMoved: boolean
  oddsFormat: 'decimal' | 'fractional' | 'american'; timeZone: string; deviceTimeZone: string; reduceMotion: boolean
  leagues: string[]
  notify: { value: boolean; odds: boolean; lineups: boolean; goals: boolean; results: boolean }
  push: boolean; quiet: { on: boolean; start: string; end: string }
  xFooter: string; imageTheme: 'dark' | 'light'
  realityMinutes: number; hideRisky: boolean; breakUntil: number | null
  publishingPaused: boolean; pauseReason: string
}
export interface Limits { daily_stake: number | null; weekly_loss: number | null; max_slip: number | null }
export interface PendingChange { id: number; field: keyof Limits; value: number | null; requested_ms: number; effective_ms: number }
export interface Usage {
  stakedToday: number; codesToday: number; netWeek: number; lossWeek: number; minutesToday: number
  limits: Limits; pending: PendingChange[]; breakUntil: number | null; resetsMs: number; weekResetsMs?: number
}
export interface Alert { id: number; at_ms: number; kind: string; title: string; body: string; link: string | null; read: number }

interface Ctx {
  settings: Settings | null
  usage: Usage | null
  alerts: Alert[]
  unread: number
  update: (patch: Partial<Settings>) => Promise<void>
  refresh: () => Promise<void>
  refreshAlerts: () => Promise<void>
  markRead: (ids?: number[]) => Promise<void>
  onBreak: boolean
}

const AccountCtx = createContext<Ctx>({
  settings: null, usage: null, alerts: [], unread: 0, update: async () => {}, refresh: async () => {},
  refreshAlerts: async () => {}, markRead: async () => {}, onBreak: false,
})

function inQuietHours(q: Settings['quiet'], d = new Date()): boolean {
  if (!q.on) return false
  const m = d.getHours() * 60 + d.getMinutes()
  const toMin = (s: string) => { const [h, mm] = s.split(':').map(Number); return h * 60 + (mm || 0) }
  const a = toMin(q.start), b = toMin(q.end)
  return a <= b ? m >= a && m < b : m >= a || m < b
}

export function AccountProvider({ children }: { children: ReactNode }) {
  // Personal data only exists for someone signed in (or the local user on your own machine).
  const { user } = useAuth()
  const who = user?.id ?? null
  const signedIn = user !== null
  const [settings, setSettings] = useState<Settings | null>(null)
  const [usage, setUsage] = useState<Usage | null>(null)
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [unread, setUnread] = useState(0)
  const seen = useRef<number | null>(null)
  const settingsRef = useRef<Settings | null>(null)
  settingsRef.current = settings

  const refresh = useCallback(async () => {
    if (!signedIn) { setSettings(null); setUsage(null); return }
    try {
      const d = await api<{ settings: Settings; usage: Usage }>('/api/account')
      setSettings(d.settings); setUsage(d.usage)
      setDisplayPrefs(d.settings.oddsFormat, d.settings.timeZone)
      document.documentElement.toggleAttribute('data-reduce-motion', !!d.settings.reduceMotion)
      // Tell the server this device's time zone, so "today" for Play safe limits ends at your midnight.
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
      if (tz && d.settings.deviceTimeZone !== tz) {
        api<Settings>('/api/account/settings', { deviceTimeZone: tz }, 'PATCH').then(setSettings).catch(() => {})
      }
    } catch { /* the server banner already shows connection problems */ }
  }, [signedIn, who])

  const refreshAlerts = useCallback(async () => {
    if (!signedIn) { setAlerts([]); setUnread(0); seen.current = null; return }
    try {
      const d = await api<{ alerts: Alert[]; unread: number }>('/api/alerts')
      setAlerts(d.alerts); setUnread(d.unread)
      const newest = d.alerts[0]?.id ?? 0
      const s = settingsRef.current
      if (seen.current !== null && s?.push && 'Notification' in window && Notification.permission === 'granted' && !inQuietHours(s.quiet)) {
        d.alerts.filter((a) => a.id > (seen.current ?? 0) && !a.read).slice(0, 3).forEach((a) => {
          const n = new Notification(a.title, { body: a.body, tag: `booker-${a.id}` })
          n.onclick = () => { window.focus(); if (a.link) location.hash = a.link.replace(/^#/, '') }
        })
      }
      seen.current = newest
    } catch { /* optional */ }
  }, [signedIn, who])

  useEffect(() => { refresh(); refreshAlerts() }, [refresh, refreshAlerts])
  usePoll(refresh, 60000)
  // Browser notifications matter most when the tab is out of sight, so with them on this keeps checking.
  usePoll(refreshAlerts, 60000, !!settings?.push)

  // Time on booker: count a minute for each minute the tab is visible.
  useEffect(() => {
    if (!signedIn) return
    const id = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const r = await api<{ minutesToday: number }>('/api/account/activity', { seconds: 60 })
        setUsage((u) => (u ? { ...u, minutesToday: r.minutesToday } : u))
      } catch { /* optional */ }
    }, 60000)
    return () => window.clearInterval(id)
  }, [signedIn, who])

  const update = useCallback(async (patch: Partial<Settings>) => {
    const s = await api<Settings>('/api/account/settings', patch, 'PATCH')
    setSettings(s)
    setDisplayPrefs(s.oddsFormat, s.timeZone)
    document.documentElement.toggleAttribute('data-reduce-motion', !!s.reduceMotion)
  }, [])

  const markRead = useCallback(async (ids?: number[]) => {
    const d = await api<{ alerts: Alert[]; unread: number }>('/api/alerts/read', { ids: ids ?? null })
    setAlerts(d.alerts); setUnread(d.unread)
  }, [])

  const onBreak = !!(usage?.breakUntil && usage.breakUntil > Date.now())
  return (
    <AccountCtx.Provider value={{ settings, usage, alerts, unread, update, refresh, refreshAlerts, markRead, onBreak }}>
      {children}
    </AccountCtx.Provider>
  )
}

export const useAccount = () => useContext(AccountCtx)

export const naira = (x: number | null | undefined) => (x == null ? '–' : `₦${Math.round(x).toLocaleString()}`)
