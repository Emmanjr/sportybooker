// Slip arithmetic used after the user removes a pick (mirrors booker/service.py's SlipResult numbers).
import type { Pick, Slip } from './types'

/** Chance this pick wins: the blended model/market number when rated, else the bookmaker's. */
export const pickWin = (p: Pick): number => p.winProb ?? (p.edge != null ? (p.edge + 1) / p.odds : (p.bookProb ?? 0))

const prod = (ps: Pick[], f: (p: Pick) => number) => ps.reduce((a, p) => a * f(p), 1)

export function recalc(slip: Slip, selections: Pick[]): Slip {
  const s = selections
  const total = s.length ? prod(s, (p) => p.odds) : null
  const win = s.length ? prod(s, pickWin) : null
  const out: Slip = {
    ...slip,
    selections: s,
    legs: s.length,
    totalOdds: total,
    modelWinProb: win,
    bookWinProb: s.length && s.every((p) => p.bookProb != null) ? prod(s, (p) => p.bookProb as number) : null,
    expectedReturn: win != null && total != null ? win * total - 1 : null,
    avgEdge: s.length && s.every((p) => p.edge != null) ? s.reduce((a, p) => a + (p.edge as number), 0) / s.length : null,
    offTarget: false,
    warnings: (slip.warnings ?? []).filter((w) => !w.startsWith('Closest achievable')),
  }
  if (slip.ladder && slip.stake && s.length && total != null && win != null) {
    let bank = slip.stake
    out.ladder = slip.ladder.map((r) => ({ day: r.day, bankroll: (bank *= total), survive: win ** r.day }))
  }
  return out
}

export function bookBody(slip: Slip, extra: Record<string, unknown> = {}) {
  return {
    region: slip.region || 'ng',
    selections: slip.selections,
    totalOdds: slip.totalOdds,
    modelWinProb: slip.modelWinProb,
    bookWinProb: slip.bookWinProb,
    ...extra,
  }
}

/** Legs whose kick-off has passed. A page left open long enough will otherwise still offer Book on a
 *  game that has started; SportyBet rejects those, and booker shouldn't have offered them. */
export const startedPicks = (picks: Pick[], now = Date.now()): Pick[] =>
  picks.filter((p) => {
    const t = Date.parse(p.startTime)
    return Number.isFinite(t) && t <= now
  })
