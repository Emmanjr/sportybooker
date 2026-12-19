// Rollover challenge (docs/design/Rollover): a small daily accumulator built from the highest-probability
// value legs, with an honest day-by-day survival ladder and direct booking.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'motion/react'
import {
  EmptyState, FormSquares, Icon, ICONS, ModelBook, Seg, StatCard, kickoff, pct0, signedPct, splitFixture,
} from '../components/bk'
import { SlipCard, type Booked } from '../components/BookingSlip'
import { StakeField } from '../components/StakeField'
import { EASE_OUT, NumberRoll, TeamShield, useBookerReducedMotion } from '../components/motion'
import { PostToX } from '../components/PostToX'
import { ResearchToggle } from '../components/Research'
import { naira, useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { useStoredForm } from '../lib/forms'
import { fmtOdds, fmtTotal } from '../lib/format'
import { POPULAR_LEAGUES, useOptions } from '../lib/options'
import { bookBody, recalc } from '../lib/slip'
import { useToast } from '../lib/toast'
import type { Booking, Slip, Ticket } from '../lib/types'
import { useElapsed, useJob } from '../lib/useJob'

const DEFAULTS = {
  odds: '3', legs: '1-3', stake: '', days: '7', day: 'today', time: '', region: 'ng', sport: 'football', league: '',
  min_edge: '0.02', min_prob: '0.55', min_book_prob: '0.50', tolerance: '0.07', min_odds: '1.25', max_odds: '2.10',
  tier: '', markets: '', prefer_early: false, no_calibration: false,
}

// A rollover's last rung is usually well under 1%: never round that to "0%", and say it as odds people
// can picture instead of leading with the jackpot.
function survivalPct(p: number): string {
  if (p <= 0) return '0%'
  if (p < 0.001) return '<0.1%'
  return `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}%`
}
function oneIn(p: number): string {
  if (p <= 0) return 'Every rung has to land'
  const n = Math.round(1 / p)
  return n <= 1 ? 'Every rung has to land' : `About 1 run in ${n.toLocaleString()} gets this far`
}

function RolloverResult({ slip, onChange, days }: { slip: Slip; onChange: (s: Slip) => void; days: number }) {
  // Always draw the ladder from the current legs (it must follow a removed leg), with or without a stake:
  // the survival chances are the point, the naira figures only appear when a starting stake is set.
  const ladder = useMemo(() => {
    const n = slip.ladder?.length || days
    const odds = slip.totalOdds ?? 0, p = slip.modelWinProb ?? 0
    if (!(odds > 1) || !(p > 0) || !(n > 0)) return []
    return Array.from({ length: Math.min(n, 60) }, (_, i) => ({
      day: i + 1, mult: odds ** (i + 1), bankroll: slip.stake ? slip.stake * odds ** (i + 1) : null, survive: p ** (i + 1),
    }))
  }, [slip.ladder, slip.totalOdds, slip.modelWinProb, slip.stake, days])
  const reduced = useBookerReducedMotion()
  const toast = useToast()
  const { refresh } = useAccount()
  const [stake, setStake] = useState(slip.stake != null ? String(slip.stake) : '')
  const [booked, setBooked] = useState<Booked | null>(null)
  const [busy, setBusy] = useState(false)
  const [tracked, setTracked] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const stakeVal = Number(stake) || 0
  const asTicket: Ticket = {
    ...slip, number: 1, label: 'Rollover', totalOdds: slip.totalOdds ?? 0, booking: booked?.booking ?? null,
  }

  async function bookSlip() {
    setBusy(true); setErr(null)
    try {
      const b = await api<Booking>('/api/book', bookBody(slip, { kind: 'rollover', stake: stakeVal || undefined }))
      setBooked({
        booking: b, legs: slip.selections, stake: stakeVal,
        totalOdds: slip.totalOdds ?? 1, win: slip.modelWinProb, book: slip.bookWinProb,
        createdMs: Date.now(), mode: 'acca',
      })
      void refresh()
      toast(`Rollover code ready: ${b.shareCode}`, 'ok')
    } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }

  async function trackOnly() {
    setErr(null)
    try {
      await api('/api/history', bookBody(slip, { stake: stakeVal || undefined }))
      setTracked(true)
      toast('Saved to Your tickets', 'ok')
    } catch (e) { setErr(errorText(e)) }
  }

  if (!slip.selections.length) {
    return (
      <section className="card">
        <EmptyState scene="radar" title="No rollover leg matched your gates">
          <p>None of today’s fixtures cleared every rollover gate at your target odds. Try widening the odds band, switching to Tomorrow, or relaxing min win chance slightly.</p>
        </EmptyState>
      </section>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {(slip.warnings ?? []).map((w, i) => <div key={i} className="note-box wrn">{w}</div>)}
      {(slip.notes ?? []).map((n, i) => <div key={i} className="note-box">{n}</div>)}

      <div className="note-box wrn" role="note">
        <b>Read this first.</b> A rollover only pays if every day lands, and each day you stake everything you won the day before.
        One miss loses the lot. Most rollovers end in the first few days.
      </div>

      <section className="grid-stats four stagger">
        {ladder.length > 0 && (
          <StatCard
            k={`Chance of lasting ${ladder[ladder.length - 1].day} days`}
            icon={ICONS.shield}
            tone="wrn"
            v={survivalPct(ladder[ladder.length - 1].survive)}
            s={oneIn(ladder[ladder.length - 1].survive)}
          />
        )}
        <StatCard
          k="Day 1 win chance"
          icon={ICONS.target}
          v={<NumberRoll value={slip.modelWinProb} format={pct0} ms={420} />}
          s={`Bookmaker implies ${pct0(slip.bookWinProb)}`}
        />
        <StatCard
          k="Daily odds"
          icon={ICONS.rollover}
          v={<NumberRoll value={slip.totalOdds} format={fmtTotal} ms={380} />}
          s={`${slip.legs} leg${slip.legs === 1 ? '' : 's'}${slip.targetOdds ? ` · target ${fmtTotal(slip.targetOdds)}` : ''}`}
        />
        <StatCard
          k="Expected return, day 1"
          icon={ICONS.trendUp}
          v={<NumberRoll value={slip.expectedReturn} format={(n) => signedPct(n)} ms={420} />}
          s="Only if the model is right, averaged over many days"
        />
      </section>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="sec-h">
          <h2>Today’s rollover legs</h2>
          {slip.eventsScanned != null && <span className="t3" style={{ fontSize: 12.5 }}>{slip.eventsScanned} events scanned · {slip.poolSize} passed gates</span>}
        </div>
        {slip.selections.map((p, i) => {
          const [home, away] = splitFixture(p.fixture)
          const ko = kickoff(p.startTime)
          return (
            <article key={`${p.eventId}-${i}`} className="card leg-card">
              <div className="leg-card-top">
                <div className="leg-card-match">
                  <TeamShield name={home} size={38} />
                  <div style={{ minWidth: 0 }}>
                    <Link className="fx-name" to={`/match/${encodeURIComponent(p.eventId)}`} style={{ fontSize: 15 }}>{home} v {away}</Link>
                    <div style={{ fontSize: 13.5, marginTop: 3 }}>
                      <b>{p.pick}</b> <span className="t3">· {p.market}</span>
                    </div>
                    <div className="t3" style={{ fontSize: 12, marginTop: 3, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span>{p.league} · {ko.day} {ko.time}</span>
                      {p.formHome && <FormSquares form={p.formHome} />}
                    </div>
                  </div>
                </div>
                <div className="leg-card-nums">
                  <div style={{ width: 210 }}><ModelBook model={p.modelProb} book={p.bookProb} blended={p.winProb ?? null} /></div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="mono" style={{ fontSize: 16, fontWeight: 700 }}>@ {fmtOdds(p.odds)}</div>
                    <div className={`tnum ${(p.edge ?? 0) >= 0 ? 'pos' : 'neg'}`} style={{ fontSize: 12.5, fontWeight: 600 }}>
                      {signedPct(p.edge)} edge
                    </div>
                  </div>
                  <ResearchToggle p={p} />
                  {slip.selections.length > 1 && (
                    <button
                      type="button"
                      className="btn ghost sm icon"
                      aria-label={`Remove ${p.fixture}`}
                      onClick={() => onChange(recalc(slip, slip.selections.filter((_, k) => k !== i)))}
                    >
                      <Icon d={ICONS.x} size={14} />
                    </button>
                  )}
                </div>
              </div>
            </article>
          )
        })}
      </div>

      {ladder.length > 0 && (
        <section className="card roll-ladder">
          <div className="sec-h">
            <h2>Survival ladder</h2>
            <span className="t3" style={{ fontSize: 12.5 }}>Each rung reinvests the prior return — one miss ends the run</span>
          </div>
          <div className="ladder-list">
            {ladder.map((r, idx) => {
              const barColor = r.survive >= 0.35 ? 'var(--br)' : r.survive >= 0.12 ? 'var(--wrn)' : 'var(--neg)'
              return (
                <div key={r.day} className="ladder-row">
                  <span className="eyebrow">Day {r.day}</span>
                  <b className="tnum">{r.bankroll != null ? naira(r.bankroll) : `${r.mult.toFixed(r.mult < 10 ? 1 : 0)}× stake`}</b>
                  <div className="ladder-bar">
                    <motion.span
                      style={{ width: `${Math.max(2, r.survive * 100)}%`, background: barColor, transformOrigin: 'left' }}
                      initial={reduced ? false : { scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.45, delay: idx * 0.04, ease: EASE_OUT }}
                    />
                  </div>
                  <span className="tnum t2" style={{ textAlign: 'right', fontWeight: 600 }}>{(r.survive * 100).toFixed(r.survive < 0.1 ? 1 : 0)}%</span>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {booked ? (
        <div style={{ maxWidth: 460 }}>
          <SlipCard s={booked} />
        </div>
      ) : (
        <section className="card" style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <StakeField value={stake} onChange={setStake} />
          <button type="button" className="btn pri" disabled={busy} onClick={bookSlip}>
            {busy ? 'Booking…' : 'Get SportyBet code'}
          </button>
          {!tracked && <button type="button" className="btn" onClick={trackOnly}>Track only</button>}
          <PostToX t={asTicket} />
          {err && <div className="note-box neg" style={{ flexBasis: '100%', margin: 0 }}>{err}</div>}
          {tracked && <span className="pos" style={{ fontSize: 13 }}>Saved to <Link to="/record/tickets">Your tickets</Link>.</span>}
        </section>
      )}
    </div>
  )
}

export default function Rollover() {
  const form = useStoredForm('f-rollover', DEFAULTS)
  const { options } = useOptions()
  const job = useJob<Slip>()
  const elapsed = useElapsed(job.running)
  const v = form.values
  const regions = options?.regions ?? ['ng', 'gh', 'ke', 'tz', 'ug', 'zm']
  const currentLeagues = String(v.league ?? '').split(',').map((s) => s.trim()).filter(Boolean)

  function toggleLeague(code: string) {
    const next = currentLeagues.includes(code)
      ? currentLeagues.filter((x) => x !== code)
      : [...currentLeagues, code]
    form.set('league', next.join(','))
  }

  return (
    <div className="acc-cols">
      <form
        className="card acc-panel"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          form.save()
          job.run('/api/jobs/rollover', form.params(), 'Building rollover leg')
        }}
      >
        <div className="fld">
          <span className="lab">Daily target odds</span>
          <div className="chips-row">
            {['1.5', '2', '3'].map((o) => (
              <button key={o} type="button" className={`chip${String(v.odds) === o ? ' on' : ''}`} onClick={() => form.set('odds', o)}>
                {o}×
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label className="fld">
            <span className="lab">Exact odds</span>
            <input className="inp tnum" type="number" step="0.05" min="1.05" value={String(v.odds ?? '3')} onChange={(e) => form.set('odds', e.target.value)} />
          </label>
          <label className="fld">
            <span className="lab">Legs</span>
            <input className="inp" value={String(v.legs ?? '1-3')} onChange={(e) => form.set('legs', e.target.value)} />
          </label>
          <label className="fld">
            <span className="lab">Starting stake</span>
            <span className="inp-pre"><span>₦</span><input className="inp tnum" type="number" min="1" placeholder="Optional" value={String(v.stake ?? '')} onChange={(e) => form.set('stake', e.target.value)} /></span>
          </label>
          <label className="fld">
            <span className="lab">Ladder days</span>
            <input className="inp tnum" type="number" min="1" max="30" value={String(v.days ?? '7')} onChange={(e) => form.set('days', e.target.value)} />
          </label>
        </div>

        <div className="fld">
          <span className="lab">Kick-off day</span>
          <Seg<'today' | 'tomorrow'> label="Day" value={(v.day === 'tomorrow' ? 'tomorrow' : 'today')} onChange={(d) => form.set('day', d)} options={[['today', 'Today'], ['tomorrow', 'Tomorrow']]} />
        </div>

        <div className="fld">
          <span className="lab">Leagues <span className="t3" style={{ fontWeight: 400 }}>(optional)</span></span>
          <div className="chips-row">
            {POPULAR_LEAGUES.map((l) => (
              <button key={l} type="button" className={`chip${currentLeagues.includes(l) ? ' on' : ''}`} onClick={() => toggleLeague(l)}>
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        <details style={{ borderTop: '1px solid var(--bd)', paddingTop: 10 }}>
          <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Advanced gates &amp; region</summary>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 10 }}>
            <label className="fld"><span className="lab">Min odds</span><input className="inp tnum" type="number" step="0.05" value={String(v.min_odds ?? '1.25')} onChange={(e) => form.set('min_odds', e.target.value)} /></label>
            <label className="fld"><span className="lab">Max odds</span><input className="inp tnum" type="number" step="0.05" value={String(v.max_odds ?? '2.10')} onChange={(e) => form.set('max_odds', e.target.value)} /></label>
            <label className="fld"><span className="lab">Kick-off time</span><input className="inp" placeholder="whole day" value={String(v.time ?? '')} onChange={(e) => form.set('time', e.target.value)} /></label>
            <label className="fld"><span className="lab">Region</span>
              <select className="inp" value={String(v.region ?? 'ng')} onChange={(e) => form.set('region', e.target.value)}>
                {regions.map((r) => <option key={r} value={r}>{r.toUpperCase()}</option>)}
              </select>
            </label>
          </div>
          <label className="check-row" style={{ marginTop: 10 }}>
            <input type="checkbox" checked={!!v.prefer_early} onChange={(e) => form.set('prefer_early', e.target.checked)} />
            Prefer earliest kick-offs
          </label>
        </details>

        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn pri" type="submit" style={{ flex: 1 }} disabled={job.running}>
            {job.running ? 'Building leg…' : 'Build today’s leg'}
          </button>
          <button className="btn ghost" type="button" onClick={form.reset}>Reset</button>
        </div>
        <p className="t3" style={{ fontSize: 12, margin: 0 }}>
          Ranks by highest win chance inside your odds band, not highest edge. Survival drops quickly over multiple days.
        </p>
      </form>

      <div style={{ minWidth: 0 }}>
        {job.state.status === 'idle' ? (
          <section className="card">
            <EmptyState scene="radar" title="Daily rollover builder">
              <p>A rollover reinvests each day’s return. Build today’s highest-probability leg and inspect the honest survival odds across your target days before booking.</p>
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
                ? 'Scanning fixtures and checking gates…'
                : job.state.progress.log[job.state.progress.log.length - 1] || 'Scanning fixtures and checking gates…'}
            </p>
            <div className="sk" style={{ height: 100 }} />
            <div className="sk" style={{ height: 140 }} />
          </section>
        ) : job.state.status === 'error' ? (
          <div className="note-box neg">{job.state.error}</div>
        ) : (
          <RolloverResult slip={job.state.data} onChange={job.set} days={Math.max(1, Math.min(60, Number(form.values.days) || 7))} />
        )}
      </div>
    </div>
  )
}
