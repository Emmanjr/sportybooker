// 14-find-a-team and 15-team. The teams you follow, the ones booker has picks on today, and one team's
// page: its ratings against the league average, its last ten, booker's record on it and what is next.
// All of it from /api/team, /api/watchlist and /api/search.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAccount } from '../../lib/account'
import { api, errorText } from '../../lib/api'
import { matchHref } from '../../lib/feed'
import { useToast } from '../../lib/toast'
import { ClubBadge } from '../ClubBadge'
import { Blocks, Card, Chip, FormDots, StatTile, btn } from '../parts'
import { CrestPair } from './Picks'

export interface WatchItem {
  id: string; name: string; league: string | null
  next: { eventId: string; opponent: string; home: boolean; startMs: number; value: number | null } | null
}

interface TeamView {
  id: string; name: string; league: string | null
  rating: { attack: number; defence: number; matches: number } | null
  trend: { attack: number; defence: number } | null
  form: { r: string; score: string; ms: number; home: boolean }[]
  booker: { picks: number; graded: number; hitRate: number | null; expected: number | null; units: number }
  next: {
    eventId: string; home: string; away: string; startMs: number; league: string
    model: { home?: number; draw?: number; away?: number } | null
    booker: { pick: string; edge: number; odds: number } | null; rated: boolean
  }[]
  following: boolean
}

const when = (ms: number) =>
  new Date(ms).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })

