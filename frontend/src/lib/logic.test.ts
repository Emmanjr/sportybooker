import { describe, expect, it } from 'vitest'
import { addLeague } from '../components/ui'
import { toParams } from './forms'
import { pct, sgn } from './format'
import { recalc } from './slip'
import type { Pick, Slip } from './types'

const pick = (odds: number, edge: number | null, bookProb: number | null = 1 / odds): Pick => ({
  eventId: `e${odds}`, marketId: '1', outcomeId: '1', specifier: '', fixture: 'A vs B', league: 'L',
  startTime: '2030-01-01T12:00:00Z', market: '1X2', pick: 'Home', odds, bookProb, modelProb: null, edge,
})

describe('toParams', () => {
  it('drops blanks, converts numeric fields, keeps only ticked checkboxes', () => {
    expect(toParams({ parlay: '3', legs: '2-4', league: ' ', edge: true, no_calibration: false, region: 'ng' }))
      .toEqual({ parlay: 3, legs: '2-4', edge: true, region: 'ng' })
  })
})

describe('recalc', () => {
  it('recomputes odds, win chance and ladder after a pick is removed', () => {
    const slip: Slip = {
      legs: 2, totalOdds: 3, avgEdge: 0, modelWinProb: 0.3, bookWinProb: 0.3, expectedReturn: 0, selections: [],
      stake: 100, ladder: [{ day: 1, bankroll: 0, survive: 0 }, { day: 2, bankroll: 0, survive: 0 }],
      warnings: ['Closest achievable 2.7', 'keep me'],
    }
    const out = recalc(slip, [pick(2, 0.1), pick(1.5, 0.05)])
    expect(out.totalOdds).toBeCloseTo(3)
    expect(out.modelWinProb).toBeCloseTo((1.1 / 2) * (1.05 / 1.5))
    expect(out.avgEdge).toBeCloseTo(0.075)
    expect(out.warnings).toEqual(['keep me'])
    expect(out.ladder?.[1].bankroll).toBeCloseTo(900)
  })
  it('handles removing every pick', () => {
    const out = recalc({ legs: 1, totalOdds: 2, avgEdge: null, modelWinProb: null, bookWinProb: null, expectedReturn: null, selections: [] }, [])
    expect(out.totalOdds).toBeNull()
    expect(out.legs).toBe(0)
  })
})

describe('helpers', () => {
  it('adds a league once', () => {
    expect(addLeague('epl, laliga', 'EPL')).toBe('epl, laliga')
    expect(addLeague('', 'Spain LaLiga')).toBe('spain laliga')
  })
  it('formats percentages', () => {
    expect(pct(0.4567)).toBe('45.7%')
    expect(sgn(-0.05)).toBe('-5.0%')
    expect(pct(null)).toBe('–')
  })
})
