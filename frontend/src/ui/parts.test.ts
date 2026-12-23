import { describe, expect, it } from 'vitest'
import { SECTIONS, sectionFor } from './Shell'

describe('the four sections', () => {
  it('owns every address the app serves, so nothing is orphaned by the new menu', () => {
    // Every first path segment the router knows about, from App.tsx.
    const addresses = [
      'predictions', 'match', 'price', 'fixtures', 'leagues', 'team',
      'accumulators', 'rollover', 'check',
      'mybets', 'live',
      'record', 'lab', 'how',
    ]
    for (const a of addresses) {
      expect(sectionFor(`/${a}`), `${a} has no section`).toBeDefined()
    }
  })

  it('keeps the features the design never drew reachable', () => {
    const links = SECTIONS.flatMap((s) => s.sub.map((x) => x.to))
    for (const must of ['/fixtures', '/leagues/tables', '/rollover', '/check', '/record/closing', '/lab']) {
      expect(links, `${must} is not in any menu`).toContain(must)
    }
  })

  it('puts a path under the section that owns it', () => {
    expect(sectionFor('/predictions')?.id).toBe('matches')
    expect(sectionFor('/fixtures')?.id).toBe('matches')
    expect(sectionFor('/accumulators/custom')?.id).toBe('accumulators')
    expect(sectionFor('/record/closing')?.id).toBe('results')
    expect(sectionFor('/live')?.id).toBe('mybets')
  })

  it('leaves account pages out of the four, as the design puts them in the account menu', () => {
    for (const a of ['/settings', '/safe', '/alerts', '/ops', '/auth/signin']) {
      expect(sectionFor(a)).toBeUndefined()
    }
  })
})
