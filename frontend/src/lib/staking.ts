import type { RiskLevel } from './types'
// Stake sizing, ported from E Correct's riskProfiles.js + staking.js: fractional Kelly with a per-bet cap.
// A slip is one bet, so Kelly is computed on its combined odds and win chance.
//
// The levels mirror booker/risk.py, which also owns the selection gates (edge, win chance, odds band) and
// serves the whole table at /api/options. These values are the fallback for pages that render before the
// options load; `profileFrom` prefers the server's copy when it's there.

export interface RiskProfile { label: string; kellyFraction: number; maxStakePct: number }

export const RISK_PROFILES: Record<string, RiskProfile> = {
  extra_safe: { label: 'Extra safe', kellyFraction: 0.05, maxStakePct: 0.01 },
  safe: { label: 'Safe', kellyFraction: 0.1, maxStakePct: 0.02 },
  balanced: { label: 'Balanced', kellyFraction: 0.25, maxStakePct: 0.05 },
  greed: { label: 'Bold', kellyFraction: 0.4, maxStakePct: 0.07 },
  gluttony: { label: 'Very bold', kellyFraction: 0.5, maxStakePct: 0.1 },
}

// Settings saved before the five levels existed.
const OLD_NAMES: Record<string, string> = { conservative: 'safe', aggressive: 'greed' }

export const RISK_ORDER = ['extra_safe', 'safe', 'balanced', 'greed', 'gluttony']
export const RISKY_LEVELS = new Set(['greed', 'gluttony'])

/** The profile for a saved setting, whatever vintage it is. Never undefined. */
export function riskProfile(name: string | null | undefined, levels?: RiskLevel[]): RiskProfile {
  const key = OLD_NAMES[String(name ?? '')] ?? String(name ?? '')
  const live = levels?.find((l) => l.key === key)
  if (live) return { label: live.label, kellyFraction: live.kelly_fraction, maxStakePct: live.max_stake_pct }
  return RISK_PROFILES[key] ?? RISK_PROFILES.balanced
}

/** The saved setting as one of the five keys. */
export const riskKey = (name: string | null | undefined): string => {
  const key = OLD_NAMES[String(name ?? '')] ?? String(name ?? '')
  return RISK_ORDER.includes(key) ? key : 'balanced'
}

/** Full-Kelly fraction of bankroll for a bet at decimal `odds` that wins with probability `p`. */
export function kelly(p: number, odds: number): number {
  if (!(odds > 1) || !(p > 0)) return 0
  return Math.max(0, (p * odds - 1) / (odds - 1))
}

export interface StakeAdvice { stake: number; fullKelly: number; capped: boolean }

export function suggestStake(bankroll: number, p: number, odds: number, profile: RiskProfile): StakeAdvice {
  const fullKelly = kelly(p, odds)
  const raw = bankroll * fullKelly * profile.kellyFraction
  const cap = bankroll * profile.maxStakePct
  return { stake: Math.floor(Math.min(raw, cap)), fullKelly, capped: raw > cap }
}
