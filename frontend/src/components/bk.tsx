// Small building blocks from the booker design system (docs/design).
import { useEffect, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { displayTimeZone } from '../lib/format'
import { EASE_OUT, EmptySceneSVG, SlideSeg, useBookerReducedMotion } from './motion'

export const ICONS = {
  predictions: 'M3 12h4l3-8 4 16 3-8h4',
  accumulators: 'M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z',
  live: 'M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8',
  record: 'M4 4v16h16M8 15l4-5 3 3 5-7',
  check: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2z',
  rollover: 'M4 19h4v-4h4v-4h4V7h4',
  leagues: 'M3 5h18v14H3zM3 10h18M9 5v14',
  lab: 'M9 3h6M10 3v6l-5 10a1 1 0 0 0 .9 1.5h12.2A1 1 0 0 0 19 19l-5-10V3',
  chevron: 'm6 9 6 6 6-6',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  share: 'M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v14',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  plus: 'M12 5v14M5 12h14',
  check2: 'M5 12l5 5 9-10',
  x: 'M6 6l12 12M18 6 6 18',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  mybets: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  teams: 'M3 5h18v14H3zM3 10h18M9 5v14',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM4 12h2M18 12h2M12 4v2M12 18v2M6.3 6.3l1.4 1.4M16.3 16.3l1.4 1.4M6.3 17.7l1.4-1.4M16.3 7.7l1.4-1.4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
  ticket: 'M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z',
  trendDown: 'M3 7l6 6 4-4 8 8M21 11v6h-6',
  trendUp: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  target: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 6a4 4 0 1 0 4 4 4 4 0 0 0-4-4zm0 3a1 1 0 1 0 1 1 1 1 0 0 0-1-1z',
  zap: 'M13 2L4 14h7l-1 8 10-12h-7l1-8z',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  trophy: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3',
  arrowLeft: 'M19 12H5M11 18l-6-6 6-6',
} as const

export function Icon({ d, size = 18, className, style }: { d: string; size?: number; className?: string; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} style={style}>
      <path d={d} />
    </svg>
  )
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      <rect width="28" height="28" rx="8" style={{ fill: 'var(--ink)' }} />
      <path d="M9 6v16" style={{ stroke: 'var(--oninv)' }} strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="15" cy="16" r="6" fill="none" style={{ stroke: 'var(--oninv)' }} strokeWidth="2.6" />
      <circle cx="21.4" cy="8.6" r="2.3" style={{ fill: 'var(--br)' }} />
    </svg>
  )
}

/** Last results as coloured squares (W green, D grey, L red), most recent first. */
export function FormSquares({ form, n = 5 }: { form?: string | null; n?: number }) {
  const s = (form ?? '').toUpperCase().replace(/[^WDL]/g, '').slice(0, n)
  if (!s) return <span className="t3" style={{ fontSize: 12 }}>no form</span>
  return (
    <span className="fsq" aria-label={`Form: ${s.split('').join(' ')}`}>
      {s.split('').map((c, i) => <i key={i} className={c.toLowerCase()}>{c}</i>)}
    </span>
  )
}

export const CONF_LABELS = ['', 'Very low', 'Low', 'Medium', 'High', 'Very high']

export function ConfBars({ level }: { level: number }) {
  return (
    <span className="conf" aria-label={`Confidence ${CONF_LABELS[level] ?? ''}`}>
      {[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= level ? 'f' : ''} style={{ height: 4 + i * 2 }} />)}
    </span>
  )
}

