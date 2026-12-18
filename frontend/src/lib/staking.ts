// Stake sizing, ported from E Correct's riskProfiles.js + staking.js: fractional Kelly with a per-bet cap.
// A slip is one bet, so Kelly is computed on its combined odds and win chance.

export interface RiskProfile { label: string; kellyFraction: number; maxStakePct: number }

export const RISK_PROFILES: Record<string, RiskProfile> = {
  conservative: { label: 'Conservative', kellyFraction: 0.1, maxStakePct: 0.02 },
  balanced: { label: 'Balanced', kellyFraction: 0.25, maxStakePct: 0.05 },
  aggressive: { label: 'Aggressive', kellyFraction: 0.5, maxStakePct: 0.05 },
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
