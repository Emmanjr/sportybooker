// The shapes /api/predictions and /api/fixtures return, kept here so pages and UI parts share one
// definition instead of importing types from each other.
import type { Pick } from './types'

export interface FeedPick extends Pick {
  winProb: number
  publishedOdds?: number
  fair?: number | null
  confidence: number
  confidenceLabel?: string
  factors?: { k: string; v: string }[]
  guard?: string
  reason?: string
  newsRisk?: number | null
  homeId?: string | null
  awayId?: string | null
}

export interface Withdrawn {
  eventId: string; fixture: string; league: string; pick: string; marketId: string; outcomeId: string
  specifier: string; publishedOdds: number; odds: number; fair: number; startMs: number; noLongerValue: boolean
}

export interface FeedRecord {
  hitRate: number | null; expected: number | null; won: number; lost: number
  settled: number; profit: number; worstWeek: number | null
}

export interface Feed {
  finishedMs?: number; fixtures?: number; leagues?: string[]; prices?: number; rated?: number; hoursAhead?: number
  published?: FeedPick[]; held?: FeedPick[]; withdrawn?: Withdrawn[]; paused?: { reason: string } | null
  record?: FeedRecord | null
}

export interface Fixture {
  eventId: string; home: string; away: string; homeId?: string | null; awayId?: string | null
  startMs: number; league: string; country?: string; day?: string; predicted?: boolean
}

export interface FixtureFeed {
  sport: string; days: { date: string; count: number }[]; fixtures: Fixture[]; rated?: boolean
}

export const priceHref = (p: { eventId: string; marketId: string; outcomeId: string; specifier?: string }) =>
  `/price/${encodeURIComponent(p.eventId)}/${p.marketId}/${p.outcomeId}/${encodeURIComponent(p.specifier || '-')}`

export const matchHref = (eventId: string) => `/match/${encodeURIComponent(eventId)}`

/** The local calendar day a time falls on, as the fixtures endpoint writes it. */
export const dayKey = (ms: number | string): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export const splitTeams = (fixture: string): [string, string] => {
  const parts = fixture.split(/\s+(?:v|vs|V|VS)\s+/)
  return [(parts[0] ?? fixture).trim(), (parts[1] ?? '').trim()]
}

export const kickTime = (v: number | string) =>
  new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
