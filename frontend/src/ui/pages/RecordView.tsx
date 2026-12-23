// 01 to 08: the record. Every published prediction, settled from the official final score, plus the
// closing-price test that says whether booker is good or lucky, and how your own picks have done. All
// of it from /api/record, /api/record/closing and /api/performance. Nothing is dropped, ever.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { BacktestProof, useBacktest } from '../../components/BacktestProof'
import { api, errorText } from '../../lib/api'
import { matchHref, splitTeams } from '../../lib/feed'
import { fmtOdds } from '../../lib/format'
import { extractSetAside, isBehindClosing, parseNewsRisk } from '../../lib/recordMetrics'
import { useStatus } from '../../lib/status'
import { Blocks, Card, Chip, ProbBar, StatTile, btn } from '../parts'
import { CrestPair } from './Picks'

export type Period = '30' | '90' | 'season'
const PERIODS: [Period, string][] = [['30', '30 days'], ['90', '90 days'], ['season', 'Season']]

interface Bucket { k: string; n: number; actual: number; expected: number }
interface Row {
  eventId: string; startMs: number; fixture: string; league: string; market: string; pick: string
  odds: number; winProb: number | null; modelProb: number | null; edge: number | null
  status: 'published' | 'held'; reason: string | null; result: string; score: string | null; units: number | null
}
interface Report {
  published: { n: number; won: number; lost: number; hitRate: number | null; expected: number | null; settled: number; void: number }
  profit: number; roi: number | null
  worst: { units: number; fromMs: number; toMs: number } | null; losingRun: number
  held: { n: number; won: number; hitRate: number | null; expected: number | null }
  pending: number; series: { ms: number; units: number }[]
  byMarket: Bucket[]; byLeague: Bucket[]; byEdge: Bucket[]
  calibration: { lo: number; hi: number; n: number; predicted: number; actual: number }[]
  rows: Row[]; rowsTotal: number
}

const pct = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 100)}%`)
const signed = (x: number | null | undefined, d = 1) =>
  x == null ? '–' : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(d)}%`
const day = (ms: number) => new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' })

