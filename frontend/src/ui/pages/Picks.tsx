// 01-picks: the day's best pick first, then every fixture that day grouped by league, then what booker
// held back. Picks come from /api/predictions, the fixture rows from /api/fixtures. Nothing is invented:
// a day with no pick says so.
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { basket, useBasket } from '../../lib/basket'
import { dayKey, kickTime, matchHref, splitTeams, type Feed, type FeedPick, type Fixture } from '../../lib/feed'
import { fmtOdds } from '../../lib/format'
import { useStatus } from '../../lib/status'
import { useToast } from '../../lib/toast'
import { ClubBadge } from '../ClubBadge'
import { Blocks, DayPicker } from '../parts'
import { clipPath } from '../shapes'

const DAYS = 5
const LEAGUE_LIMIT = 9

export interface PicksProps {
  feed: Feed | null
  fixtures: Fixture[]
  loading: boolean
  day: string
  onDay: (day: string) => void
}

/** Two crests, overlapping, as every match row and card in the design shows them. */
export function CrestPair({ home, away, homeId, awayId, size = 40 }: {
  home: string; away: string; homeId?: string | null; awayId?: string | null; size?: number
}) {
  return (
    <span className="flex flex-none">
      <ClubBadge name={home} teamId={homeId} size={size} />
      <span style={{ marginLeft: -8 }}><ClubBadge name={away} teamId={awayId} size={size} /></span>
    </span>
  )
}

