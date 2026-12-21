// Fixtures: what's on, day by day, for any sport booker can see. Browsing only — every match links to its
// own page, where the model's view and "add to slip" already live.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState, Icon, ICONS, PageHead, kickoff } from '../components/bk'
import { Msg, Spinner } from '../components/ui'
import { api, errorText } from '../lib/api'
import { fmtOdds } from '../lib/format'
import { useOptions } from '../lib/options'
import { isoDay } from './Build'

interface Fixture {
  eventId: string
  home: string
  away: string
  country: string
  league: string
  startMs: number
  day: string
  predicted: boolean
  odds: { desc: string; odds: number }[] | null
}

interface Feed {
  sport: string
  days: { date: string; count: number }[]
  fixtures: Fixture[]
  rated: boolean
}

const COMMON = ['football', 'basketball', 'tennis', 'ice hockey', 'american football', 'baseball']
const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase())
const DAY_KEY = 'booker.fixtures.sport'

function dayLabel(iso: string): string {
  if (iso === isoDay()) return 'Today'
  if (iso === isoDay(1)) return 'Tomorrow'
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}

export default function Fixtures() {
  const { options } = useOptions()
  const [sport, setSport] = useState(() => {
    try { return localStorage.getItem(DAY_KEY) || 'football' } catch { return 'football' }
  })
  const [feed, setFeed] = useState<Feed | null>(null)
  const [busy, setBusy] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [day, setDay] = useState<string>(isoDay())
  const [league, setLeague] = useState<string>('')
  const [moreSports, setMoreSports] = useState(false)

  useEffect(() => {
    try { localStorage.setItem(DAY_KEY, sport) } catch { /* private mode */ }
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
    if (!feed) return
    if (!feed.days.some((d) => d.date === day)) setDay(feed.days[0]?.date ?? isoDay())
  }, [feed]) // eslint-disable-line react-hooks/exhaustive-deps

  const onDay = useMemo(() => (feed?.fixtures ?? []).filter((f) => f.day === day), [feed, day])
  const leagues = useMemo(() => {
    const counts = new Map<string, number>()
    for (const f of onDay) {
      const name = `${f.country} ${f.league}`
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [onDay])
  const shown = league ? onDay.filter((f) => `${f.country} ${f.league}` === league) : onDay
  const grouped = useMemo(() => {
    const by = new Map<string, Fixture[]>()
    for (const f of shown) {
      const name = `${f.country} ${f.league}`
      by.set(name, [...(by.get(name) ?? []), f])
    }
    return [...by].sort((a, b) => a[0].localeCompare(b[0]))
  }, [shown])

  const allSports = options?.sports?.map((s) => s.name) ?? COMMON
  const sportChips = moreSports ? allSports : [...new Set([...COMMON, sport])]

  return (
    <>
      <PageHead title="Fixtures" sub="Everything coming up, day by day. Open a match for booker's view of it." />

      <div className="fx-bar">
        <div className="chips-row" role="group" aria-label="Sport">
          {sportChips.map((s) => (
            <button key={s} type="button" className={`chip${sport === s ? ' on' : ''}`} onClick={() => setSport(s)}>
              {title(s)}
            </button>
          ))}
          {!moreSports && allSports.length > sportChips.length && (
            <button type="button" className="chip" onClick={() => setMoreSports(true)}>More sports…</button>
          )}
        </div>
        {busy && <span className="t3" style={{ fontSize: 12.5, display: 'inline-flex', gap: 6, alignItems: 'center' }}><Spinner />Loading {title(sport)} fixtures…</span>}
      </div>

      {err && <Msg tone="err">{err}</Msg>}

      {feed && !!feed.days.length && (
        <div className="fx-days" role="tablist" aria-label="Day">
          {feed.days.map((d) => (
            <button key={d.date} type="button" role="tab" aria-selected={d.date === day}
              className={`fx-day${d.date === day ? ' on' : ''}`} onClick={() => { setDay(d.date); setLeague('') }}>
              <b>{dayLabel(d.date)}</b>
              <span>{d.count} game{d.count === 1 ? '' : 's'}</span>
            </button>
          ))}
        </div>
      )}

      {feed && leagues.length > 1 && (
        <div className="chips-row" style={{ marginTop: 2 }}>
          <button type="button" className={`chip${league ? '' : ' on'}`} onClick={() => setLeague('')}>All competitions</button>
          {leagues.slice(0, 12).map(([name, n]) => (
            <button key={name} type="button" className={`chip${league === name ? ' on' : ''}`} onClick={() => setLeague(name)}>
              {name}<span className="n">{n}</span>
            </button>
          ))}
        </div>
      )}

      {!busy && feed && !shown.length && (
        <section className="card">
          <EmptyState title={`No ${title(sport)} fixtures in the next week`} icon={ICONS.leagues}>
            <p>SportyBet isn't listing any upcoming games for this sport right now. Try another sport.</p>
          </EmptyState>
        </section>
      )}

      <div className="fx-groups">
        {busy && [0, 1].map((i) => <div key={i} className="sk" style={{ height: 150, borderRadius: 12 }} />)}
        {grouped.map(([name, list]) => (
          <section className="card fx-group" key={name}>
            <div className="fx-group-h">
              <h2>{name}</h2>
              <span className="t3">{list.length} game{list.length === 1 ? '' : 's'}</span>
            </div>
            {list.map((f) => {
              const ko = kickoff(f.startMs)
              return (
                <Link className="fx-row" key={f.eventId} to={`/match/${encodeURIComponent(f.eventId)}`}>
                  <span className="fx-ko mono">{ko.time}</span>
                  <span className="fx-teams-l">
                    <b>{f.home}</b> <span className="t3">v</span> <b>{f.away}</b>
                    {f.predicted && <span className="badge b-pos">booker has a pick</span>}
                  </span>
                  {f.odds?.length ? (
                    <span className="fx-odds">
                      {f.odds.map((o) => (
                        <span key={o.desc} title={o.desc}><i>{o.desc.slice(0, 4)}</i>{fmtOdds(o.odds)}</span>
                      ))}
                    </span>
                  ) : <span className="fx-odds t3">no prices</span>}
                  <Icon d={ICONS.chevron} size={16} className="fx-go" />
                </Link>
              )
            })}
          </section>
        ))}
      </div>

      {feed && !feed.rated && !!shown.length && (
        <div className="note-box">
          booker's stats model only covers football, so there are no predictions for {title(sport)} — these are
          SportyBet's own prices.
        </div>
      )}
    </>
  )
}
