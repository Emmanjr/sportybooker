// Editorial Live-Sports Desk motion primitives and theme-aware animated vector visuals.
// Every animation honours both OS prefers-reduced-motion and Settings -> Reduce motion (<html data-reduce-motion>).
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react'

const clubInitials = (name: string) =>
  name.split(/\s+/).filter((w) => !/^(FC|SC|CF|AC|AS|SV|CD|UD|AFC|1\.)$/i.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || name.slice(0, 2).toUpperCase()

export const SPRING_SNAPPY = { type: 'spring' as const, stiffness: 460, damping: 34, mass: 0.8 }
export const SPRING_SMOOTH = { type: 'spring' as const, stiffness: 320, damping: 30, mass: 0.9 }
export const EASE_OUT = [0.22, 1, 0.36, 1] as const

/** True when either the OS or booker's Settings -> Reduce motion is enabled. */
export function useBookerReducedMotion(): boolean {
  const os = useReducedMotion()
  const [attr, setAttr] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.hasAttribute('data-reduce-motion'),
  )
  useEffect(() => {
    if (typeof document === 'undefined') return
    const el = document.documentElement
    const sync = () => setAttr(el.hasAttribute('data-reduce-motion'))
    sync()
    const mo = new MutationObserver(sync)
    mo.observe(el, { attributes: true, attributeFilter: ['data-reduce-motion'] })
    return () => mo.disconnect()
  }, [])
  return !!os || attr
}

/** Wraps the app so MotionConfig honours both OS preference and booker's Settings toggle. */
export function BookerMotionProvider({ forceReduced, children }: { forceReduced?: boolean; children: ReactNode }) {
  return <MotionConfig reducedMotion={forceReduced ? 'always' : 'user'}>{children}</MotionConfig>
}

/** Smooth rolling number transition (odometer / KPI count-up) using tabular numerals. */
export function NumberRoll({ value, format, ms = 520, className }: {
  value: number | null | undefined
  format: (n: number) => string
  ms?: number
  className?: string
}) {
  const reduced = useBookerReducedMotion()
  const [shown, setShown] = useState<number | null>(value ?? null)
  const prev = useRef<number | null>(value ?? null)

  useEffect(() => {
    if (value == null || Number.isNaN(value)) {
      setShown(null)
      prev.current = null
      return
    }
    if (reduced || prev.current == null || Math.abs(value - prev.current) < 1e-6) {
      setShown(value)
      prev.current = value
      return
    }
    const start = performance.now()
    const from = prev.current
    const to = value
    let raf = 0
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms)
      const e = 1 - Math.pow(1 - k, 3)
      setShown(from + (to - from) * e)
      if (k < 1) raf = requestAnimationFrame(step)
      else prev.current = to
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      prev.current = to
    }
  }, [value, ms, reduced])

  return <span className={`tnum${className ? ` ${className}` : ''}`}>{shown == null ? '–' : format(shown)}</span>
}

