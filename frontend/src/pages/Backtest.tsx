import { useEffect, useState } from 'react'
import { CalibChart, type CalibRow } from '../components/charts'
import { api, errorText } from '../lib/api'
import { useToast } from '../lib/toast'
import { Check, Empty, Field, Msg, Progress, SportSelect, Spinner, Stat, TierSelect } from '../components/ui'
import { useStoredForm } from '../lib/forms'
import { pct, tone } from '../lib/format'
import { useJob } from '../lib/useJob'
import { useReveal } from '../lib/reveal'

const DEFAULTS = { sport: 'football', days: '30', teams: '160', samples: '600', tier: '', league: '', no_h2h: false, save: false }

interface MarketRow { n: number; hitRate: number; avgPredicted: number; brier: number; baselineBrier: number; verdict: string }
interface Result {
  matches: number; predictions: number; from: string; to: string; saved: boolean
  overall: { brier: number; baselineBrier: number }
  platt: { a: number; b: number; brierAfter: number; brierBefore?: number; outOfSample?: number }
  markets: Record<string, MarketRow>; marketOrder: string[]
  calibration: CalibRow[]; calibrationAfter: CalibRow[]
}

const verdictClass = (v: string) => (v.startsWith('beats') ? 'good' : v.startsWith('WORSE') ? 'bad' : 'meh')

/** A backtest is an experiment until someone says otherwise: publishing it changes what every visitor
 *  sees on Predictions, Results and How it works, so it takes a deliberate press. */
function PublishBar({ r }: { r: Result }) {
  const toast = useToast()
  const [live, setLive] = useState<{ ranMs: number; matches: number } | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  useEffect(() => {
    api<{ backtest: { ranMs: number; matches: number } | null }>('/api/backtest')
      .then((d) => setLive(d.backtest)).catch(() => setLive(null))
  }, [done])
  return (
    <div className="panel toolbar">
      <div className="grow">
        <b>This run is not public.</b>{' '}
        {live === undefined ? 'Checking what is…'
          : live ? <>Visitors currently see a backtest of {live.matches} matches from {new Date(live.ranMs).toLocaleString()}.</>
          : 'Nothing is published yet.'}
      </div>
      {done ? <span className="pos">Published.</span> : (
        <button className="primary" type="button" disabled={busy} onClick={async () => {
          if (!window.confirm('Publish this backtest as booker\'s public proof? Everyone sees it on Predictions, Results and How it works.')) return
          setBusy(true)
          try {
            await api('/api/backtest/publish', { report: r })
            setDone(true)
            toast('Published as public proof', 'ok')
          } catch (e) { toast(errorText(e), 'err') } finally { setBusy(false) }
        }}>Publish as proof</button>
      )}
    </div>
  )
}

