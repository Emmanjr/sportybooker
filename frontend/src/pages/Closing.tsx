// Track record · beating the closing price (docs/design-features/ClosingLine). The closing price is the last
// SportyBet price before kick-off; publishing at better prices than that, again and again, is the clearest
// sign of real skill, even in weeks when results go against booker.
import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { EmptyState, ICONS, Seg, StatCard, signedPct, units } from '../components/bk'
import { LineChart } from '../components/LineChart'
import { EASE_OUT, useBookerReducedMotion } from '../components/motion'
import { api, errorText } from '../lib/api'
import { fmtOdds } from '../lib/format'

interface Close {
  n: number; avgGain: number | null; beat: number | null; worse: number | null; same: number | null; profit: number
  series: { ms: number; expected: number; actual: number }[]
  byMarket: { k: string; n: number; beat: number; gain: number; read: string }[]
  histogram: number[]
  recent: { fixture: string; pick: string; published: number; closed: number; gain: number; result: string | null; read: string; startMs: number }[]
}
const BUCKETS = ['< −6%', '−6 to −4', '−4 to −2', '−2 to 0', '0 to +2', '+2 to +4', '+4 to +6', '> +6%']

export default function Closing() {
  const [period, setPeriod] = useState<'30' | '90' | 'season'>('season')
  const [d, setD] = useState<Close | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { let on = true; setD(null); api<Close>(`/api/record/closing?period=${period}`).then((x) => on && setD(x)).catch((e) => on && setErr(errorText(e))); return () => { on = false } }, [period])
  const reduced = useBookerReducedMotion()
  const max = Math.max(1, ...(d?.histogram ?? [1]))
  const p = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 100)}%`)
  return (
    <>
      <div className="sec-h" style={{ alignItems: 'flex-start' }}>
        <div>
          <h2 style={{ fontSize: 22 }}>Does booker beat the closing price?</h2>
          <p className="t2" style={{ fontSize: 14, maxWidth: 760, margin: '6px 0 0' }}>The closing price is the bookmaker’s last price before kick-off, when the market knows the most. Publishing at better prices than that, again and again, is the clearest sign of real skill, even in weeks when results go against us.</p>
        </div>
        <Seg label="Period" value={period} onChange={setPeriod} options={[['30', '30 days'], ['90', '90 days'], ['season', 'Season']]} />
      </div>
      {err && <div className="note-box neg">{err}</div>}
      {d && !d.n ? (
        <section className="card"><EmptyState title="No closing prices yet" icon={ICONS.record}>
          <p>booker records each published pick’s price on every scan. Once those matches kick off, the last price before kick-off is compared with the price booker published at. It takes a few match days to fill in.</p>
        </EmptyState></section>
      ) : <>
        <section className="grid-stats stagger">
          <StatCard k="Average closing-price gain" icon={ICONS.trendUp} tone={(d?.avgGain ?? 0) >= 0 ? 'pos' : 'neg'} v={signedPct(d?.avgGain, 1)} s="Published odds vs closing odds"
            help="Published odds ÷ closing odds − 1, averaged. Positive means booker usually published at a better price than the market settled on." />
          <StatCard k="Beat the close" icon={ICONS.target} v={<>{p(d?.beat)} <small>of {d?.n ?? 0} picks</small></>} s="Guessing would land near 50%" />
          <StatCard k="Worse than the close" icon={ICONS.trendDown} tone="neg" v={p(d?.worse)} s={`${p(d?.same)} closed at the same price`} />
          <StatCard k="Profit, same picks" icon={ICONS.record} tone={(d?.profit ?? 0) >= 0 ? 'pos' : 'neg'} v={<>{units(d?.profit)} <small>u</small></>} s="Noisier than closing-price gain" />
        </section>
        <section className="card" style={{ padding: 18 }}>
          <div className="sec-h"><h2>Skill line vs luck line</h2></div>
          <LineChart zero height={240}
            series={[
              { name: 'Expected profit from closing-price gain', color: 'var(--br)', points: (d?.series ?? []).map((x) => ({ x: x.ms, y: x.expected })) },
              { name: 'Actual profit', color: 'var(--ink)', points: (d?.series ?? []).map((x) => ({ x: x.ms, y: x.actual })) },
            ]}
            fmtY={(v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`} fmtX={(v) => new Date(v).toLocaleDateString([], { day: 'numeric', month: 'short' })}
            empty="The two lines appear once a few published picks have both a closing price and a result." />
          {d && d.series.length > 4 && (() => {
            const last = d.series[d.series.length - 1]
            const gap = last.actual - last.expected
            return <p className="t2" style={{ fontSize: 13, margin: '8px 0 0' }}>{Math.abs(gap) < 2 ? 'Results are tracking what the prices alone predicted.' : gap > 0 ? 'Results have run ahead of what the prices alone predicted. Expect some of that to even out.' : 'Results are behind what the prices predicted: likely bad luck if the closing-price gain stays positive.'}</p>
          })()}
        </section>
        <div className="rec-cols">
          <section className="card" style={{ padding: 18 }}>
            <h2 style={{ margin: '0 0 12px' }}>How far each pick beat the close</h2>
            <div className="hist">{(d?.histogram ?? []).map((n, i) => (
              <div key={i} className="hist-c">
                <span className="tnum t3">{n || ''}</span>
                <motion.i
                  style={{ height: `${(n / max) * 120}px`, background: i >= 4 ? 'var(--br)' : 'var(--neg)', transformOrigin: 'bottom' }}
                  initial={reduced ? false : { scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.45, delay: i * 0.04, ease: EASE_OUT }}
                />
                <span className="t3">{BUCKETS[i]}</span>
              </div>
            ))}</div>
          </section>
          <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '14px 16px' }}><h2 style={{ margin: 0 }}>By market</h2></div>
            <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Market</th><th className="r">Picks</th><th className="r">Beat close</th><th className="r">Avg gain</th><th>Read</th></tr></thead>
              <tbody>{(d?.byMarket ?? []).map((m) => (
                <tr key={m.k}><td>{m.k}</td><td className="r tnum">{m.n}</td><td className="r tnum">{p(m.beat)}</td><td className={`r tnum ${m.gain >= 0 ? 'pos' : 'neg'}`}>{signedPct(m.gain, 1)}</td>
                  <td><span className={`badge ${m.read === 'Real edge' ? 'b-pos' : m.read === 'Thin' ? 'b-wrn' : 'b-neu'}`}>{m.read}</span></td></tr>
              ))}</tbody></table></div>
          </section>
        </div>
        <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '14px 16px' }}><h2 style={{ margin: 0 }}>Recent picks</h2><p className="t3" style={{ fontSize: 13, margin: '4px 0 0' }}>A lost pick can still be a good bet.</p></div>
          <div style={{ overflowX: 'auto' }}><table className="tbl">
            <thead><tr><th>Pick</th><th className="r">Published</th><th className="r">Closed</th><th className="r">Gain</th><th>Result</th><th>Read</th></tr></thead>
            <tbody>{(d?.recent ?? []).map((r, i) => (
              <tr key={i}><td><b>{r.fixture.replace(' vs ', ' v ')}</b> · {r.pick}</td><td className="r mono">{fmtOdds(r.published)}</td><td className="r mono">{fmtOdds(r.closed)}</td>
                <td className={`r tnum ${r.gain >= 0 ? 'pos' : 'neg'}`}>{signedPct(r.gain, 1)}</td>
                <td>{r.result == null || r.result === 'pending' ? <span className="badge b-neu">Pending</span> : r.result.endsWith('won') ? <span className="badge b-pos">✓ Won</span> : r.result === 'void' ? <span className="badge b-neu">Void</span> : <span className="badge b-neg">✕ Lost</span>}</td>
                <td className="t2" style={{ fontSize: 13 }}>{r.read}</td></tr>
            ))}</tbody>
          </table></div>
        </section>
      </>}
    </>
  )
}
