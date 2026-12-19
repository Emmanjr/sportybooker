// Results & record: how every published prediction did (losses as prominent as wins), the held-back picks
// graded alongside, plus your own tickets and their performance.
import { BacktestProof, useBacktest } from '../components/BacktestProof'
import { useEffect, useRef, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { motion } from 'motion/react'
import { EmptyState, ICONS, Icon, PageHead, Q, Seg, StatCard, pct0, signedPct, units } from '../components/bk'
import { EASE_OUT, SPRING_SNAPPY, useBookerReducedMotion } from '../components/motion'
import { OutcomeWhy } from '../components/Research'
import { api, errorText } from '../lib/api'
import { fmtOdds } from '../lib/format'
import { useStatus } from '../lib/status'
import Closing from './Closing'
import History from './History'
import Performance from './Performance'

type Period = '30' | '90' | 'season'
interface Bucket { k: string; n: number; actual: number; expected: number }
interface Row {
  eventId: string; startMs: number; fixture: string; league: string; market: string; pick: string; odds: number
  winProb: number | null; modelProb: number | null; edge: number | null; status: 'published' | 'held'; reason: string | null
  result: string; score: string | null; units: number | null
}
interface Report {
  published: { n: number; won: number; lost: number; hitRate: number | null; expected: number | null; settled: number; void: number }
  profit: number; roi: number | null; worst: { units: number; fromMs: number; toMs: number } | null; losingRun: number
  held: { n: number; won: number; hitRate: number | null; expected: number | null }
  pending: number; series: { ms: number; units: number }[]
  byMarket: Bucket[]; byLeague: Bucket[]; byEdge: Bucket[]
  calibration: { lo: number; hi: number; n: number; predicted: number; actual: number }[]
  rows: Row[]; rowsTotal: number
}

const day = (ms: number) => new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' })

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(760)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

function ProfitLine({ series, worst }: { series: Report['series']; worst: Report['worst'] }) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const reduced = useBookerReducedMotion()
  const W = Math.max(300, width), H = 220, L = 44, R = 12, T = 12, B = 26
  if (series.length < 2) return <div ref={ref} className="t3" style={{ padding: '24px 0', fontSize: 13 }}>The profit line appears once two published predictions have settled.</div>
  const pts = [{ ms: series[0].ms, units: 0 }, ...series]
  const ys = pts.map((p) => p.units), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), pad = (hi - lo || 1) * 0.12
  const y = (v: number) => T + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - T - B)
  const x = (i: number) => L + (i / (pts.length - 1)) * (W - L - R)
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.units).toFixed(1)}`).join('')
  const area = `${path}L${x(pts.length - 1)},${y(0)}L${x(0)},${y(0)}Z`
  const last = pts[pts.length - 1].units, col = last >= 0 ? 'var(--pos)' : 'var(--neg)'
  let wa = -1, wb = -1
  if (worst) { wa = pts.findIndex((p) => p.ms >= worst.fromMs); wb = pts.findIndex((p) => p.ms >= worst.toMs) }
  return (
    <div ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Cumulative profit in units" style={{ display: 'block' }}>
        {wa >= 0 && wb > wa && <rect x={x(wa)} y={T} width={x(wb) - x(wa)} height={H - T - B} fill="var(--negs)" opacity={0.7} />}
        {[lo - pad, 0, hi + pad].map((t, k) => (
          <g key={k}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--bd)" strokeDasharray={t === 0 ? undefined : '3 3'} />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--tx3)">{units(t)}</text></g>
        ))}
        <motion.path d={area} fill={col} initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 0.08 }} transition={{ duration: 0.6 }} />
        <motion.path
          d={path}
          fill="none"
          stroke={col}
          strokeWidth={2}
          strokeLinejoin="round"
          initial={reduced ? false : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.8, ease: EASE_OUT }}
        />
        <motion.circle
          cx={x(pts.length - 1)}
          cy={y(last)}
          r={4}
          fill={col}
          stroke="var(--sf)"
          strokeWidth={2}
          initial={reduced ? false : { scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ delay: 0.65, ...SPRING_SNAPPY }}
        />
        <text x={L} y={H - 6} fontSize="11" fill="var(--tx3)">{day(pts[0].ms)}</text>
        <text x={W - R} y={H - 6} fontSize="11" fill="var(--tx3)" textAnchor="end">{day(pts[pts.length - 1].ms)}</text>
      </svg>
      {worst && <span className="t3" style={{ fontSize: 12, display: 'inline-flex', gap: 6, alignItems: 'center' }}><span className="legend-sq" style={{ background: 'var(--negs)' }} />Worst stretch</span>}
    </div>
  )
}

function Calib({ rows }: { rows: Report['calibration'] }) {
  const reduced = useBookerReducedMotion()
  const S = 240, P = 30
  const xy = (v: number) => P + v * (S - 2 * P)
  if (!rows.length) return <p className="t3" style={{ fontSize: 13 }}>Appears once predictions settle.</p>
  return (
    <svg viewBox={`0 0 ${S} ${S}`} width="100%" style={{ maxWidth: 300, display: 'block' }} role="img" aria-label="Calibration: predicted vs actual">
      <rect x={P} y={P} width={S - 2 * P} height={S - 2 * P} fill="none" stroke="var(--bd)" />
      <line x1={xy(0)} y1={S - xy(0)} x2={xy(1)} y2={S - xy(1)} stroke="var(--tx3)" strokeDasharray="4 4" />
      {rows.map((r, idx) => (
        <motion.circle
          key={r.lo}
          cx={xy(r.predicted)}
          cy={S - xy(r.actual)}
          r={Math.max(4, Math.min(12, Math.sqrt(r.n) * 1.2))}
          fill="var(--mdl)"
          initial={reduced ? false : { scale: 0, opacity: 0 }}
          animate={{ scale: 1, opacity: 0.78 }}
          transition={{ delay: idx * 0.05, ...SPRING_SNAPPY }}
        >
          <title>{`Said ${pct0(r.predicted)}, happened ${pct0(r.actual)} (${r.n} picks)`}</title>
        </motion.circle>
      ))}
      <text x={S / 2} y={S - 6} textAnchor="middle" fontSize="11" fill="var(--tx3)">Model said</text>
      <text x={10} y={S / 2} textAnchor="middle" fontSize="11" fill="var(--tx3)" transform={`rotate(-90 10 ${S / 2})`}>Happened</text>
    </svg>
  )
}

function Bars({ rows }: { rows: Bucket[] }) {
  const reduced = useBookerReducedMotion()
  if (!rows.length) return <p className="t3" style={{ fontSize: 13, padding: '12px 0' }}>Nothing settled yet.</p>
  return (
    <div>
      {rows.map((b, idx) => (
        <div className="hbar" key={b.k}>
          <span className="t2" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.k}</span>
          <div className="bars">
            <div className="trk">
              <motion.span className="fa" style={{ width: `${b.actual * 100}%`, transformOrigin: 'left' }}
                initial={reduced ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.48, delay: idx * 0.03, ease: EASE_OUT }} />
            </div>
            <div className="trk">
              <motion.span className="fe" style={{ width: `${b.expected * 100}%`, transformOrigin: 'left' }}
                initial={reduced ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.44, delay: idx * 0.03 + 0.04, ease: EASE_OUT }} />
            </div>
          </div>
          <span className="tnum" style={{ textAlign: 'right' }}><b>{pct0(b.actual)}</b> <span className="t3">vs {pct0(b.expected)} · {b.n}</span></span>
        </div>
      ))}
    </div>
  )
}

const RESULT: Record<string, [string, string]> = {
  won: ['Won', 'b-pos'], 'half-won': ['Half won', 'b-pos'], lost: ['Lost', 'b-neg'], 'half-lost': ['Half lost', 'b-neg'],
  void: ['Void', 'b-neu'], pending: ['Pending', 'b-inf'],
}

function Published() {
  const { scanVersion } = useStatus()
  const [period, setPeriod] = useState<Period>('30')
  const [rep, setRep] = useState<Report | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [by, setBy] = useState<'market' | 'league' | 'edge'>('market')
  const [filter, setFilter] = useState<'all' | 'won' | 'lost' | 'held'>('all')
  const [close, setClose] = useState<{ n: number; beat: number | null; avgGain: number | null } | null>(null)
  const bt = useBacktest()
  useEffect(() => {
    api<{ n: number; beat: number | null; avgGain: number | null }>(`/api/record/closing?period=${period}`).then(setClose).catch(() => setClose(null))
  }, [period, scanVersion])
  useEffect(() => {
    let live = true
    setRep(null)
    api<Report>(`/api/record?period=${period}`).then((r) => live && setRep(r)).catch((e) => live && setErr(errorText(e)))
    return () => { live = false }
  }, [period, scanVersion])

  const rows = (rep?.rows ?? []).filter((r) =>
    filter === 'all' ? r.status === 'published' : filter === 'held' ? r.status === 'held'
      : r.status === 'published' && r.result.includes(filter))
  const p = rep?.published
  return (
    <>
      <div className="filters">
        <Seg<Period> label="Period" value={period} onChange={setPeriod} options={[['30', 'Last 30 days'], ['90', '90 days'], ['season', 'Season']]} />
        <span className="grow" />
        <a className="btn sm" href={`/api/record.csv?period=${period}`} download><Icon d={ICONS.download} size={15} />Export CSV</a>
      </div>
      {err && <div className="note-box neg">{err}</div>}
      {!rep ? <div className="sk" style={{ height: 120, borderRadius: 12 }} /> : (
        <>
          <section className="grid-stats stagger" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            {/* Beating the closing price is the strongest proof of value, so it leads once there's data. */}
            {close?.n ? <StatCard k="Beat the closing price" icon={ICONS.trendUp} tone={(close.beat ?? 0) >= 0.5 ? 'pos' : 'neg'}
              v={<>{pct0(close.beat)} <small>of {close.n}</small></>}
              s={close.avgGain != null ? `Average price ${signedPct(close.avgGain, 1)} better than the close` : 'Guessing would land near 50%'}
              help="The closing price is the bookmaker’s last, sharpest price. Beating it often is a far better sign of real value than hit rate, which swings with luck." /> : null}
            <StatCard k="Published & settled" icon={ICONS.zap} v={p?.n ?? 0} s={`${rep.pending} still to play${p?.void ? ` · ${p.void} void` : ''}`} />
            <StatCard k="Hit rate" icon={ICONS.target} v={p?.hitRate == null ? '–' : <>{pct0(p.hitRate)} <small>vs {pct0(p.expected)} expected</small></>}
              s={`${p?.won ?? 0} won · ${p?.lost ?? 0} lost`}
              help="Expected is the average of the model’s blended win chances for the same picks. A model that’s honest lands close to it over time." />
            <StatCard k="Profit" icon={ICONS.trendUp} tone={rep.profit < 0 ? 'neg' : p?.n ? 'pos' : ''} v={p?.n ? <>{units(rep.profit)} <small>units</small></> : '–'}
              s={rep.roi == null ? '1 unit per published pick' : `ROI ${signedPct(rep.roi, 1)}`} />
            <StatCard k="Worst stretch" icon={ICONS.trendDown} tone={rep.worst ? 'neg' : ''} v={rep.worst ? <>{units(rep.worst.units)} <small>units</small></> : '–'}
              s={rep.worst ? `${day(rep.worst.fromMs)} – ${day(rep.worst.toMs)} · ${rep.losingRun} lost in a row at worst` : 'No losing stretch yet'} />
            <StatCard k="Held back" icon={ICONS.shield} v={rep.held.n ? <>{pct0(rep.held.hitRate)} <small>hit rate</small></> : '–'}
              s={rep.held.n ? `${rep.held.n} settled · expected ${pct0(rep.held.expected)}` : 'Graded once they settle'}
              help="Picks the caution rules refused to publish. If they win more than expected, the rules are too strict." />
          </section>

          {!p?.n && !rep.held.n ? (
            <>
              <section className="card"><EmptyState title="No settled predictions in this period yet" icon={ICONS.record}>
                <p>Every published prediction is recorded the moment it’s published and settled from the official final score. Results appear here after the first games finish.</p>
              </EmptyState></section>
              {bt && <BacktestProof bt={bt} title="Meanwhile · tested on past matches" />}
            </>
          ) : (
            <>
              <div className="rec-cols">
                <section className="card" style={{ padding: 16 }}>
                  <div className="sec-h" style={{ marginBottom: 8 }}><h2>Profit over time</h2><span className="t3" style={{ fontSize: 12 }}>1 unit on every published pick</span></div>
                  <ProfitLine series={rep.series} worst={rep.worst} />
                </section>
                <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <h2 style={{ fontSize: 18, display: 'flex', gap: 6, alignItems: 'center' }}>Calibration <Q>Each dot groups picks by the chance the model gave them. On the dashed line, the model said 70% and about 70% won.</Q></h2>
                  <Calib rows={rep.calibration} />
                </section>
              </div>
              <section className="card" style={{ padding: '0 16px 12px' }}>
                <div className="utabs" style={{ marginBottom: 6 }}>
                  {(['market', 'league', 'edge'] as const).map((k) => (
                    <button key={k} type="button" className={by === k ? 'on' : ''} onClick={() => setBy(k)}>By {k === 'edge' ? 'edge band' : k}</button>
                  ))}
                  <span style={{ flex: 1 }} />
                  <span className="t3" style={{ fontSize: 12, alignSelf: 'center', display: 'inline-flex', gap: 10 }}>
                    <span><span className="legend-sq" style={{ background: 'var(--tx)' }} /> Actual</span>
                    <span><span className="legend-sq fm" style={{ opacity: .55 }} /> Model expected</span>
                  </span>
                </div>
                <Bars rows={by === 'market' ? rep.byMarket : by === 'league' ? rep.byLeague : rep.byEdge} />
              </section>
            </>
          )}

          <section className="card">
            <div style={{ padding: '14px 16px', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <h2 style={{ fontSize: 18, flex: 1 }}>Settled predictions</h2>
              {(['all', 'won', 'lost', 'held'] as const).map((f) => (
                <button key={f} type="button" className={`chip${filter === f ? ' on' : ''}`} onClick={() => setFilter(f)}>
                  {f === 'all' ? 'All published' : f === 'held' ? 'Held back' : f[0].toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>
            {rows.length ? (
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead><tr><th>Date</th><th>Fixture</th><th>Pick</th><th className="r">Odds</th><th className="r">Model</th><th className="r">Score</th><th>Result</th><th className="r">Profit</th><th>Why?</th></tr></thead>
                  <tbody>
                    {rows.map((r) => {
                      const [label, cls] = RESULT[r.result] ?? [r.result, 'b-neu']
                      return (
                        <tr key={`${r.eventId}-${r.pick}`}>
                          <td className="t3">{day(r.startMs)}</td>
                          <td className="wrap"><b>{r.fixture}</b><br /><span className="t3" style={{ fontSize: 12 }}>{r.league}</span></td>
                          <td className="wrap">{r.pick}<br /><span className="t3" style={{ fontSize: 12 }}>{r.status === 'held' ? r.reason : r.market}</span></td>
                          <td className="r mono">{fmtOdds(r.odds)}</td>
                          <td className="r tnum">{pct0(r.winProb)}</td>
                          <td className="r tnum">{r.score ?? '–'}</td>
                          <td><span className={`badge ${cls}`}>{label}</span></td>
                          <td className={`r tnum ${r.units == null ? 't3' : r.units >= 0 ? 'pos' : 'neg'}`}>{r.units == null ? '–' : units(r.units, 2)}</td>
                          <td>{(r.result === 'won' || r.result === 'lost') && <OutcomeWhy leg={{ fixture: r.fixture, start_ms: r.startMs, market: r.market, pick: r.pick, result: r.result, model_prob: r.modelProb, score: r.score ?? undefined }} />}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : <p className="t3" style={{ padding: '0 16px 16px', fontSize: 13 }}>Nothing here for this period.</p>}
          </section>
        </>
      )}
    </>
  )
}

export default function Record({ tab }: { tab?: string }) {
  const t = tab === 'tickets' || tab === 'yours' || tab === 'closing' ? tab : 'published'
  return (
    <>
      <PageHead title="Results & record" sub="Every published prediction, settled from the official final score. Nothing is deleted, and held-back picks are graded too." />
      <nav className="utabs" aria-label="Record">
        <NavLink to="/record" end className={t === 'published' ? 'on' : ''}>Results</NavLink>
        <NavLink to="/record/closing" className={t === 'closing' ? 'on' : ''}>Closing price</NavLink>
        <NavLink to="/record/tickets" className={t === 'tickets' ? 'on' : ''}>Your tickets</NavLink>
        <NavLink to="/record/yours" className={t === 'yours' ? 'on' : ''}>Your legs</NavLink>
      </nav>
      {t === 'published' && <Published />}
      {t === 'closing' && <Closing />}
      {t === 'tickets' && <History active />}
      {t === 'yours' && <Performance active />}
    </>
  )
}