export function Picks({ feed, fixtures, loading, day, onDay }: PicksProps) {
  const inSlip = useBasket()
  const toast = useToast()
  const { status } = useStatus()
  const published = useMemo(() => feed?.published ?? [], [feed])

  const days = useMemo(() => {
    const out: { value: string; name: string; sub?: string }[] = []
    for (let i = 0; i < DAYS; i++) {
      const d = new Date()
      d.setDate(d.getDate() + i)
      out.push({
        value: dayKey(d.getTime()),
        name: i === 0 ? 'Today' : d.toLocaleDateString([], { weekday: 'short' }),
        sub: d.toLocaleDateString([], { day: 'numeric', month: 'short' }),
      })
    }
    return out
  }, [])

  const dayPicks = useMemo(
    () => published.filter((p) => dayKey(p.startTime) === day).sort((a, b) => (b.edge ?? 0) - (a.edge ?? 0)),
    [published, day],
  )
  const best = dayPicks[0]
  const byEvent = useMemo(() => new Map(dayPicks.map((p) => [p.eventId, p])), [dayPicks])

  const dayFixtures = useMemo(
    () => fixtures.filter((f) => dayKey(f.startMs) === day && f.eventId !== best?.eventId)
      .sort((a, b) => a.startMs - b.startMs),
    [fixtures, day, best],
  )
  // Leagues booker published a pick in come first; the rest are context, and the long tail lives on the
  // fixtures page rather than running off the bottom of this one.
  const byLeague = useMemo(() => {
    const m = new Map<string, Fixture[]>()
    for (const f of dayFixtures) m.set(f.league, [...(m.get(f.league) ?? []), f])
    const picked = (g: Fixture[]) => (g.some((f) => byEvent.has(f.eventId)) ? 1 : 0)
    return [...m].sort((a, b) =>
      picked(b[1]) - picked(a[1]) || b[1].length - a[1].length || a[0].localeCompare(b[0]))
  }, [dayFixtures, byEvent])
  const shown = byLeague.slice(0, LEAGUE_LIMIT)
  const hidden = dayFixtures.length - shown.reduce((n, [, g]) => n + g.length, 0)

  // The next day that does have a pick, so a quiet day can point somewhere real.
  const nextDay = useMemo(() => {
    const after = days.filter((d) => d.value > day)
    return after.find((d) => published.some((p) => dayKey(p.startTime) === d.value))
  }, [days, day, published])

  const has = (p: FeedPick) =>
    inSlip.some((x) => x.eventId === p.eventId && x.outcomeId === p.outcomeId && x.marketId === p.marketId)
  const add = (p: FeedPick) => {
    if (has(p)) { basket.remove(p.eventId); return }
    const replaced = basket.get().some((x) => x.eventId === p.eventId)
    basket.add(p)
    toast(replaced ? 'Replaced the other pick from this match' : 'Added to your slip', 'ok')
  }

  if (loading && !feed) {
    return <div className="flex flex-col gap-4"><Blocks rows={1} height={230} /><Blocks rows={3} height={150} /></div>
  }

  return (
    <div className="flex flex-col gap-4">
      <DayPicker days={days} value={day} onChange={onDay} />

      {best ? <BestPick p={best} onAdd={() => add(best)} inSlip={has(best)} /> : (
        <section className="rounded-feature bg-panel px-8 py-7 bk-rise">
          <p className="text-2xl font-black tracking-[-0.03em]">
            No pick for {days.find((d) => d.value === day)?.name ?? 'this day'} yet.
          </p>
          <p className="mt-1 font-semibold text-ink-soft">{status?.schedule ? `booker checks again ${status.schedule}.` : 'booker checks again on its next scan.'}</p>
          {nextDay && (
            <button type="button" onClick={() => onDay(nextDay.value)}
              className="mt-4 h-[52px] rounded-pill bg-deep px-6 text-base font-bold text-white">
              Go to {nextDay.name}
            </button>
          )}
        </section>
      )}

      {byLeague.length > 0 && (
        <div className="grid items-start gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))' }}>
          {shown.map(([league, group], i) => (
            <section key={league} className="rounded-panel bg-panel pb-2 pl-2 pr-2 pt-3 bk-rise"
              style={{ animationDelay: `${Math.min(i, 6) * 0.05}s` }}>
              <h2 className="px-3.5 pb-1.5 pt-1 text-base font-bold text-ink-soft">{league}</h2>
              <ul className="flex flex-col">
                {group.map((f) => (
                  <MatchRow key={f.eventId} f={f} pick={byEvent.get(f.eventId)}
                    inSlip={(p) => has(p)} onAdd={add} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {hidden > 0 && (
        <Link to="/fixtures" className="self-start rounded-pill bg-panel px-5 py-3 font-bold text-ink no-underline">
          {hidden.toLocaleString()} more match{hidden === 1 ? '' : 'es'} on this day
        </Link>
      )}

      {byLeague.length === 0 && best == null && !loading && (
        <p className="font-semibold text-ink-soft">No matches listed for this day yet.</p>
      )}
    </div>
  )
}

function MatchRow({ f, pick, inSlip, onAdd }: {
  f: Fixture
  pick?: FeedPick
  inSlip: (p: FeedPick) => boolean
  onAdd: (p: FeedPick) => void
}) {
  const on = pick ? inSlip(pick) : false
  return (
    <li>
      <div className="flex items-center gap-3 rounded-[20px] px-3.5 py-2.5 transition-colors hover:bg-panel-quiet">
        <Link to={matchHref(f.eventId)} className="flex min-w-0 flex-1 items-center gap-3 text-ink no-underline">
          <CrestPair home={f.home} away={f.away} homeId={f.homeId} awayId={f.awayId} />
          <span className="min-w-0 flex-1 text-[17px] leading-[22px]">
            <span className="block truncate">{f.home}</span>
            <span className="block truncate">{f.away}</span>
          </span>
          <span className="font-semibold text-ink-soft">{kickTime(f.startMs)}</span>
        </Link>
        {pick && (
          <button type="button" aria-pressed={on} onClick={() => onAdd(pick)}
            title={`${pick.pick} at ${fmtOdds(pick.odds)}`}
            className={`h-10 flex-none rounded-pill px-3.5 text-sm font-bold tabular-nums transition-transform active:scale-95 ${
              on ? 'bg-green text-white' : 'bg-lime text-deep'
            }`}>
            {on ? 'In slip' : fmtOdds(pick.odds)}
          </button>
        )}
      </div>
    </li>
  )
}

/** The lime panel. One per screen, on the pick that matters most that day. */
function BestPick({ p, onAdd, inSlip }: { p: FeedPick; onAdd: () => void; inSlip: boolean }) {
  const [home, away] = splitTeams(p.fixture)
  const when = new Date(p.startTime)
  const chance = p.winProb != null ? Math.round(p.winProb * 100) : null
  const risky = (p.newsRisk ?? 0) >= 0.5
  return (
    <section className="flex flex-wrap items-center gap-x-10 gap-y-6 bg-lime px-8 py-7 text-ink bk-rise"
      style={{ borderRadius: 40 }}>
      <Link to={matchHref(p.eventId)} className="text-ink no-underline" style={{ flex: '1 1 340px' }}>
        <div className="font-bold">
          Best pick, {when.toLocaleDateString([], { weekday: 'long' })} {kickTime(p.startTime)}
        </div>
        <div className="mt-4 flex items-center gap-4 text-[34px] font-black leading-[38px] tracking-[-0.04em]">
          <ClubBadge name={home} teamId={p.homeId} size={58} roll="left" />
          <span className="min-w-0 break-words">{home}</span>
        </div>
        <div className="mt-2.5 flex items-center gap-4 text-[34px] font-black leading-[38px] tracking-[-0.04em]">
          <ClubBadge name={away} teamId={p.awayId} size={58} roll="right" />
          <span className="min-w-0 break-words">{away}</span>
        </div>
      </Link>

      {chance != null && (
        <div className="relative flex-none bk-pop" style={{ width: 190, height: 190 }}>
          <div aria-hidden="true" className="absolute inset-0 bg-deep bk-spin" style={{ clipPath: clipPath('sunny') }} />
          <div className="absolute inset-0 flex flex-col items-center justify-center font-black leading-none tracking-[-0.03em] text-lime"
            style={{ fontSize: 54 }}>
            {chance}%
            <span className="mt-1 text-sm font-semibold tracking-normal text-white">chance</span>
          </div>
        </div>
      )}

      <div style={{ flex: '1 1 280px', maxWidth: 380 }}>
        <button type="button" aria-pressed={inSlip} onClick={onAdd}
          className={`flex h-[72px] w-full items-center justify-between rounded-[36px] px-7 text-xl font-bold transition-transform active:scale-[.98] ${
            inSlip ? 'bg-green text-white' : 'bg-deep text-white'
          }`}>
          <span className="truncate">{inSlip ? 'In your slip' : p.pick}</span>
          <span className="ml-3 flex-none text-[28px] font-black text-lime">{fmtOdds(p.odds)}</span>
        </button>
        {risky ? (
          <div className="mt-3.5 flex items-center gap-2.5 font-semibold">
            <span className="rounded-pill bg-amber px-3 py-1 text-sm text-amber-ink">News risk</span>
            <span>Check the line-ups first.</span>
          </div>
        ) : p.edge != null && (
          <div className="mt-3.5 flex items-center gap-2.5 font-semibold">
            <span className="rounded-pill bg-deep px-3 py-1 text-sm text-lime">
              {p.edge >= 0 ? '+' : ''}{Math.round(p.edge * 100)}% edge
            </span>
            <span>Better than the price.</span>
          </div>
        )}
      </div>
    </section>
  )
}
