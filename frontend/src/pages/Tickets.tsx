// The results side of a multi-ticket build: several tickets from one scan, each bookable, downloadable,
// shareable and printable. The form that drives it lives in Build ("Build your own"), which is the one
// custom builder.
import { useEffect, useState } from 'react'
import { LongShot } from '../components/LongShot'
import { PlacedPrompt } from '../components/PlacedPrompt'
import { StakeField } from '../components/StakeField'
import { AsyncButton, CopyButton, Empty, Msg, Spinner, Stat } from '../components/ui'
import { useAccount } from '../lib/account'
import { useNow } from '../lib/clock'
import { api, errorText } from '../lib/api'
import { pct, sgn, tone, when } from '../lib/format'
import { startedPicks } from '../lib/slip'
import { qrMatrix, qrPath, type QrMatrix } from '../lib/qr'
import { allTicketsCanvas, saveImage, ticketCanvas, ticketFile, toBlob } from '../lib/ticketImage'
import type { Booking, Ticket, TicketsResult } from '../lib/types'
import { celebrate } from '../components/fx'
import { PostToX } from '../components/PostToX'

function Qr({ text }: { text: string }) {
  const [m, setM] = useState<QrMatrix | null>(null)
  useEffect(() => { qrMatrix(text).then(setM).catch(() => setM(null)) }, [text])
  if (!m) return <div className="qr" />
  const q = 2, s = m.size + 2 * q
  return (
    <div className="qr">
      <svg viewBox={`${-q} ${-q} ${s} ${s}`} shapeRendering="crispEdges" role="img" aria-label="QR code">
        <rect x={-q} y={-q} width={s} height={s} fill="#fff" /><path d={qrPath(m)} fill="#000" />
      </svg>
    </div>
  )
}

async function bookTicket(t: Ticket, region: string, stake?: number): Promise<Ticket> {
  try {
    const booking = await api<Booking>('/api/book', {
      region, selections: t.selections, kind: 'ticket', totalOdds: t.totalOdds, modelWinProb: t.modelWinProb,
      bookWinProb: t.bookWinProb, stake: stake && stake > 0 ? stake : undefined,
    })
    celebrate()
    return { ...t, booking, bookingError: undefined }
  } catch (e) {
    return { ...t, bookingError: errorText(e) }
  }
}

const canShare = typeof navigator !== 'undefined' && !!navigator.canShare

function TicketCard({ t, autoBooked, onBook, i }: {
  t: Ticket; autoBooked: boolean; onBook: (stake: number) => Promise<void>; i: number
}) {
  const b = t.booking
  const [stake, setStake] = useState('')
  const [bookedWithStake, setBookedWithStake] = useState(false)
  const started = startedPicks(t.selections, useNow())
  return (
    <div className={`panel ticket rise${t.offTarget ? ' off' : ''}`} style={{ '--i': i } as React.CSSProperties}>
      <div className="t-head">
        <div className="grow"><h3>{t.label ? `${t.label} ticket` : `Ticket ${t.number}`}</h3>
          <div className="sub" style={{ color: 'inherit', opacity: 0.85 }}>
            {t.legs} picks{t.offTarget ? ' · off target' : ''}
            {t.rated === false ? ' · prices only, no model' : ''}
          </div></div>
        <div className="t-odds">{t.totalOdds.toFixed(2)}<small>TOTAL ODDS</small></div>
      </div>
      <ul className="t-legs">{t.selections.map((p) => (
        <li key={`${p.eventId}-${p.outcomeId}`}>
          <div><div className="fx">{p.fixture}</div><div>{p.pick} <span className="sub">· {p.market}</span></div>
            <div className="sub">{p.league} · {when(p.startTime)}</div>
            {p.rulesNote && <div className="sub wrn">Outside booker’s rules: {p.rulesNote}</div>}</div>
          <div className="o">{p.odds.toFixed(2)}</div>
        </li>
      ))}</ul>
      <LongShot odds={t.totalOdds} win={t.modelWinProb} legs={t.selections.length} />
      <div className="t-meta">
        <span>Win chance <b>{pct(t.modelWinProb)}</b> (book {pct(t.bookWinProb)})</span>
        {t.avgEdge != null && <span>Avg edge <b className={tone(t.avgEdge)}>{sgn(t.avgEdge)}</b></span>}
        <span>Exp. return <b className={tone(t.expectedReturn)}>{sgn(t.expectedReturn)}</b></span>
      </div>
      <div className="t-perf" />
      {b && b.shareCode ? (
        <div className="t-code">
          <Qr text={b.shareUrl || b.shareCode} />
          <div style={{ minWidth: 0 }}><div className="sub">Booking code</div><div className="big">{b.shareCode}</div>
            <a href={b.shareUrl} target="_blank" rel="noopener">Open on SportyBet →</a>
            {!!b.unavailable && <div className="sub" style={{ color: 'var(--warn)' }}>{b.unavailable} pick(s) rejected by SportyBet</div>}
          </div>
        </div>
      ) : (
        <div className="t-code sub no-print">
          {t.bookingError ? <span className="neg">Booking failed: {t.bookingError}</span>
            : t.offTarget && autoBooked ? <>Missed the target odds, so it wasn't booked automatically. Press <b>Book</b> to get its booking code anyway.</>
            : <>No booking code yet. Press <b>Book</b> to get one.</>}
        </div>
      )}
      {b?.shareCode && !bookedWithStake && <PlacedPrompt booking={b} totalOdds={t.totalOdds} />}
      <div className="t-actions no-print">
        {b && b.shareCode ? <CopyButton text={b.shareCode} label="Copy code" />
          : started.length ? <span className="sub wrn">Already started, so this can’t be booked. Build again for the next games.</span>
          : <><StakeField value={stake} onChange={setStake} />
              <AsyncButton className="primary" busyLabel="Booking…"
                onClick={async () => { setBookedWithStake(Number(stake) > 0); await onBook(Number(stake) || 0) }}>Book</AsyncButton></>}
        <AsyncButton busyLabel="Drawing…" onClick={async () => saveImage(await ticketCanvas(t), ticketFile(t))}>Download image</AsyncButton>
        {canShare && (
          <AsyncButton busyLabel="Preparing…" onClick={async () => {
            try {
              const file = new File([await toBlob(await ticketCanvas(t))], ticketFile(t), { type: 'image/png' })
              const text = b?.shareCode ? `Booking code ${b.shareCode} · ${t.totalOdds.toFixed(2)} odds` : `Ticket ${t.number} · ${t.totalOdds.toFixed(2)} odds`
              if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: `Ticket ${t.number}`, text })
              else await saveImage(await ticketCanvas(t), ticketFile(t))
            } catch (err) {
              if ((err as Error).name !== 'AbortError') alert(errorText(err))
            }
          }}>Share</AsyncButton>
        )}
        <PostToX t={t} />
      </div>
    </div>
  )
}

