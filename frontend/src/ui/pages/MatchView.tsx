// 05-match, with 04 (booker held this one back) and 06 (no pick here) as the same page in different
// states. Every number comes from /api/match: the model's chance, both prices, the ratings, the likely
// scores and the table positions. Nothing is filled in when the API has not sent it.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ClubBadge } from '../ClubBadge'
import { kickTime, priceHref, type FeedPick } from '../../lib/feed'
import { fmtOdds } from '../../lib/format'
import { Card, Chip, FormDots, ProbBar, WavyProgress, btn } from '../parts'

export interface MarketRow extends FeedPick { marketName: string; verdict: string }
export interface TeamInfo { form: string; games: number; scored: number; conceded: number }
export interface Stake {
  pos: number; teams: number; points: number; played: number
  zone: string | null; score: number | null; label: string | null; detail: string | null
}
export interface MatchData {
  eventId: string; home: string; away: string; league: string; startTime: string | null
  live: boolean; matchStatus: string; score: string | null; playedSeconds: string | null
  markets: MarketRow[]; published: FeedPick | null; held: FeedPick | null
  homeTeam: TeamInfo | null; awayTeam: TeamInfo | null
  ratings: { home: { attack: number; defence: number }; away: { attack: number; defence: number } } | null
  expectedGoals: [number, number] | null
  scores: { score: string; p: number }[]; scoresCover: number
  h2h: { ms: number; home: string; away: string; score: string }[]
  stake: Stake[]
}

