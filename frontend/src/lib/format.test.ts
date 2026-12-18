import { afterEach, describe, expect, it } from 'vitest'
import { fmtOdds, setDisplayPrefs } from './format'

describe('fmtOdds', () => {
  afterEach(() => setDisplayPrefs('decimal', ''))
  it('decimal by default', () => {
    expect(fmtOdds(2.05)).toBe('2.05')
    expect(fmtOdds(null)).toBe('–')
  })
  it('fractional', () => {
    setDisplayPrefs('fractional', '')
    expect(fmtOdds(2.05)).toBe('21/20')
    expect(fmtOdds(1.5)).toBe('1/2')
    expect(fmtOdds(3)).toBe('2/1')
  })
  it('american', () => {
    setDisplayPrefs('american', '')
    expect(fmtOdds(2.05)).toBe('+105')
    expect(fmtOdds(1.5)).toBe('-200')
  })
})
