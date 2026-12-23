import { describe, expect, it } from 'vitest'
import { dayKey, kickTime, matchHref, priceHref, splitTeams } from './feed'

describe('splitTeams', () => {
  it('splits on the separators the API uses', () => {
    expect(splitTeams('OFI Crete vs Asteras Tripolis')).toEqual(['OFI Crete', 'Asteras Tripolis'])
    expect(splitTeams('Fulham v Brighton')).toEqual(['Fulham', 'Brighton'])
  })
  it('keeps a v inside a club name', () => {
    expect(splitTeams('Vitoria SC vs Vizela')).toEqual(['Vitoria SC', 'Vizela'])
  })
  it('gives an empty away side rather than guessing', () => {
    expect(splitTeams('Some Cup Final')).toEqual(['Some Cup Final', ''])
  })
})

describe('dayKey', () => {
  it('uses the local calendar day, as the fixtures endpoint does', () => {
    const d = new Date(2026, 11, 23, 23, 30)
    expect(dayKey(d.getTime())).toBe('2026-12-23')
  })
  it('pads single-digit months and days', () => {
    expect(dayKey(new Date(2026, 0, 5, 12).getTime())).toBe('2026-01-05')
  })
})

describe('addresses', () => {
  it('escapes ids that carry colons', () => {
    expect(matchHref('sr:match:123')).toBe('/match/sr%3Amatch%3A123')
    expect(priceHref({ eventId: 'sr:match:1', marketId: '18', outcomeId: '12', specifier: 'total=2.5' }))
      .toBe('/price/sr%3Amatch%3A1/18/12/total%3D2.5')
  })
  it('stands in a dash for a missing specifier, so the address still parses', () => {
    expect(priceHref({ eventId: 'e', marketId: '1', outcomeId: '1', specifier: '' })).toBe('/price/e/1/1/-')
  })
})

describe('kickTime', () => {
  it('shows hours and minutes only', () => {
    expect(kickTime(new Date(2026, 11, 23, 16, 5).getTime())).toMatch(/^(16:05|04:05 PM)$/)
  })
})
