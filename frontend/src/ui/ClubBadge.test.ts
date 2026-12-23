import { describe, expect, it } from 'vitest'
import { crestUrl } from './ClubBadge'
import { SHAPES, clipPath, clubInitial, shapeFor } from './shapes'

describe('crestUrl', () => {
  it('keys on the competitor id the API already returns', () => {
    expect(crestUrl('sr:competitor:40')).toBe('https://img.sportradar.com/ls/crest/medium/40.png')
    expect(crestUrl('40', 'big')).toBe('https://img.sportradar.com/ls/crest/big/40.png')
  })

  it('has no url when there is no usable id, so the shape badge shows instead', () => {
    for (const id of [null, undefined, '', 'sr:competitor:', 'not-an-id']) {
      expect(crestUrl(id)).toBeNull()
    }
  })
})

describe('shapes', () => {
  it('matches the polygon in booker.css', () => {
    // First five points of .s-cookie, straight from the design's stylesheet.
    expect(clipPath('cookie')).toContain('polygon(50.0% 0.0%,53.2% 0.6%,56.3% 2.2%,59.1% 4.3%,61.7% 6.4%')
  })

  it('draws every named shape with the design\'s 96 points', () => {
    for (const name of Object.keys(SHAPES) as (keyof typeof SHAPES)[]) {
      expect(clipPath(name).split(',')).toHaveLength(96)
    }
  })

  it('gives one club the same shape every time', () => {
    expect(shapeFor('Aston Villa')).toBe(shapeFor('Aston Villa'))
  })

  it('takes the letter people would expect', () => {
    expect(clubInitial('Aston Villa')).toBe('A')
    expect(clubInitial('FC Porto')).toBe('P')
    expect(clubInitial('')).toBe('?')
  })
})
