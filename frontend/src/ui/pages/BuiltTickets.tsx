// 09-tickets-built and 11-ticket-missed-its-target: what the builder came back with. A ticket is booked
// from here the same way a ready-made one is, through /api/book, and nothing is ever staked for you.
import { useState } from 'react'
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
import { allTicketsCanvas, saveImage, ticketCanvas, ticketFile } from '../../lib/ticketImage'
import { useToast } from '../../lib/toast'
import type { Booking, Slip, Ticket, TicketsResult } from '../../lib/types'
import { btn } from '../parts'
import { AccaCard, type AccaTicket } from './AccaView'

const asAcca = (t: Ticket): AccaTicket => t as AccaTicket

function useBook() {
  const account = useAccount()
  const bankroll = account.settings?.bankroll || 0
  const risk = account.settings?.risk || 'balanced'
  const advise = (t: Ticket) =>
    bankroll > 0 && t.modelWinProb != null
      ? suggestStake(bankroll, t.modelWinProb, t.totalOdds, riskProfile(risk))
      : null
  const book = async (t: Ticket, region: string, stake?: number): Promise<Ticket> => {
    try {
      const booking = await api<Booking>('/api/book', {
        region, selections: t.selections, kind: 'ticket', totalOdds: t.totalOdds,
        modelWinProb: t.modelWinProb, bookWinProb: t.bookWinProb,
        stake: stake && stake > 0 ? stake : undefined,
      })
      celebrate()
      return { ...t, booking, bookingError: undefined }
    } catch (e) {
      return { ...t, bookingError: errorText(e) }
    }
  }
  return { advise, book }
}

/** The bar under a ticket: stake, code, image, share. Same for one slip and for several tickets. */
function TicketActions({ t, region, onChange, autoBooked }: {
  t: Ticket; region: string; onChange: (t: Ticket) => void; autoBooked: boolean
}) {
  const { advise, book } = useBook()
  const toast = useToast()
  const [stake, setStake] = useState('')
  const [busy, setBusy] = useState(false)
  const [withStake, setWithStake] = useState(false)
  const started = startedPicks(t.selections, useNow())
  const advice = advise(t)

  return (
    <div className="flex flex-col gap-3">
      <LongShot odds={t.totalOdds} win={t.modelWinProb} legs={t.selections.length} />

      {started.length > 0 && !t.booking && (
        <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">
          {started.length === 1 ? `${started[0].fixture} has already started`
            : `${started.length} of these games have already started`}, so this ticket can't be booked.
          Build again to pick up the next games.
        </p>
      )}

      {!t.booking && started.length === 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <StakeField value={stake} onChange={setStake} suggestion={advice?.stake} />
          <button type="button" disabled={busy} className={btn('primary', 'lg')}
            onClick={async () => {
              setBusy(true)
              const next = await book(t, region, Number(stake) || undefined)
              setWithStake(Number(stake) > 0)
              onChange(next)
              setBusy(false)
            }}>
            {busy ? 'Getting your code…' : 'Get code'}
          </button>
        </div>
      )}

      {t.booking && (
        <CodeCard booking={t.booking} legs={t.selections} stake={Number(stake) || 0} totalOdds={t.totalOdds} />
      )}
      {t.bookingError && (
        <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{t.bookingError}</p>
      )}
      {t.booking?.shareCode && !withStake && !autoBooked && (
        <PlacedPrompt booking={t.booking} totalOdds={t.totalOdds} suggestion={advice?.stake} />
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn('secondary', 'md')} onClick={async () => {
          try { await saveImage(await ticketCanvas(t), ticketFile(t)); toast('Ticket image saved', 'ok') }
          catch (e) { toast(errorText(e), 'err') }
        }}>Image</button>
        <PostToX t={t} />
      </div>
    </div>
  )
}

