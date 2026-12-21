// The builder shows "about N picks at X each" instead of asking for legs, so its arithmetic has to agree
// with booker/service.py (auto_legs + apply_odds_shortcuts). These are that file's own numbers.
import { describe, expect, it } from 'vitest'
import { autoLegs, shape } from './Build'

describe('autoLegs', () => {
  it('matches service.auto_legs for the default 1.20-2.00 band', () => {
    expect(autoLegs(1.2, 2, 2, 0.1)).toEqual([1, 3])
    expect(autoLegs(1.2, 2, 3, 0.1)).toEqual([2, 4])
    expect(autoLegs(1.2, 2, 5, 0.1)).toEqual([3, 5])
    expect(autoLegs(1.2, 2, 10, 0.1)).toEqual([4, 7])
    expect(autoLegs(1.2, 2, 1000, 0.1)).toEqual([14, 16])  // capped at MAX_AUTO_LEGS
  })

  it('follows a per-pick band the user widened', () => {
    expect(autoLegs(1.5, 3, 5, 0.1)).toEqual([2, 4])
  })
})

describe('shape', () => {
  const base = { parlay: '3', tolerance: '0.10', legs: '', leg: '', min_odds: '', max_odds: '' }

  it('turns a target into picks and the odds each one needs', () => {
    const s = shape(base)!
    expect(s.legs).toEqual([2, 4])
    expect(s.each[0]).toBeCloseTo(3 ** (1 / 4), 4)
    expect(s.each[1]).toBeCloseTo(3 ** (1 / 2), 4)
    expect(s.autoLegs).toBe(true)
    expect(s.tooFew).toBeNull()
  })

  it('uses `leg` the way service.apply_odds_shortcuts does (min = leg, max = leg + 20%)', () => {
    expect(shape({ ...base, leg: '1.50' })!.legs).toEqual(autoLegs(1.5, 1.8, 3, 0.1))
  })

  it('says how many picks a target really needs when the leg cap is too low', () => {
    const s = shape({ ...base, parlay: '1000', legs: '3' })!
    expect(s.legs).toEqual([3, 3])
    expect(s.autoLegs).toBe(false)
    expect(s.tooFew).toBe(10)  // ceil(log(900) / log(2.00))
  })

  it('has nothing to say without a usable target', () => {
    expect(shape({ ...base, parlay: '' })).toBeNull()
    expect(shape({ ...base, parlay: '1' })).toBeNull()
    expect(shape({ ...base, min_odds: '2.5', max_odds: '2.0' })).toBeNull()
  })
})
