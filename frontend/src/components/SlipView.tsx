// Results of a slip build (Build tab) or a rollover leg (Rollover tab): stats, picks table, ladder, book bar.
import { LongShot } from './LongShot'
import { Fragment, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { money, pct, sgn, tone, when } from '../lib/format'
import { useNow } from '../lib/clock'
import { bookBody, pickWin, recalc, startedPicks } from '../lib/slip'
import type { Booking, Slip, Ticket } from '../lib/types'
import { BookingCode } from './BookingCode'
import { PlacedPrompt } from './PlacedPrompt'
import { useRisk } from './RiskPicker'
import { ResearchPanel } from './Research'
import { suggestStake } from '../lib/staking'
import { useToast } from '../lib/toast'
import { AsyncButton, Empty, FormLetters, Msg, ProbBar, Stat } from './ui'
import { CountUp, Gauge, Help, celebrate } from './fx'
import { ScanDetails } from './JobLoader'
import { PostToX } from './PostToX'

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
  const started = startedPicks(slip.selections, useNow())
  const toast = useToast()
  // The slip as a ticket, so it can be posted on X with the same text and image as the Tickets tab.
  const asTicket: Ticket = { ...slip, number: 1, label: 'Slip', totalOdds: slip.totalOdds ?? 0, booking }
  if (booking) return (
    <>
      <BookingCode b={booking} />
      {booking.shareCode && !stakeVal && <PlacedPrompt booking={booking} totalOdds={slip.totalOdds ?? null} />}
      <div className="post-row"><PostToX t={asTicket} /></div>
    </>
  )
  return (
    <>
    <StakeAdvisor slip={slip} onUse={(n) => setStake(String(n))} />
    <div className="panel bookbar">
      <div className="grow">
        {status ? <span className={status.tone}>{status.text}</span>
          : started.length ? <span className="wrn">{started.length === 1 ? `${started[0].fixture} has already started` : `${started.length} games have already started`}, so this slip can’t be booked. Build again for the next games.</span>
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
      <AsyncButton className="primary" busyLabel="Booking…" disabled={!!started.length} onClick={async () => {
        try {
          const b = await api<Booking>('/api/book', bookBody(slip, { kind, stake: stakeVal }))
          setBooking(b)
          celebrate()
          toast(<>Booked: code <b>{b.shareCode}</b></>)
        }
        catch (e) { setStatus({ tone: 'neg', text: errorText(e) }) }
      }}>Book on SportyBet</AsyncButton>
      <PostToX t={asTicket} />
    </div>
    </>
  )
}

const BANKROLL_KEY = 'booker.bankroll.v1'

/** Fractional-Kelly stake suggestion for the whole slip (E Correct's risk profiles). */
function StakeAdvisor({ slip, onUse }: { slip: Slip; onUse: (stake: number) => void }) {
  // Sizing follows the one risk appetite (step 1 / Settings), not a second dropdown of its own.
  const { level } = useRisk()
  const { settings } = useAccount()
  const [saved] = useState(() => { try { return JSON.parse(localStorage.getItem(BANKROLL_KEY) ?? '{}') } catch { return {} } })
  const [bankroll, setBankroll] = useState<string>(settings?.bankroll != null ? String(settings.bankroll) : (saved.bankroll ?? ''))
  const remember = (b: string) => { try { localStorage.setItem(BANKROLL_KEY, JSON.stringify({ bankroll: b })) } catch { /* ignore */ } }
  const odds = slip.totalOdds, p = slip.selections.length ? slip.selections.reduce((a, x) => a * pickWin(x), 1) : null
  const prof = { label: level.label, kellyFraction: level.kelly_fraction, maxStakePct: level.max_stake_pct }
  const br = Number(bankroll)
  const advice = br > 0 && odds && p != null ? suggestStake(br, p, odds, prof) : null
  return (
    <div className="panel stakebar">
      <div className="grow">
        <b>Stake size</b>{' '}
        {!advice ? <span className="sub">Enter your bankroll for a suggested stake (fractional Kelly).</span>
          : advice.stake <= 0 ? <span className="sub">No stake: at these odds the slip has no positive expected value on the model's numbers.</span>
          : <span>Suggested <b>{money(advice.stake)}</b> <span className="sub">
              ({prof.label}: {Math.round(prof.kellyFraction * 100)}% Kelly
              {advice.capped ? `, capped at ${prof.maxStakePct * 100}% of bankroll` : ''})</span></span>}
      </div>
      <input type="number" min="1" placeholder="Bankroll" value={bankroll} aria-label="Bankroll"
        onChange={(e) => { setBankroll(e.target.value); remember(e.target.value) }} />
      {advice && advice.stake > 0 && <button type="button" onClick={() => onUse(advice.stake)}>Use</button>}
    </div>
  )
}

export function SlipView({ slip, onChange, kind }: { slip: Slip; onChange: (s: Slip) => void; kind: 'slip' | 'rollover' }) {
  const picks = slip.selections
  const [undo, setUndo] = useState<{ slip: Slip; label: string } | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const rowKey = (p: Slip['selections'][number]) => `${p.eventId}-${p.outcomeId}-${p.specifier}`
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const allOpen = picks.length > 0 && picks.every((p) => open.has(rowKey(p)))
  const cols = slip.useEdge ? 11 : 7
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
        <ScanDetails scan={slip.scan} />
      </>
    )
  const er = slip.expectedReturn
  return (
    <>
      <div className="stats">
        <Stat k="Total odds" v={<CountUp value={slip.totalOdds} format={(n) => n.toFixed(2)} />}
          s={`${slip.targetOdds ? 'target ' + slip.targetOdds : 'no target'} · ${slip.legs} legs`} />
        <div className="panel stat stat-gauge">
          <Gauge value={slip.modelWinProb} compare={slip.bookWinProb} />
          <div>
            <div className="k">Win chance <Help>The model's chance that every pick lands (green ring). The faint ring is what the bookmaker's odds imply.</Help></div>
            <div className="s">bookmaker says {pct(slip.bookWinProb)}</div>
          </div>
        </div>
        <Stat k={<>Expected return <Help>Average profit per unit staked if the model's chances are right. Positive means the odds pay more than the risk.</Help></>}
          v={<CountUp value={er} format={(n) => (n >= 0 ? '+' : '') + (n * 100).toFixed(1) + '%'} />} vClass={tone(er)} s="per unit staked" />
        <Stat k={<>Avg edge <Help>How far the model's chance beats the bookmaker's price, per pick. Edge = chance × odds − 1.</Help></>}
          v={<CountUp value={slip.avgEdge} format={(n) => (n >= 0 ? '+' : '') + (n * 100).toFixed(1) + '%'} />} s={`${slip.poolSize} matches in pool`} />
      </div>
      <LongShot odds={slip.totalOdds} win={slip.modelWinProb} legs={slip.selections.length} />
      {msgs}
      {undoBar}
      <div className="panel toolbar no-print">
        <div className="grow">
          {allOpen
            ? 'Team news for every leg below. booker reads it for context; it never changes the model’s numbers.'
            : 'Check what the news says about these picks before you book them.'}
        </div>
        <button type="button" onClick={() => setOpen(allOpen ? new Set() : new Set(picks.map(rowKey)))}>
          {allOpen ? 'Hide the news' : `Read the news on all ${picks.length} picks`}
        </button>
      </div>
      <div className="panel tablewrap"><table>
        <thead><tr><th>#</th><th className="ko">Kick-off</th><th>Fixture</th><th>Pick</th><th className="num">Odds</th>
          {slip.useEdge
            ? <><th className="wide">Form H / A</th><th className="num">Book <Help>The bookmaker's chance, from its odds with the margin removed.</Help></th><th className="num">Model <Help>The stats model's chance, from recent form and head-to-head.</Help></th><th className="xwide" title="Bar: bookmaker's chance. Marker: the model's chance.">Model vs book</th><th className="num">Edge</th></>
            : <th className="num">Book</th>}
          <th /></tr></thead>
        <tbody>{picks.map((p, i) => (
          <Fragment key={rowKey(p)}>
          <tr className="rise" style={{ '--i': i } as React.CSSProperties}>
            <td>{i + 1}</td>
            <td className="ko">{when(p.startTime)}</td>
            <td className="wrap"><div className="fx">{p.fixture}</div><div className="sub">{p.league}</div><div className="sub m-only">{when(p.startTime)}</div></td>
            <td className="wrap"><div>{p.pick}</div><div className="sub">{p.market}</div>
              {p.rulesNote && <div className="sub wrn" title="booker wouldn't publish this leg on its own feed">Outside booker’s rules: {p.rulesNote}</div>}</td>
            <td className="num"><b>{p.odds.toFixed(2)}</b></td>
            {slip.useEdge ? (
              <>
                <td className="form wide"><FormLetters form={p.formHome} /> / <FormLetters form={p.formAway} /></td>
                <td className="num">{pct(p.bookProb)}</td><td className="num">{pct(p.modelProb)}</td>
                <td className="xwide"><ProbBar book={p.bookProb} model={p.modelProb} /></td>
                <td className={`num ${tone(p.edge)}`}><b>{sgn(p.edge)}</b></td>
              </>
            ) : <td className="num">{pct(p.bookProb)}</td>}
            <td className="row-actions">
              <button className={`rm${open.has(rowKey(p)) ? ' on' : ''}`} title="AI research: team news for this match" aria-label={`Research ${p.fixture}`}
                aria-expanded={open.has(rowKey(p))} onClick={() => toggle(rowKey(p))}>🔎</button>
              <button className="rm" title="Remove this pick" aria-label={`Remove ${p.fixture}`} onClick={() => remove(i)}>✕</button>
            </td>
          </tr>
          {open.has(rowKey(p)) && <tr className="research-row"><td colSpan={cols}><ResearchPanel p={p} /></td></tr>}
          </Fragment>
        ))}</tbody>
      </table></div>
      <Ladder slip={slip} />
      <BookBar key={picks.map((p) => p.eventId).join()} slip={slip} kind={kind} />
      <ScanDetails scan={slip.scan} />
    </>
  )
}
