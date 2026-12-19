import { describe, expect, it } from 'vitest'
import { X_LIMIT, ticketPost, xIntentUrl, xLength } from './social'
import type { Pick, Ticket } from './types'

const pick = (i: number, fixture = `Home Team ${i} vs Away Team ${i}`): Pick => ({
  eventId: `e${i}`, marketId: '1', outcomeId: '1', specifier: '', fixture, league: 'Premier League',
  startTime: '2026-12-19T15:00:00Z', market: 'Over/Under', pick: 'Under 4.5', odds: 1.26, bookProb: 0.78, modelProb: 0.9, edge: 0.05,
})
const ticket = (n: number, booked = true): Ticket => ({
  number: 2, legs: n, totalOdds: 3.12, modelWinProb: 0.4, bookWinProb: 0.33, avgEdge: 0.05, expectedReturn: 0.2,
  selections: Array.from({ length: n }, (_, i) => pick(i + 1)),
  booking: booked ? { shareCode: 'ABC123', shareUrl: 'https://www.sportybet.com/ng/?shareCode=ABC123' } as Ticket['booking'] : null,
})

describe('xLength', () => {
  it('counts links as 23 and emoji as 2', () => {
    expect(xLength('hello')).toBe(5)
    expect(xLength('https://www.sportybet.com/ng/?shareCode=ABC123&a=very-long-query')).toBe(23)
    expect(xLength('⚽')).toBe(2)
  })
})

describe('ticketPost', () => {
  it('includes odds, picks, booking code and link', () => {
    const t = ticketPost(ticket(3))
    expect(t).toContain('🎟️ 3.12 odds · 3 picks')
    expect(t).toContain('⚽ Home Team 1 v Away Team 1: Under 4.5 @ 1.26')
    expect(t).toContain('Booking code: ABC123')
    expect(t).toContain('https://www.sportybet.com/ng/?shareCode=ABC123')
    expect(t).toContain('Gamble responsibly')
    expect(xLength(t)).toBeLessThanOrEqual(X_LIMIT)
  })

  it('folds legs that do not fit into "+N more" but keeps the code', () => {
    const t = ticketPost(ticket(12))
    expect(xLength(t)).toBeLessThanOrEqual(X_LIMIT)
    expect(t).toMatch(/\+\d+ more/)
    expect(t).toContain('Booking code: ABC123')
  })

  it('leaves out the code line when the ticket is not booked', () => {
    expect(ticketPost(ticket(2, false))).not.toContain('Booking code')
  })

  it('builds the X compose link', () => {
    expect(xIntentUrl('a b&c')).toBe('https://x.com/intent/post?text=a%20b%26c')
  })
})
