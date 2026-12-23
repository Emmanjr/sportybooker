// 10-fixtures, with 11 (a sport booker's model doesn't cover) and 12 (nothing listed) as the same page
// in different states. Everything comes from /api/fixtures: the days, the leagues, the kick-offs and
// SportyBet's own prices. A price here can go straight into the slip.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorText } from '../lib/api'
import { basket, useBasket } from '../lib/basket'
import { kickTime, matchHref } from '../lib/feed'
import { fmtOdds } from '../lib/format'
import { useOptions } from '../lib/options'
import { useToast } from '../lib/toast'
import type { Pick } from '../lib/types'
import { Blocks, Card, Chip, DayPicker, btn } from '../ui/parts'
import { CrestPair } from '../ui/pages/Picks'

interface Price { id: string; desc: string; odds: number }
interface Fixture {
  eventId: string; home: string; away: string; homeId?: string | null; awayId?: string | null
  country: string; league: string; startMs: number; day: string; predicted: boolean
  odds: Price[] | null
}
interface Feed {
  sport: string; days: { date: string; count: number }[]; fixtures: Fixture[]; rated: boolean
}

const COMMON = ['football', 'basketball', 'tennis', 'ice hockey', 'american football', 'baseball']
const SPORT_KEY = 'booker.fixtures.sport'
const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase())

/** SportyBet often repeats the country inside the league name ("Greece Cup" in Greece), so only prefix
 *  it when it adds something. */
