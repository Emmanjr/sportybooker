// The Matches section's Predictions tab, in three views: the day's picks (01-picks), every published pick
// with its numbers (02-all-predictions), and what booker held back (03-held-back-today). One fetch of
// /api/predictions feeds all three; the fixture rows come from /api/fixtures. Nothing here invents a
// number: a missing value shows as a dash and an empty day says it is empty.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Icon, ICONS } from '../components/bk'
import { api, errorText } from '../lib/api'
import { useAuth } from '../lib/auth'
import { basket, useBasket } from '../lib/basket'
import {
  dayKey, type Feed, type FeedPick, type Fixture, type FixtureFeed, priceHref,
} from '../lib/feed'
import { fmtOdds } from '../lib/format'
import { useStatus } from '../lib/status'
import { useToast } from '../lib/toast'
import type { Pick, Ticket } from '../lib/types'
import { btn } from '../ui/parts'
import { AllPredictions, dayOf, type Filters } from '../ui/pages/AllPredictions'
import { HeldBack, type HeldRecord } from '../ui/pages/HeldBack'
import { Picks } from '../ui/pages/Picks'
import { BeforeFirstScan, PicksPaused, ScanFailed, ScanRunning } from '../ui/pages/ScanStates'

export type { FeedPick } from '../lib/feed'
export { priceHref } from '../lib/feed'

export const marketName = (m: string) => m.replace(/\s*\(.*\)$/, '').replace('1X2', 'Match result')

export const singleTicket = (p: Pick): Ticket => ({
  number: 1, label: 'Pick', legs: 1, totalOdds: p.odds, modelWinProb: p.winProb ?? null, bookWinProb: p.bookProb ?? null,
  avgEdge: p.edge, expectedReturn: p.winProb != null ? p.winProb * p.odds - 1 : null, selections: [p], booking: null,
})

/** Kept for the pages still on the old styling; they get the new look when their own step lands. */
export function AddButton({ p, size = 'sm', variant }: { p: Pick; size?: string; variant?: 'hero' }) {
  const inSlip = useBasket().some((x) => x.eventId === p.eventId && x.outcomeId === p.outcomeId && x.marketId === p.marketId)
  const toast = useToast()
  const cls = variant === 'hero'
    ? `btn ${size} ${inSlip ? 'hero-btn-ghost' : 'hero-btn-pri'}`
    : `btn ${size} ${inSlip ? 'inv' : ''}`
  return (
    <button type="button" className={cls} aria-pressed={inSlip}
      onClick={(e) => {
        e.stopPropagation()
        if (inSlip) { basket.remove(p.eventId); return }
        const replaced = basket.get().some((x) => x.eventId === p.eventId)
        basket.add(p)
        toast(replaced ? 'Replaced the other pick from this match' : 'Added to your booking slip', 'ok')
      }}>
      {inSlip ? <><Icon d={ICONS.check2} size={14} />In slip</> : <><Icon d={ICONS.plus} size={14} />Add to slip</>}
    </button>
  )
}

/** "@ 1.95" with how the price moved since booker published it. Used by the pages not yet rebuilt. */
export function Price({ p }: { p: FeedPick }) {
  const from = p.publishedOdds
  const moved = from != null && Math.abs(from - p.odds) >= 0.005
  const down = moved && p.odds < (from as number)
  return (
    <Link to={priceHref(p)} className="price-cell" onClick={(e) => e.stopPropagation()} title="Price history and other bookmakers">
      <span className="mono">@ {fmtOdds(p.odds)}</span>
      {moved ? <span className={`price-move ${down ? 'down' : 'up'}`}>{down ? '▼' : '▲'} {fmtOdds(from)}</span>
        : <span className="t3">steady</span>}
    </Link>
  )
}

const minsAgo = (ms?: number) => (ms ? Math.max(1, Math.round((Date.now() - ms) / 60000)) : null)