/** 14: the list you land on before you pick a team. */
export function FindATeam({ watch, onOpenSearch }: { watch: WatchItem[]; onOpenSearch: () => void }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Teams</h1>
        <button type="button" onClick={onOpenSearch} className={btn('primary', 'md')}>Find a team</button>
      </div>

      <Card>
        <div className="mb-3.5 flex items-center justify-between gap-3">
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Teams you follow</h2>
          <span className="font-semibold text-ink-soft">{watch.length}</span>
        </div>
        {watch.length === 0 ? (
          <p className="font-medium text-ink-soft">
            Follow a team and you'll get an alert when it has a pick.
          </p>
        ) : (
          <ul className="flex flex-col">
            {watch.map((w) => (
              <li key={w.id}>
                <Link to={`/team/${encodeURIComponent(w.id)}`}
                  className="flex items-center gap-3.5 rounded-[22px] px-3.5 py-2.5 text-ink no-underline hover:bg-panel-quiet">
                  <ClubBadge name={w.name} teamId={w.id} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-extrabold">{w.name}</span>
                    <span className="block truncate font-medium text-ink-soft">
                      {w.next
                        ? `${w.next.opponent} ${w.next.home ? 'at home' : 'away'}, ${when(w.next.startMs)}`
                        : 'No fixture in the scan window'}
                    </span>
                  </span>
                  {w.next?.value != null && <Chip tone="lime">Has a pick</Chip>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

/** 15: one team. */
export function TeamPage({ id, onFollow }: { id: string; onFollow: () => void }) {
  const [t, setT] = useState<TeamView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const toast = useToast()
  const { refreshAlerts } = useAccount()

  useEffect(() => {
    let on = true
    setT(null); setErr(null)
    api<TeamView>(`/api/team/${encodeURIComponent(id)}`)
      .then((x) => on && setT(x))
      .catch((e) => on && setErr(errorText(e)))
    return () => { on = false }
  }, [id])

  if (err) {
    return <Card><h1 className="text-[28px] font-black tracking-[-0.03em]">Couldn't load this team</h1>
      <p className="mt-2 font-medium text-ink-soft">{err}</p></Card>
  }
  if (!t) return <Blocks rows={2} height={180} />

  const w = t.form.filter((f) => f.r === 'W').length
  const dr = t.form.filter((f) => f.r === 'D').length
  const l = t.form.filter((f) => f.r === 'L').length
  const pct = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 100)}%`)

  async function follow() {
    if (!t) return
    try {
      await api('/api/watchlist', { teamId: t.id, name: t.name, league: t.league, on: !t.following })
      setT({ ...t, following: !t.following })
      onFollow()
      refreshAlerts()
      toast(t.following ? `Unfollowed ${t.name}` : `Following ${t.name}`, 'ok')
    } catch (e) { toast(errorText(e), 'err') }
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-wrap items-center gap-x-6 gap-y-4 bk-rise">
        <ClubBadge name={t.name} teamId={t.id} size={92} roll="left" />
        <div className="min-w-0" style={{ flex: '1 1 300px' }}>
          <h1 className="text-[42px] font-black leading-[46px] tracking-[-0.045em]">{t.name}</h1>
          <p className="mt-1 font-semibold text-ink-soft">
            {t.league ?? 'League not in this scan'}
            {t.form.length > 0 && `. ${w} win${w === 1 ? '' : 's'}, ${dr} draw${dr === 1 ? '' : 's'}, ${l} loss${l === 1 ? '' : 'es'} in the last ${t.form.length}.`}
          </p>
          <div className="mt-3"><FormDots form={t.form.map((f) => f.r).join('')} size={28} /></div>
        </div>
        <button type="button" onClick={follow} aria-pressed={t.following}
          className={btn(t.following ? 'primary' : 'lime', 'lg')}>
          {t.following ? 'Following' : 'Follow'}
        </button>
      </section>

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
        <StatTile tone="lime" value={t.rating ? t.rating.attack.toFixed(2) : '–'} label="Attack"
          sub={t.trend
            ? `${t.trend.attack >= 0 ? 'Up' : 'Down'} ${Math.abs(t.trend.attack).toFixed(2)} in 30 days`
            : 'Fitted to the whole season'} />
        <StatTile tone="mint" delay={0.05} value={t.rating ? t.rating.defence.toFixed(2) : '–'} label="Defence"
          sub={t.trend
            ? `${t.trend.defence >= 0 ? 'Up' : 'Down'} ${Math.abs(t.trend.defence).toFixed(2)} in 30 days`
            : '1.00 is the league average'} />
        <StatTile delay={0.1} value={t.booker.picks} label={`booker pick${t.booker.picks === 1 ? '' : 's'}`}
          sub={t.booker.graded
            ? `${pct(t.booker.hitRate)} won vs ${pct(t.booker.expected)} expected · ${t.booker.units >= 0 ? '+' : ''}${t.booker.units.toFixed(1)} units`
            : 'None settled yet'} />
      </div>

      {t.form.length > 0 && (
        <Card>
          <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Last {t.form.length} results</h2>
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))' }}>
            {t.form.map((f, i) => (
              <div key={`${f.ms}-${i}`} title={new Date(f.ms).toLocaleDateString()}
                className={`grid place-items-center gap-0.5 rounded-[20px] py-3 ${
                  f.r === 'W' ? 'bg-mint' : f.r === 'L' ? 'bg-coral' : 'bg-panel-quieter'
                }`}>
                <b className="text-xl font-black tabular-nums">{f.score}</b>
                <span className="text-sm font-semibold text-ink-soft">{f.home ? 'Home' : 'Away'}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Next matches</h2>
        {t.next.length === 0 ? (
          <p className="font-medium text-ink-soft">No fixture in the current scan window.</p>
        ) : (
          <ul className="flex flex-col">
            {t.next.map((f) => (
              <li key={f.eventId}>
                <Link to={matchHref(f.eventId)}
                  className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[22px] px-3.5 py-2.5 text-ink no-underline hover:bg-panel-quiet">
                  <CrestPair home={f.home} away={f.away} size={36} />
                  <span className="min-w-0 flex-1 text-[17px] leading-[22px]">
                    <span className="block truncate">{f.home}</span>
                    <span className="block truncate">{f.away}</span>
                  </span>
                  <span className="font-semibold text-ink-soft">{when(f.startMs)}</span>
                  {f.booker
                    ? <Chip tone="lime">{f.booker.pick} · {f.booker.edge >= 0 ? '+' : ''}{Math.round(f.booker.edge * 100)}%</Chip>
                    : <Chip>{f.rated ? 'Rated, no value' : 'Not rated yet'}</Chip>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
