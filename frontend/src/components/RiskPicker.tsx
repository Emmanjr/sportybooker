// Risk appetite: one setting, shown wherever it matters. It drives what booker picks (edge, win chance,
// odds band, default target) and how much it suggests staking — the table itself lives in booker/risk.py
// and arrives with /api/options, so nothing here invents its own numbers.
import { useEffect, useState } from 'react'
import { useAccount } from '../lib/account'
import { useAuth } from '../lib/auth'
import { useOptions } from '../lib/options'
import { RISKY_LEVELS, RISK_PROFILES, RISK_ORDER, riskKey } from '../lib/staking'
import type { RiskLevel } from '../lib/types'

const LOCAL_KEY = 'booker.risk.v1'

// Used until /api/options lands, and by visitors with no account.
const FALLBACK: RiskLevel[] = RISK_ORDER.map((key) => ({
  key, label: RISK_PROFILES[key].label, blurb: '',
  parlay: 3, min_odds: 1.2, max_odds: 2, min_prob: 0.55, min_book_prob: 0.5, min_edge: 0.05,
  kelly_fraction: RISK_PROFILES[key].kellyFraction, max_stake_pct: RISK_PROFILES[key].maxStakePct,
}))

/** The chosen level and a setter. Signed in (or on your own machine) it's an account setting; a visitor
 *  keeps it in this browser instead of being pushed into a sign-up. */
export function useRisk() {
  const { settings, update } = useAccount()
  const { user, accounts } = useAuth()
  const { options } = useOptions()
  const visitor = !!accounts && !user
  const [local, setLocal] = useState(() => {
    try { return riskKey(localStorage.getItem(LOCAL_KEY)) } catch { return 'balanced' }
  })
  useEffect(() => {
    if (!visitor) return
    try { localStorage.setItem(LOCAL_KEY, local) } catch { /* private mode */ }
  }, [visitor, local])

  const levels = options?.risk?.length ? options.risk : FALLBACK
  const key = visitor ? local : riskKey(settings?.risk)
  const level = levels.find((l) => l.key === key) ?? levels.find((l) => l.key === 'balanced') ?? levels[0]
  const hideRisky = !!settings?.hideRisky
  const choices = levels.filter((l) => !hideRisky || !RISKY_LEVELS.has(l.key))
  const set = (k: string) => {
    if (visitor) { setLocal(k); return }
    void update({ risk: k as never })
  }
  return { key, level, levels, choices, set, visitor }
}

const pct = (x: number) => `${Math.round(x * 100)}%`
const odds = (x: number) => x.toFixed(2)

/** What the level actually does, in the site's own words. */
export function RiskSummary({ level, rated = true }: { level: RiskLevel; rated?: boolean }) {
  const rows: [string, string][] = [
    ['Odds on each pick', `${odds(level.min_odds)} to ${odds(level.max_odds)}`],
    ['Target to aim for', `${level.parlay % 1 === 0 ? level.parlay : level.parlay.toFixed(1)}×`],
    ...(rated
      ? ([['Model must beat the price by', pct(level.min_edge)],
          ['Win chance at least', pct(level.min_prob)]] as [string, string][])
      : ([['No stats model for this sport', 'prices only']] as [string, string][])),
    ['Biggest stake', `${pct(level.max_stake_pct)} of your bankroll`],
  ]
  return (
    <dl data-bk className="flex flex-col">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 border-b border-line py-2 font-semibold last:border-0">
          <dt className="text-ink-soft">{k}</dt>
          <dd className="text-right font-extrabold tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  )
}
