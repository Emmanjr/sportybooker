// Proof while the live record is young: the latest replay of past matches through today's model, showing
// whether "the model said 70%" really happened about 70% of the time. Hidden until a backtest is published.
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { Seg } from './bk'

interface Row { band: string; n: number; predicted: number; actual: number }
export interface Backtest {
  matches: number; predictions: number; from: string; to: string; ranMs: number
  overall: { brier: number; baselineBrier: number }
  /** The raw model. */
  calibration: Row[]
  /** The same predictions with the saved correction applied — what the site actually shows. */
  calibrationAfter?: Row[]
  platt?: { a?: number; b?: number }
}

const pct = (x: number) => `${Math.round(x * 100)}%`
const day = (iso: string) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' })

export function useBacktest(): Backtest | null | undefined {
  const [bt, setBt] = useState<Backtest | null | undefined>(undefined)
  useEffect(() => { api<{ backtest: Backtest | null }>('/api/backtest').then((d) => setBt(d.backtest)).catch(() => setBt(null)) }, [])
  return bt
}

export function BacktestProof({ bt, title = 'Tested on past matches' }: { bt: Backtest; title?: string }) {
  // The model's own probabilities run optimistic at the top, so booker saves a correction and applies it to
  // every pick. Show both: the raw model, and what the site actually puts on screen.
  const after = (bt.calibrationAfter ?? []).filter((r) => r.n >= 20)
  const [view, setView] = useState<'after' | 'before'>(after.length ? 'after' : 'before')
  const rows = (view === 'after' && after.length ? after : bt.calibration).filter((r) => r.n >= 20)
  const beats = bt.overall.brier < bt.overall.baselineBrier
  const corrected = !!after.length
  return (
    <section className="card bt-proof" aria-label={title}>
      <div className="bt-head">
        <div>
          <span className="eyebrow">{title}</span>
          <h3>When the model says 70%, does it happen 70% of the time?</h3>
          <p className="t2">We replayed {bt.matches.toLocaleString()} finished matches ({day(bt.from)} – {day(bt.to)}) through today’s model,
            using only what was known before each kick-off: {bt.predictions.toLocaleString()} predictions in all.
            {beats ? ' It beat simply guessing the average outcome.' : ' It did not beat simply guessing the average outcome, so treat its numbers with care.'}</p>
        </div>
      </div>
      {corrected && (
        <div className="bt-switch">
          <Seg<'after' | 'before'> label="Calibration view" value={view} onChange={setView}
            options={[['after', 'After correction'], ['before', 'Before correction']]} />
          <span className="t3" style={{ fontSize: 12 }}>
            {view === 'after'
              ? 'What the site shows you: the model’s numbers with booker’s saved correction applied.'
              : `The raw model, before correction${bt.platt?.a ? ` (Platt a=${bt.platt.a.toFixed(2)})` : ''}. booker doesn’t show these numbers.`}
          </span>
        </div>
      )}
      <div className="bt-rows" role="table" aria-label="Predicted against actual">
        <div className="bt-row head" role="row"><span role="columnheader">Model said</span><span role="columnheader">Happened</span><span role="columnheader" /><span role="columnheader" className="num">Predictions</span></div>
        {rows.map((r) => {
          const gap = r.actual - r.predicted
          return (
            <div key={r.band} className="bt-row" role="row">
              <span role="cell" className="tnum">{r.band.replace('-', '–')}<span className="t3"> (avg {pct(r.predicted)})</span></span>
              <b role="cell" className={`tnum ${Math.abs(gap) <= 0.05 ? 'pos' : 'wrn'}`}>{pct(r.actual)}</b>
              <span role="cell" className="bt-bar" title={`Model said ${pct(r.predicted)}, happened ${pct(r.actual)}`}>
                <i className="act" style={{ width: pct(r.actual) }} /><i className="pred" style={{ left: pct(r.predicted) }} />
              </span>
              <span role="cell" className="tnum t3 num">{r.n.toLocaleString()}</span>
            </div>
          )
        })}
      </div>
      <p className="t3" style={{ fontSize: 12, margin: 0 }}>Bar: how often it happened. Tick: what the model said. A replay is a test, not a track record: no bets were placed and bookmaker prices aren’t included. The live, graded record takes over as games settle.</p>
    </section>
  )
}
