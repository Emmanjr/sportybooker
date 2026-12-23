// 01 to 04: the ready-made accumulators, the options drawer behind "Change these", one ticket opened,
// and the state where there is nothing to combine. The tickets come from /api/accumulators; the code
// from /api/book. Play safe checks any stake you type before a code is made.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CodeCard } from '../CodeCard'
import { LongShot } from '../../components/LongShot'
import { PlacedPrompt } from '../../components/PlacedPrompt'
import { PostToX } from '../../components/PostToX'
import { StakeField } from '../../components/StakeField'
import { celebrate } from '../../components/fx'
import { useAccount } from '../../lib/account'
import { api, errorText } from '../../lib/api'
import { useNow } from '../../lib/clock'
import { startedPicks } from '../../lib/slip'
import { riskProfile, suggestStake } from '../../lib/staking'
import { useStatus } from '../../lib/status'
import { saveImage, ticketCanvas, ticketFile } from '../../lib/ticketImage'
import { useToast } from '../../lib/toast'
import type { Booking } from '../../lib/types'
import { Blocks, Card, btn } from '../parts'
import { AccaCard, AccaDetail, type AccaTicket } from './AccaView'

interface AccaResult { tickets: AccaTicket[]; poolSize: number; warnings: string[]; scanMs: number | null }

interface Options {
  mode: 'one' | 'separate'; count: number; target: string
  medium: boolean; today: boolean; top5: boolean; risk: string
}
const KEY = 'booker.acca'
const DEFAULTS: Options = { mode: 'one', count: 3, target: '3', medium: true, today: false, top5: false, risk: 'balanced' }
const TARGETS = ['1.5', '2', '3', '5', '10']

function load(): Options {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return DEFAULTS }
}