const leagueName = (country: string, league: string) => {
  const c = (country || '').trim(), l = (league || '').trim()
  if (!c) return l
  if (!l) return c
  return l.toLowerCase().startsWith(c.toLowerCase()) ? l : `${c} ${l}`
}
const isoDay = (plus = 0) => {
  const d = new Date()
  d.setDate(d.getDate() + plus)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function dayName(iso: string): string {
  if (iso === isoDay()) return 'Today'
  if (iso === isoDay(1)) return 'Tomorrow'
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short' })
}
function dayNumber(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export default function Fixtures() {
  const { options } = useOptions()
  const toast = useToast()
  const inSlip = useBasket()
  const [sport, setSport] = useState(() => {
    try { return localStorage.getItem(SPORT_KEY) || 'football' } catch { return 'football' }
  })
  const [feed, setFeed] = useState<Feed | null>(null)
  const [busy, setBusy] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [day, setDay] = useState(isoDay())
  const [league, setLeague] = useState('')
  const [moreSports, setMoreSports] = useState(false)

  useEffect(() => {
    try { localStorage.setItem(SPORT_KEY, sport) } catch { /* private mode */ }
    let dead = false
    setBusy(true); setErr(null); setFeed(null)  // never show the last sport's games under this one's name
    api<Feed>(`/api/fixtures?sport=${encodeURIComponent(sport)}&days=7`)
      .then((d) => { if (!dead) { setFeed(d); setLeague('') } })
      .catch((e) => { if (!dead) { setFeed(null); setErr(errorText(e)) } })
      .finally(() => { if (!dead) setBusy(false) })
    return () => { dead = true }
  }, [sport])

  // Keep the chosen day if it still has games, otherwise fall to the first that does.
  useEffect(() => {
    if (feed && !feed.days.some((d) => d.date === day)) setDay(feed.days[0]?.date ?? isoDay())
  }, [feed]) // eslint-disable-line react-hooks/exhaustive-deps

  const onDay = useMemo(() => (feed?.fixtures ?? []).filter((f) => f.day === day), [feed, day])
  const leagues = useMemo(() => {
    const counts = new Map<string, number>()
    for (const f of onDay) {
      const name = leagueName(f.country, f.league)
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [onDay])
  const shown = league ? onDay.filter((f) => leagueName(f.country, f.league) === league) : onDay
  const grouped = useMemo(() => {
    const by = new Map<string, Fixture[]>()
    for (const f of shown) {
      const name = leagueName(f.country, f.league)
      by.set(name, [...(by.get(name) ?? []), f])
    }
    return [...by].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
  }, [shown])

  const allSports = options?.sports?.map((s) => s.name) ?? COMMON
  const sportChips = moreSports ? allSports : [...new Set([...COMMON, sport])]

  const has = (eventId: string, outcomeId: string) =>
    inSlip.some((x) => x.eventId === eventId && x.marketId === '1' && x.outcomeId === outcomeId)
  const add = (f: Fixture, o: Price) => {
    if (has(f.eventId, o.id)) { basket.remove(f.eventId); return }
    const leg: Pick = {
      eventId: f.eventId, marketId: '1', outcomeId: o.id, specifier: '',
      fixture: `${f.home} vs ${f.away}`, league: leagueName(f.country, f.league),
      startTime: new Date(f.startMs).toISOString(), market: 'Match result', pick: o.desc,
      odds: o.odds, bookProb: null, modelProb: null, edge: null,
      rulesNote: 'Added from the fixtures calendar, not from a booker pick.',
    }
    const replaced = basket.get().some((x) => x.eventId === f.eventId)
    basket.add(leg)
    toast(replaced ? 'Replaced the other pick from this match' : 'Added to your slip', 'ok')
  }

  return (
    <div data-bk className="flex flex-col gap-5">
      <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Fixtures</h1>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sport">
        {sportChips.map((s) => (
          <button key={s} type="button" aria-pressed={sport === s} onClick={() => setSport(s)}
            className={`h-[42px] rounded-pill px-4 font-bold ${sport === s ? 'bg-deep text-white' : 'bg-panel text-ink'}`}>
            {title(s)}
          </button>
        ))}
        {!moreSports && allSports.length > sportChips.length && (
          <button type="button" onClick={() => setMoreSports(true)}
            className="h-[42px] rounded-pill bg-panel px-4 font-bold text-ink-soft">More</button>
        )}
      </div>

      {err && <div className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</div>}

      {feed && feed.days.length > 0 && (
        <DayPicker value={day} onChange={(v) => { setDay(v); setLeague('') }}
          days={feed.days.map((d) => ({ value: d.date, name: dayName(d.date), sub: dayNumber(d.date) }))} />
      )}

      {feed && !feed.rated && shown.length > 0 && (
        <p className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">
          <strong className="font-extrabold">Prices only.</strong>{' '}
          booker's model knows football. For {title(sport)} you see SportyBet's prices.
        </p>
      )}

      {leagues.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" aria-pressed={!league} onClick={() => setLeague('')}
            className={`h-[38px] rounded-pill px-4 font-bold ${league ? 'bg-panel text-ink-soft' : 'bg-deep text-white'}`}>
            All leagues
          </button>
          {leagues.slice(0, 10).map(([name, n]) => (
            <button key={name} type="button" aria-pressed={league === name} onClick={() => setLeague(name)}
              className={`h-[38px] rounded-pill px-4 font-bold ${league === name ? 'bg-deep text-white' : 'bg-panel text-ink'}`}>
              {name} <span className="font-semibold opacity-60 tabular-nums">{n}</span>
            </button>
          ))}
        </div>
      )}

      {busy && <Blocks rows={2} height={200} />}

      {!busy && feed && shown.length === 0 && (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">No {title(sport).toLowerCase()} this week</h2>
          <p className="mt-2 font-medium text-ink-soft">
            SportyBet has nothing coming up. The season may be on a break.
          </p>
          {sport !== 'football' && (
            <button type="button" onClick={() => setSport('football')} className={`${btn('primary', 'md')} mt-4`}>
              Back to football
            </button>
          )}
        </Card>
      )}

      <div className="flex flex-col gap-4">
        {grouped.map(([name, list], i) => (
          <Card key={name} delay={Math.min(i, 6) * 0.05}>
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">{name}</h2>
              <span className="font-semibold text-ink-soft">{list.length} game{list.length === 1 ? '' : 's'}</span>
            </div>
            <ul className="flex flex-col">
              {list.map((f) => (
                <li key={f.eventId} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line py-3 last:border-0">
                  <Link to={matchHref(f.eventId)} className="flex min-w-0 items-center gap-3 text-ink no-underline" style={{ flex: '1 1 280px' }}>
                    <CrestPair home={f.home} away={f.away} homeId={f.homeId} awayId={f.awayId} size={36} />
                    <span className="min-w-0 flex-1 text-[17px] leading-[22px]">
                      <span className="block truncate">{f.home}</span>
                      <span className="block truncate">{f.away}</span>
                    </span>
                    <span className="flex-none font-semibold text-ink-soft">{kickTime(f.startMs)}</span>
                    {f.predicted && <Chip tone="lime">Pick</Chip>}
                  </Link>
                  {f.odds?.length ? (
                    <span className="flex flex-none flex-wrap gap-1.5">
                      {f.odds.map((o) => {
                        const on = has(f.eventId, o.id)
                        return (
                          <button key={o.id || o.desc} type="button" aria-pressed={on}
                            disabled={!o.id} onClick={() => add(f, o)}
                            title={o.id ? `${o.desc} at ${fmtOdds(o.odds)}` : 'This price cannot be added'}
                            className={`flex h-11 w-[104px] items-center justify-between rounded-2xl px-3 text-sm transition-transform active:scale-95 ${
                              on ? 'bg-green text-white' : 'bg-panel-quieter text-ink'
                            }`}>
                            <span className="truncate font-semibold">{o.desc}</span>
                            <span className="ml-1.5 font-black tabular-nums">{fmtOdds(o.odds)}</span>
                          </button>
                        )
                      })}
                    </span>
                  ) : <span className="font-semibold text-ink-soft">No prices</span>}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>

      {shown.length > 0 && (
        <p className="font-semibold text-ink-soft">
          {shown.length} game{shown.length === 1 ? '' : 's'}. Tap a price to add it to your slip, or open a match
          to see what booker thinks.
        </p>
      )}

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}
