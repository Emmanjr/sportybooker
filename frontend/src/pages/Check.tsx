import { useState } from 'react'
import { Link } from 'react-router-dom'
import { BookingCode } from '../components/BookingCode'
import { ResearchToggle } from '../components/Research'
import { celebrate } from '../components/fx'
import { AsyncButton, Empty, Field, Msg, Progress, RegionSelect, Spinner, Stat } from '../components/ui'
import { api, errorText } from '../lib/api'
import { useStoredForm } from '../lib/forms'
import { pct, sgn, tone, when } from '../lib/format'
import { pickWin } from '../lib/slip'
import type { Booking, Pick } from '../lib/types'
import { useJob } from '../lib/useJob'
import { useReveal } from '../lib/reveal'

const DEFAULTS = { code: '', region: 'ng' }

const VERDICT: Record<string, string> = {
  value: 'Good value', fair: 'Fair', weak: 'Weak', suspect: 'Too good to trust', unrated: 'Not rated', started: 'Started',
}

interface Leg {
  pick: Pick
  verdict: string
  warning: string | null
  started: boolean
  matchStatus?: string
  score?: string
  alternatives: Pick[]
}

interface CheckResult {
  code: string
  region: string
  totalOdds: number
  modelWinProb: number
  bookWinProb: number
  legs: Leg[]
  weakest: number | null
  counts: Record<string, number>
  notes: string[]
}

function CheckView({ d }: { d: CheckResult }) {
  const [chosen, setChosen] = useState<number[]>(() => d.legs.map(() => -1))
  const [status, setStatus] = useState<{ tone: 'pos' | 'neg'; text: React.ReactNode } | null>(null)
  const [tracked, setTracked] = useState(false)
  const [booking, setBooking] = useState<Booking | null>(null)
  const picks = d.legs.map((l, i) => (chosen[i] >= 0 ? l.alternatives[chosen[i]] : l.pick))
  const prod = (f: (p: Pick) => number) => picks.reduce((a, p) => a * f(p), 1)
  const swapped = chosen.some((c) => c >= 0), started = d.legs.some((l) => l.started)
  const total = prod((p) => p.odds), win = prod(pickWin), er = win * total - 1
  const c = d.counts
  return (
    <>
      <div className="stats">
        <Stat k={swapped ? 'Total odds (with your swaps)' : 'Total odds'} v={total.toFixed(2)}
          s={swapped ? `was ${d.totalOdds.toFixed(2)}` : `${d.legs.length} picks · code ${d.code}`} />
        <Stat k="Win chance (model)" v={pct(win)} s={swapped ? `was ${pct(d.modelWinProb)}` : `bookmaker says ${pct(d.bookWinProb)}`} />
        <Stat k="Expected return" v={sgn(er)} vClass={tone(er)} s="per unit staked" />
        <Stat k="Picks" v={<>{c.value}<span className="sub"> good</span> · {c.weak}<span className="sub"> weak</span></>}
          s={`${c.fair} fair${c.suspect ? ` · ${c.suspect} too good to trust` : ''} · ${c.unrated} not rated${c.started ? ` · ${c.started} started` : ''}`} />
      </div>
      {d.notes.map((n, i) => <Msg key={i} tone="note">{n}</Msg>)}
      {d.legs.map((l, i) => {
        const p = l.pick, ch = chosen[i]
        return (
          <div key={i} className={`panel leg rise${d.weakest === i ? ' weakest' : ''}`} style={{ '--i': i } as React.CSSProperties}>
            <div className="leg-row">
              <div>
                <div className="fx">{p.fixture}</div>
                <div style={ch >= 0 ? { textDecoration: 'line-through', opacity: 0.6 } : undefined}>{p.pick} <span className="sub">· {p.market}</span></div>
                <div className="sub">{p.league} · {when(p.startTime)}{l.started && l.score && <> · <b>{l.score}</b> {l.matchStatus}</>}</div>
              </div>
              <div className="nums">
                <span><b>{p.odds.toFixed(2)}</b></span>
                <span className="sub">model {pct(p.modelProb, 0)}</span>
                <span className={tone(p.edge)}>{sgn(p.edge)}</span>
                <span className={`badge ${l.verdict}`}>{VERDICT[l.verdict] ?? l.verdict}</span>
                {d.weakest === i && <span className="badge weak">Weakest</span>}
                {!l.started && <ResearchToggle p={p} />}
              </div>
            </div>
            {l.warning && <div style={{ padding: '0 16px 12px' }}><Msg tone="warn">{l.warning}</Msg></div>}
            {!!l.alternatives.length && (
              <div className="alts">{l.alternatives.map((a, j) => (
                <div key={j} className={`alt${ch === j ? ' on' : ''}`}>
                  <div className="grow"><b>{a.pick}</b> <span className="sub">· {a.market}</span><div className="sub">{a.why}</div></div>
                  <b>{a.odds.toFixed(2)}</b><span className={tone(a.edge)}>{sgn(a.edge)}</span>
                  <button disabled={!!booking} onClick={() => setChosen((cs) => cs.map((x, k) => (k === i ? (x === j ? -1 : j) : x)))}>
                    {ch === j ? 'Undo' : 'Use this'}</button>
                </div>
              ))}</div>
            )}
          </div>
        )
      })}
      {booking ? <BookingCode b={booking} label="New booking code" /> : (
        <div className="panel bookbar">
          <div className="grow">
            {status ? <span className={status.tone}>{status.text}</span>
              : started ? "Some games already started, so this ticket can't be re-booked. You can still track it."
              : swapped ? 'Book a new code with your swaps. The original code stays as it was.'
              : 'Track the original code in History, or swap picks above and book a new code.'}
          </div>
          {!tracked && (
            <AsyncButton busyLabel="Saving…" onClick={async () => {
              try {
                await api('/api/history', { region: d.region, selections: d.legs.map((l) => l.pick), totalOdds: d.totalOdds,
                  modelWinProb: d.modelWinProb, bookWinProb: d.bookWinProb, shareCode: d.code })
                setTracked(true)
                setStatus({ tone: 'pos', text: <>Saved to History. Follow it on the <Link to="/live">Live</Link> tab.</> })
              } catch (e) { setStatus({ tone: 'neg', text: errorText(e) }) }
            }}>Track original</AsyncButton>
          )}
          {!started && (
            <AsyncButton className="primary" busyLabel="Booking…" onClick={async () => {
              try {
                setBooking(await api<Booking>('/api/book', {
                  region: d.region, selections: picks, totalOdds: total, modelWinProb: win,
                  bookWinProb: picks.every((p) => p.bookProb != null) ? prod((p) => p.bookProb as number) : null, kind: 'ticket',
                }))
                celebrate()
              } catch (e) { setStatus({ tone: 'neg', text: errorText(e) }) }
            }}>{swapped ? 'Book new ticket' : 'Re-book as is'}</AsyncButton>
          )}
        </div>
      )}
    </>
  )
}

