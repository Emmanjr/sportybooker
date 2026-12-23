// 12 to 14: rollover. One small daily accumulator, and an honest ladder of how far a run is likely to
// get. Every rung is computed from the slip the model built, and the warning comes first because the
// shape of this bet is the thing people misjudge.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Booked } from '../components/BookingSlip'
import { CodeCard } from '../ui/CodeCard'
import { PostToX } from '../components/PostToX'
import { StakeField } from '../components/StakeField'
import { naira, useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { matchHref, splitTeams } from '../lib/feed'
import { useStoredForm } from '../lib/forms'
import { fmtOdds } from '../lib/format'
import { POPULAR_LEAGUES, useOptions } from '../lib/options'
import { bookBody, recalc } from '../lib/slip'
import { useToast } from '../lib/toast'
import type { Booking, Slip, Ticket } from '../lib/types'
import { useJob } from '../lib/useJob'
import { CrestPair } from '../ui/pages/Picks'
import { OddsBadge } from '../ui/pages/AccaView'
import { Card, LoadingShape, ProbBar, btn } from '../ui/parts'

const DEFAULTS = {
  odds: '3', legs: '1-3', stake: '', days: '7', day: 'today', time: '', region: 'ng', sport: 'football', league: '',
  min_edge: '0.02', min_prob: '0.55', min_book_prob: '0.50', tolerance: '0.07', min_odds: '1.25', max_odds: '2.10',
  tier: '', markets: '', prefer_early: false, no_calibration: false,
}

// A rollover's last rung is usually well under 1%: never round that to "0%", and say it as odds people
// can picture instead of leading with the jackpot.
function survivalPct(p: number): string {
  if (p <= 0) return '0%'
  if (p < 0.001) return '<0.1%'
  return `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}%`
}
function oneIn(p: number): string {
  if (p <= 0) return 'Every rung has to land'
  const n = Math.round(1 / p)
  return n <= 1 ? 'Every rung has to land' : `About 1 run in ${n.toLocaleString()} lasts this long`
}

export default function Rollover() {
  const form = useStoredForm('f-rollover', DEFAULTS)
  const { options } = useOptions()
  const job = useJob<Slip>()
  const [all, setAll] = useState(false)
  const v = form.values
  const regions = options?.regions ?? ['ng', 'gh', 'ke', 'tz', 'ug', 'zm']
  const leagues = String(v.league ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const days = Math.max(1, Math.min(60, Number(v.days) || 7))

  const run = () => {
    form.save()
    void job.run('/api/jobs/rollover', form.params(), 'Building rollover leg')
  }
  const toggleLeague = (code: string) =>
    form.set('league', (leagues.includes(code) ? leagues.filter((x) => x !== code) : [...leagues, code]).join(','))

  const field = 'h-[46px] rounded-pill border border-line-strong bg-panel px-4 font-semibold'

  if (job.running) {
    return (
      <div data-bk className="flex flex-col gap-5">
        <section className="flex flex-wrap items-center justify-center gap-x-16 gap-y-8 bg-deep px-10 py-12 text-white"
          style={{ borderRadius: 44 }} role="status">
          <LoadingShape size={180} label="Building today's leg" fill="var(--color-lime)" />
          <div style={{ flex: '0 1 420px' }}>
            <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">Building today's leg</h1>
            <p className="mt-3 text-lg font-semibold">
              Scanning fixtures and checking every rollover gate. Usually under a minute.
            </p>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div data-bk className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Rollover</h1>
        <button type="button" onClick={() => setAll((o) => !o)} className={btn('secondary', 'md')}>
          {all ? 'Fewer options' : 'All options'}
        </button>
      </div>

      <p className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">
        <strong className="font-extrabold">Read this first.</strong> You stake everything you won the day
        before. One miss and it is all gone. Most rollovers end in the first few days.
      </p>

      <Card>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="flex flex-col gap-2">
            <span className="font-bold">Daily odds</span>
            <div className="flex gap-1 rounded-pill bg-panel-quieter p-1">
              {['1.5', '2', '3'].map((o) => (
                <button key={o} type="button" aria-pressed={String(v.odds) === o} onClick={() => form.set('odds', o)}
                  className={`h-[38px] rounded-pill px-4 font-bold ${String(v.odds) === o ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                  {o}×
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <span className="font-bold">Day</span>
            <div className="flex gap-1 rounded-pill bg-panel-quieter p-1">
              {(['today', 'tomorrow'] as const).map((d) => (
                <button key={d} type="button" aria-pressed={v.day === d} onClick={() => form.set('day', d)}
                  className={`h-[38px] rounded-pill px-4 font-bold ${v.day === d ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                  {d === 'today' ? 'Today' : 'Tomorrow'}
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-1 font-bold">First stake (₦)
            <input type="number" min="1" placeholder="Optional" value={String(v.stake ?? '')}
              onChange={(e) => form.set('stake', e.target.value)} className={`${field} w-40`} />
          </label>
          <label className="flex flex-col gap-1 font-bold">Days
            <input type="number" min="1" max="30" value={String(v.days ?? '7')}
              onChange={(e) => form.set('days', e.target.value)} className={`${field} w-24`} />
          </label>
          <button type="button" onClick={run} className={btn('primary', 'lg')}>Build again</button>
        </div>

        {all && (
          <div className="mt-5 flex flex-col gap-4 border-t border-line pt-5">
            <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))' }}>
              <label className="flex flex-col gap-1 font-bold">Exact daily odds
                <input type="number" step="0.05" min="1.05" value={String(v.odds ?? '3')}
                  onChange={(e) => form.set('odds', e.target.value)} className={field} />
              </label>
              <label className="flex flex-col gap-1 font-bold">Legs
                <input value={String(v.legs ?? '1-3')} onChange={(e) => form.set('legs', e.target.value)} className={field} />
              </label>
              <label className="flex flex-col gap-1 font-bold">Lowest odds
                <input type="number" step="0.05" value={String(v.min_odds ?? '1.25')}
                  onChange={(e) => form.set('min_odds', e.target.value)} className={field} />
              </label>
              <label className="flex flex-col gap-1 font-bold">Highest odds
                <input type="number" step="0.05" value={String(v.max_odds ?? '2.10')}
                  onChange={(e) => form.set('max_odds', e.target.value)} className={field} />
              </label>
              <label className="flex flex-col gap-1 font-bold">Kick-off between
                <input placeholder="whole day" value={String(v.time ?? '')}
                  onChange={(e) => form.set('time', e.target.value)} className={field} />
              </label>
              <label className="flex flex-col gap-1 font-bold">SportyBet site
                <select value={String(v.region ?? 'ng')} onChange={(e) => form.set('region', e.target.value)} className={field}>
                  {regions.map((r) => <option key={r} value={r}>{r.toUpperCase()}</option>)}
                </select>
              </label>
            </div>
            <div className="flex flex-col gap-2">
              <span className="font-bold">Leagues <span className="font-medium text-ink-soft">(optional)</span></span>
              <div className="flex flex-wrap gap-1.5">
                {POPULAR_LEAGUES.map((l) => (
                  <button key={l} type="button" aria-pressed={leagues.includes(l)} onClick={() => toggleLeague(l)}
                    className={`h-10 rounded-pill px-4 font-bold ${leagues.includes(l) ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                    {l.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-2.5 font-semibold">
              <input type="checkbox" checked={!!v.prefer_early} onChange={(e) => form.set('prefer_early', e.target.checked)}
                className="h-5 w-5 accent-[var(--color-green)]" />
              Earliest kick-offs first
            </label>
            <button type="button" onClick={form.reset} className={`${btn('ghost', 'md')} self-start underline`}>Reset</button>
          </div>
        )}
      </Card>

      {job.state.status === 'idle' && (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">Build today's leg</h2>
          <p className="mt-2 font-medium text-ink-soft">
            booker picks the highest win chance inside your odds band, not the biggest edge, and shows how far
            a run is likely to get before you book anything.
          </p>
          <button type="button" onClick={run} className={`${btn('primary', 'lg')} mt-4`}>Build today's leg</button>
        </Card>
      )}

      {job.state.status === 'error' && (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">Nothing fits today</h2>
          <p className="mt-2 font-medium text-ink-soft">{job.state.error}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={btn('primary', 'md')}
              onClick={() => { form.set('day', 'tomorrow'); run() }}>Try tomorrow</button>
            <button type="button" className={btn('secondary', 'md')}
              onClick={() => { form.set('odds', '2'); run() }}>Aim for 2×</button>
          </div>
        </Card>
      )}

      {job.state.status === 'done' && (
        <RolloverResult slip={job.state.data} onChange={job.set} days={days} />
      )}

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}

function RolloverResult({ slip, onChange, days }: { slip: Slip; onChange: (s: Slip) => void; days: number }) {
  // Always drawn from the current legs, so removing one moves the whole ladder. The naira figures only
  // appear when a starting stake is set; the survival chances are the point.
  const ladder = useMemo(() => {
    const n = slip.ladder?.length || days
    const odds = slip.totalOdds ?? 0, p = slip.modelWinProb ?? 0
    if (!(odds > 1) || !(p > 0) || !(n > 0)) return []
    return Array.from({ length: Math.min(n, 60) }, (_, i) => ({
      day: i + 1, mult: odds ** (i + 1), bankroll: slip.stake ? slip.stake * odds ** (i + 1) : null,
      survive: p ** (i + 1),
    }))
  }, [slip.ladder, slip.totalOdds, slip.modelWinProb, slip.stake, days])

  const toast = useToast()
  const { refresh } = useAccount()
  const [stake, setStake] = useState(slip.stake != null ? String(slip.stake) : '')
  const [booked, setBooked] = useState<Booked | null>(null)
  const [busy, setBusy] = useState(false)
  const [tracked, setTracked] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const stakeVal = Number(stake) || 0

  const asTicket: Ticket = {
    ...slip, number: 1, label: 'Rollover', totalOdds: slip.totalOdds ?? 0, booking: booked?.booking ?? null,
  }

  async function bookSlip() {
    setBusy(true); setErr(null)
    try {
      const b = await api<Booking>('/api/book', bookBody(slip, { kind: 'rollover', stake: stakeVal || undefined }))
      setBooked({
        booking: b, legs: slip.selections, stake: stakeVal, totalOdds: slip.totalOdds ?? 1,
        win: slip.modelWinProb, book: slip.bookWinProb, createdMs: Date.now(), mode: 'acca',
      })
      void refresh()
      toast(`Rollover code ready: ${b.shareCode}`, 'ok')
    } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }

  async function trackOnly() {
    setErr(null)
    try {
      await api('/api/history', bookBody(slip, { stake: stakeVal || undefined }))
      setTracked(true)
      toast('Saved to Your tickets', 'ok')
    } catch (e) { setErr(errorText(e)) }
  }

  if (!slip.selections.length) {
    return (
      <Card>
        <h2 className="text-[28px] font-black tracking-[-0.03em]">Nothing fits today</h2>
        <p className="mt-2 font-medium text-ink-soft">
          No fixture cleared every rollover gate at your target odds. Try tomorrow, or a lower daily target.
        </p>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      {(slip.warnings ?? []).map((w, i) => (
        <p key={i} className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">{w}</p>
      ))}
      {(slip.notes ?? []).map((n, i) => <p key={i} className="font-semibold text-ink-soft">{n}</p>)}

      {ladder.length > 0 && (
        <Card>
          <h2 className="mb-1 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">How long could it last?</h2>
          <p className="mb-4 font-medium text-ink-soft">
            {oneIn(ladder[ladder.length - 1].survive)}. Each rung reinvests the one before it.
          </p>
          <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(118px, 1fr))' }}>
            {ladder.map((r, i) => (
              <div key={r.day} className="bk-pop grid gap-0.5 rounded-[22px] bg-panel-quiet px-4 py-3.5"
                style={{ animationDelay: `${Math.min(i, 10) * 0.04}s` }}>
                <b className={`text-2xl font-black tabular-nums ${r.survive < 0.12 ? 'text-ink-soft' : 'text-green'}`}>
                  {survivalPct(r.survive)}
                </b>
                <span className="font-semibold">Day {r.day}</span>
                <span className="font-medium text-ink-soft tabular-nums">
                  {r.bankroll != null ? naira(r.bankroll) : `${r.mult.toFixed(r.mult < 10 ? 1 : 0)}×`}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <section className="flex flex-col rounded-feature bg-lime p-6 text-ink bk-rise">
        <div className="mb-3.5 flex items-center" style={{ gap: 18 }}>
          <OddsBadge odds={slip.totalOdds ?? 0} background="var(--color-deep)" color="#FFFFFF" />
          <div className="min-w-0">
            <h2 className="text-[30px] font-black leading-[34px] tracking-[-0.04em]">Rollover, day 1</h2>
            <div className="text-[17px] font-semibold">
              {slip.legs} match{slip.legs === 1 ? '' : 'es'}
              {slip.modelWinProb != null && `, ${Math.round(slip.modelWinProb * 100)}% chance`}
            </div>
          </div>
        </div>

        <ul className="flex flex-col">
          {slip.selections.map((p, i) => {
            const [home, away] = splitTeams(p.fixture)
            return (
              <li key={`${p.eventId}-${i}`} className="flex items-center gap-3 py-[7px]">
                <CrestPair home={home} away={away} homeId={p.homeId as string} awayId={p.awayId as string} size={36} />
                <div className="min-w-0 flex-1 leading-[1.3]">
                  <div className="truncate font-extrabold">{p.pick}</div>
                  <Link to={matchHref(p.eventId)} className="block truncate text-[15px] font-medium no-underline">
                    {home} v {away}
                  </Link>
                </div>
                <strong className="flex-none text-lg font-black tabular-nums">{fmtOdds(p.odds)}</strong>
                {slip.selections.length > 1 && (
                  <button type="button" aria-label={`Remove ${p.fixture}`}
                    onClick={() => onChange(recalc(slip, slip.selections.filter((_, k) => k !== i)))}
                    className="grid h-8 w-8 flex-none place-items-center rounded-pill text-ink-soft hover:bg-deep/10">✕</button>
                )}
              </li>
            )
          })}
        </ul>

        <div className="mt-4 grid gap-2 rounded-panel bg-panel p-4">
          <ProbBar label="booker" value={slip.modelWinProb} />
          <ProbBar label="SportyBet" value={slip.bookWinProb} tone="#8AA394" />
        </div>

        {booked ? (
          <div className="mt-4"><CodeCard booking={booked.booking} legs={booked.legs} stake={booked.stake}
            totalOdds={booked.totalOdds} mode={booked.mode} /></div>
        ) : (
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <StakeField value={stake} onChange={setStake} />
            <button type="button" disabled={busy} onClick={bookSlip} className={btn('primary', 'lg')}>
              {busy ? 'Getting your code…' : 'Get code'}
            </button>
            {!tracked && (
              <button type="button" onClick={trackOnly} className={btn('secondary', 'lg', 'bg-panel')}>Track only</button>
            )}
            <PostToX t={asTicket} />
          </div>
        )}
        {err && <p className="mt-3 rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>}
        {tracked && (
          <p className="mt-3 font-semibold">Saved to <Link to="/mybets/slips" className="underline">your betslips</Link>.</p>
        )}
      </section>

      {slip.eventsScanned != null && (
        <p className="font-semibold text-ink-soft">
          {slip.eventsScanned} fixtures scanned, {slip.poolSize} passed every gate. booker ranks by win chance
          here, not by edge.
        </p>
      )}

      {ladder.length > 0 && (
        <p className="font-semibold text-ink-soft">
          Chance of lasting {ladder[ladder.length - 1].day} days: {survivalPct(ladder[ladder.length - 1].survive)}.
        </p>
      )}
    </div>
  )
}
