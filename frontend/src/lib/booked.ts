// The booking code the server last returned, held in memory so closing the slip drawer or moving to
// another page does not throw away a code you have not used yet. It clears on reload and on sign-out,
// because a code belongs to whoever made it.
import { useSyncExternalStore } from 'react'
import type { Booking, Pick } from './types'

export interface Booked {
  booking: Booking
  legs: Pick[]
  stake: number
  totalOdds: number
  win: number | null
  book: number | null
  createdMs: number
  mode: 'acca' | 'singles'
}

let cache: Booked | null = null
const listeners = new Set<() => void>()

export const bookedStore = {
  get: () => cache,
  set(next: Booked | null) {
    cache = next
    listeners.forEach((fn) => fn())
  },
  sub(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn) },
}

export const useBooked = () => useSyncExternalStore(bookedStore.sub, bookedStore.get, () => null)

if (typeof window !== 'undefined') window.addEventListener('booker:signed-out', () => bookedStore.set(null))