export function TicketsView({ d, autoBooked, update }: { d: TicketsResult; autoBooked: boolean; update: (d: TicketsResult) => void }) {
  const [bookingAll, setBookingAll] = useState<string | null>(null)
  const { usage } = useAccount()
  // With a Play safe limit on, every code is checked against a stake, so they have to be booked one at a time.
  const needsStake = !!(usage?.limits.daily_stake || usage?.limits.max_slip)
  const ts = d.tickets
  const msgs = (
    <>
      {d.warnings.map((w, i) => <Msg key={`w${i}`} tone="warn">{w}</Msg>)}
      {d.notes.map((n, i) => <div key={`n${i}`} className="msg note no-print">{n}</div>)}
    </>
  )
  if (!ts.length)
    return <><Empty title="No tickets could be built">{d.poolSize} matches survived the filters. Widen the time window or odds range, or lower the min edge.</Empty>{msgs}</>
  const booked = ts.filter((t) => t.booking && t.booking.shareCode).length
  const used = new Set(ts.flatMap((t) => t.selections.map((p) => p.eventId))).size
  const anyWin = 1 - ts.reduce((a, t) => a * (1 - (t.modelWinProb ?? 0)), 1)
  const replace = (i: number, t: Ticket, cur: TicketsResult) => ({ ...cur, tickets: cur.tickets.map((x, j) => (j === i ? t : x)) })
  return (
    <>
      <div className="stats no-print">
        <Stat k="Tickets" v={ts.length} s={`${d.requested} requested · ${booked} booked`} />
        <Stat k="Matches used" v={used} s={`of ${d.poolSize} in the pool`} />
        <Stat k="Odds each" v={d.targetOdds ?? '–'} s={ts.map((t) => t.totalOdds.toFixed(2)).join(' · ')} />
        <Stat k="At least one lands" v={pct(anyWin)} s={`model, ${d.maxUses > 1 ? 'rough (tickets share matches)' : 'tickets are independent'}`} />
      </div>
      {msgs}
      <div className="panel toolbar no-print">
        <div className="grow">{booked < ts.length ? 'Booking creates share codes and saves each ticket to History. It does not place bets.' : 'All tickets booked and saved to History.'}</div>
        {booked < ts.length && needsStake && (
          <span className="sub">Your Play safe limit checks each code against its stake, so book them one at a time.</span>
        )}
        {booked < ts.length && !needsStake && (
          <button className="primary" disabled={!!bookingAll} onClick={async () => {
            let cur = d
            const todo = cur.tickets.map((t, i) => [t, i] as const).filter(([t]) => !(t.booking && t.booking.shareCode))
            for (let k = 0; k < todo.length; k++) {
              setBookingAll(`Booking ${k + 1}/${todo.length}…`)
              cur = replace(todo[k][1], await bookTicket(todo[k][0], d.region || 'ng'), cur)
              update(cur)
            }
            setBookingAll(null)
          }}>{bookingAll ? <><Spinner />{bookingAll}</> : `Book all (${ts.length - booked})`}</button>
        )}
        <AsyncButton busyLabel="Drawing…" onClick={async () => saveImage(await allTicketsCanvas(ts), `tickets-${new Date().toISOString().slice(0, 10)}.png`)}>
          Download all as one image</AsyncButton>
        <button onClick={() => window.print()}>Print / PDF</button>
      </div>
      <div className="tickets">{ts.map((t, i) => (
        <TicketCard key={t.number} i={i} t={t} autoBooked={autoBooked}
          onBook={async (stake) => update(replace(i, await bookTicket(t, d.region || 'ng', stake), d))} />
      ))}</div>
    </>
  )
}