function BacktestView({ r }: { r: Result }) {
  const o = r.overall, a = r.platt.a
  return (
    <>
      <PublishBar r={r} />
      <div className="stats">
        <Stat k="Matches replayed" v={r.matches} s={`${r.from} → ${r.to} · ${r.predictions} predictions`} />
        <Stat k="Brier score" v={o.brier.toFixed(4)} vClass={o.brier < o.baselineBrier ? 'pos' : 'neg'} s={`base rate ${o.baselineBrier.toFixed(4)} · lower is better`} />
        <Stat k="After calibration" v={r.platt.brierAfter.toFixed(4)} s={`${r.platt.brierBefore != null ? `was ${r.platt.brierBefore.toFixed(4)} on the newer ${r.platt.outOfSample} predictions, fitted on the older half · ` : ''}Platt a=${a.toFixed(2)}, b=${r.platt.b >= 0 ? '+' : ''}${r.platt.b.toFixed(2)}`} />
        <Stat k="Overconfident?" v={a < 0.97 ? 'Yes' : a > 1.03 ? 'No, timid' : 'No'}
          s={a < 0.97 ? 'probabilities should shrink toward 50%' : a > 1.03 ? 'probabilities could be bolder' : 'roughly calibrated'} />
      </div>
      {r.saved ? <Msg tone="ok">Calibration saved. Football picks and the rollover now apply it automatically.</Msg>
        : <Msg tone="note">Tick “Save the calibration” and run again to have picks use this correction.</Msg>}
      <div className="panel tablewrap"><table>
        <thead><tr><th>Market</th><th className="num">Predictions</th><th className="num">Hit rate</th><th className="num">Model avg</th><th className="num">Brier</th><th className="num">Base</th><th>Verdict</th></tr></thead>
        <tbody>{r.marketOrder.map((k) => {
          const m = r.markets[k]
          return (
            <tr key={k}><td className="fx">{k}</td><td className="num">{m.n}</td><td className="num">{pct(m.hitRate)}</td><td className="num">{pct(m.avgPredicted)}</td>
              <td className="num">{m.brier.toFixed(3)}</td><td className="num">{m.baselineBrier.toFixed(3)}</td>
              <td><span className={`badge ${verdictClass(m.verdict)}`}>{m.verdict}</span></td></tr>
          )
        })}</tbody>
      </table></div>
      <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', gap: 20, padding: 16, alignItems: 'center' }}>
        <CalibChart rows={r.calibration} after={r.calibrationAfter} />
        <div style={{ flex: 1, minWidth: 220 }}>
          <h3>When the model says X%, how often does it happen?</h3>
          <p className="sub">Dots on the dashed line are perfectly calibrated. <span className="neg">●</span> raw model, <span className="pos">●</span> after calibration. Bigger dot = more predictions.</p>
          <table><thead><tr><th>Band</th><th className="num">n</th><th className="num">Said</th><th className="num">Happened</th></tr></thead>
            <tbody>{r.calibration.map((c) => (
              <tr key={c.band}><td>{c.band}</td><td className="num">{c.n}</td><td className="num">{pct(c.predicted)}</td>
                <td className={`num ${tone(c.actual - c.predicted)}`}>{pct(c.actual)}</td></tr>
            ))}</tbody></table>
        </div>
      </div>
    </>
  )
}

export default function Backtest() {
  const form = useStoredForm('f-backtest', DEFAULTS)
  const job = useJob<Result>()
  const reveal = useReveal<HTMLDivElement>(job.state.status)
  return (
    <section className="split">
      <form className="panel" autoComplete="off" onSubmit={(e) => {
        e.preventDefault()
        form.save()
        job.run('/api/jobs/backtest', form.params(), 'Running backtest')
      }}>
        <fieldset>
          <legend>Replay</legend>
          <div className="grid2">
            <SportSelect form={form} />
            <Field form={form} name="days" label="Days back" type="number" min="3" max="120" />
            <Field form={form} name="teams" label="Teams" type="number" min="10" max="600" />
            <Field form={form} name="samples" label="Max matches" type="number" min="20" max="3000" />
            <TierSelect form={form} blank="all" />
            <Field form={form} name="league" label="League filter" placeholder="all" />
          </div>
          <Check form={form} name="no_h2h" label="Skip head-to-head (faster)" />
          <Check form={form} name="save" label="Save the calibration so picks use it" />
        </fieldset>
        <div className="actions">
          <button className="primary" type="submit" disabled={job.running}>{job.running ? <><Spinner />Running…</> : 'Run backtest'}</button>
        </div>
        <p className="hint">Rebuilds each team's form as it stood before every finished match, runs the model, and checks how often it was right. Takes 1–3 minutes the first time.</p>
      </form>
      <div className="results" ref={reveal}>
        {job.state.status === 'idle' ? (
          <Empty title="Is the model honest?">
            A backtest shows, market by market, whether the model's probabilities beat simply guessing the base rate, and whether "70%" picks really win 70% of the time.
          </Empty>
        ) : job.state.status === 'running' ? <Progress p={job.state.progress} />
          : job.state.status === 'error' ? <Msg tone="err">{job.state.error}</Msg>
          : <BacktestView r={job.state.data} />}
      </div>
    </section>
  )
}
