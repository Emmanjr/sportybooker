// Motion and feedback pieces: count-up numbers, a win-chance gauge, confetti, hover help.
// Everything respects prefers-reduced-motion (numbers jump straight to their value, confetti is skipped).
import { useEffect, useRef, useState, type ReactNode } from 'react'

const reduced = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.hasAttribute('data-reduce-motion'))

/** Animates from the previous value to `value` with an ease-out curve. */
export function useCountUp(value: number | null | undefined, ms = 700): number | null {
  const [shown, setShown] = useState<number | null>(value ?? null)
  const from = useRef<number>(value ?? 0)
  useEffect(() => {
    if (value == null) { setShown(null); return }
    if (reduced()) { setShown(value); from.current = value; return }
    const start = performance.now(), a = from.current, b = value
    let raf = 0
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms), e = 1 - Math.pow(1 - k, 3)
      setShown(a + (b - a) * e)
      if (k < 1) raf = requestAnimationFrame(step)
      else from.current = b
    }
    raf = requestAnimationFrame(step)
    return () => { cancelAnimationFrame(raf); from.current = b }
  }, [value, ms])
  return shown
}

/** A number that counts up; `format` turns the in-between value into text. */
export function CountUp({ value, format }: { value: number | null | undefined; format: (n: number) => string }) {
  const n = useCountUp(value)
  return <span className="countup">{n == null ? '–' : format(n)}</span>
}

/** Ring gauge for a probability, with the bookmaker's view as a faint second ring. */
export function Gauge({ value, compare, size = 64 }: { value: number | null; compare?: number | null; size?: number }) {
  const v = useCountUp(value ?? 0, 900) ?? 0
  const r = size / 2 - 6, c = 2 * Math.PI * r
  return (
    <svg className="gauge" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} className="gauge-track" />
      {compare != null && <circle cx={size / 2} cy={size / 2} r={r} className="gauge-book" strokeDasharray={`${compare * c} ${c}`} />}
      <circle cx={size / 2} cy={size / 2} r={r} className="gauge-fill" strokeDasharray={`${v * c} ${c}`} />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="gauge-text">{Math.round(v * 100)}%</text>
    </svg>
  )
}

/** "?" with a hover / focus explanation. Positioned against the window, so scrolling tables can't clip it. */
export function Help({ children }: { children: ReactNode }) {
  const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null)
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    const below = r.top < 140
    setPos({ x: Math.min(Math.max(r.left + r.width / 2, 150), window.innerWidth - 150), y: below ? r.bottom + 8 : r.top - 8, below })
  }
  return (
    <span className="help" tabIndex={0} role="note" aria-label="Help"
      onMouseEnter={(e) => show(e.currentTarget)} onMouseLeave={() => setPos(null)}
      onFocus={(e) => show(e.currentTarget)} onBlur={() => setPos(null)}>
      ?
      {pos && <span className={`help-pop${pos.below ? ' below' : ''}`} style={{ left: pos.x, top: pos.y }}>{children}</span>}
    </span>
  )
}

// ---------------------------------------------------------------- confetti
const COLORS = ['#34c27f', '#0f7b4f', '#f0b45a', '#79a8f2', '#ff7b72', '#d8b4fe']

/** Burst of confetti from a point (defaults to the screen centre). Fire-and-forget, DOM only. */
export function celebrate(x = window.innerWidth / 2, y = window.innerHeight / 3) {
  if (reduced()) return
  const box = document.createElement('div')
  box.className = 'confetti'
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i')
    const angle = Math.random() * Math.PI * 2, dist = 120 + Math.random() * 220
    p.style.left = `${x}px`
    p.style.top = `${y}px`
    p.style.background = COLORS[i % COLORS.length]
    p.style.setProperty('--dx', `${Math.cos(angle) * dist}px`)
    p.style.setProperty('--dy', `${Math.sin(angle) * dist - 120}px`)
    p.style.setProperty('--r', `${Math.random() * 720 - 360}deg`)
    p.style.animationDelay = `${Math.random() * 80}ms`
    box.appendChild(p)
  }
  document.body.appendChild(box)
  setTimeout(() => box.remove(), 1600)
}

/** Briefly highlights its children whenever `watch` changes (e.g. a live score). */
export function Flash({ watch, children }: { watch: unknown; children: ReactNode }) {
  const [k, setK] = useState(0)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    setK((n) => n + 1)
  }, [watch])
  return <span key={k} className={k ? 'flash' : undefined}>{children}</span>
}

/** Shimmering placeholder rows shown under the progress panel while a job runs. */
export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="panel skeleton" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sk-row" style={{ animationDelay: `${i * 90}ms` }}>
          <i style={{ width: '22%' }} /><i style={{ width: '34%' }} /><i style={{ width: '14%' }} /><i style={{ width: '10%' }} />
        </div>
      ))}
    </div>
  )
}
