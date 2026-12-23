// The pieces HeroUI has no version of. Each is small, does one thing, and animates only transform,
// opacity or clip-path so a mid-range phone keeps scrolling smoothly.
import { useEffect, useRef, useState } from 'react'
import { SHAPE_ORDER, clipPath, morphEase, morphPath, type ShapeName } from './shapes'

const still = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.reduceMotion === 'true')

/** A small coloured badge in one of booker's shapes. */
export function ShapeBadge({ shape = 'clover', size = 28, background = 'var(--color-lime)', color = 'var(--color-deep)', children }: {
  shape?: ShapeName; size?: number; background?: string; color?: string; children?: React.ReactNode
}) {
  return (
    <span
      className="inline-grid place-items-center font-extrabold leading-none bk-pop"
      style={{ width: size, height: size, background, color, clipPath: clipPath(shape), fontSize: Math.round(size * 0.42) }}
    >
      {children}
    </span>
  )
}

/** The loading shape: one shape flowing into the next. Stops on the finished state when movement is off. */
export function LoadingShape({ size = 72, label = 'Loading', fill = 'var(--color-green)' }: {
  size?: number; label?: string; fill?: string
}) {
  const ref = useRef<SVGPathElement>(null)
  useEffect(() => {
    if (still()) return
    let raf = 0
    const tick = (now: number) => {
      const step = Math.floor(now / 720)
      const e = morphEase((now % 720) / 720)
      const from = SHAPE_ORDER[step % SHAPE_ORDER.length]
      const to = SHAPE_ORDER[(step + 1) % SHAPE_ORDER.length]
      ref.current?.setAttribute('d', morphPath(from, to, e))
      ref.current?.setAttribute('transform', `rotate(${(((step + e) * 60) % 360).toFixed(1)} 50 50)`)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={label}>
      <path ref={ref} d={morphPath('cookie', 'clover', 0)} fill={fill} />
    </svg>
  )
}

/** Progress as a moving wave rather than a flat bar. */
export function WavyProgress({ value, label, tone = 'var(--color-green)' }: {
  value: number; label?: string; tone?: string
}) {
  const pct = Math.max(0, Math.min(1, value)) * 100
  return (
    <div
      className="relative h-3 w-full overflow-hidden rounded-pill bg-panel-quieter"
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div className="absolute inset-y-0 left-0 overflow-hidden rounded-pill" style={{ width: `${pct}%`, background: tone }}>
        <svg className="absolute inset-y-0 left-0 h-full w-[200%] opacity-35 motion-safe:animate-[bk-wave_1.6s_linear_infinite]" viewBox="0 0 120 12" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 6 Q 7.5 0 15 6 T 30 6 T 45 6 T 60 6 T 75 6 T 90 6 T 105 6 T 120 6 V12 H0 Z" fill="#fff" />
        </svg>
      </div>
    </div>
  )
}

/** The betslip ticket, with the two notches punched out of its sides. */
export function TicketCard({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={`relative bg-panel ${className}`}
      style={{
        borderRadius: 'var(--radius-panel)',
        // Notches are part of the shape, not decoration on top of it, so content never overlaps them.
        maskImage:
          'radial-gradient(circle 13px at 0 62%, transparent 99%, #000 100%), radial-gradient(circle 13px at 100% 62%, transparent 99%, #000 100%)',
        maskComposite: 'intersect',
        WebkitMaskComposite: 'source-in',
      }}
    >
      {children}
    </div>
  )
}

/** The pill that sits above everything once the slip has picks. */
export function SlipBar({ count, odds, onOpen }: { count: number; odds: number; onOpen: () => void }) {
  if (!count) return null
  return (
    <button
      type="button"
      onClick={onOpen}
      data-bk
      className="fixed bottom-24 left-1/2 z-20 flex h-[76px] -translate-x-1/2 items-center gap-3.5 rounded-pill bg-lime pl-5 pr-4 font-bold text-deep shadow-[0_10px_34px_rgba(6,28,17,.34)] transition-transform active:scale-95 md:bottom-6 bk-pop"
    >
      <span className="grid h-11 w-11 place-items-center rounded-pill bg-deep text-lg text-lime">{count}</span>
      <span className="text-left leading-tight">
        <span className="block text-sm font-semibold opacity-80">{count === 1 ? 'pick' : 'picks'} in your slip</span>
        <span className="block text-xl font-black">{odds.toFixed(2)}×</span>
      </span>
      <span className="ml-2 grid h-11 place-items-center rounded-pill bg-deep px-5 text-white">Open</span>
    </button>
  )
}

/** The day strip. The chosen day grows and the rest shrink, as the design does it. */
export function DayPicker({ days, value, onChange }: {
  days: { value: string; name: string; sub?: string }[]
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div className="flex gap-1" role="tablist" aria-label="Day">
      {days.map((d) => {
        const on = d.value === value
        return (
          <button
            key={d.value}
            role="tab"
            aria-selected={on}
            onClick={() => onChange(d.value)}
            className={`h-[66px] flex-1 border-0 text-sm font-semibold transition-[flex-grow,border-radius,background-color] duration-500 active:scale-95 ${
              on ? 'grow-[1.6] rounded-[33px] bg-lime text-deep' : 'rounded-[18px] bg-deep-light text-white'
            }`}
            style={{ transitionTimingFunction: 'var(--ease-spring)' }}
          >
            <b className="block text-xl font-extrabold">{d.name}</b>
            {d.sub && <span className="block text-xs font-semibold opacity-80">{d.sub}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Results as a grid of won and lost squares, newest last. */
export function ResultsGrid({ results, label = 'Recent results' }: {
  results: ('won' | 'lost' | 'void' | 'pending')[]
  label?: string
}) {
  const tone = { won: 'bg-green', lost: 'bg-[var(--color-delete)]', void: 'bg-panel-quieter', pending: 'bg-line-strong' }
  return (
    <div className="flex flex-wrap gap-1" role="img" aria-label={`${label}: ${results.join(', ') || 'nothing yet'}`}>
      {results.map((r, i) => (
        <span key={i} className={`h-4 w-4 rounded-[5px] ${tone[r]}`} />
      ))}
    </div>
  )
}

/** Grey blocks shaped like the thing that is coming. */
export function Blocks({ rows = 3, height = 76 }: { rows?: number; height?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="rounded-panel bg-panel-quieter motion-safe:animate-pulse" style={{ height }} />
      ))}
    </div>
  )
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(still)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(still())
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return reduced
}

/* ------------------------------------------------------------------ the design's common furniture */

type Variant = 'primary' | 'secondary' | 'ghost' | 'lime' | 'danger'
type Size = 'sm' | 'md' | 'lg'

const SIZE: Record<Size, string> = {
  sm: 'h-10 px-3.5 text-sm gap-1.5',
  md: 'h-[46px] px-5 gap-2',
  lg: 'h-[58px] px-7 text-lg gap-2.5',
}
const VARIANT: Record<Variant, string> = {
  primary: 'bg-deep text-white',
  secondary: 'bg-panel-quieter text-ink',
  ghost: 'bg-transparent text-ink-soft',
  lime: 'bg-lime text-deep',
  danger: 'bg-delete text-white',
}

/** One button spec, so the design's buttons are not re-typed on every screen. */
export function btn(variant: Variant = 'secondary', size: Size = 'md', extra = ''): string {
  return `inline-flex flex-none items-center justify-center rounded-pill font-bold no-underline
    transition-transform duration-300 active:scale-95 disabled:opacity-45 disabled:active:scale-100
    ${SIZE[size]} ${VARIANT[variant]} ${extra}`.replace(/\s+/g, ' ')
}

export function Chip({ tone = 'quiet', className = '', title, children }: {
  tone?: 'quiet' | 'lime' | 'amber' | 'coral' | 'green'; className?: string; title?: string; children: React.ReactNode
}) {
  const tones = {
    quiet: 'bg-panel-quieter text-ink', lime: 'bg-lime text-deep', amber: 'bg-amber text-amber-ink',
    coral: 'bg-coral text-coral-ink', green: 'bg-green text-white',
  }
  return (
    <span title={title} className={`self-center rounded-[14px] px-2.5 py-0.5 text-sm font-bold ${tones[tone]} ${className}`}>
      {children}
    </span>
  )
}

/** A white panel with the design's shadow. */
export function Card({ children, className = '', delay }: { children: React.ReactNode; className?: string; delay?: number }) {
  return (
    <section className={`rounded-panel bg-panel p-[22px] shadow-panel bk-rise ${className}`}
      style={delay ? { animationDelay: `${delay}s` } : undefined}>
      {children}
    </section>
  )
}

/** One of the coloured number tiles that head a page. */
export function StatTile({ value, label, sub, tone = 'panel', delay }: {
  value: React.ReactNode; label: React.ReactNode; sub?: React.ReactNode
  tone?: 'panel' | 'lime' | 'mint'; delay?: number
}) {
  const tones = { panel: 'bg-panel', lime: 'bg-lime', mint: 'bg-mint' }
  return (
    <div className={`rounded-panel px-5 py-[18px] text-ink bk-rise ${tones[tone]}`}
      style={delay ? { animationDelay: `${delay}s` } : undefined}>
      <div className="text-4xl font-black leading-10 tracking-[-0.04em] tabular-nums">{value}</div>
      <div className="mt-1 font-bold">{label}</div>
      {sub != null && <div className="text-[15px] font-medium">{sub}</div>}
    </div>
  )
}

/** label, bar, number. Used wherever two or three win chances are compared. */
export function ProbBar({ label, value, tone = 'var(--color-green)' }: {
  label: string; value: number | null | undefined; tone?: string
}) {
  const pct = value == null ? null : Math.max(0, Math.min(1, value))
  return (
    <div className="grid items-center gap-3 font-bold" style={{ gridTemplateColumns: '96px 1fr 46px' }}>
      <span>{label}</span>
      <span className="h-3 rounded-md bg-panel-quieter">
        {pct != null && (
          <span className="bk-growx block h-3 rounded-md" style={{ width: `${pct * 100}%`, background: tone }} />
        )}
      </span>
      <span className="text-right tabular-nums">{pct == null ? '–' : `${Math.round(pct * 100)}%`}</span>
    </div>
  )
}

/** The last five results as shaped squares: won, drawn, lost. */
export function FormDots({ form, size = 24 }: { form?: string | null; size?: number }) {
  if (!form) return null
  const letters = form.replace(/[^WDL]/gi, '').toUpperCase().slice(-5).split('')
  if (!letters.length) return null
  const look: Record<string, { shape: ShapeName; bg: string; fg: string }> = {
    W: { shape: 'cookie', bg: 'var(--color-green)', fg: '#FFFFFF' },
    D: { shape: 'penta', bg: '#C9D6CC', fg: 'var(--color-ink)' },
    L: { shape: 'clover', bg: '#F2A79D', fg: '#5A100C' },
  }
  return (
    <span className="flex flex-wrap gap-1" aria-label={`Last ${letters.length}: ${letters.join(' ')}`}>
      {letters.map((c, i) => {
        const l = look[c]
        return (
          <span key={i} aria-hidden="true" className="bk-pop grid place-items-center font-extrabold"
            style={{
              width: size, height: size, fontSize: Math.round(size * 0.46), clipPath: clipPath(l.shape),
              background: l.bg, color: l.fg, animationDelay: `${i * 0.05}s`,
            }}>
            {c}
          </span>
        )
      })}
    </span>
  )
}

/** A code, and one press to copy it. */
export function CopyButton({ text, label, className = '' }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button type="button" title="Copy to clipboard"
      className={className || 'h-10 rounded-pill bg-panel-quieter px-4 font-bold tracking-[0.1em]'}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
          window.setTimeout(() => setDone(false), 1600)
        } catch { /* the browser blocked the clipboard; the code is on screen anyway */ }
      }}>
      {done ? 'Copied' : (label ?? text)}
    </button>
  )
}