export function ReadyMade() {
  const { scanVersion, status, startScan } = useStatus()
  const account = useAccount()
  const toast = useToast()
  const [o, setO] = useState<Options>(load)
  const [res, setRes] = useState<AccaResult | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const [options, setOptions] = useState(false)
  const [coding, setCoding] = useState<number | null>(null)
  const [stake, setStake] = useState('')
  const [bookedWithStake, setBookedWithStake] = useState(false)

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(o)) } catch { /* private mode */ } }, [o])

  const run = useCallback(async (opts: Options) => {
    setBusy(true); setErr(null)
    try {
      setRes(await api<AccaResult>('/api/accumulators', {
        target: +opts.target || 3, count: opts.mode === 'one' ? 1 : opts.count,
        minConfidence: opts.medium ? 3 : 1, todayOnly: opts.today, top5Only: opts.top5,
      }))
    } catch (x) { setErr(errorText(x)); setRes(null) } finally { setBusy(false) }
  }, [])

  // Build once there is a scan, and again whenever a new one lands.
  useEffect(() => { if (scanVersion) void run(load()) }, [scanVersion, run])

  const bankroll = account.settings?.bankroll || 0
  const risk = account.settings?.risk || o.risk
  const ticket = open != null ? res?.tickets[open] : undefined
  const advice = ticket && bankroll > 0 && ticket.modelWinProb != null
    ? suggestStake(bankroll, ticket.modelWinProb, ticket.totalOdds, riskProfile(risk)) : null
  const started = startedPicks(ticket?.selections ?? [], useNow())

  async function book(i: number) {
    const t = res?.tickets[i]
    if (!t) return
    setCoding(i)
    try {
      const booking = await api<Booking>('/api/book', {
        region: 'ng', selections: t.selections, kind: 'ticket', totalOdds: t.totalOdds,
        modelWinProb: t.modelWinProb, bookWinProb: t.bookWinProb,
        stake: Number(stake) > 0 ? Number(stake) : undefined,
      })
      celebrate()
      setBookedWithStake(Number(stake) > 0)
      setRes((r) => r && { ...r, tickets: r.tickets.map((x, j) => (j === i ? { ...x, booking, bookingError: undefined } : x)) })
    } catch (e) {
      setRes((r) => r && { ...r, tickets: r.tickets.map((x, j) => (j === i ? { ...x, bookingError: errorText(e) } : x)) })
    } finally { setCoding(null) }
  }

  if (ticket) {
    return (
      <AccaDetail t={ticket} onBack={() => setOpen(null)}>
        <Card>
          <LongShot odds={ticket.totalOdds} win={ticket.modelWinProb} legs={ticket.legs} />
          {started.length > 0 && (
            <p className="mt-3 rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">
              {started.length === 1 ? `${started[0].fixture} has already started` : `${started.length} of these games have already started`},
              so this ticket can't be booked. Build again to pick up the next games.
            </p>
          )}
          {!ticket.booking && started.length === 0 && (
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <StakeField value={stake} onChange={setStake} suggestion={advice?.stake} />
              <button type="button" disabled={coding === open} onClick={() => open != null && book(open)}
                className={btn('primary', 'lg')}>
                {coding === open ? 'Getting your code…' : 'Get code'}
              </button>
            </div>
          )}
          {ticket.booking && (
            <div className="mt-3">
              <CodeCard booking={ticket.booking} legs={ticket.selections}
                stake={Number(stake) || 0} totalOdds={ticket.totalOdds} />
            </div>
          )}
          {ticket.bookingError && (
            <p className="mt-3 rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{ticket.bookingError}</p>
          )}
          {ticket.booking?.shareCode && !bookedWithStake && (
            <div className="mt-3">
              <PlacedPrompt booking={ticket.booking} totalOdds={ticket.totalOdds} suggestion={advice?.stake} />
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={btn('secondary', 'md')} onClick={async () => {
              try { await saveImage(await ticketCanvas(ticket), ticketFile(ticket)); toast('Ticket image saved', 'ok') }
              catch (e) { toast(errorText(e), 'err') }
            }}>Image</button>
            <PostToX t={ticket} />
          </div>
        </Card>
      </AccaDetail>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Accumulators</h1>
        <button type="button" onClick={() => setOptions((v) => !v)} className={btn('secondary', 'md')}>
          {options ? 'Done' : 'Change these'}
        </button>
      </div>
      <p className="font-semibold text-ink-soft">
        Tickets built from today's best value. Pick one and get a code.
      </p>

      {options ? (
        <Card>
          <h2 className="mb-4 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Change these tickets</h2>
          <div className="flex flex-col gap-4">
            <Field label="What to make">
              <Toggle value={o.mode} onChange={(v) => setO({ ...o, mode: v })}
                options={[['one', 'One ticket'], ['separate', 'Separate tickets']]} />
            </Field>
            {o.mode === 'separate' && (
              <Field label="How many tickets" hint="No match appears on two tickets.">
                <Toggle value={String(o.count)} onChange={(v) => setO({ ...o, count: +v })}
                  options={['2', '3', '4', '5', '6'].map((n) => [n, n] as [string, string])} />
              </Field>
            )}
            <Field label="Odds to aim for">
              <Toggle value={o.target} onChange={(v) => setO({ ...o, target: v })}
                options={TARGETS.filter((t) => !account.settings?.hideRisky || +t < 5).map((t) => [t, `${t}×`] as [string, string])} />
            </Field>
            <Field label="Only use">
              <div className="flex flex-wrap gap-1.5">
                {([['medium', 'Medium confidence or better'], ['today', 'Matches today'], ['top5', 'Top 5 leagues']] as const).map(([k, l]) => (
                  <button key={k} type="button" aria-pressed={o[k]} onClick={() => setO({ ...o, [k]: !o[k] })}
                    className={`h-[42px] rounded-pill px-4 font-bold ${o[k] ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                    {l}
                  </button>
                ))}
              </div>
            </Field>
            <button type="button" disabled={busy || !status?.lastScanMs}
              onClick={() => { setOptions(false); void run(o) }} className={`${btn('primary', 'lg')} self-start`}>
              {busy ? 'Making tickets…' : 'Make tickets'}
            </button>
          </div>
        </Card>
      ) : (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
          <span className="font-bold">Only use</span>
          <div className="flex flex-wrap gap-1.5">
            {([['medium', 'Medium+ confidence'], ['today', 'Today'], ['top5', 'Top 5 leagues']] as const).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={o[k]}
                onClick={() => { const next = { ...o, [k]: !o[k] }; setO(next); void run(next) }}
                className={`h-[38px] rounded-pill px-4 font-bold ${o[k] ? 'bg-deep text-white' : 'bg-panel text-ink'}`}>
                {l}
              </button>
            ))}
          </div>
        </div>
      )}

      {err && status?.lastScanMs && (
        <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>
      )}

      {res?.warnings.map((w) => (
        <p key={w} className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">{w}</p>
      ))}

      {busy && !res && <Blocks rows={2} height={300} />}

      {!busy && (!res || res.tickets.length === 0) && (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">Nothing to combine yet</h2>
          <p className="mt-2 font-medium text-ink-soft">
            {status?.lastScanMs
              ? "Accumulators are made from today's picks, and there aren't enough that fit these settings."
              : 'Accumulators are cut from the latest scan. There has not been one yet.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/predictions" className={btn('primary', 'md')}>Check matches now</Link>
            <Link to="/accumulators/custom" className={btn('secondary', 'md')}>Build your own</Link>
            {!status?.lastScanMs && (
              <button type="button" onClick={() => startScan()} className={btn('secondary', 'md')}>Run a scan</button>
            )}
          </div>
        </Card>
      )}

      {res && res.tickets.length > 0 && (
        <>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(480px, 100%), 1fr))' }}>
            {res.tickets.map((t, i) => (
              <AccaCard key={t.selections.map((p) => p.eventId).join()} t={t} i={i}
                onOpen={() => { setOpen(i); setStake('') }}
                onCode={() => { setOpen(i); setStake('') }}
                busy={coding === i} />
            ))}
          </div>
          <p className="font-semibold text-ink-soft">
            Cut from {res.poolSize} match{res.poolSize === 1 ? '' : 'es'} with value. Accumulators take smaller
            edges than the published feed, because several legs average out. Every leg outside the feed's rules
            is marked when you open a ticket.
          </p>
        </>
      )}
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="font-bold">{label}{hint && <span className="ml-2 font-medium text-ink-soft">{hint}</span>}</span>
      {children}
    </div>
  )
}

function Toggle<T extends string>({ value, onChange, options }: {
  value: T; onChange: (v: T) => void; options: [T, string][]
}) {
  return (
    <div className="flex flex-wrap gap-1 self-start rounded-pill bg-panel-quieter p-1">
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`h-[38px] rounded-pill px-4 font-bold ${value === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
          {l}
        </button>
      ))}
    </div>
  )
}