export default function Predictions({ tab }: { tab?: string }) {
  const { scanVersion, startScan, status } = useStatus()
  const admin = !!useAuth().user?.admin
  const nav = useNavigate()
  const toast = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const [feed, setFeed] = useState<Feed | null>(null)
  const [fixtures, setFixtures] = useState<Fixture[]>([])
  const [heldRecord, setHeldRecord] = useState<HeldRecord | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [day, setDay] = useState(() => dayKey(Date.now()))
  const [filters, setFilters] = useState<Filters>(() => ({
    day: 'all', league: searchParams.get('league') || 'all', market: 'all', minConf: 1, rank: 'edge',
  }))

  const view: 'picks' | 'all' | 'held' = tab === 'all' ? 'all' : tab === 'held' ? 'held' : 'picks'

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setFeed(await api<Feed>('/api/predictions'))
      setErr(null)
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { if (scanVersion !== null) load() }, [scanVersion, load])

  // The fixture rows behind the day's picks. A failure here leaves the picks alone.
  useEffect(() => {
    let live = true
    api<FixtureFeed>('/api/fixtures?days=5')
      .then((f) => { if (live) setFixtures(f.fixtures ?? []) })
      .catch(() => { if (live) setFixtures([]) })
    return () => { live = false }
  }, [scanVersion])

  // Only the held-back view needs the held record, so it is fetched only there.
  useEffect(() => {
    if (view !== 'held' || heldRecord) return
    let live = true
    api<{ held?: HeldRecord }>('/api/record?period=30')
      .then((r) => { if (live && r.held) setHeldRecord(r.held) })
      .catch(() => { /* the table is still worth showing without it */ })
    return () => { live = false }
  }, [view, heldRecord])

  useEffect(() => {
    const q = searchParams.get('league')
    if (q) setFilters((f) => (f.league === q ? f : { ...f, league: q }))
  }, [searchParams])

  const published = useMemo(() => feed?.published ?? [], [feed])
  const leagues = useMemo(() => {
    const n = new Map<string, number>()
    published.forEach((p) => n.set(p.league, (n.get(p.league) ?? 0) + 1))
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l)
  }, [published])

  const rows = useMemo(() => published
    .filter((p) => dayOf(p.startTime).includes(filters.day)
      && (filters.league === 'all' || p.league === filters.league)
      && (filters.market === 'all' || p.marketId === filters.market)
      && p.confidence >= filters.minConf)
    .sort((a, b) => (filters.rank === 'edge'
      ? (b.edge ?? 0) - (a.edge ?? 0)
      : b.confidence - a.confidence || (b.winProb ?? 0) - (a.winProb ?? 0))),
  [published, filters])

  const onFilter = (next: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...next }))
    if (next.league !== undefined) {
      const p = new URLSearchParams(searchParams)
      if (next.league === 'all') p.delete('league'); else p.set('league', next.league)
      setSearchParams(p, { replace: true })
    }
  }
  const clearFilters = () => {
    setFilters({ day: 'all', league: 'all', market: 'all', minConf: 1, rank: 'edge' })
    const p = new URLSearchParams(searchParams)
    p.delete('league')
    setSearchParams(p, { replace: true })
  }

  const copyList = async () => {
    const list = rows.length ? rows : published
    if (!list.length) return
    const text = `booker predictions, ${new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}\n`
      + list.slice(0, 10).map((p) => `${p.fixture}: ${p.pick} @ ${fmtOdds(p.odds)}`).join('\n')
      + '\n18+. A booking code only reserves a betslip, it never places a bet.'
    try { await navigator.clipboard.writeText(text); toast('Copied', 'ok') } catch { toast("Couldn't copy", 'err') }
  }

  const running = !!status?.scan.running
  const neverScanned = !running && !feed?.finishedMs && !published.length && status?.lastScanMs == null
  const scanError = status?.scan.error && !running ? status.scan.error : null
  const held = feed?.held ?? []

  if (feed?.paused) {
    return (
      <div data-bk className="flex flex-col gap-5">
        <PicksPaused reason={feed.paused.reason} />
        <Legal />
      </div>
    )
  }

  return (
    <div data-bk className="flex flex-col gap-5">
      {err && <div className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">Couldn't reach booker: {err}</div>}
      {scanError && <ScanFailed error={scanError} sinceMs={feed?.finishedMs} onRetry={admin ? () => startScan() : undefined} />}
      {running && <ScanRunning />}
      {neverScanned && !running && (
        <BeforeFirstScan admin={admin} onScan={() => startScan()} />
      )}

      {view === 'picks' && !neverScanned && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p className="flex items-center gap-2.5 font-semibold">
              <span aria-hidden="true" className="bk-pulse inline-block h-2.5 w-2.5 rounded-pill bg-green" />
              <span>
                All {published.length} prediction{published.length === 1 ? '' : 's'}
                {feed?.finishedMs && <span className="text-ink-soft"> · checked {minsAgo(feed.finishedMs)} min ago</span>}
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              <Link to="/predictions/all" className={btn('secondary', 'md')}>All predictions</Link>
              {admin && (
                <button type="button" disabled={running} onClick={() => startScan()} className={btn('primary', 'md')}>
                  {running ? 'Checking…' : 'Scan now'}
                </button>
              )}
            </div>
          </div>
          <Picks feed={feed} fixtures={fixtures} loading={loading} day={day} onDay={setDay} />
          {held.length > 0 && (
            <section className="rounded-panel bg-panel-quieter px-6 py-5 bk-rise">
              <p className="text-xl font-extrabold">{held.length} pick{held.length === 1 ? '' : 's'} held back.</p>
              <p className="mt-1 font-medium text-ink-soft">
                booker didn't trust the price or the data. They are still graded.
              </p>
              <Link to="/predictions/held" className={`${btn('secondary', 'md', 'bg-panel')} mt-3.5`}>See why</Link>
            </section>
          )}
        </>
      )}

      {view === 'all' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3.5">
            <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">All predictions</h1>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={copyList} disabled={!published.length} className={btn('secondary', 'lg')}>
                <Icon d={ICONS.share} size={20} />Copy list
              </button>
              {admin && (
                <button type="button" disabled={running} onClick={() => startScan()} className={btn('primary', 'lg')}>
                  {running ? 'Checking…' : 'Scan now'}
                </button>
              )}
            </div>
          </div>
          <AllPredictions feed={feed} loading={loading} rows={rows} filters={filters}
            onFilter={onFilter} leagues={leagues} onClear={clearFilters} />
        </>
      )}

      {view === 'held' && <HeldBack held={held} record={heldRecord} loading={loading} />}

      {view !== 'picks' && (
        <button type="button" onClick={() => nav('/predictions')} className={`${btn('ghost', 'md')} self-start underline`}>
          Back to the day's picks
        </button>
      )}

      <Legal />
    </div>
  )
}

function Legal() {
  return (
    <p className="pt-2 text-[15px] font-medium text-ink-soft">
      18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
      <Link to="/how" className="underline">How booker works</Link>
    </p>
  )
}