export function BuiltTickets({ d, autoBooked, update, onAgain, target }: {
  d: TicketsResult | null
  autoBooked: boolean
  update: (d: TicketsResult) => void
  onAgain: () => void
  target: number | null
}) {
  const toast = useToast()
  if (!d) return null
  const off = d.tickets.filter((t) => t.offTarget)
  const best = d.tickets.reduce((a, t) => Math.max(a, t.totalOdds), 0)

  // 11: every ticket missed the target, so say so before anything is booked.
  const missed = d.tickets.length > 0 && off.length === d.tickets.length && target != null && best < target

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          {d.tickets.length === 1 ? 'Your ticket' : 'Your tickets'}
        </h1>
        <button type="button" onClick={onAgain} className={btn('secondary', 'md')}>Change something</button>
      </div>

      {missed && (
        <div className="rounded-panel bg-amber px-5 py-4 text-amber-ink bk-rise">
          <p className="text-xl font-extrabold">Close, but not {target}×</p>
          <p className="mt-1 font-semibold">
            The best ticket reaches {best.toFixed(2)}×. booker didn't book it for you.
          </p>
        </div>
      )}

      {d.warnings.map((w) => (
        <p key={w} className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">{w}</p>
      ))}
      {d.notes.map((n) => (
        <p key={n} className="font-semibold text-ink-soft">{n}</p>
      ))}

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(480px, 100%), 1fr))' }}>
        {d.tickets.map((t, i) => (
          <AccaCard key={`${t.number}-${t.selections.map((p) => p.eventId).join()}`} t={asAcca(t)} i={i}>
            <TicketActions t={t} region={d.region} autoBooked={autoBooked}
              onChange={(nt) => update({ ...d, tickets: d.tickets.map((x, j) => (j === i ? nt : x)) })} />
          </AccaCard>
        ))}
      </div>

      {d.tickets.length > 1 && (
        <button type="button" className={`${btn('secondary', 'md')} self-start`} onClick={async () => {
          try { await saveImage(await allTicketsCanvas(d.tickets), 'booker-tickets.png'); toast('Saved', 'ok') }
          catch (e) { toast(errorText(e), 'err') }
        }}>Save all as one image</button>
      )}

      <p className="font-semibold text-ink-soft">
        Cut from {d.poolSize} match{d.poolSize === 1 ? '' : 'es'}. A code only reserves a betslip, it never places a bet.
      </p>
    </div>
  )
}

export function BuiltSlip({ slip, onChange, onAgain }: {
  slip: Slip | null; onChange: (s: Slip) => void; onAgain: () => void
}) {
  // A built slip has no booking of its own in the API's shape, so the code it gets lives here.
  const [booked, setBooked] = useState<Ticket | null>(null)
  if (!slip) return null
  const t: Ticket = booked ?? {
    number: 1, label: 'Your ticket', legs: slip.legs, totalOdds: slip.totalOdds ?? 0,
    modelWinProb: slip.modelWinProb, bookWinProb: slip.bookWinProb, avgEdge: slip.avgEdge,
    expectedReturn: slip.expectedReturn, selections: slip.selections, booking: null,
    offTarget: slip.offTarget,
  }
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Your ticket</h1>
        <button type="button" onClick={onAgain} className={btn('secondary', 'md')}>Change something</button>
      </div>

      {slip.offTarget && slip.targetOdds != null && (
        <div className="rounded-panel bg-amber px-5 py-4 text-amber-ink bk-rise">
          <p className="text-xl font-extrabold">Close, but not {slip.targetOdds}×</p>
          <p className="mt-1 font-semibold">
            The best ticket reaches {(slip.totalOdds ?? 0).toFixed(2)}×. booker didn't book it for you.
          </p>
        </div>
      )}

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(480px, 100%), 1fr))' }}>
        <AccaCard t={asAcca(t)}>
          <TicketActions t={t} region={slip.region ?? 'ng'} autoBooked={false}
            onChange={(nt) => { setBooked(nt); onChange({ ...slip }) }} />
        </AccaCard>
      </div>

      {slip.poolSize != null && (
        <p className="font-semibold text-ink-soft">
          Cut from {slip.poolSize} match{slip.poolSize === 1 ? '' : 'es'} with value
          {slip.eventsScanned ? `, out of ${slip.eventsScanned} scanned` : ''}. A code only reserves a betslip,
          it never places a bet.
        </p>
      )}
    </div>
  )
}

