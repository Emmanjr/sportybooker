// What the slip adds up to. Lifted out of BookingSlip unchanged so the numbers stay the ones the app has
// always shown, and so they can be tested without a browser. The brief is explicit: use the app's existing
// sums for chance, suggested stake and limits, do not write new ones.
import { pickWin } from '../../lib/slip'
import { riskProfile, suggestStake } from '../../lib/staking'
import type { Pick } from '../../lib/types'

export type SlipMode = 'acca' | 'singles'

export interface Totals {
  /** All the odds multiplied: what one ticket pays per unit. */
  total: number
  /** The model's chance that every pick lands. Null when there is nothing to multiply. */
  win: number | null
  /** The same from the bookmaker's prices, when every leg has one. */
  book: number | null
  /** Expected return per unit staked, on the model's numbers. */
  expectedReturn: number | null
  /** One ticket charges the stake once; separate bets charge it per leg. */
  totalStake: number
  /** What comes back if it all wins. */
  returns: number
}

export function slipTotals(legs: Pick[], mode: SlipMode, stake: number): Totals {
  const total = legs.reduce((a, p) => a * p.odds, 1)
  const win = legs.length ? legs.reduce((a, p) => a * pickWin(p), 1) : null
  const book = legs.length && legs.every((p) => p.bookProb != null)
    ? legs.reduce((a, p) => a * (p.bookProb as number), 1)
    : null
  const one = mode === 'acca'
  return {
    total,
    win,
    book,
    expectedReturn: win != null ? win * total - 1 : null,
    totalStake: one ? stake : stake * legs.length,
    returns: one ? stake * total : legs.reduce((a, p) => a + stake * p.odds, 0),
  }
}

/** booker's suggested stake: the whole ticket for one bet, or a simultaneous-exposure-capped per-leg
 *  stake for separate bets so concurrent singles cannot over-bet the bankroll. */
export function suggestedStake(legs: Pick[], mode: SlipMode, bankroll: number, risk: string | null | undefined): number | null {
  if (!bankroll || !legs.length) return null
  const profile = riskProfile(risk)
  if (mode === 'acca') {
    const win = legs.reduce((a, p) => a * pickWin(p), 1)
    return suggestStake(bankroll, win, legs.reduce((a, p) => a * p.odds, 1), profile, { legs: legs.length }).stake
  }
  const each = legs.map((p) => suggestStake(bankroll, pickWin(p), p.odds, profile, { legs: 1 }).stake)
  const rawAvg = Math.floor(each.reduce((a, b) => a + b, 0) / each.length)
  // Guard simultaneous bankroll exposure across concurrent singles (at most 2x single cap, max 10% total).
  const maxConcurrent = Math.floor(bankroll * Math.min(profile.maxStakePct * 2, 0.10))
  const perLegCap = Math.floor(maxConcurrent / legs.length)
  return Math.min(rawAvg, perLegCap)
}

export interface BlockInput {
  legs: Pick[]
  startedKeys: string[]
  movedKeys: string[]
  warnOnMovedPrice: boolean
  stake: number
  onBreak: boolean
  /** Whatever the server says about limits, which is the authority. */
  serverBlock: string | null
}

/** Why no code can be made yet, in the order worth saying it. Null means go ahead.
 *  The server decides limits; this only explains, and never lets anything through that the server refuses. */
export function blockReason(i: BlockInput): string | null {
  if (i.onBreak) return 'You are on a break. Booking codes are paused.'
  if (!i.legs.length) return 'Your slip is empty.'
  if (i.startedKeys.length) {
    return i.startedKeys.length === 1
      ? 'A match has kicked off. Remove it to get a code.'
      : `${i.startedKeys.length} matches have kicked off. Remove them to get a code.`
  }
  if (i.warnOnMovedPrice && i.movedKeys.length) {
    return i.movedKeys.length === 1 ? 'A price moved. Accept it or remove the pick.' : 'Prices moved. Accept them or remove the picks.'
  }
  if (!(i.stake > 0)) return 'Enter your stake.'
  return i.serverBlock
}