export default function Check() {
  const form = useStoredForm('f-check', DEFAULTS)
  const job = useJob<CheckResult>()
  const reveal = useReveal<HTMLDivElement>(job.state.status)
  const [runId, setRunId] = useState(0)
  return (
    <section className="full">
      <form className="panel bar" autoComplete="off" onSubmit={(e) => {
        e.preventDefault()
        form.save()
        const p = form.params()
        setRunId((n) => n + 1)
        job.run('/api/jobs/check', { code: p.code, region: p.region || 'ng' }, `Checking ${String(p.code).toUpperCase()}`)
      }}>
        <Field form={form} name="code" label="Booking code" placeholder="e.g. NPTWUK" required inputStyle={{ textTransform: 'uppercase' }} />
        <RegionSelect form={form} style={{ maxWidth: 140 }} />
        <button className="primary" type="submit" disabled={job.running}>{job.running ? <><Spinner />Checking…</> : 'Check ticket'}</button>
      </form>
      <div className="results" ref={reveal}>
        {job.state.status === 'idle' ? (
          <Empty title="Check any ticket">
            Paste a SportyBet booking code (yours, a friend's or a tipster's). Every pick is rated with the stats model,
            weak picks are flagged, and you get better picks from the same matches that you can swap in and re-book.
          </Empty>
        ) : job.state.status === 'running' ? <Progress p={job.state.progress} />
          : job.state.status === 'error' ? <Msg tone="err">{job.state.error}</Msg>
          : <CheckView key={runId} d={job.state.data} />}
      </div>
    </section>
  )
}
