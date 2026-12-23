// 15 to 18: check a code. Paste any SportyBet booking code, see what booker makes of every leg, swap the
// weak ones, and get a new code. The original code is never touched. Legs that have already been played
// keep the price they were taken at and get no model view, because there is nothing left to predict.
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { Booked } from '../components/BookingSlip'
import { CodeCard } from '../ui/CodeCard'
import { StakeField } from '../components/StakeField'
import { useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { matchHref, splitTeams } from '../lib/feed'
import { useStoredForm } from '../lib/forms'
import { fmtOdds, fmtTotal } from '../lib/format'
import { useOptions } from '../lib/options'
import { pickWin } from '../lib/slip'
import { useToast } from '../lib/toast'
import type { Booking, Pick } from '../lib/types'
import { useJob } from '../lib/useJob'
import { CrestPair } from '../ui/pages/Picks'
import { Card, Chip, LoadingShape, ProbBar, StatTile, btn } from '../ui/parts'

const DEFAULTS = { code: '', region: 'ng' }

const RESULT_WORDS: Record<string, string> = {
  won: 'Won', lost: 'Lost', void: 'Void', 'half-won': 'Half won', 'half-lost': 'Half lost',
}
type Tone = 'quiet' | 'lime' | 'amber' | 'coral' | 'green'
const VERDICT: Record<string, [string, Tone]> = {
  value: ['Good value', 'lime'],
  fair: ['Fair', 'quiet'],
  weak: ['Weak', 'coral'],
  suspect: ['Too good to trust', 'amber'],
  unrated: ['Not rated', 'quiet'],
  started: ['Started', 'quiet'],
}

interface Leg {
  pick: Pick
  verdict: string
  warning: string | null
  started: boolean
  matchStatus?: string
  score?: string
  result?: string | null
  alternatives: Pick[]
}

interface CheckResult {
  code: string; region: string; totalOdds: number
  modelWinProb: number | null; bookWinProb: number | null
  settledLegs?: number; asBooked?: boolean
  legs: Leg[]; weakest: number | null; counts: Record<string, number>; notes: string[]
}

export default function Check() {
  const form = useStoredForm('f-check', DEFAULTS)
  const { options } = useOptions()
  const job = useJob<CheckResult>()
  const [runId, setRunId] = useState(0)
  const [params] = useSearchParams()
  const regions = options?.regions ?? ['ng', 'gh', 'ke', 'tz', 'ug', 'zm']
  const code = String(form.values.code ?? '')

  const check = (c = code) => {
    form.set('code', c.toUpperCase())
    form.save()
    setRunId((n) => n + 1)
    void job.run('/api/jobs/check',
      { code: c.toUpperCase(), region: String(form.values.region || 'ng') },
      `Checking ${c.toUpperCase()}`)
  }

  // A code can arrive from the search overlay.
  useEffect(() => {
    const q = params.get('code')
    if (q) check(q)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  return (
    <div data-bk className="flex flex-col gap-5">
      <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Check a code</h1>
      <p className="font-semibold text-ink-soft">Yours, a friend's, or one you saw online.</p>

      <Card>
        <form autoComplete="off" className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => { e.preventDefault(); check() }}>
          <label className="flex min-w-0 flex-1 flex-col gap-1 font-bold" style={{ flexBasis: 280 }}>
            SportyBet booking code
            <input required placeholder="e.g. NPTWUK" value={code}
              onChange={(e) => form.set('code', e.target.value.toUpperCase())}
              className="h-[58px] w-full rounded-pill border border-line-strong bg-panel px-5 text-2xl font-black tracking-[0.12em]" />
          </label>
          <label className="flex flex-col gap-1 font-bold">Country
            <select value={String(form.values.region ?? 'ng')} onChange={(e) => form.set('region', e.target.value)}
              className="h-[58px] rounded-pill border border-line-strong bg-panel px-4 font-semibold">
              {regions.map((r) => <option key={r} value={r}>{r.toUpperCase()}</option>)}
            </select>
          </label>
          <button type="submit" disabled={job.running} className={btn('primary', 'lg')}>
            {job.running ? 'Checking…' : 'Check it'}
          </button>
        </form>
      </Card>

      {job.state.status === 'idle' && (
        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))' }}>
          {[['1', 'booker rates every pick'], ['2', 'It points out the weak ones'], ['3', 'Swap them and get a new code']]
            .map(([n, t], i) => (
              <Card key={n} delay={i * 0.05}>
                <div className="text-4xl font-black leading-10 tracking-[-0.04em] text-green">{n}</div>
                <p className="mt-2 text-lg font-bold">{t}</p>
              </Card>
            ))}
        </div>
      )}

      {job.running && (
        <section className="flex flex-wrap items-center justify-center gap-x-16 gap-y-8 bg-deep px-10 py-12 text-white"
          style={{ borderRadius: 44 }} role="status">
          <LoadingShape size={160} label="Checking the code" fill="var(--color-lime)" />
          <div style={{ flex: '0 1 380px' }}>
            <h2 className="text-[38px] font-black leading-[42px] tracking-[-0.04em]">Checking {code}</h2>
            <p className="mt-3 text-lg font-semibold">Fetching the fixtures and pricing every market.</p>
          </div>
        </section>
      )}

      {job.state.status === 'error' && (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">SportyBet doesn't know that code.</h2>
          <p className="mt-2 font-medium text-ink-soft">
            {job.state.error} {code && `It has ${code.length} characters. Check the country too.`}
          </p>
        </Card>
      )}

      {job.state.status === 'done' && <CheckView key={runId} d={job.state.data} />}

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}

function CheckView({ d }: { d: CheckResult }) {
  const toast = useToast()
  const { refresh } = useAccount()
  const [chosen, setChosen] = useState<number[]>(() => d.legs.map(() => -1))
  const [status, setStatus] = useState<{ ok: boolean; text: React.ReactNode } | null>(null)
  const [tracked, setTracked] = useState(false)
  const [bookingBusy, setBookingBusy] = useState(false)
  const [trackBusy, setTrackBusy] = useState(false)
  const [booked, setBooked] = useState<Booked | null>(null)
  const [stake, setStake] = useState('')

  const picks = d.legs.map((l, i) => (chosen[i] >= 0 ? l.alternatives[chosen[i]] : l.pick))
  const swapped = chosen.some((c) => c >= 0)
  const started = d.legs.some((l) => l.started)
  const settled = d.legs.filter((l) => l.started).length
  const total = picks.reduce((a, p) => a * p.odds, 1)
  // A played game has no model view: the chance covers what is left to play, or nothing.
  const live = picks.filter((_, i) => !d.legs[i].started)
  const win = live.length ? live.reduce((a, p) => a * pickWin(p), 1) : null
  const book = live.length && live.every((p) => p.bookProb != null)
    ? live.reduce((a, p) => a * (p.bookProb as number), 1) : null
  const c = d.counts

  async function trackOriginal() {
    setTrackBusy(true); setStatus(null)
    try {
      await api('/api/history', {
        region: d.region, selections: d.legs.map((l) => l.pick), totalOdds: d.totalOdds,
        modelWinProb: d.modelWinProb, bookWinProb: d.bookWinProb, shareCode: d.code,
      })
      setTracked(true)
      setStatus({ ok: true, text: <>Saved to Your tickets. Follow it on the <Link to="/live" className="underline">Live</Link> tab.</> })
      toast('Saved to Your tickets', 'ok')
    } catch (e) { setStatus({ ok: false, text: errorText(e) }) } finally { setTrackBusy(false) }
  }

  async function rebook() {
    setBookingBusy(true); setStatus(null)
    try {
      const b = await api<Booking>('/api/book', {
        region: d.region, selections: picks, totalOdds: total, modelWinProb: win,
        bookWinProb: book, kind: 'ticket', stake: Number(stake) > 0 ? Number(stake) : undefined,
      })
      setBooked({ booking: b, legs: picks, stake: Number(stake) || 0, totalOdds: total, win, book, createdMs: Date.now(), mode: 'acca' })
      void refresh()
      toast(`Booking code ready: ${b.shareCode}`, 'ok')
    } catch (e) { setStatus({ ok: false, text: errorText(e) }) } finally { setBookingBusy(false) }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
        <StatTile tone="lime" value={fmtTotal(total)} label="Total odds"
          sub={swapped ? `was ${fmtTotal(d.totalOdds)}` : `${d.legs.length} match${d.legs.length === 1 ? '' : 'es'}, code ${d.code}`} />
        <StatTile tone="mint" delay={0.05} value={win == null ? '–' : `${Math.round(win * 100)}%`}
          label={settled ? 'Chance from here' : 'Win chance'}
          sub={win == null ? 'Every game has been played'
            : settled ? `${settled} of ${d.legs.length} already settled`
              : `SportyBet implies ${d.bookWinProb == null ? '–' : `${Math.round(d.bookWinProb * 100)}%`}`} />
        <StatTile delay={0.1} value={c.value ?? 0} label={`Good value pick${(c.value ?? 0) === 1 ? '' : 's'}`}
          sub={(c.weak ?? 0) === 0 ? 'No weak ones' : `${c.weak} weak`} />
        <StatTile delay={0.15} value={(c.suspect ?? 0) + (c.unrated ?? 0)} label="Not trusted or not rated"
          sub={`${c.fair ?? 0} fair${c.started ? ` · ${c.started} started` : ''}`} />
      </div>

      {d.notes.map((n, i) => <p key={i} className="font-semibold text-ink-soft">{n}</p>)}

      <div className="flex flex-col gap-4">
        {d.legs.map((l, i) => {
          const p = l.pick
          const ch = chosen[i]
          const active = ch >= 0 ? l.alternatives[ch] : p
          const [home, away] = splitTeams(p.fixture)
          const [vLabel, vTone] = VERDICT[l.verdict] ?? [l.verdict, 'quiet' as Tone]
          return (
            <Card key={`${p.eventId}-${i}`} delay={Math.min(i, 8) * 0.04}
              className={d.weakest === i ? 'ring-2 ring-coral-ink/30' : ''}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <CrestPair home={home} away={away} homeId={p.homeId as string} awayId={p.awayId as string} size={42} />
                <div className="min-w-0" style={{ flex: '1 1 260px' }}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`text-[21px] font-extrabold tracking-[-0.02em] ${ch >= 0 ? 'line-through opacity-55' : ''}`}>
                      {p.pick}
                    </span>
                    {ch >= 0 && <span className="text-[21px] font-extrabold text-green">→ {active.pick}</span>}
                    <Chip tone={vTone}>{vLabel}</Chip>
                    {d.weakest === i && <Chip tone="amber">Weakest</Chip>}
                  </div>
                  <Link to={matchHref(p.eventId)} className="mt-0.5 block font-medium text-ink-soft no-underline">
                    {home} v {away}
                    {l.started && l.score ? `. ${l.score}. ${l.matchStatus ?? ''}` : ''}
                    {l.result ? ` ${RESULT_WORDS[l.result] ?? l.result}.` : ''}
                  </Link>
                </div>
                <strong className="text-2xl font-black tabular-nums">{fmtOdds(active.odds)}</strong>
              </div>

              {l.warning && (
                <p className="mt-3 rounded-[20px] bg-amber px-4 py-3 font-semibold text-amber-ink">{l.warning}</p>
              )}

              {!l.started && (
                <div className="mt-3 grid gap-2">
                  <ProbBar label="booker" value={pickWin(active)} />
                  <ProbBar label="SportyBet" value={active.bookProb} tone="#8AA394" />
                </div>
              )}

              {!!l.alternatives.length && (
                <div className="mt-4">
                  <h3 className="font-bold">You could swap it for</h3>
                  <ul className="mt-2 flex flex-col gap-2">
                    {l.alternatives.map((a, j) => (
                      <li key={j} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[22px] px-3.5 py-2.5 ${
                        ch === j ? 'bg-mint' : 'bg-panel-quiet'
                      }`}>
                        <span className="min-w-0" style={{ flex: '1 1 220px' }}>
                          <span className="block font-extrabold">{a.pick}</span>
                          {a.why && <span className="block font-medium text-ink-soft">{a.why}</span>}
                        </span>
                        {a.edge != null && (
                          <Chip tone={a.edge >= 0 ? 'lime' : 'quiet'}>
                            {a.edge >= 0 ? '+' : ''}{Math.round(a.edge * 100)}%
                          </Chip>
                        )}
                        <strong className="text-lg font-black tabular-nums">{fmtOdds(a.odds)}</strong>
                        <button type="button" disabled={!!booked}
                          onClick={() => setChosen((cs) => cs.map((x, k) => (k === i ? (x === j ? -1 : j) : x)))}
                          className={btn(ch === j ? 'primary' : 'secondary', 'sm', ch === j ? '' : 'bg-panel')}>
                          {ch === j ? 'Undo' : 'Swap'}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          )
        })}
      </div>

      {booked ? (
        <CodeCard booking={booked.booking} legs={booked.legs} stake={booked.stake}
          totalOdds={booked.totalOdds} mode={booked.mode} />
      ) : (
        <Card>
          <p className="font-semibold text-ink-soft">
            {status ? <span className={status.ok ? 'text-green' : 'text-delete'}>{status.text}</span>
              : started ? <>
                {settled === 1 ? 'One match has finished' : `${settled} matches have finished`}, so this ticket
                can't be booked again. You can still follow it.
              </>
                : swapped ? 'A new SportyBet code is made with your swaps. The original code stays untouched.'
                  : 'Follow the original code in Your tickets, or swap picks above and book an improved code.'}
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            {!tracked && (
              <button type="button" disabled={trackBusy} onClick={trackOriginal} className={btn('secondary', 'lg')}>
                {trackBusy ? 'Saving…' : started ? 'Follow it' : 'Follow the original'}
              </button>
            )}
            {!started && <StakeField value={stake} onChange={setStake} />}
            {!started && (
              <button type="button" disabled={bookingBusy} onClick={rebook} className={btn('primary', 'lg')}>
                {bookingBusy ? 'Getting your code…' : swapped ? 'Get the improved code' : 'Re-book as is'}
              </button>
            )}
          </div>
        </Card>
      )}
    </div>
  )
}
