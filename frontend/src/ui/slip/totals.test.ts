import { describe, expect, it } from 'vitest'
import { blockReason, slipTotals, suggestedStake } from './totals'
import type { Pick } from '../../lib/types'

const leg = (odds: number, winProb: number, bookProb: number | null = null): Pick => ({
  eventId: `e${odds}`, marketId: '1', outcomeId: '1', specifier: '', fixture: 'H v A', league: 'L',
  startTime: '2030-01-01T12:00:00Z', market: '1X2', pick: 'Home', odds, bookProb, modelProb: winProb,
  edge: winProb * odds - 1, winProb,
})

describe('slipTotals', () => {
  it('multiplies the odds for one ticket and charges the stake once', () => {
    const t = slipTotals([leg(1.61, 0.73), leg(1.65, 0.71)], 'acca', 1000)
    expect(t.total).toBeCloseTo(2.6565, 4)
    expect(t.totalStake).toBe(1000)
    expect(t.returns).toBeCloseTo(2656.5, 1)
  })

  it('charges separate bets once each and adds the returns up', () => {
    const t = slipTotals([leg(1.61, 0.73), leg(1.65, 0.71)], 'singles', 1000)
    expect(t.totalStake).toBe(2000)
    expect(t.returns).toBeCloseTo(1610 + 1650, 1)
  })

  it('multiplies the chances for one ticket', () => {
    expect(slipTotals([leg(2, 0.5), leg(2, 0.5)], 'acca', 100).win).toBeCloseTo(0.25, 6)
  })

  it('has no bookmaker chance unless every leg carries one', () => {
    expect(slipTotals([leg(2, 0.5, 0.48), leg(2, 0.5)], 'acca', 100).book).toBeNull()
    expect(slipTotals([leg(2, 0.5, 0.5), leg(2, 0.5, 0.5)], 'acca', 100).book).toBeCloseTo(0.25, 6)
  })

  it('an empty slip has nothing to say about chance', () => {
    const t = slipTotals([], 'acca', 1000)
    expect(t.win).toBeNull()
    expect(t.expectedReturn).toBeNull()
    expect(t.total).toBe(1)
  })

  it('removing a pick changes the odds and the returns straight away', () => {
    const all = [leg(1.61, 0.73), leg(1.65, 0.71), leg(2.0, 0.5)]
    const before = slipTotals(all, 'acca', 1000)
    const after = slipTotals(all.slice(0, 2), 'acca', 1000)
    expect(after.total).toBeLessThan(before.total)
    expect(after.returns).toBeLessThan(before.returns)
    expect(after.win!).toBeGreaterThan(before.win!)
  })
})

describe('suggestedStake', () => {
  it('has nothing to suggest without a bankroll', () => {
    expect(suggestedStake([leg(2, 0.6)], 'acca', 0, 'balanced')).toBeNull()
  })

  it('a bolder appetite suggests at least as much as a careful one', () => {
    const legs = [leg(2, 0.6)]
    const safe = suggestedStake(legs, 'acca', 100_000, 'extra_safe')!
    const greedy = suggestedStake(legs, 'acca', 100_000, 'gluttony')!
    expect(greedy).toBeGreaterThanOrEqual(safe)
  })

  it('caps multi-leg accumulators more tightly than singles', () => {
    const acca = suggestedStake([leg(2, 0.8), leg(2, 0.8)], 'acca', 100_000, 'gluttony')!
    expect(acca).toBeLessThanOrEqual(2_000) // max 2% of bankroll on any parlay
  })

  it('scales down concurrent singles so combined exposure stays bounded', () => {
    const five = [leg(2, 0.8), leg(2.1, 0.8), leg(2.2, 0.8), leg(2.3, 0.8), leg(2.4, 0.8)]
    const perLeg = suggestedStake(five, 'singles', 100_000, 'balanced')!
    // Combined stake across 5 simultaneous bets <= 10% of bankroll (2x balanced 5% cap)
    expect(perLeg * five.length).toBeLessThanOrEqual(10_000)
  })
})

describe('blockReason', () => {
  const base = {
    legs: [leg(2, 0.6)], startedKeys: [], movedKeys: [], warnOnMovedPrice: true,
    stake: 1000, onBreak: false, serverBlock: null,
  }

  it('lets a clean slip through', () => {
    expect(blockReason(base)).toBeNull()
  })

  it('stops a code during a break, before anything else', () => {
    expect(blockReason({ ...base, onBreak: true, legs: [] })).toContain('break')
  })

  it('stops a code when a match has kicked off', () => {
    expect(blockReason({ ...base, startedKeys: ['a'] })).toContain('kicked off')
    expect(blockReason({ ...base, startedKeys: ['a', 'b'] })).toContain('2 matches')
  })

  it('stops a code when a price moved, unless the setting is off', () => {
    expect(blockReason({ ...base, movedKeys: ['a'] })).toContain('price moved')
    expect(blockReason({ ...base, movedKeys: ['a'], warnOnMovedPrice: false })).toBeNull()
  })

  it('asks for a stake before it asks the server', () => {
    expect(blockReason({ ...base, stake: 0 })).toBe('Enter your stake.')
  })

  it('never overrides the server on limits', () => {
    expect(blockReason({ ...base, serverBlock: "You've reached today's stake limit." }))
      .toBe("You've reached today's stake limit.")
  })

  it('reports a kicked-off match before a moved price, because removing it is the fix for both', () => {
    expect(blockReason({ ...base, startedKeys: ['a'], movedKeys: ['a'] })).toContain('kicked off')
  })
})
