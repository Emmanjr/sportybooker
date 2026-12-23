// The builder shows "about N picks at X each" instead of asking for legs, so its arithmetic has to agree
// with booker/service.py (auto_legs + apply_odds_shortcuts). These are that file's own numbers.
import { describe, expect, it } from 'vitest'
import { autoLegs, isoDay, join, shape, tokens, whenKey, whenText, whenValues } from '../lib/build'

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

describe('when', () => {
  const t = isoDay()
  const w = isoDay(6)

  it('reads a stored window back as the chip that set it', () => {
    expect(whenKey({ day: 'any', date: '', date_to: '' })).toBe('hours')
    expect(whenKey({ day: 'today', date: '', date_to: '' })).toBe('today')
    expect(whenKey({ day: 'tomorrow', date: '', date_to: '' })).toBe('tomorrow')
    expect(whenKey({ day: 'any', date: t, date_to: w })).toBe('week')
    expect(whenKey({ day: 'any', date: '2027-03-01', date_to: '2027-03-04' })).toBe('dates')
  })

  it('never leaves two window settings fighting', () => {
    // Picking a day clears the dates; picking dates clears the day.
    expect(whenValues('today', { date: t, date_to: w })).toEqual({ day: 'today', date: '', date_to: '' })
    expect(whenValues('hours', { date: t, date_to: w })).toEqual({ day: 'any', date: '', date_to: '' })
    expect(whenValues('week', { day: 'tomorrow' })).toEqual({ day: 'any', date: t, date_to: w })
  })

  it('keeps a date range the right way round', () => {
    expect(whenValues('dates', { date: '2027-03-04', date_to: '2027-03-01' })).toEqual({
      day: 'any', date: '2027-03-04', date_to: '2027-03-04',
    })
  })

  it('says what window it is using', () => {
    expect(whenText({ day: 'any', hours: '72' })).toBe('next 72h')
    expect(whenText({ day: 'any', date: t, date_to: w })).toBe('this week')
    expect(whenText({ day: 'tomorrow' })).toBe('tomorrow')
  })
})

describe('league and sport lists', () => {
  it('never holds the same entry twice, whatever the spacing or case', () => {
    expect(tokens('epl, EPL , laliga,,laliga')).toEqual(['epl', 'laliga'])
    expect(join(['epl', 'epl', 'ucl'])).toBe('epl, ucl')
  })

  it('round-trips a toggle', () => {
    const add = (cur: string, t: string) => {
      const list = tokens(cur)
      return join(list.includes(t) ? list.filter((x) => x !== t) : [...list, t])
    }
    expect(add('epl', 'ucl')).toBe('epl, ucl')
    expect(add('epl, ucl', 'epl')).toBe('ucl')
    // Two clicks in a row, each from the value the first one produced: no duplicate.
    expect(add(add('epl', 'ucl'), 'ucl')).toBe('epl')
  })
})

describe('shape with a risk level', () => {
  it('uses the level\'s odds band when the fields are blank', () => {
    const extraSafe = { min_odds: 1.05, max_odds: 1.4 }
    const s = shape({ parlay: '1.5', tolerance: '0.10' }, extraSafe)!
    expect(s.legs).toEqual(autoLegs(1.05, 1.4, 1.5, 0.1))
    expect(s.each[1]).toBeLessThan(1.6)
  })

  it('lets a typed value win over the level', () => {
    const s = shape({ parlay: '3', tolerance: '0.10', max_odds: '1.50' }, { min_odds: 1.2, max_odds: 5 })!
    expect(s.legs).toEqual(autoLegs(1.2, 1.5, 3, 0.1))
  })
})