const p0 = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 100)}%`)

/** Model then bookmaker, as two bars (the design's core comparison), growing smoothly into place. */
/** The chance a pick wins. booker's blended number leads (it's the one edge, fair price and tickets use);
 *  the raw model and the bookmaker's de-vigged price sit underneath, labelled, so the gap is visible. */
export function ModelBook({ model, book, blended }: { model: number | null; book: number | null; blended?: number | null }) {
  const reduced = useBookerReducedMotion()
  const bar = (cls: string, v: number | null, delay: number) => (
    <div className="trk">
      <motion.span
        className={cls}
        style={{ width: `${(v ?? 0) * 100}%`, transformOrigin: 'left' }}
        initial={reduced ? false : { scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ duration: 0.45, delay, ease: EASE_OUT }}
      />
    </div>
  )
  return (
    <div className={`pbars${blended != null ? ' has-lead' : ''}`}>
      {blended != null && (
        <div className="r lead" title="booker’s win chance: the model blended with the bookmaker’s price">
          <span className="lab">Win chance</span>{bar('fw', blended, 0)}<b className="tnum">{p0(blended)}</b>
        </div>
      )}
      <div className="r" title="The stats model on its own">
        <span className="lab">Model</span>{bar('fm', model, 0.04)}<span className="tnum t2">{p0(model)}</span>
      </div>
      <div className="r" title="The bookmaker’s price, with its margin taken out">
        <span className="lab">Bookmaker</span>{bar('fb', book, 0.08)}<span className="tnum t2">{p0(book)}</span>
      </div>
    </div>
  )
}

export function Legend({ short }: { short?: boolean }) {
  return (
    <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><span className="legend-sq fw" />{short ? 'Win' : 'Win chance'}</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><span className="legend-sq fm" />Model</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><span className="legend-sq fb" />{short ? 'Book' : 'Bookmaker'}</span>
    </span>
  )
}

export function StatCard({ k, v, s, help, tone, icon, spark }: {
  k: ReactNode; v: ReactNode; s?: ReactNode; help?: ReactNode; tone?: string; icon?: string; spark?: ReactNode
}) {
  return (
    <div className={`card statc${tone ? ` tone-${tone}` : ''}`}>
      <div className="statc-top">
        <span className="eyebrow">{k}{help && <Q>{help}</Q>}</span>
        {icon && <span className={`stat-ic${tone ? ` ${tone}` : ''}`} aria-hidden="true"><Icon d={icon} size={15} /></span>}
      </div>
      <div className="statc-mid">
        <span className={`big-num tnum ${tone ?? ''}`}>{v}</span>
        {spark}
      </div>
      {s && <span className="s">{s}</span>}
    </div>
  )
}

/** The design's "?" button: a small popover with a plain explanation. */
export function Q({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" className="q" aria-label="What does this mean?" aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o) }} onBlur={() => setOpen(false)}>?</button>
      {open && (
        <span role="tooltip" className="card pop" style={{
          position: 'absolute', top: 24, left: -8, zIndex: 20, width: 260, padding: '10px 12px', boxShadow: 'var(--sh-lg)',
          font: '400 12.5px/1.5 var(--f-ui)', color: 'var(--tx2)', textTransform: 'none', letterSpacing: 0, whiteSpace: 'normal',
        }}>{children}</span>
      )}
    </span>
  )
}

export const Seg = SlideSeg

export function PageHead({ eyebrow, title, sub, children, crumb }: {
  eyebrow?: ReactNode; title: ReactNode; sub?: ReactNode; children?: ReactNode; crumb?: ReactNode
}) {
  return (
    <header className="ph">
      <div className="ttl">
        {crumb && <nav className="crumb" aria-label="Breadcrumb">{crumb}</nav>}
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {sub && <p className="t2" style={{ fontSize: 14 }}>{sub}</p>}
      </div>
      {children && <div className="acts">{children}</div>}
    </header>
  )
}

export function EmptyState({ title, children, icon = ICONS.predictions, scene }: {
  title: string; children?: ReactNode; icon?: string; scene?: 'radar' | 'stadium' | 'ticket' | 'breathe'
}) {
  return (
    <div className="empty-state">
      {scene ? (
        <EmptySceneSVG kind={scene} />
      ) : (
        <span style={{ width: 48, height: 48, borderRadius: 14, background: 'var(--sf2)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'var(--tx3)' }}>
          <Icon d={icon} size={22} />
        </span>
      )}
      <h3>{title}</h3>
      {children}
    </div>
  )
}

export const signedPct = (x: number | null | undefined, d = 0) =>
  x == null ? '–' : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(d)}%`
export const pct0 = p0
export const units = (x: number | null | undefined, d = 1) => (x == null ? '–' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}`)

export function ago(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return 'never'
  const m = Math.round((now - ms) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'} ago`
}

export function until(ms: number | null | undefined, now = Date.now()): string | null {
  if (!ms) return null
  const m = Math.round((ms - now) / 60000)
  if (m <= 0) return 'now'
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}

export const kickoff = (iso: string | number | null | undefined) => {
  if (!iso) return { time: '–', day: '' }
  const d = new Date(iso)
  const today = new Date()
  const tmr = new Date(); tmr.setDate(today.getDate() + 1)
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  const timeZone = displayTimeZone()
  return {
    time: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone }),
    day: same(d, today) ? 'Today' : same(d, tmr) ? 'Tomorrow' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', timeZone }),
  }
}

export const initials = (name: string) =>
  name.split(/\s+/).filter((w) => !/^(FC|SC|CF|AC|AS|SV|CD|UD|AFC|1\.)$/i.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || name.slice(0, 2).toUpperCase()

export const splitFixture = (f: string): [string, string] => {
  const i = f.indexOf(' vs ')
  return i < 0 ? [f, ''] : [f.slice(0, i), f.slice(i + 4)]
}
