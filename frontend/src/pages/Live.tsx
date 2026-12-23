// 05-live and 06-live-nothing-on: the games that are on now, what they mean for your tickets, and what
// is next. Scores come from SportyBet's live feed every 30 seconds, and finished games settle on their
// own from the official final score.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { celebrate } from '../components/fx'
import { api, errorText } from '../lib/api'
import { kickTime, matchHref, splitTeams } from '../lib/feed'
import { KIND, fmtOdds, fmtTotal } from '../lib/format'
import { useStatus } from '../lib/status'
import { ClubBadge } from '../ui/ClubBadge'
import { CopyButton, Blocks, Card, Chip, btn } from '../ui/parts'

const REFRESH_MS = 30_000

interface LiveState {
  phase: string; minute?: string; score?: string; state?: string | null
  provisional?: boolean; locked?: boolean
}
interface LivePred {
  eventId: string; fixture: string; league: string; market: string; pick: string; odds: number
  winProb: number | null; edge: number | null; startMs: number; live: LiveState
}
interface LiveLeg {
  fixture: string; league?: string; pick: string; market: string; odds: number | null
  start_ms: number; live: LiveState
}
interface LiveSlip {
  id: number; kind: string; share_code?: string; total_odds?: number; placed?: boolean
  stake?: number | null; liveStatus: string; legsWon: number; legsLive: number; legs: LiveLeg[]
}
interface LiveData {
  updated: number; slips: LiveSlip[]; predictions?: LivePred[]
  lastSettle?: { at: number; legsSettled: number } | null
}

type Tone = 'quiet' | 'lime' | 'amber' | 'coral' | 'green'

/** Won / On track / Behind / Level / Lost / Not started, in booker's own words. */
function status(l: LiveState): [string, Tone] {
  if (l.phase === 'settled' || (l.phase === 'ended' && l.state)) {
    const s = l.state ?? ''
    if (s.includes('won')) return ['Won', 'green']
    if (s.includes('lost')) return ['Lost', 'coral']
    return ['Void', 'quiet']
  }
  if (l.phase === 'live') {
    if (l.locked && l.state === 'won') return ['Won', 'green']
    if (l.locked && l.state === 'lost') return ['Lost', 'coral']
    if (l.state === 'winning') return ['On track', 'lime']
    if (l.state === 'losing') return ['Behind', 'coral']
    return ['Level', 'quiet']
  }
  if (l.phase === 'starting') return ['Kick-off', 'amber']
  if (l.phase === 'awaiting' || l.phase === 'ended') return ['Waiting for the result', 'quiet']
  return ['Not started', 'quiet']
}

function Clock({ l, startMs }: { l: LiveState; startMs: number }) {
  if (l.phase === 'live') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-pill bg-delete px-3 py-1 text-sm font-bold text-white">
        <span aria-hidden="true" className="bk-pulse h-1.5 w-1.5 rounded-pill bg-white" />
        {l.minute || 'LIVE'}
      </span>
    )
  }
  if (l.phase === 'upcoming') {
    return (
      <span className="font-semibold text-ink-soft tabular-nums">
        {new Date(startMs).toLocaleDateString([], { weekday: 'short' })} {kickTime(startMs)}
      </span>
    )
  }
  if (l.phase === 'settled' || l.phase === 'ended') return <Chip>Full time</Chip>
  return <Chip tone="amber">{l.phase === 'starting' ? 'Kick-off' : 'Waiting'}</Chip>
}

