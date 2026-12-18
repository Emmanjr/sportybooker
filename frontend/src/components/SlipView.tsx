// Results of a slip build (Build tab) or a rollover leg (Rollover tab): stats, picks table, ladder, book bar.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorText } from '../lib/api'
import { money, pct, sgn, tone, when } from '../lib/format'
import { bookBody, recalc } from '../lib/slip'
import type { Booking, Slip } from '../lib/types'
import { BookingCode } from './BookingCode'
import { useToast } from '../lib/toast'
import { AsyncButton, Empty, FormLetters, Msg, ProbBar, Stat } from './ui'

function Ladder({ slip }: { slip: Slip }) {
  if (!slip.ladder)
    return slip.kind === 'rollover' ? <Msg tone="note">Add a starting stake to see the day-by-day ladder.</Msg> : null
  return (
    <div className="panel tablewrap"><table>
      <thead><tr><th>Day</th><th className="num">Bankroll if it lands</th><th>Chance you're still alive</th></tr></thead>
      <tbody>{slip.ladder.map((r) => (
        <tr key={r.day}><td>{r.day}</td><td className="num"><b>{money(r.bankroll)}</b></td>
          <td><span className="meter" style={{ width: 140 }}><i style={{ width: `${(r.survive * 100).toFixed(1)}%` }} /></span> {pct(r.survive)}</td></tr>
      ))}</tbody>
    </table></div>
  )
}

function BookBar({ slip, kind }: { slip: Slip; kind: 'slip' | 'rollover' }) {
  const [stake, setStake] = useState(slip.stake != null ? String(slip.stake) : '')
  const [status, setStatus] = useState<{ tone: 'pos' | 'neg'; text: string } | null>(null)
  const [tracked, setTracked] = useState(false)
  const [booking, setBooking] = useState<Booking | null>(null)
  const stakeVal = Number(stake) || undefined
  const toast = useToast()
  if (booking) return <BookingCode b={booking} />
  return (
    <div className="panel bookbar">
      <div className="grow">
        {status ? <span className={status.tone}>{status.text}</span>
          : slip.offTarget ? 'Total odds missed the target. You can still book it.'
          : 'Booking creates a share code and saves the slip to History. It does not place a bet.'}
        {tracked && <> <Link to="/history">Open History →</Link></>}
      </div>
      <input type="number" min="1" step="1" placeholder="Stake (optional)" value={stake} onChange={(e) => setStake(e.target.value)} />
      {!tracked && (
        <AsyncButton busyLabel="Saving…" title="Save to History without creating a booking code" onClick={async () => {
          try {
            await api('/api/history', bookBody(slip, { stake: stakeVal }))
            setTracked(true)
            setStatus({ tone: 'pos', text: 'Saved to History.' })
            toast('Slip saved to History')
          } catch (e) { setStatus({ tone: 'neg', text: errorText(e) }) }
        }}>Track only</AsyncButton>
      )}
      <AsyncButton className="primary" busyLabel="Booking…" onClick={async () => {
        try {
          const b = await api<Booking>('/api/book', bookBody(slip, { kind, stake: stakeVal }))
          setBooking(b)
          toast(<>Booked: code <b>{b.shareCode}</b></>)
        }
        catch (e) { setStatus({ tone: 'neg', text: errorText(e) }) }
      }}>Book on SportyBet</AsyncButton>
    </div>
  )
}

export function SlipView({ slip, onChange, kind }: { slip: Slip; onChange: (s: Slip) => void; kind: 'slip' | 'rollover' }) {
  const picks = slip.selections
  const [undo, setUndo] = useState<{ slip: Slip; label: string } | null>(null)
  const remove = (i: number) => {
    setUndo({ slip, label: `${picks[i].fixture}: ${picks[i].pick}` })
    onChange(recalc(slip, picks.filter((_, j) => j !== i)))
  }
  const undoBar = undo && (
    <div className="msg note undo">
      <span>Removed {undo.label}</span>
      <button type="button" className="link-btn" onClick={() => { onChange(undo.slip); setUndo(null) }}>Undo</button>
    </div>
  )
  const msgs = (
    <>
      {(slip.warnings ?? []).map((w, i) => <Msg key={`w${i}`} tone="warn">{w}</Msg>)}
      {(slip.notes ?? []).map((n, i) => <Msg key={`n${i}`} tone="note">{n}</Msg>)}
    </>
  )
  if (!picks.length)
    return (
      <>
        {undoBar}
        <Empty title="No selections matched">
          {slip.eventsScanned != null ? `${slip.eventsScanned} events scanned, ` : ''}{slip.poolSize} matches survived the filters.
          Widen the odds range or time window, or lower the min edge.
        </Empty>
        {msgs}
        <div className="scan">{slip.scan}</div>
      </>
    )
  const er = slip.expectedReturn
  return (
    <>
      <div className="stats">
        <Stat k="Total odds" v={slip.totalOdds?.toFixed(2)} s={`${slip.targetOdds ? 'target ' + slip.targetOdds : 'no target'} · ${slip.legs} legs`} />
        <Stat k="Win chance (model)" v={pct(slip.modelWinProb)} s={`bookmaker says ${pct(slip.bookWinProb)}`} />
        <Stat k="Expected return" v={sgn(er)} vClass={tone(er)} s="per unit staked" />
        <Stat k="Avg edge" v={sgn(slip.avgEdge)} s={`${slip.poolSize} matches in pool`} />
      </div>
      {msgs}
      {undoBar}
      <div className="panel tablewrap"><table>
        <thead><tr><th>#</th><th className="ko">Kick-off</th><th>Fixture</th><th>Pick</th><th className="num">Odds</th>
          {slip.useEdge
            ? <><th className="wide">Form H / A</th><th className="num">Book</th><th className="num">Model</th><th className="xwide" title="Bar: bookmaker's chance. Marker: the model's chance.">Model vs book</th><th className="num">Edge</th></>
            : <th className="num">Book</th>}
          <th /></tr></thead>
        <tbody>{picks.map((p, i) => (
          <tr key={`${p.eventId}-${p.outcomeId}-${p.specifier}`}>
            <td>{i + 1}</td>
            <td className="ko">{when(p.startTime)}</td>
            <td className="wrap"><div className="fx">{p.fixture}</div><div className="sub">{p.league}</div><div className="sub m-only">{when(p.startTime)}</div></td>
            <td className="wrap"><div>{p.pick}</div><div className="sub">{p.market}</div></td>
            <td className="num"><b>{p.odds.toFixed(2)}</b></td>
            {slip.useEdge ? (
              <>
                <td className="form wide"><FormLetters form={p.formHome} /> / <FormLetters form={p.formAway} /></td>
                <td className="num">{pct(p.bookProb)}</td><td className="num">{pct(p.modelProb)}</td>
                <td className="xwide"><ProbBar book={p.bookProb} model={p.modelProb} /></td>
                <td className={`num ${tone(p.edge)}`}><b>{sgn(p.edge)}</b></td>
              </>
            ) : <td className="num">{pct(p.bookProb)}</td>}
            <td><button className="rm" title="Remove this pick" aria-label={`Remove ${p.fixture}`} onClick={() => remove(i)}>✕</button></td>
          </tr>
        ))}</tbody>
      </table></div>
      <Ladder slip={slip} />
      <BookBar key={picks.map((p) => p.eventId).join()} slip={slip} kind={kind} />
      <div className="scan">{slip.scan}</div>
    </>
  )
}
