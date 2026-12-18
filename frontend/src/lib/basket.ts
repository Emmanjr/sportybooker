// "Add to accumulator": picks the user collects from Predictions or a match page, kept in localStorage and
// shown on the Accumulators page as "Your picks". One pick per match (a new pick replaces the old one).
import { useSyncExternalStore } from 'react'
import type { Pick } from './types'

const KEY = 'booker.basket'
const listeners = new Set<() => void>()
let cache: Pick[] | null = null

function read(): Pick[] {
  if (cache) return cache
  try { cache = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Pick[] } catch { cache = [] }
  return cache
}

function write(next: Pick[]) {
  cache = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode: keep it in memory */ }
  listeners.forEach((l) => l())
}

export const basket = {
  get: read,
  has: (p: Pick) => read().some((x) => x.eventId === p.eventId && x.outcomeId === p.outcomeId && x.marketId === p.marketId && (x.specifier ?? '') === (p.specifier ?? '')),
  add(p: Pick) { write([...read().filter((x) => x.eventId !== p.eventId), p]) },
  remove(eventId: string) { write(read().filter((x) => x.eventId !== eventId)) },
  clear() { write([]) },
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } },
}

export function useBasket(): Pick[] {
  return useSyncExternalStore(basket.subscribe, read, read)
}
