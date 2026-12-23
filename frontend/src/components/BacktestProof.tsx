// Proof while the live record is young: the latest replay of past matches through today's model, showing
// whether "the model said 70%" really happened about 70% of the time. Hidden until a backtest is published.
import { useEffect, useState } from 'react'
import { api } from '../lib/api'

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
  // The model's own probabilities run optimistic at the top, so booker saves a correction and applies it
  // to every pick. Both are here: the raw model, and what the site actually puts on screen.
  const after = (bt.calibrationAfter ?? []).filter((r) => r.n >= 20)
  const [view, setView] = useState<'after' | 'before'>(after.length ? 'after' : 'before')
  const rows = (view === 'after' && after.length ? after : bt.calibration).filter((r) => r.n >= 20)
  const beats = bt.overall.brier < bt.overall.baselineBrier

  return (
    <section data-bk aria-label={title} className="rounded-panel bg-panel p-[22px] shadow-panel bk-rise">
      <p className="font-bold text-ink-soft">{title}</p>
      <h2 className="mt-1 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">
        When the model says 70%, does it happen 70% of the time?
      </h2>
      <p className="mt-2 font-medium text-ink-soft">
        booker replayed {bt.matches.toLocaleString()} finished matches ({day(bt.from)} to {day(bt.to)}) through
        today's model, using only what was known before each kick-off: {bt.predictions.toLocaleString()}{' '}
        predictions in all.{beats
          ? ' It beat simply guessing the average outcome.'
          : ' It did not beat simply guessing the average outcome, so treat its numbers with care.'}
      </p>

      {after.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="flex gap-1 rounded-pill bg-panel-quieter p-1">
            {([['after', 'After correction'], ['before', 'Before correction']] as const).map(([v, l]) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
                className={`h-[34px] rounded-pill px-3.5 text-sm font-bold ${view === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                {l}
              </button>
            ))}
          </div>
          <span className="font-medium text-ink-soft">
            {view === 'after'
              ? "What the site shows you, with booker's saved correction applied."
              : `The raw model${bt.platt?.a ? `, before correction (a=${bt.platt.a.toFixed(2)})` : ', before correction'}.`}
          </span>
        </div>
      )}

      <div className="mt-4 flex flex-col gap-2.5">
        {rows.map((r) => (
          <div key={r.band} className="grid items-center gap-3 font-semibold"
            style={{ gridTemplateColumns: '104px 1fr 96px' }}>
            <span>{r.band.replace('-', '–')}</span>
            <span className="relative h-3 rounded-md bg-panel-quieter">
              <span className="bk-growx block h-3 rounded-md bg-green"
                style={{ width: pct(Math.max(0, Math.min(1, r.actual))) }} />
              <span aria-hidden="true" className="absolute inset-y-[-3px] w-0.5 bg-ink"
                style={{ left: pct(Math.max(0, Math.min(1, r.predicted))) }} />
            </span>
            <span className="text-right tabular-nums">
              {pct(r.actual)} <span className="font-medium text-ink-soft">/ {pct(r.predicted)}</span>
            </span>
          </div>
        ))}
      </div>

      <p className="pt-3 text-[15px] font-medium text-ink-soft">
        The bar is how often it happened; the tick is what the model said. A replay is a test, not a track
        record: no bets were placed. The live, graded record takes over as games settle.
      </p>
    </section>
  )
}
