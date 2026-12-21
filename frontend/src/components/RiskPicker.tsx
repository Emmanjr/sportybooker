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
  return (
    <ul className="risk-what">
      <li><span>Picks priced</span><b>{odds(level.min_odds)}–{odds(level.max_odds)}</b></li>
      <li><span>Starting target</span><b>{level.parlay % 1 === 0 ? level.parlay : level.parlay.toFixed(1)}×</b></li>
      {rated ? (
        <>
          <li><span>Model must beat the price by</span><b>{pct(level.min_edge)}</b></li>
          <li><span>Win chance at least</span><b>{pct(level.min_prob)}</b></li>
        </>
      ) : (
        <li><span>No stats model for this sport</span><b>prices only</b></li>
      )}
      <li><span>Suggested stake</span><b>{Math.round(level.kelly_fraction * 100)}% Kelly, max {pct(level.max_stake_pct)} of bankroll</b></li>
    </ul>
  )
}

export function RiskPicker({ showWhat = true, rated = true, onPick }: {
  showWhat?: boolean; rated?: boolean; onPick?: (level: RiskLevel) => void
}) {
  const { key, level, choices, set } = useRisk()
  return (
    <div className="risk-pick">
      <div className="chips-row" role="group" aria-label="Risk appetite">
        {choices.map((l) => (
          <button key={l.key} type="button" className={`chip${key === l.key ? ' on' : ''}`} onClick={() => { set(l.key); onPick?.(l) }}>
            {l.label}
          </button>
        ))}
      </div>
      {!!level.blurb && <span className="t3" style={{ fontSize: 12.5 }}>{level.blurb}</span>}
      {showWhat && <RiskSummary level={level} rated={rated} />}
    </div>
  )
}
