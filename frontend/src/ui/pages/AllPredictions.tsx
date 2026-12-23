// 02-all-predictions: every published pick with the numbers behind it, plus the filters. The three bars
// are booker's blended chance, the stats-only model and SportyBet's own price, all from /api/predictions.
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { basket, useBasket } from '../../lib/basket'
import { kickTime, matchHref, priceHref, splitTeams, type Feed, type FeedPick, type Withdrawn } from '../../lib/feed'
import { fmtOdds } from '../../lib/format'
import { useToast } from '../../lib/toast'
import { ClubBadge } from '../ClubBadge'
import { Blocks, Card, Chip, FormDots, ProbBar, StatTile, btn } from '../parts'
import { CrestPair } from './Picks'

export type DayFilter = 'all' | 'today' | 'tomorrow' | 'weekend'
export type Rank = 'edge' | 'conf'

export const MARKETS: [string, string][] = [
  ['all', 'All markets'], ['1', 'Match result'], ['10', 'Double chance'], ['11', 'Draw no bet'], ['18', 'Goals'],
]

export function dayOf(iso: string): DayFilter[] {
  const d = new Date(iso), t = new Date(), m = new Date()
  m.setDate(t.getDate() + 1)
  const out: DayFilter[] = ['all']
  if (d.toDateString() === t.toDateString()) out.push('today')
  if (d.toDateString() === m.toDateString()) out.push('tomorrow')
  if (d.getDay() === 0 || d.getDay() === 6) out.push('weekend')
  return out
}

export interface Filters {
  day: DayFilter; league: string; market: string; minConf: number; rank: Rank
}

export interface AllPredictionsProps {
  feed: Feed | null
  loading: boolean
  rows: FeedPick[]
  filters: Filters
  onFilter: (next: Partial<Filters>) => void
  leagues: string[]
  onClear: () => void
}

const sel = 'h-[46px] min-w-0 rounded-pill border border-line-strong bg-panel px-4 font-semibold text-ink'

