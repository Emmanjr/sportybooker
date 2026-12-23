// Shapes returned by the FastAPI backend (booker/web.py). Only the fields the UI reads are listed.

export interface Pick {
  eventId: string
  marketId: string
  outcomeId: string
  specifier: string
  fixture: string
  league: string
  startTime: string
  market: string
  pick: string
  odds: number
  bookProb: number | null
  modelProb: number | null
  edge: number | null
  formHome?: string
  formAway?: string
  winProb?: number
  /** Why this leg wouldn't make booker's published feed (builders can go outside the rules). */
  rulesNote?: string | null
  why?: string
  [extra: string]: unknown
}

export interface Booking {
  shareCode: string
  shareUrl: string
  deadline?: string | null
  unavailable?: number
  historyId?: number
}

export interface LadderRow {
  day: number
  bankroll: number
  survive: number
}

export interface Slip {
  kind?: string
  region?: string
  legs: number
  totalOdds: number | null
  targetOdds?: number | null
  offTarget?: boolean
  avgEdge: number | null
  modelWinProb: number | null
  bookWinProb: number | null
  expectedReturn: number | null
  selections: Pick[]
  useEdge?: boolean
  poolSize?: number
  eventsScanned?: number
  scan?: string
  notes?: string[]
  warnings?: string[]
  stake?: number | null
  ladder?: LadderRow[] | null
  relaxed?: number
}

export interface Ticket {
  number: number
  label?: string // heading instead of "Ticket N" (a Build slip is "Slip")
  legs: number
  totalOdds: number
  offTarget?: boolean
  modelWinProb: number | null
  bookWinProb: number | null
  avgEdge: number | null
  expectedReturn: number | null
  selections: Pick[]
  booking: Booking | null
  bookingError?: string
  sport?: string
  rated?: boolean // false when booker has no stats model for this sport: prices only, no edge
  relaxed?: number
}

export interface TicketsResult {
  tickets: Ticket[]
  sports?: string[]
  requested: number
  maxUses: number
  poolSize: number
  targetOdds: number | null
  region: string
  notes: string[]
  warnings: string[]
}

export interface RiskLevel {
  key: string
  label: string
  blurb: string
  parlay: number
  min_odds: number
  max_odds: number
  min_prob: number
  min_book_prob: number
  min_edge: number
  kelly_fraction: number
  max_stake_pct: number
}

export interface Options {
  regions: string[]
  sports: { id: string; name: string }[]
  leagueAliases: string[]
  leagueTargets: Record<string, string[]>
  tiers: string[]
  strategies: string[]
  risk: RiskLevel[]
  ratedSports: string[]
}

export interface PerfRow {
  key: string
  n: number
  won: number
  hitRate: number | null
  expected: number | null
  diff: number | null
  significant: boolean
  watch?: boolean
  avgOdds: number | null
  units: number
  roi: number | null
}
