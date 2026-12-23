import { describe, expect, it } from 'vitest'
import { extractSetAside, isBehindClosing, parseNewsRisk, type PerfGroupLike } from './recordMetrics'

const group = (key: string, n: number, hitRate = 0.5, expected = 0.55): PerfGroupLike => ({
  key, n, won: Math.round(n * hitRate), hitRate, expected, diff: hitRate - expected,
})

describe('recordMetrics', () => {
  it('compares the final cumulative closing-price points instead of double-summing', () => {
    // Cumulative actual (0.31) is ahead of cumulative expected (0.30).
    // Summing expected across every point would give 0.60 and falsely report "behind".
    const series = [
      { ms: 1, expected: 0.10, actual: 0.12 },
      { ms: 2, expected: 0.20, actual: 0.21 },
      { ms: 3, expected: 0.30, actual: 0.31 },
    ]
    expect(isBehindClosing(series)).toBe(false)
    expect(isBehindClosing([...series, { ms: 4, expected: 0.40, actual: 0.25 }])).toBe(true)
    expect(isBehindClosing([])).toBe(false)
  })

  it('reads model.setAside (the key /api/performance returns) with fallback to held', () => {
    const row = group('Set aside as too good to trust', 14, 0.35, 0.72)
    expect(extractSetAside({ setAside: row })).toEqual(row)
    expect(extractSetAside({ held: row })).toEqual(row)
    expect(extractSetAside({})).toBeNull()
  })

  it('splits the newsRisk array into flagged and unflagged rows', () => {
    const flagged = group('Flagged: news risk', 12, 0.42, 0.60)
    const unflagged = group('Not flagged', 20, 0.60, 0.58)
    expect(parseNewsRisk([flagged, unflagged])).toEqual({ flagged, unflagged })
    expect(parseNewsRisk([])).toEqual({ flagged: null, unflagged: null })
    expect(parseNewsRisk(flagged)).toEqual({ flagged, unflagged: null })
  })
})