export function AllPredictions({ feed, loading, rows, filters, onFilter, leagues, onClear }: AllPredictionsProps) {
  const rec = feed?.record
  const avgEdge = rows.length ? rows.reduce((a, p) => a + (p.edge ?? 0), 0) / rows.length : null
  const held = feed?.held ?? []
  const gone = (feed?.withdrawn ?? []).filter((w) => w.noLongerValue)

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
        <StatTile tone="lime" value={rows.length} label="Picks live"
          sub={feed?.fixtures ? `${feed.fixtures.toLocaleString()} matches checked` : 'Waiting for the next scan'} />
        <StatTile tone="mint" delay={0.05}
          value={avgEdge == null ? '–' : `${avgEdge >= 0 ? '+' : ''}${Math.round(avgEdge * 100)}%`}
          label={<>Average edge <Link to="/how" className="underline">What's this?</Link></>}
          sub="Better than the price" />
        <StatTile delay={0.1}
          value={rec?.hitRate == null ? '–' : `${Math.round(rec.hitRate * 100)}%`}
          label="Won, last 30 days"
          sub={rec?.expected == null ? 'Nothing settled yet' : `${Math.round(rec.expected * 100)}% expected`} />
        <StatTile delay={0.15}
          value={rec?.settled ? (rec.profit >= 0 ? '+' : '−') + Math.abs(rec.profit).toFixed(1) : '–'}
          label="Units, last 30 days"
          sub={rec?.worstWeek == null ? '1 unit on every published pick' : `Worst week ${rec.worstWeek.toFixed(1)}`} />
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex flex-wrap gap-1 rounded-pill bg-panel p-1">
          {([['all', 'All'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['weekend', 'Weekend']] as [DayFilter, string][])
            .map(([v, l]) => (
              <button key={v} type="button" aria-pressed={filters.day === v} onClick={() => onFilter({ day: v })}
                className={`h-[38px] rounded-pill px-4 font-bold ${filters.day === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                {l}
              </button>
            ))}
        </div>
        <select aria-label="League" style={{ width: 190 }} className={sel} value={filters.league} onChange={(e) => onFilter({ league: e.target.value })}>
          <option value="all">All leagues</option>
          {leagues.map((l) => <option key={l} value={l}>{l}</option>)}
          {filters.league !== 'all' && !leagues.includes(filters.league) && <option value={filters.league}>{filters.league}</option>}
        </select>
        <select aria-label="Market" style={{ width: 170 }} className={sel} value={filters.market} onChange={(e) => onFilter({ market: e.target.value })}>
          {MARKETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select aria-label="Confidence" style={{ width: 190 }} className={sel} value={filters.minConf} onChange={(e) => onFilter({ minConf: +e.target.value })}>
          <option value={1}>Any confidence</option>
          <option value={3}>Medium or better</option>
          <option value={4}>High or better</option>
        </select>
        <div className="flex flex-wrap gap-1 rounded-pill bg-panel p-1">
          {([['edge', 'Best edge'], ['conf', 'Safest']] as [Rank, string][]).map(([v, l]) => (
            <button key={v} type="button" aria-pressed={filters.rank === v} onClick={() => onFilter({ rank: v })}
              className={`h-[38px] rounded-pill px-4 font-bold ${filters.rank === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
              {l}
            </button>
          ))}
        </div>
      </div>

      {loading && !feed ? <Blocks rows={2} height={280} /> : rows.length === 0 ? (
        <Card>
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">No picks for these filters</h2>
          <p className="mt-2 font-medium text-ink-soft">
            {(feed?.published?.length ?? 0) > 0
              ? `${feed?.published?.length} published in the last scan. Try another day, league or market.`
              : 'booker publishes a pick only when the price is clearly worth it. Nothing qualified in the last scan.'}
          </p>
          {(feed?.published?.length ?? 0) > 0 && (
            <button type="button" className={`${btn('secondary', 'md')} mt-4`} onClick={onClear}>Clear filters</button>
          )}
        </Card>
      ) : (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(460px, 100%), 1fr))' }}>
          {rows.map((p, i) => <PickCard key={`${p.eventId}-${p.outcomeId}`} p={p} delay={Math.min(i, 8) * 0.05} />)}
        </div>
      )}

      <div className="flex flex-wrap items-start gap-4">
        {held.length > 0 && (
          <div className="flex min-w-0 flex-col gap-4" style={{ flex: '999 1 520px' }}>
            <Card>
              <div className="mb-3.5 flex items-center justify-between gap-3">
                <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Held back today</h2>
                <Link to="/predictions/held" className={btn('secondary', 'md')}>See all {held.length}</Link>
              </div>
              <p className="font-medium">booker found a gap but didn't trust it. These are still graded.</p>
            </Card>
          </div>
        )}
        {gone.length > 0 && (
          <div className="flex min-w-0 flex-col gap-4" style={{ flex: '1 1 440px' }}>
            <Card delay={0.2}>
              <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">No longer worth it</h2>
              <ul className="flex flex-col gap-4">
                {gone.slice(0, 4).map((w) => <GoneRow key={`${w.eventId}${w.outcomeId}`} w={w} />)}
              </ul>
              <p className="mt-3 font-medium text-ink-soft">It still counts in the record.</p>
            </Card>
          </div>
        )}
      </div>
    </div>
  )
}

function GoneRow({ w }: { w: Withdrawn }) {
  const [home, away] = splitTeams(w.fixture)
  return (
    <li>
      <Link to={priceHref(w)} className="flex items-center gap-3.5 text-ink no-underline">
        <CrestPair home={home} away={away} size={42} />
        <span className="flex-1">
          <span className="block font-extrabold">{w.pick}</span>
          <span className="block font-medium text-ink-soft">
            The price fell from {fmtOdds(w.publishedOdds)} to {fmtOdds(w.odds)}. Fair is {fmtOdds(w.fair)}.
          </span>
        </span>
        <Chip tone="amber">Withdrawn</Chip>
      </Link>
    </li>
  )
}

export function PickCard({ p, delay }: { p: FeedPick; delay?: number }) {
  const [home, away] = splitTeams(p.fixture)
  const toast = useToast()
  const inSlip = useBasket().some((x) => x.eventId === p.eventId && x.outcomeId === p.outcomeId && x.marketId === p.marketId)
  const moved = p.publishedOdds != null && Math.abs(p.publishedOdds - p.odds) >= 0.005
  const factors = useMemo(() => (p.why ? [] : (p.factors ?? []).slice(0, 4)), [p])
  const add = () => {
    if (inSlip) { basket.remove(p.eventId); return }
    const replaced = basket.get().some((x) => x.eventId === p.eventId)
    basket.add(p)
    toast(replaced ? 'Replaced the other pick from this match' : 'Added to your slip', 'ok')
  }

  return (
    <Card delay={delay}>
      <div className="flex items-center justify-between gap-2.5 font-semibold text-ink-soft">
        <span className="truncate">
          {p.league}, {new Date(p.startTime).toLocaleDateString([], { weekday: 'short' })} {kickTime(p.startTime)}
        </span>
        {moved ? <Chip tone="amber">Was {fmtOdds(p.publishedOdds)}</Chip>
          : p.edge != null && <Chip tone="lime">{p.edge >= 0 ? '+' : ''}{Math.round(p.edge * 100)}% edge</Chip>}
      </div>

      <div className="mt-3 grid gap-2.5">
        {([[home, p.homeId, p.formHome], [away, p.awayId, p.formAway]] as const).map(([name, id, form], i) => (
          <div key={i} className="flex items-center gap-3">
            <ClubBadge name={name} teamId={id} size={42} />
            <strong className="min-w-0 flex-1 truncate text-[21px] font-extrabold tracking-[-0.02em]">{name}</strong>
            <FormDots form={form} />
          </div>
        ))}
      </div>

      <div className="mt-3 grid gap-2.5">
        <ProbBar label="booker" value={p.winProb} tone="var(--color-green)" />
        <ProbBar label="Stats only" value={p.modelProb} tone="var(--color-deep)" />
        <ProbBar label="SportyBet" value={p.bookProb} tone="#8AA394" />
      </div>

      {p.why ? (
        <p className="mt-3.5 rounded-[20px] bg-panel-quiet px-4 py-3.5 font-medium">{p.why}</p>
      ) : factors.length > 0 && (
        <dl className="mt-3.5 flex flex-col gap-1.5 rounded-[20px] bg-panel-quiet px-4 py-3.5 font-medium">
          {factors.map((f) => (
            <div key={f.k} className="flex flex-wrap gap-x-2">
              <dt className="font-bold">{f.k}</dt>
              <dd className="min-w-0 flex-1">{f.v}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="mt-4 flex gap-2">
        <button type="button" aria-pressed={inSlip} onClick={add}
          className={`${btn('primary', 'lg')} flex-1 justify-between ${inSlip ? 'bg-green' : ''}`}>
          <span className="truncate">{inSlip ? 'In your slip' : p.pick}</span>
          <span className="ml-3 flex-none text-[22px] font-black text-lime">{fmtOdds(p.odds)}</span>
        </button>
        <Link to={matchHref(p.eventId)} className={btn('secondary', 'lg')}>Match</Link>
      </div>
    </Card>
  )
}