export default function Live() {
  const [data, setData] = useState<LiveData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { setLiveCount } = useStatus()
  const prevWon = useRef<Set<string> | null>(null)

  const load = useCallback(async () => {
    try {
      const d = await api<LiveData>('/api/live')
      // A soft celebration the moment something turns Won while you are watching.
      const wonNow = new Set<string>()
      ;(d.predictions ?? []).forEach((p) => { if (status(p.live)[0] === 'Won') wonNow.add(`p:${p.eventId}`) })
      d.slips.forEach((s) => s.legs.forEach((l, i) => { if (status(l.live)[0] === 'Won') wonNow.add(`s:${s.id}:${i}`) }))
      if (prevWon.current) {
        for (const k of wonNow) if (!prevWon.current.has(k)) { celebrate(); break }
      }
      prevWon.current = wonNow
      setData(d)
      setError(null)
      setLiveCount((d.predictions ?? []).filter((p) => p.live.phase === 'live').length
        + d.slips.filter((s) => s.legsLive).length)
    } catch (e) { setError(errorText(e)) }
  }, [setLiveCount])

  useEffect(() => {
    load()
    const t = window.setInterval(() => { if (!document.hidden) load() }, REFRESH_MS)
    return () => window.clearInterval(t)
  }, [load])

  const preds = data?.predictions ?? []
  const inPlay = preds.filter((p) => p.live.phase === 'live')
  const justFinished = preds.filter((p) => p.live.phase === 'ended' || p.live.phase === 'settled')
  const upNext = preds.filter((p) => p.live.phase === 'upcoming' || p.live.phase === 'starting')
  const nothing = !inPlay.length && !justFinished.length && !data?.slips.length

  return (
    <div data-bk className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="flex items-center gap-3 text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          Live
          {inPlay.length > 0 && <span aria-hidden="true" className="bk-pulse h-3 w-3 rounded-pill bg-delete" />}
        </h1>
        <div className="flex flex-wrap items-center gap-3">
          {data && (
            <span className="font-semibold text-ink-soft">
              Updated {new Date(data.updated).toLocaleTimeString()}
            </span>
          )}
          <button type="button" onClick={load} className={btn('secondary', 'md')}>Refresh</button>
        </div>
      </div>

      {error && <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{error}</p>}

      {!data && !error && <Blocks rows={2} height={200} />}

      {data && nothing && (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">Nothing on right now</h2>
          <p className="mt-2 font-medium text-ink-soft">
            {upNext[0]
              ? `Your next match kicks off ${new Date(upNext[0].startMs).toLocaleDateString([], { weekday: 'long' })} at ${kickTime(upNext[0].startMs)}.`
              : 'Published predictions show up here from three hours before kick-off until they finish.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {upNext[0]
              ? <Link to={matchHref(upNext[0].eventId)} className={btn('primary', 'md')}>See the match</Link>
              : <Link to="/predictions" className={btn('primary', 'md')}>See today's picks</Link>}
          </div>
        </Card>
      )}

      {inPlay.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">On now</h2>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))' }}>
            {inPlay.map((p) => <PredCard key={p.eventId} p={p} big />)}
          </div>
        </section>
      )}

      {justFinished.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Just finished</h2>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))' }}>
            {justFinished.map((p) => <PredCard key={p.eventId} p={p} />)}
          </div>
        </section>
      )}

      {!!data?.slips.length && (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Your tickets right now</h2>
            <span className="font-semibold text-ink-soft">
              {data.slips.length} open · {data.slips.filter((s) => s.placed).length} placed
            </span>
          </div>
          {data.slips.map((s) => (
            <Card key={s.id}>
              <div className="flex flex-wrap items-center gap-3">
                <b className="text-lg">{s.legs.length} match{s.legs.length === 1 ? '' : 'es'} at {s.total_odds ? fmtTotal(s.total_odds) : '–'}</b>
                <span className="font-semibold text-ink-soft">{KIND[s.kind] ?? s.kind}</span>
                {s.share_code && <CopyButton className="h-10 rounded-pill bg-panel-quieter px-4 font-bold tracking-[0.1em]" text={s.share_code} />}
                {s.placed ? <Chip tone="green">Placed</Chip>
                  : <Link to="/mybets/slips" className="font-semibold underline">Not marked placed</Link>}
                <span className="flex-1" />
                <span className="font-semibold text-ink-soft">
                  {s.legsWon} of {s.legs.length} through{s.legsLive ? `, ${s.legsLive} live` : ''}
                </span>
              </div>
              <ul className="mt-3 flex flex-col">
                {s.legs.map((l, i) => {
                  const [label, tone] = status(l.live)
                  const [home, away] = splitTeams(l.fixture)
                  return (
                    <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-3">
                      <span className="min-w-0" style={{ flex: '1 1 240px' }}>
                        <span className="block truncate font-extrabold">{l.pick}</span>
                        <span className="block truncate font-medium text-ink-soft">
                          {home}{l.live.score ? ` ${l.live.score} ` : ' v '}{away}
                        </span>
                      </span>
                      <Clock l={l.live} startMs={l.start_ms} />
                      <Chip tone={tone}>{label}</Chip>
                    </li>
                  )
                })}
              </ul>
            </Card>
          ))}
        </section>
      )}

      {upNext.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Up next</h2>
          <Card>
            <ul className="flex flex-col">
              {upNext.map((p) => {
                const [home, away] = splitTeams(p.fixture)
                return (
                  <li key={p.eventId}>
                    <Link to={matchHref(p.eventId)}
                      className="flex items-center gap-3 rounded-[22px] px-3.5 py-2.5 text-ink no-underline hover:bg-panel-quiet">
                      <span className="flex flex-none">
                        <ClubBadge name={home} size={36} />
                        <span style={{ marginLeft: -8 }}><ClubBadge name={away} size={36} /></span>
                      </span>
                      <span className="min-w-0 flex-1 text-[17px] leading-[22px]">
                        <span className="block truncate">{home}</span>
                        <span className="block truncate">{away}</span>
                      </span>
                      <Clock l={p.live} startMs={p.startMs} />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </Card>
        </section>
      )}

      <p className="font-semibold text-ink-soft">Scores update every 30 seconds and settle on their own.</p>

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}

function PredCard({ p, big = false }: { p: LivePred; big?: boolean }) {
  const [label, tone] = status(p.live)
  const [home, away] = splitTeams(p.fixture)
  const [hs, as] = (p.live.score ?? '').split(/[-–:]/).map((s) => s.trim())
  return (
    <Link to={matchHref(p.eventId)}
      className={`flex flex-col gap-3 rounded-feature p-5 no-underline bk-rise ${
        tone === 'green' || tone === 'lime' ? 'bg-mint text-ink' : 'bg-panel text-ink shadow-panel'
      }`}>
      <div className="flex items-center justify-between gap-3">
        <span className="truncate font-semibold text-ink-soft">{p.league}</span>
        <Clock l={p.live} startMs={p.startMs} />
      </div>
      <div className="flex items-center gap-3">
        <ClubBadge name={home} size={big ? 44 : 36} />
        <span className="min-w-0 flex-1 truncate font-extrabold">{home}</span>
        {hs != null && <span className="text-3xl font-black tabular-nums">{hs}</span>}
      </div>
      <div className="flex items-center gap-3">
        <ClubBadge name={away} size={big ? 44 : 36} />
        <span className="min-w-0 flex-1 truncate font-extrabold">{away}</span>
        {as != null && <span className="text-3xl font-black tabular-nums">{as}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2.5 rounded-[20px] bg-panel-quiet px-4 py-3">
        <span className="min-w-0 flex-1 truncate font-semibold">
          {p.pick} at {fmtOdds(p.odds)}
        </span>
        <Chip tone={tone}>{label}{p.live.provisional ? '?' : ''}</Chip>
      </div>
    </Link>
  )
}
