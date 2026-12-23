import { describe, expect, it } from 'vitest'
import { kelly, RISK_PROFILES, suggestStake } from './staking'

describe('staking', () => {
  it('full Kelly is zero without an edge', () => {
    expect(kelly(0.5, 2)).toBe(0)
    expect(kelly(0.4, 2)).toBe(0)
  })
  it('full Kelly for a 55% shot at evens is 10%', () => {
    expect(kelly(0.55, 2)).toBeCloseTo(0.1)
  })
  it('applies the profile fraction and caps the stake', () => {
    expect(suggestStake(10000, 0.55, 2, RISK_PROFILES.balanced)).toEqual({ stake: 250, fullKelly: expect.any(Number), capped: false })
    const big = suggestStake(10000, 0.9, 2, RISK_PROFILES.balanced) // Kelly 80% -> quarter 20% -> capped at 5%
    expect(big.stake).toBe(500)
    expect(big.capped).toBe(true)
  })
  it('halves Kelly and caps multi-leg parlays at 2% of bankroll', () => {
    const single = suggestStake(10000, 0.55, 2, RISK_PROFILES.balanced, { legs: 1 })
    const parlay = suggestStake(10000, 0.55, 2, RISK_PROFILES.balanced, { legs: 3 })
    expect(parlay.stake).toBe(Math.floor(single.stake / 2))
    // Even on Very bold (10% cap for singles), a parlay is capped at 2% of bankroll
    const greedyParlay = suggestStake(10000, 0.9, 4, RISK_PROFILES.gluttony, { legs: 4 })
    expect(greedyParlay.stake).toBe(200)
    expect(greedyParlay.capped).toBe(true)
  })
  it('never suggests a Kelly stake on a relaxed slip that missed edge bars', () => {
    expect(suggestStake(10000, 0.7, 2, RISK_PROFILES.balanced, { legs: 2, relaxed: true })).toEqual({
      stake: 0, fullKelly: 0, capped: false,
    })
  })
})