const pct0 = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 100)}%`)

function until(iso: string | null, now: number): string | null {
  if (!iso) return null
  const ms = Date.parse(iso) - now
  if (ms <= 0) return null
  const h = Math.floor(ms / 3600000)
  if (h >= 24) return `in ${Math.floor(h / 24)} day${Math.floor(h / 24) === 1 ? '' : 's'}`
  if (h >= 1) return `in ${h} hour${h === 1 ? '' : 's'}`
  return `in ${Math.max(1, Math.round(ms / 60000))} min`
}

/** The deep green band: both crests, both runs of form, and the kick-off between them. */
export function MatchHead({ d, homeId, awayId }: { d: MatchData; homeId?: string | null; awayId?: string | null }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(id)
  }, [])
  const start = d.startTime ? new Date(d.startTime) : null
  const soon = until(d.startTime, now)

  return (
    <div data-bk className="bk-bleed overflow-hidden bg-deep text-white" style={{ borderRadius: '0 0 44px 44px' }}>
      <div className="mx-auto box-border w-full max-w-shell px-8 pb-9 pt-2">
        <Link to="/predictions" className={btn('secondary', 'md', 'bg-deep-light text-white')}>← Matches</Link>
        <div className="-mt-6 grid items-center gap-5 text-center"
          style={{ gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)' }}>
          <Side name={d.home} teamId={homeId} form={d.homeTeam?.form} roll="left" />
          <div className="min-w-0">
            <div className="font-semibold">{d.league}</div>
            <div className="text-[62px] font-black leading-[66px] tracking-[-0.05em] tabular-nums">
              {d.live && d.score ? d.score : start ? kickTime(start.getTime()) : '–'}
            </div>
            <div className="font-semibold">
              {d.live ? `Live${d.playedSeconds ? ` · ${d.playedSeconds}` : ''}`
                : start ? `${start.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}${soon ? `, ${soon}` : ''}`
                  : d.matchStatus}
            </div>
          </div>
          <Side name={d.away} teamId={awayId} form={d.awayTeam?.form} roll="right" />
        </div>
      </div>
    </div>
  )
}

function Side({ name, teamId, form, roll }: {
  name: string; teamId?: string | null; form?: string; roll: 'left' | 'right'
}) {
  return (
    <div className="grid justify-items-center gap-3">
      <ClubBadge name={name} teamId={teamId} size={132} roll={roll} />
      <div className="text-[26px] font-extrabold tracking-[-0.03em]">{name}</div>
      <FormDots form={form} size={30} />
    </div>
  )
}

/** The lead card: the pick booker published, the one it held back, or neither. */
export function PickPanel({ d, onAdd, inSlip }: {
  d: MatchData; onAdd: (p: FeedPick) => void; inSlip: (p: FeedPick) => boolean
}) {
  const p = d.published
  if (p) {
    const on = inSlip(p)
    return (
      <Card className="!p-7">
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="font-bold text-ink-soft">booker's pick</div>
            <h1 className="text-[38px] font-black leading-[42px] tracking-[-0.04em]">{p.pick}</h1>
            <div className="font-semibold text-ink-soft">{p.market}</div>
          </div>
          <div className="flex-none text-[96px] font-black leading-[84px] tracking-[-0.06em] text-green tabular-nums">
            {p.winProb == null ? '–' : Math.round(p.winProb * 100)}<span className="text-5xl">%</span>
          </div>
        </div>
        <div className="my-4">
          <WavyProgress value={p.winProb ?? 0} label="booker's win chance" />
        </div>
        <p className="text-[17px] font-semibold text-ink-soft">
          booker says {pct0(p.winProb)}. SportyBet's price says {pct0(p.bookProb)}.
          {p.winProb != null && <> A price below {fmtOdds(1 / p.winProb)} would not be worth taking.</>}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" aria-pressed={on} onClick={() => onAdd(p)}
            className={`${btn('primary', 'lg')} justify-between ${on ? 'bg-green' : ''}`} style={{ flex: '1 1 260px' }}>
            {on ? 'In your slip' : 'Add to slip'}
            <span className="ml-3 text-2xl font-black text-lime">{fmtOdds(p.odds)}</span>
          </button>
          <Link to={priceHref(p)} className={btn('secondary', 'lg')}>Price history</Link>
        </div>
      </Card>
    )
  }

  if (d.held) {
    const h = d.held
    return (
      <Card className="!p-7">
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0">
            <Chip tone="amber">Held back</Chip>
            <h1 className="mt-2 text-[38px] font-black leading-[42px] tracking-[-0.04em]">{h.pick}</h1>
            <div className="font-semibold text-ink-soft">{h.market}</div>
          </div>
          <div className="flex-none text-[96px] font-black leading-[84px] tracking-[-0.06em] text-ink-soft tabular-nums">
            {h.winProb == null ? '–' : Math.round(h.winProb * 100)}<span className="text-5xl">%</span>
          </div>
        </div>
        <p className="mt-4 text-[17px] font-semibold text-ink-soft">
          booker says {pct0(h.winProb)}. SportyBet's price of {fmtOdds(h.odds)} says {pct0(h.bookProb)}.
        </p>
        {h.reason && (
          <p className="mt-3 rounded-[20px] bg-amber px-4 py-3.5 font-semibold text-amber-ink">{h.reason}</p>
        )}
        <div className="mt-5 grid gap-2.5">
          <ProbBar label="Stats only" value={h.modelProb} tone="var(--color-deep)" />
          <ProbBar label="SportyBet" value={h.bookProb} tone="#8AA394" />
        </div>
        <p className="mt-4 font-semibold text-ink-soft">
          It is logged and graded all the same, so the record shows whether holding it back was right.
        </p>
      </Card>
    )
  }

  return (
    <Card className="!p-7">
      <h1 className="text-[32px] font-black leading-9 tracking-[-0.04em]">No pick here.</h1>
      <p className="mt-2 text-[17px] font-semibold text-ink-soft">
        booker rated every market below and the prices look fair.
      </p>
    </Card>
  )
}

/** Every market SportyBet offers on this match, grouped the way the design groups them. */
export function EveryMarket({ rows, onAdd, inSlip }: {
  rows: MarketRow[]; onAdd: (p: MarketRow) => void; inSlip: (p: MarketRow) => boolean
}) {
  if (!rows.length) return null
  const groups: [string, MarketRow[]][] = []
  for (const r of rows) {
    const last = groups[groups.length - 1]
    if (last && last[0] === r.marketName) last[1].push(r)
    else groups.push([r.marketName, [r]])
  }
  return (
    <Card>
      <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Every market</h2>
      {groups.map(([name, outcomes]) => (
        <div key={name} className="py-2.5">
          <div className="mb-2 font-bold">{name}</div>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))' }}>
            {outcomes.map((o) => {
              const on = inSlip(o)
              const value = o.verdict.startsWith('Value')
              return (
                <button key={`${o.marketId}-${o.outcomeId}-${o.specifier}`} type="button" aria-pressed={on}
                  title={o.reason || o.rulesNote || o.verdict}
                  onClick={() => onAdd(o)}
                  className={`flex h-[52px] items-center justify-between rounded-2xl px-3.5 transition-transform active:scale-95 ${
                    on ? 'bg-green text-white' : value ? 'bg-lime text-deep' : 'bg-panel-quieter text-ink'
                  }`}>
                  <span className="min-w-0 truncate font-semibold">{o.pick}</span>
                  <span className="ml-2 flex-none font-black tabular-nums">{fmtOdds(o.odds)}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        Lime means booker rates the price as value. Hover any price for its verdict.
      </p>
    </Card>
  )
}

export function PastGames({ h2h }: { h2h: MatchData['h2h'] }) {
  if (!h2h.length) return null
  return (
    <Card>
      <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Past games</h2>
      <ul className="flex flex-col">
        {h2h.map((g) => (
          <li key={g.ms} className="flex items-center justify-between gap-4 border-b border-line py-3 font-semibold last:border-0">
            <span className="w-24 flex-none text-ink-soft">
              {new Date(g.ms).toLocaleDateString([], { month: 'short', year: 'numeric' })}
            </span>
            <span className="min-w-0 flex-1 truncate">{g.home} v {g.away}</span>
            <strong className="flex-none font-black tabular-nums">{g.score}</strong>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function WhyPanel({ d }: { d: MatchData }) {
  const p = d.published ?? d.held
  const rows: [string, string][] = []
  if (d.expectedGoals) rows.push(['Goals expected', `${d.expectedGoals[0].toFixed(1)} v ${d.expectedGoals[1].toFixed(1)}`])
  if (d.homeTeam && d.awayTeam) {
    rows.push([`Scored, last ${d.homeTeam.games}`, `${d.homeTeam.scored} v ${d.awayTeam.scored}`])
    rows.push([`Conceded, last ${d.homeTeam.games}`, `${d.homeTeam.conceded} v ${d.awayTeam.conceded}`])
  }
  if (d.h2h.length) rows.push(['Past meetings', `${d.h2h.length} on record`])
  if (p?.winProb) rows.push(['Fair price', fmtOdds(1 / p.winProb)])
  if (!rows.length) return null
  return (
    <Card>
      <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">
        {d.published ? 'Why booker likes it' : 'What the model sees'}
      </h2>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 border-b border-line py-3 font-semibold last:border-0">
            <dt className="text-ink-soft">{k}</dt>
            <dd className="text-right font-extrabold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

export function LikelyScores({ scores, cover }: { scores: MatchData['scores']; cover: number }) {
  if (!scores.length) return null
  return (
    <Card>
      <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Most likely scores</h2>
      <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(90px, 1fr))' }}>
        {scores.map((s, i) => (
          <div key={s.score} className="bk-pop grid place-items-center gap-1 rounded-[20px] bg-panel-quiet py-3.5"
            style={{ animationDelay: `${i * 0.05}s` }}>
            <b className="text-xl font-black tabular-nums">{s.score}</b>
            <span className="text-sm font-semibold text-ink-soft tabular-nums">{Math.round(s.p * 100)}%</span>
          </div>
        ))}
      </div>
      <p className="pt-3 text-[15px] font-medium text-ink-soft">
        These {scores.length} cover {Math.round(cover * 100)}% of the ways it could end.
      </p>
    </Card>
  )
}

export function Ratings({ d }: { d: MatchData }) {
  if (!d.ratings) return null
  const rows: [string, number][] = [
    [`${d.home} attack`, d.ratings.home.attack], [`${d.home} defence`, d.ratings.home.defence],
    [`${d.away} attack`, d.ratings.away.attack], [`${d.away} defence`, d.ratings.away.defence],
  ]
  return (
    <Card>
      <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Team ratings</h2>
      <div className="flex flex-col gap-2.5">
        {rows.map(([label, v]) => (
          // 1.00 is the league average, so the bar runs 0.5 to 1.5 with average in the middle.
          <div key={label} className="grid items-center gap-3 font-semibold"
            style={{ gridTemplateColumns: 'minmax(0, 1fr) 96px 46px' }}>
            <span className="min-w-0">{label}</span>
            <span className="relative h-3 rounded-md bg-panel-quieter">
              <span className="bk-growx block h-3 rounded-md"
                style={{ width: `${Math.max(0, Math.min(1, (v - 0.5))) * 100}%`, background: v >= 1 ? 'var(--color-green)' : 'var(--color-ink-soft)' }} />
              <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-px bg-ink-soft/40" />
            </span>
            <b className="text-right tabular-nums">{v.toFixed(2)}</b>
          </div>
        ))}
      </div>
      <p className="pt-3 text-[15px] font-medium text-ink-soft">1.00 is the league average. Higher is better.</p>
    </Card>
  )
}

export function AtStake({ d, homeId, awayId }: { d: MatchData; homeId?: string | null; awayId?: string | null }) {
  if (d.stake.length < 2) return null
  const sides = [{ name: d.home, id: homeId, s: d.stake[0] }, { name: d.away, id: awayId, s: d.stake[1] }]
  return (
    <Card>
      <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">What's at stake</h2>
      <ul className="flex flex-col gap-2">
        {sides.map(({ name, id, s }) => (
          <li key={name} className="flex items-center gap-3.5 rounded-[22px] px-3.5 py-2">
            <ClubBadge name={name} teamId={id} size={40} />
            <span className="min-w-0 flex-1">
              <span className="block font-extrabold">{s.pos}{ordinal(s.pos)} of {s.teams}, {s.points} point{s.points === 1 ? '' : 's'}</span>
              {s.detail && <span className="block font-medium text-ink-soft">{s.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

const ordinal = (n: number) => {
  const r10 = n % 10, r100 = n % 100
  if (r10 === 1 && r100 !== 11) return 'st'
  if (r10 === 2 && r100 !== 12) return 'nd'
  if (r10 === 3 && r100 !== 13) return 'rd'
  return 'th'
}
