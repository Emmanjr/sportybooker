import { describe, expect, it } from 'vitest'
import { humanizeScan } from './JobLoader'

describe('humanizeScan', () => {
  it('turns the server scan line into readable settings', () => {
    const out = humanizeScan('Scanning football (sr:sport:1) on sportybet.com/ng | markets 1,18,10,11 | odds 1.20-2.00 | target 3.00 +/-10% | leagues:  tier=top | exclude: default | book prob >= 50% | min edge +2% | min model prob 55%')
    expect(out).toEqual([
      'Football on sportybet.com/ng',
      'Markets: 1X2, Over/Under, Double chance, Draw no bet',
      'Pick odds 1.20-2.00',
      'Target 3.00x (±10%)',
      'Leagues: top tier',
      'Excluding: reserve, youth, women’s and amateur (default)',
      'Bookmaker chance at least 50%',
      'Minimum edge +2%',
      'Model chance at least 55%',
    ])
    expect(out.join(' ')).not.toContain('sr:sport')
    expect(humanizeScan('leagues: epl tier=big5')).toEqual(['Leagues: epl, big5 tier'])
    expect(humanizeScan('leagues: epl,laliga')).toEqual(['Leagues: epl,laliga'])
  })
})
