// Check a code (docs/design/CheckCode): paste any SportyBet booking code, rate every leg against the
// model, highlight the weakest leg, swap in safer or better-value picks, and re-book or track.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'motion/react'
import {
  EmptyState, Icon, ICONS, ModelBook, StatCard, kickoff, pct0, signedPct, splitFixture,
} from '../components/bk'
import { SlipCard, type Booked } from '../components/BookingSlip'
import { StakeField } from '../components/StakeField'
import { EASE_OUT, NumberRoll, SPRING_SNAPPY, TeamShield, useBookerReducedMotion } from '../components/motion'
import { ResearchToggle } from '../components/Research'
import { useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { useStoredForm } from '../lib/forms'
import { fmtOdds, fmtTotal } from '../lib/format'
import { useOptions } from '../lib/options'
import { pickWin } from '../lib/slip'
import { useToast } from '../lib/toast'
import type { Booking, Pick } from '../lib/types'
import { useElapsed, useJob } from '../lib/useJob'

const DEFAULTS = { code: '', region: 'ng' }

const RESULT_WORDS: Record<string, string> = {
  won: 'Won', lost: 'Lost', void: 'Void', 'half-won': 'Half won', 'half-lost': 'Half lost',
}

const VERDICT: Record<string, [string, string]> = {
  value: ['Good value', 'b-pos'],
  fair: ['Fair', 'b-neu'],
  weak: ['Weak', 'b-neg'],
  suspect: ['Too good to trust', 'b-wrn'],
  unrated: ['Not rated', 'b-neu'],
  started: ['Started', 'b-inf'],
}

interface Leg {
  pick: Pick
  verdict: string
  warning: string | null
  started: boolean
  matchStatus?: string
  score?: string
  /** won / lost / void for a played leg, from the same settlement rule Live and Your tickets use. */
  result?: string | null
  alternatives: Pick[]
}

interface CheckResult {
  code: string
  region: string
  totalOdds: number
  modelWinProb: number | null
  bookWinProb: number | null
  settledLegs?: number
  asBooked?: boolean
  legs: Leg[]
  weakest: number | null
  counts: Record<string, number>
  notes: string[]
}

function CheckView({ d }: { d: CheckResult }) {
  const reduced = useBookerReducedMotion()
  const toast = useToast()
  const [chosen, setChosen] = useState<number[]>(() => d.legs.map(() => -1))
  const [status, setStatus] = useState<{ tone: 'pos' | 'neg'; text: React.ReactNode } | null>(null)
  const [tracked, setTracked] = useState(false)
  const [bookingBusy, setBookingBusy] = useState(false)
  const [trackBusy, setTrackBusy] = useState(false)
  const [booked, setBooked] = useState<Booked | null>(null)
  const [stake, setStake] = useState('')
  const { refresh } = useAccount()

  const picks = d.legs.map((l, i) => (chosen[i] >= 0 ? l.alternatives[chosen[i]] : l.pick))
  const prod = (f: (p: Pick) => number) => picks.reduce((a, p) => a * f(p), 1)
  const swapped = chosen.some((c) => c >= 0)
  const started = d.legs.some((l) => l.started)
  const settled = d.legs.filter((l) => l.started).length
  const total = prod((p) => p.odds)
  // A played game has no model view: the chance covers what's left to play, or nothing.
  const live = d.legs.map((l, i) => (chosen[i] >= 0 ? l.alternatives[chosen[i]] : l.pick)).filter((_, i) => !d.legs[i].started)
  const win = live.length ? live.reduce((a, p) => a * pickWin(p), 1) : null
  const book = live.length && live.every((p) => p.bookProb != null) ? live.reduce((a, p) => a * (p.bookProb as number), 1) : null
  const er = win == null ? null : win * total - 1
  const c = d.counts

  async function trackOriginal() {
    setTrackBusy(true); setStatus(null)
    try {
      await api('/api/history', {
        region: d.region, selections: d.legs.map((l) => l.pick), totalOdds: d.totalOdds,
        modelWinProb: d.modelWinProb, bookWinProb: d.bookWinProb, shareCode: d.code,
      })
      setTracked(true)
      setStatus({ tone: 'pos', text: <>Saved to Your tickets. Follow it on the <Link to="/live">Live</Link> tab.</> })
      toast('Saved to Your tickets', 'ok')
    } catch (e) { setStatus({ tone: 'neg', text: errorText(e) }) } finally { setTrackBusy(false) }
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
    } catch (e) { setStatus({ tone: 'neg', text: errorText(e) }) } finally { setBookingBusy(false) }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <section className="grid-stats stagger">
        <StatCard
          k={swapped ? 'Total odds (with swaps)' : 'Total odds'}
          icon={ICONS.ticket}
          v={<NumberRoll value={total} format={fmtTotal} ms={360} />}
          s={swapped ? `was ${fmtTotal(d.totalOdds)}` : `${d.legs.length} legs · code ${d.code}`}
        />
        <StatCard
          k={settled ? 'Win chance (games left)' : 'Win chance (model)'}
          icon={ICONS.target}
          v={win == null ? '–' : <NumberRoll value={win} format={pct0} ms={400} />}
          s={win == null ? 'Every game has been played'
            : settled ? `${settled} leg${settled === 1 ? '' : 's'} already settled, not counted here`
            : swapped ? `was ${pct0(d.modelWinProb)}` : `Bookmaker implies ${pct0(d.bookWinProb)}`}
        />
        <StatCard
          k="Expected return"
          icon={ICONS.trendUp}
          tone={er == null ? undefined : er >= 0 ? 'pos' : 'neg'}
          v={er == null ? '–' : <NumberRoll value={er} format={(n) => signedPct(n)} ms={400} />}
          s={er == null ? 'Nothing left to play for' : 'Per unit staked on model numbers'}
        />
        <StatCard
          k="Leg verdicts"
          icon={ICONS.check}
          v={<>{c.value ?? 0} <small>value</small> · {c.weak ?? 0} <small>weak</small></>}
          s={`${c.fair ?? 0} fair${c.suspect ? ` · ${c.suspect} too good to trust` : ''}${c.unrated ? ` · ${c.unrated} unrated` : ''}${c.started ? ` · ${c.started} started` : ''}`}
        />
      </section>

      {d.notes.map((n, i) => <div key={i} className="note-box">{n}</div>)}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {d.legs.map((l, i) => {
          const p = l.pick
          const ch = chosen[i]
          const active = ch >= 0 ? l.alternatives[ch] : p
          const [home, away] = splitFixture(p.fixture)
          const ko = kickoff(p.startTime)
          const [vLabel, vCls] = VERDICT[l.verdict] ?? [l.verdict, 'b-neu']
          return (
            <motion.article
              key={`${p.eventId}-${i}`}
              className={`card leg-card${d.weakest === i ? ' weakest' : ''}`}
              initial={reduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: i * 0.04, ease: EASE_OUT }}
            >
              <div className="leg-card-top">
                <div className="leg-card-match">
                  <TeamShield name={home} size={40} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Link className="fx-name" to={`/match/${encodeURIComponent(p.eventId)}`} style={{ fontSize: 15 }}>
                        {home} v {away}
                      </Link>
                      <span className={`badge ${vCls}`}>{vLabel}</span>
                      {d.weakest === i && <span className="badge b-wrn">Weakest leg</span>}
                    </div>
                    <div style={{ marginTop: 4, fontSize: 13.5 }}>
                      <span style={ch >= 0 ? { textDecoration: 'line-through', opacity: 0.55 } : { fontWeight: 600 }}>
                        {p.pick} <span className="t3" style={{ fontWeight: 400 }}>· {p.market}</span>
                      </span>
                      {ch >= 0 && (
                        <span className="pos" style={{ marginLeft: 8, fontWeight: 600 }}>
                          → {active.pick} ({fmtOdds(active.odds)})
                        </span>
                      )}
                    </div>
                    <div className="t3" style={{ fontSize: 12, marginTop: 3 }}>
                      {p.league} · {ko.day} {ko.time}
                      {l.started && l.score && <> · <b style={{ color: 'var(--tx)' }}>{l.score}</b> {l.matchStatus}</>}
                      {l.result && <> · <b className={l.result === 'won' ? 'pos' : l.result === 'lost' ? 'neg' : ''}>{RESULT_WORDS[l.result] ?? l.result}</b></>}
                    </div>
                  </div>
                </div>

                <div className="leg-card-nums">
                  {!l.started && <div style={{ width: 210 }}><ModelBook model={active.modelProb} book={active.bookProb} blended={active.winProb ?? null} /></div>}
                  <div style={{ textAlign: 'right' }}>
                    <div className="mono" style={{ fontSize: 16, fontWeight: 700 }}>@ {fmtOdds(active.odds)}</div>
                    {l.started ? (
                      <div className="t3" style={{ fontSize: 12 }}>{d.asBooked ? 'price you took' : 'price now'}</div>
                    ) : (
                      <div className={`tnum ${(active.edge ?? 0) >= 0 ? 'pos' : 'neg'}`} style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {signedPct(active.edge)} edge
                      </div>
                    )}
                  </div>
                  {!l.started && <ResearchToggle p={active} />}
                </div>
              </div>

              {l.warning && <div className="note-box wrn" style={{ margin: 0 }}>{l.warning}</div>}

              {!!l.alternatives.length && (
                <div className="swap-list">
                  <span className="eyebrow">Suggested swaps for this match</span>
                  {l.alternatives.map((a, j) => (
                    <div key={j} className={`swap-card${ch === j ? ' on' : ''}`}>
                      <div className="grow">
                        <b>{a.pick}</b> <span className="t3">· {a.market}</span>
                        {a.why && <div className="t2" style={{ fontSize: 12, marginTop: 2 }}>{a.why}</div>}
                      </div>
                      <span className="mono" style={{ fontWeight: 700 }}>@ {fmtOdds(a.odds)}</span>
                      <span className={`badge ${(a.edge ?? 0) >= 0 ? 'b-pos' : 'b-neu'} tnum`}>{signedPct(a.edge)}</span>
                      <button
                        type="button"
                        className={`btn sm ${ch === j ? 'inv' : ''}`}
                        disabled={!!booked}
                        onClick={() => setChosen((cs) => cs.map((x, k) => (k === i ? (x === j ? -1 : j) : x)))}
                      >
                        {ch === j ? 'Undo swap' : 'Use swap'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </motion.article>
          )
        })}
      </div>

      {booked ? (
        <div style={{ maxWidth: 460 }}>
          <SlipCard s={booked} />
        </div>
      ) : (
        <motion.div
          className="card"
          style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING_SNAPPY}
        >
          <div style={{ flex: 1, minWidth: 220, fontSize: 13.5 }}>
            {status ? <span className={status.tone}>{status.text}</span>
              : started ? <span className="t2">{settled} game{settled === 1 ? ' has' : 's have'} been played, so this ticket can’t be re-booked. Those legs keep the price they were taken at.</span>
              : swapped ? <span className="t2">Create a new SportyBet code with your swaps. The original code stays untouched.</span>
              : <span className="t2">Track the original code in Your tickets, or swap picks above and book an improved code.</span>}
          </div>
          {!tracked && (
            <button type="button" className="btn" disabled={trackBusy} onClick={trackOriginal}>
              {trackBusy ? 'Saving…' : 'Track original'}
            </button>
          )}
          {!started && <StakeField value={stake} onChange={setStake} />}
          {!started && (
            <button type="button" className="btn pri" disabled={bookingBusy} onClick={rebook}>
              {bookingBusy ? 'Booking…' : swapped ? 'Book improved ticket' : 'Re-book as is'}
            </button>
          )}
        </motion.div>
      )}
    </div>
  )
}

export default function Check() {
  const form = useStoredForm('f-check', DEFAULTS)
  const { options } = useOptions()
  const job = useJob<CheckResult>()
  const elapsed = useElapsed(job.running)
  const [runId, setRunId] = useState(0)
  const regions = options?.regions ?? ['ng', 'gh', 'ke', 'tz', 'ug', 'zm']

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <form
        className="card check-hero spotlight-card"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          form.save()
          const p = form.params()
          setRunId((n) => n + 1)
          job.run('/api/jobs/check', { code: p.code, region: p.region || 'ng' }, `Checking ${String(p.code).toUpperCase()}`)
        }}
      >
        <label className="fld">
          <span className="lab">SportyBet booking code</span>
          <input
            className="inp code-inp"
            placeholder="e.g. NPTWUK"
            required
            value={String(form.values.code ?? '')}
            onChange={(e) => form.set('code', e.target.value.toUpperCase())}
          />
        </label>
        <label className="fld" style={{ flex: 'none', width: 120 }}>
          <span className="lab">Region</span>
          <select className="inp" style={{ height: 46 }} value={String(form.values.region ?? 'ng')} onChange={(e) => form.set('region', e.target.value)}>
            {regions.map((r) => <option key={r} value={r}>{r.toUpperCase()}</option>)}
          </select>
        </label>
        <button className="btn pri lg" type="submit" disabled={job.running}>
          <Icon d={ICONS.check} size={18} />
          {job.running ? 'Checking ticket…' : 'Check code'}
        </button>
      </form>

      {job.state.status === 'idle' ? (
        <section className="card">
          <EmptyState scene="ticket" title="Inspect any SportyBet booking code">
            <p>Paste a code—yours, a friend’s, or one shared online. booker prices every leg with the model, flags weak picks, and suggests stronger alternatives from the same matches.</p>
          </EmptyState>
        </section>
      ) : job.state.status === 'running' ? (
        <section className="card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
              <span className="ok-dot scan-pulse" />
              <b>{typeof job.state.progress === 'string' ? job.state.progress : job.state.progress.title}</b>
            </span>
            <span className="mono t3" style={{ fontSize: 12 }}>{elapsed}s</span>
          </div>
          <p className="t2" style={{ fontSize: 13 }}>
            {typeof job.state.progress === 'string'
              ? 'Fetching fixtures and pricing markets…'
              : job.state.progress.log[job.state.progress.log.length - 1] || 'Fetching fixtures and pricing markets…'}
          </p>
          <div className="sk" style={{ height: 74 }} />
          <div className="sk" style={{ height: 74 }} />
        </section>
      ) : job.state.status === 'error' ? (
        <div className="note-box neg">{job.state.error}</div>
      ) : (
        <CheckView key={runId} d={job.state.data} />
      )}
    </div>
  )
}
