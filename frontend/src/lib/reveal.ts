import { useEffect, useRef } from 'react'

/** Scroll the element into view when `key` changes, but only if it is off-screen (e.g. after pressing a
 * button at the bottom of a long form, or on a phone where results sit below the form). */
export function useReveal<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    const el = ref.current
    if (!el || el.offsetParent === null) return
    const r = el.getBoundingClientRect()
    if (r.top < 64 || r.top > window.innerHeight - 120) {
      window.scrollTo({ top: window.scrollY + r.top - 80, behavior: 'smooth' })
    }
  }, [key])
  return ref
}
