import { useEffect, useState } from 'react'
import { LongShot } from '../components/LongShot'
import {
  AsyncButton, Check, CopyButton, Empty, Field, Presets, LeagueChips, Msg, Progress, RegionSelect, Select, SportSelect, Spinner,
  Stat, StrategySelect, TierSelect, PercentField } from '../components/ui'
import { api, errorText } from '../lib/api'
import { useStoredForm } from '../lib/forms'
import { pct, sgn, tone, when } from '../lib/format'
import { qrMatrix, qrPath, type QrMatrix } from '../lib/qr'
import { allTicketsCanvas, saveImage, ticketCanvas, ticketFile, toBlob } from '../lib/ticketImage'
import type { Booking, Ticket, TicketsResult } from '../lib/types'
import { useJob } from '../lib/useJob'
import { useReveal } from '../lib/reveal'
import { celebrate } from '../components/fx'
import { PostToX } from '../components/PostToX'
import { DAY_OPTIONS } from './Build'

const DEFAULTS = {
  count: '3', parlay: '3', legs: '', tolerance: '0.10', min_odds: '', max_odds: '', max_uses: '1', book: true,
  day: 'any', hours: '48', time: '', region: 'ng', sport: 'football', tier: '', league: '',
  strategy: '', markets: '', min_edge: '', min_prob: '', exclude: '', max_matches: '120',
  prefer_early: false, allow_unrated: false,
}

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

async function bookTicket(t: Ticket, region: string): Promise<Ticket> {
  try {
    const booking = await api<Booking>('/api/book', {
      region, selections: t.selections, kind: 'ticket', totalOdds: t.totalOdds, modelWinProb: t.modelWinProb, bookWinProb: t.bookWinProb,
    })
    celebrate()
    return { ...t, booking, bookingError: undefined }
  } catch (e) {
    return { ...t, bookingError: errorText(e) }
  }
}

const canShare = typeof navigator !== 'undefined' && !!navigator.canShare

function TicketCard({ t, autoBooked, onBook, i }: { t: Ticket; autoBooked: boolean; onBook: () => Promise<void>; i: number }) {
  const b = t.booking
  return (
    <div className={`panel ticket rise${t.offTarget ? ' off' : ''}`} style={{ '--i': i } as React.CSSProperties}>
      <div className="t-head">
        <div className="grow"><h3>Ticket {t.number}</h3>
          <div className="sub" style={{ color: 'inherit', opacity: 0.85 }}>{t.legs} picks{t.offTarget ? ' · off target' : ''}</div></div>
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
      <div className="t-actions no-print">
        {b && b.shareCode ? <CopyButton text={b.shareCode} label="Copy code" />
          : <AsyncButton className="primary" busyLabel="Booking…" onClick={onBook}>Book</AsyncButton>}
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

function TicketsView({ d, autoBooked, update }: { d: TicketsResult; autoBooked: boolean; update: (d: TicketsResult) => void }) {
  const [bookingAll, setBookingAll] = useState<string | null>(null)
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
        {booked < ts.length && (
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
        <TicketCard key={t.number} i={i} t={t} autoBooked={autoBooked} onBook={async () => update(replace(i, await bookTicket(t, d.region || 'ng'), d))} />
      ))}</div>
    </>
  )
}

export default function Tickets() {
  const form = useStoredForm('f-tickets', DEFAULTS)
  const job = useJob<TicketsResult>()
  const reveal = useReveal<HTMLDivElement>(job.state.status)
  const [autoBooked, setAutoBooked] = useState(false)
  const book = !!form.values.book
  return (
    <section className="split">
      <form className="panel" autoComplete="off" onSubmit={(e) => {
        e.preventDefault()
        form.save()
        setAutoBooked(book)
        job.run('/api/jobs/tickets', form.params(), book ? 'Generating and booking tickets' : 'Generating tickets')
      }}>
        <fieldset>
          <legend>Tickets</legend>
          <div className="grid2">
            <Field form={form} name="count" label="How many tickets" type="number" min="1" max="20" step="1" />
            <Field form={form} name="parlay" label="Odds per ticket" type="number" step="0.01" min="1.01" />
            <Field form={form} name="legs" label="Legs per ticket" placeholder="auto, e.g. 2-4" />
            <PercentField form={form} name="tolerance" label="Tolerance ±" placeholder="10" />
            <Field form={form} name="min_odds" label="Min pick odds" type="number" step="0.01" min="1.01" placeholder="1.20" />
            <Field form={form} name="max_odds" label="Max pick odds" type="number" step="0.01" min="1.01" placeholder="2.00" />
          </div>
          <div className="preset-row"><span className="sub">Odds each</span><Presets form={form} name="parlay" values={['2', '3', '5', '10']} suffix="x" /></div>
          <Field form={form} name="max_uses" label="Tickets a match can appear on" type="number" min="1" max="20" step="1" style={{ marginTop: 10 }} />
          <p className="hint">1 = every ticket uses different matches, so one bad result only sinks one ticket.</p>
          <Check form={form} name="book" label="Get a booking code for every ticket straight away" />
        </fieldset>
        <fieldset>
          <legend>When &amp; where</legend>
          <div className="grid2">
            <Select form={form} name="day" label="Day" options={DAY_OPTIONS} />
            <Field form={form} name="hours" label="Hours ahead" type="number" min="0" step="1" />
            <Field form={form} name="time" label="Kick-off time" placeholder="e.g. 12:00-23:59" />
            <RegionSelect form={form} />
            <SportSelect form={form} />
            <TierSelect form={form} />
          </div>
          <Field form={form} name="league" label="League filter" placeholder="all (football: top tier)" style={{ marginTop: 10 }} />
          <LeagueChips form={form} />
        </fieldset>
        <details>
          <summary>Model &amp; filters</summary>
          <div className="grid2">
            <StrategySelect form={form} />
            <Field form={form} name="markets" label="Markets" placeholder="default, e.g. 1x2,dc,ou" />
            <PercentField form={form} name="min_edge" label="Min edge" placeholder="2" />
            <PercentField form={form} name="min_prob" label="Min win prob" placeholder="55" />
            <Field form={form} name="exclude" label="Exclude" placeholder="default" />
            <Field form={form} name="max_matches" label="Max fixtures rated" type="number" min="0" />
          </div>
          <Check form={form} name="prefer_early" label="Prefer the earliest kick-offs" />
          <Check form={form} name="allow_unrated" label="Keep picks the model couldn't rate" />
        </details>
        <div className="actions">
          <button className="primary" type="submit" disabled={job.running}>
            {job.running ? <><Spinner />Generating…</> : book ? 'Generate & book tickets' : 'Generate tickets'}
          </button>
          <button type="button" onClick={form.reset}>Reset</button>
        </div>
        <p className="hint">One scan, several tickets. Each can be booked, downloaded as an image, shared, or printed (print → Save as PDF).</p>
      </form>
      <div className="results" ref={reveal}>
        {job.state.status === 'idle' ? (
          <Empty title="Generate several tickets at once">
            Set how many tickets and the odds for each, then press <b>Generate tickets</b>. Every ticket gets its own booking code.
          </Empty>
        ) : job.state.status === 'running' ? <Progress p={job.state.progress} />
          : job.state.status === 'error' ? <Msg tone="err">{job.state.error}</Msg>
          : <TicketsView d={job.state.data} autoBooked={autoBooked} update={job.set} />}
      </div>
    </section>
  )
}
