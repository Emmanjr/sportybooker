import { describe, expect, it } from 'vitest'
import { fromPct, toPct } from '../lib/percent'

describe('percent fields', () => {
  it('shows stored fractions as whole percentages', () => {
    expect(toPct('0.56')).toBe('56')
    expect(toPct('0.07')).toBe('7')          // not 7.000000000000001
    expect(toPct('0.10')).toBe('10')
    expect(toPct('0.025')).toBe('2.5')
    expect(toPct('')).toBe('')
  })
  it('stores typed percentages as fractions for the server', () => {
    expect(fromPct('56')).toBe('0.56')
    expect(fromPct('2.5')).toBe('0.025')
    expect(fromPct('')).toBe('')
    expect(fromPct('abc')).toBe('')
  })
})
