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
})