/** Spring-animated segmented control with a shared layoutId pill indicator. */
export function SlideSeg<T extends string>({ value, options, onChange, label }: {
  value: T
  options: [T, ReactNode][]
  onChange: (v: T) => void
  label: string
}) {
  const gid = useId()
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => {
        const active = v === value
        return (
          <button key={v} type="button" className={active ? 'on' : ''} aria-pressed={active} onClick={() => onChange(v)}>
            {active && (
              <motion.span
                layoutId={`seg-pill-${gid}`}
                className="seg-pill"
                transition={SPRING_SNAPPY}
                aria-hidden="true"
              />
            )}
            <span className="seg-lbl">{l}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Smooth spring height + opacity disclosure for accordions ("Why this pick?"). */
export function SmoothCollapse({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useBookerReducedMotion()
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="collapse"
          initial={reduced ? { opacity: 1 } : { height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
          transition={reduced ? { duration: 0.01 } : { height: { duration: 0.26, ease: EASE_OUT }, opacity: { duration: 0.2 } }}
          style={{ overflow: 'hidden' }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Spring slide-in/out wrapper for legs entering or leaving the booking slip. */
export function SlipItem({ children, className }: { children: ReactNode; className?: string }) {
  const reduced = useBookerReducedMotion()
  return (
    <motion.div
      layout={!reduced}
      initial={reduced ? { opacity: 1 } : { opacity: 0, x: 18, scale: 0.98 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, x: -16, height: 0, paddingTop: 0, paddingBottom: 0, borderBottomWidth: 0 }}
      transition={reduced ? { duration: 0.01 } : { ...SPRING_SNAPPY, opacity: { duration: 0.18 } }}
      className={className}
      style={{ overflow: 'hidden' }}
    >
      {children}
    </motion.div>
  )
}

/** Score flip + subtle highlight flash when a live match score updates. */
export function ScoreFlip({ score, className, style }: { score: string; className?: string; style?: React.CSSProperties }) {
  const reduced = useBookerReducedMotion()
  const [changed, setChanged] = useState(false)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    setChanged(true)
    const id = window.setTimeout(() => setChanged(false), 1800)
    return () => window.clearTimeout(id)
  }, [score])
  return (
    <motion.span
      key={score}
      initial={reduced || !changed ? false : { y: -8, scale: 1.15, opacity: 0.4 }}
      animate={{ y: 0, scale: 1, opacity: 1 }}
      transition={SPRING_SNAPPY}
      className={`score-flip${changed ? ' changed' : ''}${className ? ` ${className}` : ''}`}
      style={style}
    >
      {score}
    </motion.span>
  )
}

/** Deterministic club-toned geometric shield crest (replaces plain grey letter circles). */
const SHIELD_HUES = [
  ['#0A7B44', '#E1F1E8'], // emerald
  ['#2A5BC9', '#E5ECFA'], // cobalt
  ['#B84A27', '#FBE9E2'], // terracotta
  ['#7B3FA0', '#F3E8FA'], // royal
  ['#0E7490', '#E0F2F7'], // teal
  ['#9A5B00', '#FBEFDA'], // amber
  ['#BE185D', '#FCE7F3'], // crimson
  ['#334155', '#E8EDF2'], // slate
] as const

function nameHash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

export function TeamShield({ name, size = 48 }: { name: string; size?: number }) {
  const [accent] = SHIELD_HUES[nameHash(name) % SHIELD_HUES.length]
  const code = clubInitials(name)
  return (
    <span className="team-shield" style={{ width: size, height: size, ['--shield' as string]: accent }} aria-hidden="true">
      <svg viewBox="0 0 48 48" width={size} height={size}>
        <path
          d="M24 4L40 9.5V22.5C40 32.8 33.2 40.4 24 44C14.8 40.4 8 32.8 8 22.5V9.5L24 4Z"
          className="shield-bg"
        />
        <path
          d="M24 4L40 9.5V22.5C40 32.8 33.2 40.4 24 44"
          className="shield-half"
        />
        <path
          d="M24 5.4L38.6 10.4V22.5C38.6 32 32.3 39.2 24 42.5C15.7 39.2 9.4 32 9.4 22.5V10.4L24 5.4Z"
          fill="none"
          className="shield-rim"
        />
      </svg>
      <span className="shield-txt" style={{ fontSize: Math.round(size * 0.31) }}>{code}</span>
    </span>
  )
}

/** Subtle top-down football pitch SVG backdrop for Match hero headers. */
export function MatchPitchBackdrop() {
  return (
    <svg className="pitch-bg" viewBox="0 0 640 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect x="20" y="12" width="600" height="156" rx="6" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <line x1="320" y1="12" x2="320" y2="168" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="320" cy="90" r="36" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="320" cy="90" r="3" fill="currentColor" />
      <rect x="20" y="46" width="64" height="88" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="20" y="66" width="24" height="48" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M84 68 A26 26 0 0 1 84 112" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="556" y="46" width="64" height="88" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="596" y="66" width="24" height="48" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M556 68 A26 26 0 0 0 556 112" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

/** Minimal tactical pitch radar sweep SVG for ScanPanel and scanning empty states. */
export function PitchRadarSVG({ active = true, size = 160 }: { active?: boolean; size?: number }) {
  const h = Math.round(size * 0.68)
  return (
    <svg className={`pitch-radar${active ? ' active' : ''}`} width={size} height={h} viewBox="0 0 220 150" aria-hidden="true">
      <defs>
        <linearGradient id="bk-sweep" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="var(--br)" stopOpacity="0" />
          <stop offset="100%" stopColor="var(--br)" stopOpacity="0.34" />
        </linearGradient>
        <radialGradient id="bk-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--br)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--br)" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* Tactical pitch frame */}
      <rect x="10" y="10" width="200" height="130" rx="10" fill="var(--sf2)" stroke="var(--bd2)" strokeWidth="1.2" />
      <line x1="110" y1="10" x2="110" y2="140" stroke="var(--bd)" strokeWidth="1" />
      <circle cx="110" cy="75" r="24" fill="none" stroke="var(--bd)" strokeWidth="1" />
      <rect x="10" y="44" width="26" height="62" fill="none" stroke="var(--bd)" strokeWidth="1" />
      <rect x="184" y="44" width="26" height="62" fill="none" stroke="var(--bd)" strokeWidth="1" />

      {/* Center ambient glow + expanding pulse rings */}
      <circle cx="110" cy="75" r="52" fill="url(#bk-glow)" />
      <circle cx="110" cy="75" r="18" fill="none" stroke="var(--br)" strokeWidth="1.2" className="radar-ring r1" />
      <circle cx="110" cy="75" r="18" fill="none" stroke="var(--br)" strokeWidth="1.2" className="radar-ring r2" />

      {/* Rotating radar sweep arm */}
      <g className="radar-arm" style={{ transformOrigin: '110px 75px' }}>
        <path d="M110 75 L164 47 A60 60 0 0 1 170 75 Z" fill="url(#bk-sweep)" />
        <line x1="110" y1="75" x2="170" y2="75" stroke="var(--br)" strokeWidth="1.6" strokeLinecap="round" />
      </g>

      {/* Fixture value blips */}
      <circle cx="62" cy="48" r="3.5" fill="var(--br)" className="radar-blip b1" />
      <circle cx="152" cy="52" r="3" fill="var(--br)" className="radar-blip b2" />
      <circle cx="144" cy="106" r="3.5" fill="var(--br)" className="radar-blip b3" />
      <circle cx="78" cy="102" r="2.8" fill="var(--tx3)" className="radar-blip b4" />
      <circle cx="110" cy="75" r="3.5" fill="var(--br)" />
    </svg>
  )
}

/** Calm looping theme-aware empty-state illustrations (replaces static generic icons / GIFs). */
export function EmptySceneSVG({ kind }: { kind: 'radar' | 'stadium' | 'ticket' | 'breathe' }) {
  if (kind === 'radar') return <PitchRadarSVG active size={140} />
  if (kind === 'stadium') {
    return (
      <svg className="empty-svg" width="128" height="84" viewBox="0 0 128 84" aria-hidden="true">
        <rect x="14" y="24" width="100" height="48" rx="10" fill="var(--sf2)" stroke="var(--bd2)" strokeWidth="1.3" />
        <line x1="64" y1="24" x2="64" y2="72" stroke="var(--bd)" strokeWidth="1.2" />
        <circle cx="64" cy="48" r="12" fill="none" stroke="var(--bd2)" strokeWidth="1.2" />
        {/* Match clock badge */}
        <rect x="44" y="10" width="40" height="18" rx="9" fill="var(--sf)" stroke="var(--bd2)" strokeWidth="1.2" />
        <circle cx="54" cy="19" r="3" fill="var(--br)" className="svg-pulse-dot" />
        <line x1="61" y1="19" x2="76" y2="19" stroke="var(--tx3)" strokeWidth="2" strokeLinecap="round" />
        {/* Gentle floodlight beams */}
        <path d="M22 24 L38 48" stroke="var(--br)" strokeOpacity="0.22" strokeWidth="8" strokeLinecap="round" className="svg-beam" />
        <path d="M106 24 L90 48" stroke="var(--br)" strokeOpacity="0.22" strokeWidth="8" strokeLinecap="round" className="svg-beam b2" />
      </svg>
    )
  }
  if (kind === 'ticket') {
    return (
      <svg className="empty-svg" width="116" height="80" viewBox="0 0 116 80" aria-hidden="true">
        <g className="svg-float">
          <path
            d="M16 14H100V31A7 7 0 0 0 100 45V62H16V45A7 7 0 0 0 16 31Z"
            fill="var(--sf2)"
            stroke="var(--bd2)"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <line x1="28" y1="38" x2="88" y2="38" stroke="var(--bd2)" strokeDasharray="3 3" strokeWidth="1.2" />
          <rect x="28" y="23" width="38" height="5" rx="2.5" fill="var(--bd2)" />
          <rect x="74" y="22" width="14" height="7" rx="3.5" fill="var(--br)" fillOpacity="0.35" />
          <rect x="28" y="47" width="28" height="4.5" rx="2.2" fill="var(--bd)" />
          <circle cx="81" cy="50" r="6" fill="var(--brs)" stroke="var(--br)" strokeWidth="1.3" />
          <path d="M81 47V53M78 50H84" stroke="var(--br)" strokeWidth="1.4" strokeLinecap="round" />
        </g>
      </svg>
    )
  }
  // breathe (Play safe break)
  return (
    <svg className="empty-svg" width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="24" fill="var(--brs)" className="svg-breathe-outer" />
      <circle cx="32" cy="32" r="14" fill="var(--br)" fillOpacity="0.22" className="svg-breathe-inner" />
      <path d="M32 22L40 25V32C40 37 36.6 40.4 32 42C27.4 40.4 24 37 24 32V25L32 22Z" fill="none" stroke="var(--br)" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  )
}

/** Animated stamped checkmark seal when a SportyBet booking code is generated. */
export function StampedSealSVG() {
  const reduced = useBookerReducedMotion()
  return (
    <motion.svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      aria-hidden="true"
      initial={reduced ? false : { scale: 0.6, rotate: -14, opacity: 0 }}
      animate={{ scale: 1, rotate: 0, opacity: 1 }}
      transition={SPRING_SNAPPY}
      style={{ flex: 'none' }}
    >
      <circle cx="12" cy="12" r="10" fill="var(--poss)" stroke="var(--pos)" strokeWidth="1.6" />
      <motion.path
        d="M7.5 12.2L10.6 15.2L16.8 9"
        fill="none"
        stroke="var(--pos)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={reduced ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.36, delay: 0.1, ease: EASE_OUT }}
      />
    </motion.svg>
  )
}

/** Animated live demo for Onboarding Step 2: Model bar races past Bookmaker bar to illuminate +11% edge. */
export function OnboardingEdgeDemo() {
  const reduced = useBookerReducedMotion()
  const [run, setRun] = useState(0)
  return (
    <div className="card onb-demo spotlight-card" key={run}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span className="t2" style={{ fontSize: 13 }}>Brentford v Nottingham Forest · Under 2.5 <span className="mono">@ 2.05</span></span>
        <button type="button" className="btn ghost sm" style={{ height: 26, fontSize: 12, padding: '0 8px' }} onClick={() => setRun((r) => r + 1)}>
          Replay
        </button>
      </div>
      <div className="onb-nums">
        <div>
          <span className="eyebrow">Model <i>1</i></span>
          <b className="tnum"><NumberRoll value={54} format={(n) => `${Math.round(n)}%`} ms={650} /></b>
        </div>
        <div>
          <span className="eyebrow">Bookmaker <i>2</i></span>
          <b className="tnum t2"><NumberRoll value={49} format={(n) => `${Math.round(n)}%`} ms={520} /></b>
        </div>
        <div>
          <span className="eyebrow">Edge <i>3</i></span>
          <motion.b
            className="tnum pos"
            initial={reduced ? false : { scale: 0.82, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.35, ...SPRING_SNAPPY }}
          >
            +11%
          </motion.b>
        </div>
      </div>
      <div className="onb-bars">
        <div className="onb-bar-row">
          <span className="t3" style={{ fontSize: 11.5 }}>Model</span>
          <div className="trk" style={{ height: 8 }}>
            <motion.span
              className="fm"
              style={{ transformOrigin: 'left', width: '54%' }}
              initial={reduced ? false : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.65, ease: EASE_OUT }}
            />
          </div>
          <span className="tnum" style={{ fontSize: 12, fontWeight: 700 }}>54%</span>
        </div>
        <div className="onb-bar-row">
          <span className="t3" style={{ fontSize: 11.5 }}>Bookmaker</span>
          <div className="trk" style={{ height: 8 }}>
            <motion.span
              className="fb"
              style={{ transformOrigin: 'left', width: '49%' }}
              initial={reduced ? false : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.5, delay: 0.08, ease: EASE_OUT }}
            />
          </div>
          <span className="tnum t2" style={{ fontSize: 12 }}>49%</span>
        </div>
      </div>
    </div>
  )
}

/** Dual-ring animated probability gauge for the Matchday Spotlight Hero (outer = Model, inner = Bookmaker). */
export function HeroGauge({ model, book, blended, edge, size = 132 }: {
  model: number | null; book: number | null; blended?: number | null; edge: number | null; size?: number
}) {
  const reduced = useBookerReducedMotion()
  const cx = size / 2
  const rOut = size * 0.42
  const rIn = size * 0.31
  const cOut = 2 * Math.PI * rOut
  const cIn = 2 * Math.PI * rIn
  const mVal = Math.max(0, Math.min(1, blended ?? model ?? 0))
  const bVal = Math.max(0, Math.min(1, book ?? 0))
  return (
    <div className="hero-gauge" aria-label={`Win chance ${Math.round(mVal * 100)}%, model ${Math.round((model ?? 0) * 100)}%, bookmaker ${Math.round(bVal * 100)}%`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <defs>
          <linearGradient id="bk-hero-arc" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#34E28B" />
            <stop offset="100%" stopColor="#72F5B4" />
          </linearGradient>
        </defs>
        <g transform={`rotate(-90 ${cx} ${cx})`}>
          <circle cx={cx} cy={cx} r={rOut} fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth="8" />
          <motion.circle
            cx={cx} cy={cx} r={rOut} fill="none" stroke="url(#bk-hero-arc)" strokeWidth="8" strokeLinecap="round"
            strokeDasharray={cOut}
            initial={reduced ? { strokeDashoffset: cOut * (1 - mVal) } : { strokeDashoffset: cOut }}
            animate={{ strokeDashoffset: cOut * (1 - mVal) }}
            transition={{ duration: 0.85, ease: EASE_OUT }}
          />
          <circle cx={cx} cy={cx} r={rIn} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="4.5" />
          <motion.circle
            cx={cx} cy={cx} r={rIn} fill="none" stroke="rgba(255,255,255,0.48)" strokeWidth="4.5" strokeLinecap="round"
            strokeDasharray={cIn}
            initial={reduced ? { strokeDashoffset: cIn * (1 - bVal) } : { strokeDashoffset: cIn }}
            animate={{ strokeDashoffset: cIn * (1 - bVal) }}
            transition={{ duration: 0.72, delay: 0.08, ease: EASE_OUT }}
          />
        </g>
        <text x={cx} y={cx - 4} textAnchor="middle" className="hg-edge tnum">
          {edge == null ? '–' : `${edge >= 0 ? '+' : '−'}${Math.round(Math.abs(edge) * 100)}%`}
        </text>
        <text x={cx} y={cx + 14} textAnchor="middle" className="hg-sub">EDGE</text>
      </svg>
      <div className="hg-leg">
        <span><i style={{ background: '#34E28B' }} />Win chance <b className="tnum">{Math.round(mVal * 100)}%</b></span>
        {blended != null && <span><i style={{ background: 'transparent', border: '1px solid #34E28B' }} />Model <b className="tnum">{Math.round((model ?? 0) * 100)}%</b></span>}
        <span><i style={{ background: 'rgba(255,255,255,0.55)' }} />Book <b className="tnum">{Math.round(bVal * 100)}%</b></span>
      </div>
    </div>
  )
}

/** Compact inline telemetry mini-bars or sparkline for KPI StatCards. */
export function MiniBars({ values, tone = 'var(--br)' }: { values: number[]; tone?: string }) {
  const reduced = useBookerReducedMotion()
  const max = Math.max(0.01, ...values.map((v) => Math.abs(v)))
  return (
    <div className="mini-bars" aria-hidden="true">
      {values.map((v, i) => {
        const h = Math.max(16, Math.round((Math.abs(v) / max) * 100))
        return (
          <motion.i
            key={i}
            style={{ height: `${h}%`, background: v < 0 ? 'var(--neg)' : tone, transformOrigin: 'bottom' }}
            initial={reduced ? false : { scaleY: 0 }}
            animate={{ scaleY: 1 }}
            transition={{ duration: 0.42, delay: i * 0.04, ease: EASE_OUT }}
          />
        )
      })}
    </div>
  )
}

/** Compact inline ratio bar for KPI StatCards. */
export function MiniRatio({ a, b, toneA = 'var(--br)', toneB = 'var(--bkm)' }: {
  a: number; b?: number; toneA?: string; toneB?: string
}) {
  const reduced = useBookerReducedMotion()
  return (
    <div className="mini-ratio" aria-hidden="true">
      <div className="trk" style={{ height: 5 }}>
        <motion.span
          style={{ width: `${Math.max(2, Math.min(100, a * 100))}%`, background: toneA, transformOrigin: 'left' }}
          initial={reduced ? false : { scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.52, ease: EASE_OUT }}
        />
      </div>
      {b != null && (
        <div className="trk" style={{ height: 4 }}>
          <motion.span
            style={{ width: `${Math.max(2, Math.min(100, b * 100))}%`, background: toneB, transformOrigin: 'left' }}
            initial={reduced ? false : { scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.46, delay: 0.06, ease: EASE_OUT }}
          />
        </div>
      )}
    </div>
  )
}

export interface TickerItem {
  id: string
  label: string
  detail: string
  badge?: string
  tone?: 'pos' | 'wrn' | 'neg' | 'inf'
  href: string
}

/** Smooth continuous matchday market ticker strip (pauses on hover; static horizontal scroll on Reduce motion). */
export function MarketTicker({ items, onSelect }: { items: TickerItem[]; onSelect: (href: string) => void }) {
  const reduced = useBookerReducedMotion()
  if (!items.length) return null
  const loop = !reduced && items.length >= 3 ? [...items, ...items] : items
  return (
    <div className={`ticker-bar${reduced || items.length < 3 ? ' static' : ''}`} aria-label="Matchday market ticker">
      <span className="ticker-tag"><span className="ok-dot scan-pulse" />MARKET PULSE</span>
      <div className="ticker-viewport">
        <div className="ticker-track">
          {loop.map((it, idx) => (
            <button key={`${it.id}-${idx}`} type="button" className="ticker-pill" onClick={() => onSelect(it.href)}>
              <b className="ticker-lbl">{it.label}</b>
              <span className="t3">{it.detail}</span>
              {it.badge && <span className={`badge b-${it.tone ?? 'pos'}`}>{it.badge}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
