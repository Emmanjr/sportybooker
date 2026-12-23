// 17 to 23 of the betslips: every slip booker has made or saved for you, what happened to it, and
// whether you actually placed it. Slips and their results come from /api/history; a slip you placed is
// what Play safe counts, so the question is asked plainly and only once.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { OutcomeWhy } from '../../components/Research'
import { naira, useAccount } from '../../lib/account'
import { api, errorText } from '../../lib/api'
import { kickTime, matchHref, splitTeams } from '../../lib/feed'
import { fmtOdds, fmtTotal } from '../../lib/format'
import { useToast } from '../../lib/toast'
import { Blocks, Card, Chip, CopyButton, StatTile, btn } from '../parts'
import { CrestPair } from './Picks'

interface Leg {
  id: number; event_id: string; fixture: string; league: string; start_ms: number
  market: string; pick: string; odds: number; home_id?: string | null; away_id?: string | null
  model_prob?: number | null; book_prob?: number | null; edge?: number | null
  result?: string | null; score?: string | null
}
interface Slip {
  id: number; created_ms: number; kind: string; region: string
  total_odds: number | null; model_prob: number | null; book_prob: number | null
  stake: number | null; share_code: string | null; share_url: string | null
  status: string; payout_factor: number | null; settled_ms: number | null
  placed?: boolean; legs: Leg[]
}
interface Summary {
  slips: number; slipsSettled: number; slipsWon: number; slipHitRate: number | null
  slipModelExpected: number | null; legsSettled: number; legsWon: number
  legHitRate: number | null; legModelExpected: number | null
  staked: number; openStaked: number; returned: number; profit: number; roi: number | null
}

const pct = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 100)}%`)
const RESULT: Record<string, { label: string; tone: 'green' | 'coral' | 'quiet' }> = {
  won: { label: 'Won', tone: 'green' }, lost: { label: 'Lost', tone: 'coral' },
  void: { label: 'Void', tone: 'quiet' }, 'half-won': { label: 'Half won', tone: 'green' },
  'half-lost': { label: 'Half lost', tone: 'coral' },
}

export function Betslips() {
  const [slips, setSlips] = useState<Slip[] | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'open' | 'done'>('all')
  const [open, setOpen] = useState<number | null>(null)
  const { refresh } = useAccount()

  const load = useCallback(async () => {
    try {
      const d = await api<{ slips: Slip[]; summary: Summary }>('/api/history?limit=100')
      setSlips(d.slips)
      setSummary(d.summary)
      setErr(null)
    } catch (e) { setErr(errorText(e)) }
  }, [])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => (slips ?? []).filter((s) =>
    filter === 'all' || (filter === 'open' ? s.status === 'pending' : s.status !== 'pending')), [slips, filter])
  const playing = (slips ?? []).filter((s) => s.status === 'pending')
  const chosen = slips?.find((s) => s.id === open)

  if (chosen) {
    return <SlipPage s={chosen} onBack={() => setOpen(null)} onChanged={() => { load(); refresh() }} />
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Your betslips</h1>
        <button type="button" onClick={load} className={btn('secondary', 'md')}>Check results</button>
      </div>

      {err && <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>}
      {!slips && !err && <Blocks rows={2} height={160} />}

      {slips && slips.length === 0 && (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">No betslips yet</h2>
          <p className="mt-2 font-medium text-ink-soft">Book or save a slip and it shows here with live results.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/predictions" className={btn('primary', 'md')}>See predictions</Link>
            <Link to="/accumulators" className={btn('secondary', 'md')}>Open an accumulator</Link>
          </div>
        </Card>
      )}

      {summary && slips && slips.length > 0 && (
        <>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
            <StatTile tone="lime" value={summary.slips} label="Betslips" sub={`${playing.length} still playing`} />
            <StatTile tone="mint" delay={0.05} value={`${summary.slipsWon} of ${summary.slipsSettled}`} label="Won"
              sub={summary.slipModelExpected == null ? 'Nothing settled yet' : `${pct(summary.slipModelExpected)} expected`} />
            <StatTile delay={0.1} value={`${summary.legsWon} of ${summary.legsSettled}`} label="Picks right"
              sub={summary.legModelExpected == null ? '' : `${pct(summary.legModelExpected)} expected`} />
            <StatTile delay={0.15}
              value={summary.staked ? `${summary.profit >= 0 ? '+' : '−'}₦${Math.abs(Math.round(summary.profit)).toLocaleString()}` : '–'}
              label="Profit"
              sub={summary.staked ? `On ${naira(summary.staked)} staked` : 'Shown once a slip carries a stake'} />
          </div>

          <div className="flex gap-1 self-start rounded-pill bg-panel p-1">
            {([['all', 'All'], ['open', 'Still playing'], ['done', 'Finished']] as const).map(([v, l]) => (
              <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}
                className={`h-[38px] rounded-pill px-4 font-bold ${filter === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                {l}
              </button>
            ))}
          </div>

          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(420px, 100%), 1fr))' }}>
            {shown.map((s, i) => <SlipCardRow key={s.id} s={s} i={i} onOpen={() => setOpen(s.id)} onPlaced={() => { load(); refresh() }} />)}
          </div>

          {shown.length === 0 && <Card><p className="font-medium text-ink-soft">Nothing in this view.</p></Card>}
        </>
      )}

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}

