// The shape of a custom ticket: how a target and an odds band turn into a number of picks, which days
// count as "this week", and the names the builder offers. Pure functions only, so they are tested on
// their own and the builder's UI can change without touching them.
import type { FormValues } from './forms'



// One stored form behind every step. `mode` and `sports` are the only browser-side keys; the rest are the
// API's own names, so nothing is translated twice.
export const BUILD_DEFAULTS = {
  mode: 'one', sports: 'football', parlay: '3', count: '3', max_uses: '1', book: false,
  day: 'any', hours: '48', date: '', date_to: '', time: '',
  league: '', tier: '', exclude: '',
  leg: '', min_odds: '', max_odds: '', legs: '', tolerance: '0.10',
  region: 'ng', strategy: '', markets: '', min_edge: '', min_prob: '', min_book_prob: '',
  model_weight: '0.40', form_games: '10', max_matches: '120', outcome: '',
  prefer_early: false, allow_unrated: false, no_calibration: false, include_srl: false,
}

export const num = (v: unknown): number | null => {
  const t = String(v ?? '').trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
/** A comma list as clean, lower-case, de-duplicated tokens. */
export const tokens = (s: unknown): string[] =>
  [...new Set(String(s ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))]
export const join = (list: string[]) => [...new Set(list)].join(', ')

// ---------------------------------------------------------------- what the server will actually do
// Mirrors booker/service.py so the steps can show the legs and per-pick odds instead of asking for them.
const LEG_HEADROOM = 0.20
const MAX_AUTO_LEGS = 16

interface Band { min_odds: number; max_odds: number }

/** The per-pick odds band the build will really use, after `leg` and the risk level are applied. */
export function pickBand(v: FormValues, level?: Band): [number, number] {
  const leg = num(v.leg)
  let min = num(v.min_odds)
  let max = num(v.max_odds)
  if (leg != null && leg > 1) {
    if (min == null) min = leg
    if (max == null) max = Math.max(min + 0.01, leg * (1 + LEG_HEADROOM))
  }
  return [min ?? level?.min_odds ?? 1.2, max ?? level?.max_odds ?? 2]
}

/** service.auto_legs: the leg range that can actually reach `total` with this per-pick band. */
export function autoLegs(min: number, max: number, total: number, tol: number): [number, number] {
  const lo = total * (1 - tol)
  const hi = total * (1 + tol)
  const nMin = Math.max(1, Math.ceil(Math.log(lo) / Math.log(max)))
  const nMax = Math.min(MAX_AUTO_LEGS, Math.max(nMin, Math.floor(Math.log(hi) / Math.log(min))))
  const avg = Math.exp(0.5 * (Math.log(min) + Math.log(max)))
  const need = Math.max(nMin, Math.min(nMax, Math.ceil(Math.log(total) / Math.log(avg))))
  let a = Math.max(nMin, need - 2)
  let b = Math.min(nMax, Math.max(need + 1, a))
  if (a > b) { a = nMin; b = Math.max(nMin, nMax) }
  return [a, b]
}

interface Shape {
  target: number
  legs: [number, number]
  each: [number, number]
  autoLegs: boolean
  tooFew: number | null  // picks needed if the chosen leg cap can't reach the target
}

/** What the current settings add up to: how many picks, at what odds each. */
export function shape(v: FormValues, level?: Band): Shape | null {
  const target = num(v.parlay)
  const tol = num(v.tolerance) ?? 0.10
  const [min, max] = pickBand(v, level)
  if (target == null || target <= 1.01 || min <= 1 || max <= min || tol <= 0 || tol >= 1) return null
  const set = String(v.legs ?? '').trim()
  const m = /^(\d+)(?:-(\d+))?$/.exec(set)
  const legs: [number, number] = m ? [Number(m[1]), Number(m[2] ?? m[1])] : autoLegs(min, max, target, tol)
  if (legs[0] < 1 || legs[1] < legs[0]) return null
  return {
    target,
    legs,
    each: [target ** (1 / legs[1]), target ** (1 / legs[0])],
    autoLegs: !m,
    tooFew: max ** legs[1] < target * (1 - tol) ? Math.ceil(Math.log(target * (1 - tol)) / Math.log(max)) : null,
  }
}

/** "3 picks" or "3–5 picks", for saying what a target needs. */
export const legsText = (s: Shape) =>
  (s.legs[0] === s.legs[1] ? `${s.legs[0]} picks` : `${s.legs[0]}–${s.legs[1]} picks`)

// ---------------------------------------------------------------- when
export type WhenKey = 'today' | 'tomorrow' | 'week' | 'hours' | 'dates'

export const isoDay = (offset = 0, from = new Date()) => {
  const d = new Date(from)
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Which "when" chip the stored window adds up to. "This week" is just today..+6, so it reads back as itself. */
export function whenKey(v: FormValues): WhenKey {
  const from = String(v.date ?? '').trim()
  const to = String(v.date_to ?? '').trim()
  if (from && to && from === isoDay() && to === isoDay(6)) return 'week'
  if (from) return 'dates'
  if (v.day === 'today') return 'today'
  if (v.day === 'tomorrow') return 'tomorrow'
  return 'hours'
}

/** Set the window from one chip: exactly one of day / date range / rolling hours ever applies. */
export function whenValues(k: WhenKey, current: FormValues): Record<string, string> {
  if (k === 'week') return { day: 'any', date: isoDay(), date_to: isoDay(6) }
  if (k === 'dates') {
    const from = String(current.date ?? '').trim() || isoDay()
    const to = String(current.date_to ?? '').trim()
    return { day: 'any', date: from, date_to: to && to >= from ? to : from }
  }
  return { day: k === 'hours' ? 'any' : k, date: '', date_to: '' }
}

const dayName = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y) return iso
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}

/** Plain English for the chosen window. */
export function whenText(v: FormValues): string {
  const k = whenKey(v)
  if (k === 'today') return 'today'
  if (k === 'tomorrow') return 'tomorrow'
  if (k === 'week') return 'this week'
  if (k === 'hours') return `next ${num(v.hours) ?? 48}h`
  const from = String(v.date ?? ''), to = String(v.date_to ?? '')
  return !to || to === from ? dayName(from) : `${dayName(from)} – ${dayName(to)}`
}

// ---------------------------------------------------------------- leagues
export const FOOTBALL_CHIPS: [string, string][] = [
  ['epl', 'Premier League'], ['laliga', 'La Liga'], ['seriea', 'Serie A'], ['bundesliga', 'Bundesliga'],
  ['ligue1', 'Ligue 1'], ['ucl', 'Champions League'], ['uel', 'Europa League'], ['efl', 'Championship & EFL'],
]
// ---------------------------------------------------------------- sports
export const TARGETS = ['2', '3', '5', '10']
export const COMMON_SPORTS = ['football', 'basketball', 'tennis', 'ice hockey', 'american football', 'baseball']
export const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase())
