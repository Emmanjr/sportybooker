// 02-betslips 09 to 13: the card that appears once a code exists. The same one wherever a code is made,
// because a code is a code: the letters, a way to copy them, the legs they stand for, the way on to
// SportyBet, and the one honest question about whether you placed it.
import { useState } from 'react'
import { useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { splitTeams } from '../lib/feed'
import { fmtOdds, fmtTotal, when } from '../lib/format'
import { saveImage, ticketCanvas, ticketFile } from '../lib/ticketImage'
import { useToast } from '../lib/toast'
import type { Booking, Pick, Ticket } from '../lib/types'
import { Chip, btn } from './parts'
import { CrestPair } from './pages/Picks'

export function CodeLetters({ code }: { code: string }) {
  return (
    <span className="flex flex-wrap gap-1.5" aria-label={`Booking code ${code}`}>
      {[...code].map((ch, i) => (
        <span key={i} role="presentation"
          className="grid h-12 w-10 place-items-center rounded-2xl bg-deep text-2xl font-black text-lime"
          style={{ animation: `bk-flip .45s var(--ease-spring) ${i * 70}ms backwards`, transformOrigin: 'top' }}>
          {ch}
        </span>
      ))}
    </span>
  )
}

export function CodeCard({ booking, legs, stake, totalOdds, mode = 'acca', onClose }: {
  booking: Booking
  legs: Pick[]
  stake: number
  totalOdds: number
  mode?: 'acca' | 'singles'
  onClose?: () => void
}) {
  const toast = useToast()
  const { refresh } = useAccount()
  const [placed, setPlaced] = useState<'ask' | 'no' | 'yes'>('ask')

  const now = Date.now()
  const starts = legs.map((p) => Date.parse(p.startTime))
  const started = legs.filter((_, i) => starts[i] <= now)
  const first = Math.min(...starts)
  const expired = started.length === legs.length
  const returns = mode === 'acca' ? stake * totalOdds : legs.reduce((a, p) => a + stake * p.odds, 0)

  const asTicket = (): Ticket => ({
    number: 1, label: 'Slip', legs: legs.length, totalOdds,
    modelWinProb: null, bookWinProb: null,
    avgEdge: legs.length ? legs.reduce((a, p) => a + (p.edge ?? 0), 0) / legs.length : null,
    expectedReturn: null, selections: legs, booking,
  })

  async function markPlaced() {
    try {
      await api('/api/bets', {
        slipId: booking.historyId ?? null, code: booking.shareCode,
        stake: mode === 'acca' ? stake : stake * legs.length,
        odds: mode === 'acca' ? totalOdds : null,
      })
      setPlaced('yes')
      void refresh()
      toast('Added to your bets', 'ok')
    } catch (e) { toast(errorText(e), 'err') }
  }

  return (
    <section className="flex flex-col gap-4 rounded-feature bg-panel p-6 shadow-panel bk-rise" aria-label="Booking code">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-black tracking-[-0.03em]">
          {expired ? 'This code has expired' : started.length ? 'Some of these have started' : 'Code ready'}
        </h2>
        <div className="flex items-center gap-2">
          {!expired && !started.length && (
            <Chip tone="lime">
              {first - now < 3_600_000
                ? `${Math.max(1, Math.round((first - now) / 60000))} min left`
                : `Use it before ${new Date(first).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
            </Chip>
          )}
          {started.length > 0 && !expired && <Chip tone="amber">{started.length} already started</Chip>}
          {expired && <Chip tone="coral">Expired</Chip>}
          {onClose && (
            <button type="button" onClick={onClose} className={btn('ghost', 'sm')} aria-label="Close">Close</button>
          )}
        </div>
      </div>

      <p className="font-semibold text-ink-soft">Your SportyBet code</p>
      <div className="flex flex-wrap items-center gap-3">
        <CodeLetters code={booking.shareCode} />
        <button type="button" className={btn('secondary', 'md')} onClick={async () => {
          try { await navigator.clipboard.writeText(booking.shareCode); toast('Code copied', 'ok') }
          catch { toast('Could not copy', 'err') }
        }}>Copy code</button>
      </div>

      <ul className="flex flex-col rounded-[22px] bg-panel-quiet p-3">
        {legs.map((p) => {
          const [home, away] = splitTeams(p.fixture)
          return (
            <li key={`${p.eventId}-${p.outcomeId}`} className="flex items-center gap-3 py-2">
              <CrestPair home={home} away={away} homeId={p.homeId as string} awayId={p.awayId as string} size={32} />
              <span className="min-w-0 flex-1 leading-[1.3]">
                <span className="block truncate font-extrabold">{p.pick}</span>
                <span className="block truncate text-[15px] font-medium text-ink-soft">{home} v {away}</span>
              </span>
              <strong className="flex-none font-black tabular-nums">{fmtOdds(p.odds)}</strong>
            </li>
          )
        })}
      </ul>

      {stake > 0 && (
        <p className="font-semibold">
          ₦{Math.round(stake).toLocaleString()}{mode === 'singles' ? ' on each' : ''}, returns{' '}
          <b>₦{Math.round(returns).toLocaleString()}</b> at {fmtTotal(totalOdds)}.
        </p>
      )}

      {!!booking.unavailable && (
        <p className="rounded-panel bg-amber px-4 py-3 font-semibold text-amber-ink">
          SportyBet left {booking.unavailable} selection{booking.unavailable === 1 ? '' : 's'} off this code.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <a href={booking.shareUrl} target="_blank" rel="noopener noreferrer" className={btn('primary', 'lg')}>
          Open SportyBet
        </a>
        <button type="button" className={btn('secondary', 'lg')} onClick={async () => {
          try { await saveImage(await ticketCanvas(asTicket()), ticketFile(asTicket())); toast('Image saved', 'ok') }
          catch (e) { toast(errorText(e), 'err') }
        }}>Save image</button>
      </div>

      <p className="text-[15px] font-medium text-ink-soft">
        Use it before the first kick-off. This is a code, not a placed bet. 18+
        {booking.deadline ? ` Valid until ${when(booking.deadline)}.` : ''}
      </p>

      {placed === 'ask' && !expired && (
        <div className="rounded-panel bg-panel-quiet p-4">
          <p className="font-bold">Did you place it?</p>
          <p className="font-medium text-ink-soft">Saying yes keeps your limit accurate.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => setPlaced('no')} className={btn('secondary', 'md')}>Not yet</button>
            <button type="button" onClick={markPlaced} className={btn('primary', 'md', 'bg-green')}>Yes, I did</button>
          </div>
        </div>
      )}
      {placed === 'yes' && <p className="font-bold text-green">Added to your bets.</p>}
    </section>
  )
}