function nextLeg(s: Slip): Leg | undefined {
  return s.legs.filter((l) => !l.result).sort((a, b) => a.start_ms - b.start_ms)[0]
}

function SlipCardRow({ s, i, onOpen, onPlaced }: {
  s: Slip; i: number; onOpen: () => void; onPlaced: () => void
}) {
  const playing = s.status === 'pending'
  const res = RESULT[s.status]
  const next = nextLeg(s)
  const tone = playing ? 'bg-panel' : s.status === 'won' ? 'bg-mint' : 'bg-panel'
  return (
    <section className={`flex flex-col gap-3 rounded-feature p-5 shadow-panel bk-rise ${tone}`}
      style={{ animationDelay: `${Math.min(i, 8) * 0.05}s` }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <b className="text-4xl font-black leading-10 tracking-[-0.04em] tabular-nums">
          {s.total_odds ? fmtTotal(s.total_odds) : '–'}
        </b>
        <span className="min-w-0 flex-1">
          <span className="block font-extrabold">
            {s.legs.length} match{s.legs.length === 1 ? '' : 'es'}
          </span>
          <span className="block font-medium text-ink-soft">
            {playing
              ? next
                ? `${splitTeams(next.fixture)[0]} next, ${new Date(next.start_ms).toLocaleDateString([], { weekday: 'long' })} ${kickTime(next.start_ms)}`
                : 'Waiting for the results'
              : `Booked ${new Date(s.created_ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}`}
          </span>
        </span>
        {!playing && res && <Chip tone={res.tone}>{res.label}</Chip>}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {s.legs.slice(0, 8).map((l) => {
          const [home, away] = splitTeams(l.fixture)
          return <CrestPair key={l.id} home={home} away={away} homeId={l.home_id} awayId={l.away_id} size={30} />
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {s.share_code && <CopyButton className="h-10 rounded-pill bg-panel-quieter px-4 font-bold tracking-[0.1em]" text={s.share_code} />}
        {playing && !s.placed && <PlacedButtons s={s} onDone={onPlaced} />}
        {s.placed && <Chip tone="green">You placed this</Chip>}
        <span className="flex-1" />
        <button type="button" onClick={onOpen} className={btn('secondary', 'md')}>Open</button>
      </div>
    </section>
  )
}

/** The one question booker asks. A slip only counts towards Play safe once you say you placed it, and
 *  that is recorded as a bet with the stake you actually put on. */
function PlacedButtons({ s, onDone }: { s: Slip; onDone: () => void }) {
  const [stake, setStake] = useState(s.stake != null ? String(s.stake) : '')
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const amount = Number(stake) || 0
  const mark = async () => {
    setBusy(true)
    try {
      await api('/api/bets', { slipId: s.id, code: s.share_code, stake: amount, odds: s.total_odds })
      toast('Added to your bets. It counts towards your limits now.', 'ok')
      onDone()
    } catch (e) { toast(errorText(e), 'err') } finally { setBusy(false) }
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <input inputMode="numeric" placeholder="Stake ₦" aria-label="Stake you placed" value={stake}
        onChange={(e) => setStake(e.target.value.replace(/[^\d.]/g, ''))}
        className="h-10 w-28 rounded-pill border border-line-strong bg-panel px-3 font-semibold" />
      <button type="button" disabled={busy || amount <= 0} onClick={mark} className={btn('primary', 'sm')}>
        I placed this
      </button>
    </span>
  )
}

/** 18, 19, 20, 21 and 22: one slip. */
function SlipPage({ s, onBack, onChanged }: { s: Slip; onBack: () => void; onChanged: () => void }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const won = s.status === 'won'
  const lost = s.status === 'lost'
  const playing = s.status === 'pending'
  const done = s.legs.filter((l) => l.result)
  const missed = s.legs.filter((l) => l.result === 'lost')
  const left = s.legs.filter((l) => !l.result)
  const chanceLeft = left.length
    ? left.reduce((a, l) => a * (l.model_prob ?? 1), 1)
    : null
  const returned = s.stake && s.payout_factor != null ? s.stake * s.payout_factor : null

  async function remove() {
    setBusy(true)
    try {
      await api(`/api/history/${s.id}`, undefined, 'DELETE')
      toast('Slip deleted', 'ok')
      onChanged()
      onBack()
    } catch (e) { toast(errorText(e), 'err') } finally { setBusy(false) }
  }

  return (
    <div className="flex flex-col gap-5">
      <section className={`rounded-feature-lg px-8 py-7 bk-rise ${won ? 'bg-lime text-ink' : lost ? 'bg-panel text-ink shadow-panel' : 'bg-panel text-ink shadow-panel'}`}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <b className="text-[56px] font-black leading-[58px] tracking-[-0.05em] tabular-nums">
            {s.total_odds ? fmtTotal(s.total_odds) : '–'}
          </b>
          <div className="min-w-0" style={{ flex: '1 1 260px' }}>
            <h1 className="text-[32px] font-black leading-9 tracking-[-0.04em]">
              {won ? (returned != null ? `₦${Math.round(returned).toLocaleString()}` : 'This one came in')
                : lost ? "This one's gone"
                  : done.length ? `${done.length} down, ${left.length} to go` : 'Still to play'}
            </h1>
            <p className="mt-1 font-semibold text-ink-soft">
              {won && s.stake ? `You put on ${naira(s.stake)} and every match came in.`
                : lost ? `${missed.length} of ${s.legs.length} missed. Booked ${new Date(s.created_ms).toLocaleString([], { weekday: 'long', hour: '2-digit', minute: '2-digit' })}.`
                  : chanceLeft != null
                    ? `${pct(chanceLeft)} chance from here${s.stake && s.total_odds ? `. ${naira(s.stake)} returns ₦${Math.round(s.stake * s.total_odds).toLocaleString()}.` : '.'}`
                    : `${s.legs.length} match${s.legs.length === 1 ? '' : 'es'}.`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {s.share_code && <CopyButton className="h-10 rounded-pill bg-panel-quieter px-4 font-bold tracking-[0.1em]" text={s.share_code} />}
            <button type="button" onClick={onBack} className={btn('secondary', 'md', won ? 'bg-panel' : '')}>
              Your betslips
            </button>
            {!playing && (
              <button type="button" onClick={() => setConfirm(true)} className={btn('ghost', 'md')}>Delete</button>
            )}
          </div>
        </div>
      </section>

      <div className="flex flex-col gap-3">
        {s.legs.map((l) => {
          const [home, away] = splitTeams(l.fixture)
          const r = l.result ? RESULT[l.result] : undefined
          return (
            <Card key={l.id}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <CrestPair home={home} away={away} homeId={l.home_id} awayId={l.away_id} size={40} />
                <div className="min-w-0" style={{ flex: '1 1 240px' }}>
                  <div className="text-lg font-extrabold">{l.pick} at {fmtOdds(l.odds)}</div>
                  <Link to={matchHref(l.event_id)} className="block truncate font-medium text-ink-soft no-underline">
                    {home}{l.score ? ` ${l.score} ` : ' v '}{away}
                  </Link>
                </div>
                {!l.result && (
                  <span className="font-semibold text-ink-soft tabular-nums">
                    {new Date(l.start_ms).toLocaleDateString([], { weekday: 'short' })} {kickTime(l.start_ms)}
                  </span>
                )}
                {r && <Chip tone={r.tone}>{r.label}</Chip>}
                {l.result === 'lost' && (
                  <OutcomeWhy leg={{
                    fixture: l.fixture, start_ms: l.start_ms, market: l.market, pick: l.pick,
                    result: l.result, model_prob: l.model_prob, score: l.score ?? undefined,
                  }} />
                )}
              </div>
            </Card>
          )
        })}
      </div>

      {playing && !s.placed && (
        <Card>
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Did you place it?</h2>
          <p className="mt-1 font-medium text-ink-soft">Then it counts towards your limits.</p>
          <div className="mt-4"><PlacedButtons s={s} onDone={onChanged} /></div>
        </Card>
      )}

      {lost && s.total_odds && s.total_odds >= 20 && (
        <Card>
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">How likely was it?</h2>
          <p className="mt-1 font-semibold">
            At odds of {fmtTotal(s.total_odds)}, fewer than 1 ticket in {Math.round(s.total_odds)} wins.
            Every extra match makes it harder.
          </p>
          <Link to="/accumulators" className={`${btn('primary', 'md')} mt-4`}>Shorter tickets last longer</Link>
        </Card>
      )}

      {playing && (
        <div className="flex flex-wrap gap-2">
          <Link to="/live" className={btn('primary', 'md')}>Follow live</Link>
          {s.share_url && (
            <a href={s.share_url} target="_blank" rel="noopener noreferrer" className={btn('secondary', 'md')}>
              Open on SportyBet
            </a>
          )}
        </div>
      )}

      {confirm && (
        <div data-bk role="dialog" aria-modal="true" aria-label="Delete this slip"
          className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[14vh]">
          <button type="button" aria-label="Keep it" onClick={() => setConfirm(false)}
            className="absolute inset-0" style={{ backgroundColor: 'var(--color-scrim)' }} />
          <div className="relative w-full max-w-[460px] rounded-feature bg-panel p-7 shadow-lift bk-pop">
            <h2 className="text-[28px] font-black tracking-[-0.03em]">Delete this slip?</h2>
            <p className="mt-2 font-medium text-ink-soft">
              It leaves your list. If you marked it as placed, the loss still counts towards this week's limit.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" onClick={() => setConfirm(false)} className={btn('primary', 'lg')}>Keep it</button>
              <button type="button" disabled={busy} onClick={remove} className={btn('danger', 'lg')}>
                {busy ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}