function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <div className="flex gap-1 rounded-pill bg-panel p-1">
      {PERIODS.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`h-[38px] rounded-pill px-4 font-bold ${value === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
          {l}
        </button>
      ))}
    </div>
  )
}

/** A profit line drawn from the settled picks, with the worst stretch shaded. */
function ProfitLine({ series }: { series: { ms: number; units: number }[] }) {
  if (series.length < 2) return null
  const xs = series.map((p) => p.ms)
  const ys = series.map((p) => p.units)
  const lo = Math.min(0, ...ys), hi = Math.max(0, ...ys)
  const span = hi - lo || 1
  const x0 = Math.min(...xs), xSpan = Math.max(...xs) - x0 || 1
  const y = (u: number) => 10 + (1 - (u - lo) / span) * 120
  const pts = series.map((p) => `${((p.ms - x0) / xSpan) * 600},${y(p.units)}`).join(' ')
  const last = series[series.length - 1].units
  return (
    <svg viewBox="0 0 600 140" width="100%" height="180" preserveAspectRatio="none" role="img"
      aria-label={`Profit over time, now ${last.toFixed(2)} units`}>
      <line x1="0" x2="600" y1={y(0)} y2={y(0)} stroke="var(--color-line-strong)" strokeWidth="2" />
      <polyline points={pts} fill="none" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"
        stroke={last >= 0 ? 'var(--color-green)' : 'var(--color-delete)'} />
    </svg>
  )
}

/** 01-record and 02-no-results-yet. */
export function Results() {
  const { scanVersion } = useStatus()
  const [period, setPeriod] = useState<Period>('30')
  const [rep, setRep] = useState<Report | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [by, setBy] = useState<'market' | 'league' | 'edge'>('market')
  const [filter, setFilter] = useState<'all' | 'won' | 'lost' | 'held'>('all')
  const bt = useBacktest()

  useEffect(() => {
    let live = true
    setRep(null)
    api<Report>(`/api/record?period=${period}`)
      .then((r) => live && setRep(r))
      .catch((e) => live && setErr(errorText(e)))
    return () => { live = false }
  }, [period, scanVersion])

  const rows = (rep?.rows ?? []).filter((r) =>
    filter === 'all' ? r.status === 'published'
      : filter === 'held' ? r.status === 'held'
        : r.status === 'published' && r.result.includes(filter))
  const p = rep?.published
  const buckets = by === 'market' ? rep?.byMarket : by === 'league' ? rep?.byLeague : rep?.byEdge

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Results</h1>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodPicker value={period} onChange={setPeriod} />
          <a href={`/api/record.csv?period=${period}`} download className={btn('secondary', 'md')}>Export</a>
        </div>
      </div>

      {err && <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>}
      {!rep && !err && <Blocks rows={2} height={160} />}

      {rep && !p?.n && !rep.held.n && (
        <>
          <Card>
            <h2 className="text-[28px] font-black tracking-[-0.03em]">The first games are still on</h2>
            <p className="mt-2 font-medium text-ink-soft">
              Every pick is saved the moment it goes live, then settled from the final score.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/live" className={btn('primary', 'md')}>Watch live</Link>
              <Link to="/lab" className={btn('secondary', 'md')}>See the model's test</Link>
            </div>
          </Card>
          {bt && <BacktestProof bt={bt} title="Meanwhile, tested on past matches" />}
        </>
      )}

      {rep && (p?.n || rep.held.n) ? (
        <>
          <section className="rounded-feature bg-lime p-7 text-ink bk-rise">
            <p className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">
              {p?.won ?? 0} <span className="text-[30px]">of {p?.n ?? 0} won</span>
            </p>
            <p className="mt-2 text-lg font-semibold">
              {pct(p?.hitRate)} right, {pct(p?.expected)} expected. Every pick stays here, good or bad.
            </p>
          </section>

          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
            <StatTile tone="mint" value={p?.n ?? 0} label="Settled"
              sub={`${rep.pending} still to play${p?.void ? `, ${p.void} void` : ''}`} />
            <StatTile delay={0.05}
              value={p?.n ? `${rep.profit >= 0 ? '+' : '−'}${Math.abs(rep.profit).toFixed(1)}` : '–'}
              label="Units" sub={rep.roi == null ? '1 unit on every published pick' : `Return ${signed(rep.roi)}`} />
            <StatTile delay={0.1} value={rep.worst ? rep.worst.units.toFixed(1) : '–'} label="Worst stretch"
              sub={rep.worst ? `${day(rep.worst.fromMs)} to ${day(rep.worst.toMs)}, ${rep.losingRun} lost in a row` : 'No losing stretch yet'} />
            <StatTile delay={0.15} value={rep.held.n ? pct(rep.held.hitRate) : '–'} label="Held back, won"
              sub={rep.held.n ? `${rep.held.n} settled, ${pct(rep.held.expected)} expected` : 'Graded once they settle'} />
          </div>

          <div className="flex flex-wrap items-start gap-4">
            <Card className="min-w-0 flex-1 basis-[420px]" delay={0.05}>
              <h2 className="mb-1 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Profit over time</h2>
              <p className="mb-3 font-medium text-ink-soft">1 unit on every published pick.</p>
              <ProfitLine series={rep.series} />
            </Card>
            <Card className="min-w-0 flex-1 basis-[420px]" delay={0.1}>
              <h2 className="mb-1 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">When it says 70%, is it 70%?</h2>
              <p className="mb-3 font-medium text-ink-soft">The bar is what happened; the number after it is what booker said.</p>
              {rep.calibration.length === 0 ? (
                <p className="font-medium text-ink-soft">Not enough settled picks yet.</p>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {rep.calibration.map((c) => (
                    <div key={c.lo} className="grid items-center gap-3 font-semibold"
                      style={{ gridTemplateColumns: '96px 1fr 84px' }}>
                      <span>{Math.round(c.lo * 100)} to {Math.round(c.hi * 100)}%</span>
                      <span className="h-3 rounded-md bg-panel-quieter">
                        <span className="bk-growx block h-3 rounded-md bg-green"
                          style={{ width: `${Math.max(0, Math.min(1, c.actual)) * 100}%` }} />
                      </span>
                      <span className="text-right tabular-nums">
                        {pct(c.actual)} <span className="font-medium text-ink-soft">/ {pct(c.predicted)}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {!!buckets?.length && (
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Where it works</h2>
                <div className="flex gap-1 rounded-pill bg-panel-quieter p-1">
                  {([['market', 'Market'], ['league', 'League'], ['edge', 'Edge']] as const).map(([v, l]) => (
                    <button key={v} type="button" aria-pressed={by === v} onClick={() => setBy(v)}
                      className={`h-[34px] rounded-pill px-3.5 text-sm font-bold ${by === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-2.5">
                {buckets.map((b) => (
                  <div key={b.k} className="grid items-center gap-3 font-semibold"
                    style={{ gridTemplateColumns: 'minmax(0, 1fr) 1fr 120px' }}>
                    <span className="truncate">{b.k} <span className="font-medium text-ink-soft">{b.n}</span></span>
                    <span className="h-3 rounded-md bg-panel-quieter">
                      <span className="bk-growx block h-3 rounded-md"
                        style={{
                          width: `${Math.max(0, Math.min(1, b.actual)) * 100}%`,
                          background: b.actual >= b.expected ? 'var(--color-green)' : 'var(--color-ink-soft)',
                        }} />
                    </span>
                    <span className="text-right tabular-nums">
                      {pct(b.actual)} <span className="font-medium text-ink-soft">/ {pct(b.expected)}</span>
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Every pick, settled</h2>
            <div className="flex gap-1 rounded-pill bg-panel p-1">
              {([['all', 'All'], ['won', 'Won'], ['lost', 'Lost'], ['held', 'Held back']] as const).map(([v, l]) => (
                <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}
                  className={`h-[38px] rounded-pill px-4 font-bold ${filter === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>

          {rows.length === 0 ? (
            <Card><p className="font-medium text-ink-soft">Nothing in this view.</p></Card>
          ) : (
            <Card>
              <ul className="flex flex-col">
                {rows.map((r) => {
                  const [home, away] = splitTeams(r.fixture)
                  const won = r.result.includes('won')
                  const lost = r.result.includes('lost')
                  return (
                    <li key={`${r.eventId}-${r.pick}-${r.startMs}`}>
                      <Link to={matchHref(r.eventId)}
                        className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[22px] px-3.5 py-2.5 text-ink no-underline hover:bg-panel-quiet">
                        <CrestPair home={home} away={away} size={34} />
                        <span className="min-w-0" style={{ flex: '1 1 240px' }}>
                          <span className="block truncate font-extrabold">{home} {r.score ?? 'v'} {away}</span>
                          <span className="block truncate font-medium text-ink-soft">
                            {r.pick} at {fmtOdds(r.odds)}
                            {r.status === 'held' && r.reason ? ` · held back: ${r.reason}` : ''}
                          </span>
                        </span>
                        <Chip tone={won ? 'green' : lost ? 'coral' : 'quiet'}>
                          {won ? 'Won' : lost ? 'Lost' : r.result || 'Pending'}
                        </Chip>
                      </Link>
                    </li>
                  )
                })}
              </ul>
              {rep.rowsTotal > rows.length && (
                <p className="pt-3 text-[15px] font-medium text-ink-soft">
                  Showing {rows.length} of {rep.rowsTotal}. Export the CSV for the lot.
                </p>
              )}
            </Card>
          )}
        </>
      ) : null}
    </div>
  )
}

interface ClosingReport {
  n: number; avgGain: number | null; avgClvEv?: number | null; beat: number | null; worse: number; same: number; profit: number
  series: { ms: number; expected: number; actual: number }[]
  byMarket: { k: string; n: number; beat: number; gain: number; clvEv?: number | null; read: string }[]
  histogram: number[]
  recent: { fixture: string; pick: string; published: number; closed: number; gain: number; clvEv?: number | null; result: string; read: string; startMs: number }[]
}

const HIST_LABELS = ['Under −6%', '−6 to −4', '−4 to −2', '−2 to 0', '0 to +2', '+2 to +4', '+4 to +6', 'Over +6%']

/** 03-closing-price, 04-skill-or-luck and 05-no-closing-prices-yet. */
export function Closing() {
  const { scanVersion } = useStatus()
  const [period, setPeriod] = useState<Period>('season')
  const [d, setD] = useState<ClosingReport | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [deep, setDeep] = useState(false)

  useEffect(() => {
    let live = true
    setD(null)
    api<ClosingReport>(`/api/record/closing?period=${period}`)
      .then((x) => live && setD(x))
      .catch((e) => live && setErr(errorText(e)))
    return () => { live = false }
  }, [period, scanVersion])

  const maxBar = useMemo(() => Math.max(1, ...(d?.histogram ?? [1])), [d])
  const behind = isBehindClosing(d?.series)

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          {deep ? 'Skill or luck?' : 'Does booker beat the market?'}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodPicker value={period} onChange={setPeriod} />
          <button type="button" onClick={() => setDeep((o) => !o)} className={btn('secondary', 'md')}>
            {deep ? 'Closing price' : 'Skill or luck?'}
          </button>
        </div>
      </div>

      {err && <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>}
      {!d && !err && <Blocks rows={2} height={160} />}

      {d && d.n === 0 && (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">A few match days to go</h2>
          <p className="mt-2 font-medium text-ink-soft">
            booker saves each price right up to kick-off, then compares it with the one it published.
          </p>
          <Link to="/how" className={`${btn('primary', 'md')} mt-4`}>How this works</Link>
        </Card>
      )}

      {d && d.n > 0 && !deep && (
        <>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
            <StatTile tone="lime" value={pct(d.beat)} label="Beat the close" sub="Guessing gets about 50%" />
            <StatTile tone="mint" delay={0.05} value={signed(d.avgClvEv ?? d.avgGain)}
              label={d.avgClvEv != null ? 'Edge over fair close' : 'Price move vs close'}
              sub={d.avgClvEv != null ? 'After bookmaker margin' : 'Before bookmaker margin'} />
            <StatTile delay={0.1} value={d.n} label="Picks so far"
              sub={d.n < 50 ? 'Too few to be sure' : 'Enough to mean something'} />
          </div>

          <Card>
            <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">How far each pick beat it</h2>
            <div className="flex items-end gap-2">
              {d.histogram.map((n, i) => (
                <div key={i} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
                  <span className="font-bold tabular-nums">{n}</span>
                  <span className="w-full rounded-t-xl" style={{
                    height: Math.max(n ? 8 : 3, Math.round((n / maxBar) * 110)),
                    background: i < 4 ? 'var(--color-coral)' : 'var(--color-green)',
                  }} />
                  <span className="text-center text-xs font-semibold text-ink-soft">{HIST_LABELS[i]}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Why it matters</h2>
            <p className="mt-2 font-medium">
              The closing price is the last one before kick-off, when everyone knows the most. Beating it again
              and again is a good sign that prices moved in your favour, though a pick only beats the bookmaker
              once that gain is bigger than the bookmaker's built-in margin.
            </p>
          </Card>

          {!!d.recent.length && (
            <div className="overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
              <table className="w-full text-left" style={{ minWidth: 760 }}>
                <thead>
                  <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
                    <th className="px-4 py-3">Pick</th>
                    <th className="px-4 py-3 text-right">Published</th>
                    <th className="px-4 py-3 text-right">Closed</th>
                    <th className="px-4 py-3 text-right">Gain</th>
                    <th className="px-4 py-3">Result</th>
                    <th className="px-4 py-3">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {d.recent.map((r, i) => {
                    const [home, away] = splitTeams(r.fixture)
                    return (
                      <tr key={i} className="border-b border-line font-semibold last:border-0">
                        <th scope="row" className="px-4 py-3 text-left font-bold">
                          <span className="flex items-center gap-3">
                            <CrestPair home={home} away={away} size={30} />
                            <span className="min-w-0">
                              <span className="block truncate">{r.pick}</span>
                              <span className="block truncate text-sm font-semibold text-ink-soft">{home} v {away}</span>
                            </span>
                          </span>
                        </th>
                        <td className="px-4 py-3 text-right tabular-nums">{fmtOdds(r.published)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{fmtOdds(r.closed)}</td>
                        <td className={`px-4 py-3 text-right tabular-nums ${r.gain >= 0 ? 'text-green' : 'text-delete'}`}>
                          {signed(r.gain)}
                        </td>
                        <td className="px-4 py-3">
                          <Chip tone={r.result === 'won' ? 'green' : r.result === 'lost' ? 'coral' : 'quiet'}>
                            {r.result === 'won' ? 'Won' : r.result === 'lost' ? 'Lost' : 'Void'}
                          </Chip>
                        </td>
                        <td className="px-4 py-3 font-medium text-ink-soft">{r.read}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {d && d.n > 0 && deep && (
        <>
          <Card>
            <h2 className="mb-1 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">
              Profit, and what the prices moved by
            </h2>
            <p className="mb-3 font-medium text-ink-soft">
              What happened, {d.profit.toFixed(1)} units · average{' '}
              {d.avgClvEv != null ? `fair closing edge ${signed(d.avgClvEv)}` : `price move ${signed(d.avgGain)} (before bookmaker margin)`}{' '}
              per pick.
            </p>
            <ProfitLine series={d.series.map((s) => ({ ms: s.ms, units: s.actual }))} />
          </Card>

          <Card>
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">What it means</h2>
            <p className="mt-2 font-medium">
              {behind
                ? 'Results are a little behind the prices. If booker keeps beating the close, that is bad luck, not bad picks.'
                : 'Results are running with the prices, so the record and the price test agree.'}
            </p>
          </Card>

          {!!d.byMarket.length && (
            <div className="overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
              <table className="w-full text-left" style={{ minWidth: 560 }}>
                <thead>
                  <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3 text-right">Picks</th>
                    <th className="px-4 py-3 text-right">Beat the close</th>
                    <th className="px-4 py-3 text-right">Average gain</th>
                    <th className="px-4 py-3">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  {d.byMarket.map((m) => (
                    <tr key={m.k} className="border-b border-line font-semibold last:border-0">
                      <th scope="row" className="px-4 py-3 text-left font-bold">{m.k}</th>
                      <td className="px-4 py-3 text-right tabular-nums">{m.n}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{pct(m.beat)}</td>
                      <td className={`px-4 py-3 text-right tabular-nums ${m.gain >= 0 ? 'text-green' : 'text-delete'}`}>
                        {signed(m.gain)}
                      </td>
                      <td className="px-4 py-3 font-medium text-ink-soft">{m.read}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

interface Group {
  key: string; n: number; won: number; hitRate: number | null; expected: number | null
  diff: number | null; significant: boolean; watch: boolean; avgOdds: number | null
  units: number; roi: number | null
}
interface Perf {
  overall: Group
  slips: { n: number; won: number; units: number; byKind: Group[] }
  byMarket: Group[]; byLeague: Group[]; byOdds: Group[]; byEdge: Group[]; calibration: Group[]
  insights: { tone: string; text: string }[]
  model?: {
    settled: number; pending: number; overall: Group; calibration: Group[]; byEdge: Group[]
    setAside?: Group | null; held?: Group | null; newsRisk?: Group | Group[] | null
  }
}

function GroupTable({ title: heading, rows }: { title: string; rows: Group[] }) {
  if (!rows.length) return null
  return (
    <div className="overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
      <h2 className="px-5 pt-5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">{heading}</h2>
      <table className="mt-3 w-full text-left" style={{ minWidth: 560 }}>
        <thead>
          <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
            <th className="px-4 py-3">{heading}</th>
            <th className="px-4 py-3 text-right">Picks</th>
            <th className="px-4 py-3 text-right">Won</th>
            <th className="px-4 py-3 text-right">Expected</th>
            <th className="px-4 py-3 text-right">Per pick</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => (
            <tr key={g.key} className="border-b border-line font-semibold last:border-0">
              <th scope="row" className="px-4 py-3 text-left font-bold">
                {g.key}
                {g.watch && <Chip tone="amber" className="ml-2">Watch</Chip>}
              </th>
              <td className="px-4 py-3 text-right tabular-nums">{g.n}</td>
              <td className="px-4 py-3 text-right tabular-nums">{pct(g.hitRate)}</td>
              <td className="px-4 py-3 text-right tabular-nums">{pct(g.expected)}</td>
              <td className={`px-4 py-3 text-right tabular-nums ${(g.roi ?? 0) >= 0 ? 'text-green' : 'text-delete'}`}>
                {signed(g.roi)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 06-your-picks, 07-every-pick-booker-rated and 08-no-settled-picks-yet. */
export function YourPicks() {
  const { scanVersion } = useStatus()
  const [d, setD] = useState<Perf | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [wide, setWide] = useState(false)

  useEffect(() => {
    let live = true
    setD(null)
    api<Perf>('/api/performance')
      .then((x) => live && setD(x))
      .catch((e) => live && setErr(errorText(e)))
    return () => { live = false }
  }, [scanVersion])

  const o = d?.overall
  const m = d?.model
  const setAside = extractSetAside(m)
  const newsRisk = parseNewsRisk(m?.newsRisk)

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          {wide ? 'Every pick booker rated' : 'Your picks'}
        </h1>
        {m && (
          <button type="button" onClick={() => setWide((x) => !x)} className={btn('secondary', 'md')}>
            {wide ? 'Your picks' : 'Every pick booker rated'}
          </button>
        )}
      </div>

      {err && <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>}
      {!d && !err && <Blocks rows={2} height={160} />}

      {d && !wide && (
        o && o.n > 0 ? (
          <>
            {d.insights.map((i, k) => (
              <p key={k} className={`rounded-panel px-5 py-4 font-semibold ${
                i.tone === 'warn' ? 'bg-amber text-amber-ink' : 'bg-panel text-ink shadow-panel'
              }`}>{i.text}</p>
            ))}

            <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
              <StatTile tone="lime" value={o.n} label="Picks settled" sub={`${o.won} won`} />
              <StatTile tone="mint" delay={0.05} value={pct(o.hitRate)} label="Won" sub={`${pct(o.expected)} expected`} />
              <StatTile delay={0.1} value={`${d.slips.won} of ${d.slips.n}`} label="Tickets won"
                sub={`${d.slips.units >= 0 ? '+' : '−'}${Math.abs(d.slips.units).toFixed(2)} units`} />
              <StatTile delay={0.15} value={signed(o.roi)} label="Per pick"
                sub={`${o.units >= 0 ? '+' : '−'}${Math.abs(o.units).toFixed(2)} units`} />
            </div>

            <GroupTable title="Type" rows={d.byMarket} />
            <GroupTable title="Odds" rows={d.byOdds} />
            <GroupTable title="League" rows={d.byLeague} />
          </>
        ) : (
          <Card>
            <h2 className="text-[28px] font-black tracking-[-0.03em]">No settled picks yet</h2>
            <p className="mt-2 font-medium text-ink-soft">
              Book or save a slip, and every leg of it is graded here once the games finish.
            </p>
            <Link to="/accumulators" className={`${btn('primary', 'md')} mt-4`}>Open an accumulator</Link>
          </Card>
        )
      )}

      {d && wide && m && (
        <>
          <p className="font-semibold text-ink-soft">
            Not only the ones you chose, so it is a fair test of the model.
          </p>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
            <StatTile tone="lime" value={m.settled.toLocaleString()} label="Picks rated" sub="Booked or not" />
            <StatTile tone="mint" delay={0.05} value={pct(m.overall.hitRate)} label="Won"
              sub={`${pct(m.overall.expected)} expected`} />
            {setAside && setAside.n > 0 && <StatTile delay={0.1} value={pct(setAside.hitRate)} label="Set aside, won"
              sub={`${setAside.n} settled, ${pct(setAside.expected)} expected`} />}
            <StatTile delay={0.15} value={m.pending.toLocaleString()} label="Still to settle" sub="Graded as they finish" />
          </div>

          {!!m.calibration.length && (
            <Card>
              <h2 className="mb-1 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">When it says 70%, is it 70%?</h2>
              <p className="mb-3 font-medium text-ink-soft">The bar is what happened; the number after it is what booker said.</p>
              <div className="flex flex-col gap-2.5">
                {m.calibration.map((c) => (
                  <div key={c.key} className="grid items-center gap-3 font-semibold"
                    style={{ gridTemplateColumns: '96px 1fr 84px' }}>
                    <span>{c.key}</span>
                    <span className="h-3 rounded-md bg-panel-quieter">
                      <span className="bk-growx block h-3 rounded-md bg-green"
                        style={{ width: `${Math.max(0, Math.min(1, c.hitRate ?? 0)) * 100}%` }} />
                    </span>
                    <span className="text-right tabular-nums">
                      {pct(c.hitRate)} <span className="font-medium text-ink-soft">/ {pct(c.expected)}</span>
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {(newsRisk.flagged || newsRisk.unflagged) && (
            <Card>
              <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Did team news matter?</h2>
              <div className="mt-3 grid gap-2.5">
                {newsRisk.flagged && (
                  <>
                    <ProbBar label={`Flagged risky, won (${newsRisk.flagged.n})`} value={newsRisk.flagged.hitRate} />
                    <ProbBar label="Expected on flagged" value={newsRisk.flagged.expected} tone="var(--color-deep)" />
                  </>
                )}
                {newsRisk.unflagged && (
                  <ProbBar label={`Not flagged, won (${newsRisk.unflagged.n})`} value={newsRisk.unflagged.hitRate} />
                )}
              </div>
              <p className="pt-3 font-medium text-ink-soft">
                {newsRisk.flagged
                  ? `${newsRisk.flagged.n} flagged pick${newsRisk.flagged.n === 1 ? '' : 's'} settled so far. ${
                      (newsRisk.flagged.diff ?? 0) < -0.05
                        ? 'Picks the news flagged have done worse than expected, so the flag is worth watching.'
                        : 'Not clearly worse so far, so news still does not change the numbers.'
                    }`
                  : `${newsRisk.unflagged?.n ?? 0} researched pick${newsRisk.unflagged?.n === 1 ? '' : 's'} settled so far, none flagged risky yet.`}
              </p>
            </Card>
          )}

          <GroupTable title="Edge" rows={m.byEdge} />
        </>
      )}
    </div>
  )
}
