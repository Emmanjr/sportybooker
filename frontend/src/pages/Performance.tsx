import { useCallback, useEffect, useRef, useState } from 'react'
import { ProfitChart, type Point } from '../components/charts'
import { PerfTable } from '../components/PerfTable'
import { Empty, Msg, Progress, Stat } from '../components/ui'
import { api, errorText } from '../lib/api'
import { KIND, money, pct, sgn, signed, tone } from '../lib/format'
import type { PerfRow } from '../lib/types'

interface KindRow { key: string; n: number; hitRate: number; expected: number | null; avgOdds: number; units: number; staked: number; profit: number }
interface ModelReport { settled: number; pending: number; overall: PerfRow; byMarket: PerfRow[]; byEdge: PerfRow[]; calibration: PerfRow[]; setAside: PerfRow | null; newsRisk?: PerfRow[] }
interface Report {
  overall: PerfRow
  slips: { n: number; won: number; units: number; byKind: KindRow[] }
  byMarket: PerfRow[]; byLeague: PerfRow[]; byOdds: PerfRow[]; byEdge: PerfRow[]; calibration: PerfRow[]
  timeline: { legs: Point[] }
  insights: { tone: string; text: string }[]
  history: { slips: number; slipsSettled: number }
  model: ModelReport
}

const insightTone = (t: string) => (t === 'good' ? 'ok' : t === 'bad' ? 'err' : t === 'warn' ? 'warn' : 'note') as 'ok' | 'err' | 'warn' | 'note'

function ModelSection({ m }: { m: ModelReport }) {
  const o = m.overall, a = m.setAside
  return (
    <>
      <div className="panel">
        <div className="card-h"><h3>The model, graded on every pick it rated</h3>
          <span className="sub">{m.settled} settled · {m.pending} waiting for a result</span></div>
        <div style={{ padding: '12px 16px' }}>
          <p className="sub" style={{ marginTop: 0 }}>Every pick rated while building slips, tickets or a rollover is logged once, booked or not,
            so this is an unbiased test of the model rather than of the picks you chose.</p>
          {!m.settled ? <p className="sub">No results yet. They arrive a few hours after the games.</p> : (
            <div className="stats">
              <Stat k="Rated picks won" v={pct(o.hitRate, 0)} s={`model said ${pct(o.expected, 0)}${o.significant ? ' · real gap' : o.watch ? ' · worth watching' : ' · within normal luck'}`} />
              {a && <Stat k="Set aside as too good to trust" v={pct(a.hitRate, 0)} s={`${a.n} picks · model said ${pct(a.expected, 0)}`} />}
            </div>
          )}
        </div>
      </div>
      {!!m.settled && (
        <>
          <PerfTable title="Model: by edge" rows={m.byEdge} col="Edge" sub="both sides of every market are logged, so only compare bands: higher should return more" />
          <PerfTable title="Model: is it honest?" rows={m.calibration} col="Model said" sub="picks the model gave X% should win about X% of the time" />
          <PerfTable title="Model: by market" rows={m.byMarket} col="Market" />
          <PerfTable title="AI news-risk flag" rows={m.newsRisk ?? []} col="Jev flag"
            sub="picks researched before kick-off; if the flag means anything, flagged picks fall short of the model more often" />
        </>
      )}
    </>
  )
}

export default function Performance({ active }: { active: boolean }) {
  const [r, setR] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const load = useCallback(async () => {
    try { setR(await api<Report>('/api/performance')); setError(null) } catch (e) { setError(errorText(e)) }
  }, [])
  useEffect(() => { if (active) load() }, [active, load])

  let body: React.ReactNode
  if (error) body = <Msg tone="err">{error}</Msg>
  else if (!r) body = <Progress p="Loading…" />
  else if (!r.overall.n) body = (
    <>
      <Empty title="None of your legs have settled yet">
        Book or track slips, then come back after the games. Finished games are settled automatically while the app is running,
        or press <b>Check results</b> on the History tab.
        {!!r.history.slips && <p>{r.history.slips} slip(s) in History, {r.history.slipsSettled} settled so far.</p>}
      </Empty>
      <ModelSection m={r.model} />
    </>
  )
  else {
    const o = r.overall, s = r.slips
    body = (
      <>
        <p className="t2" style={{ margin: 0, fontSize: 13.5 }}>These are the legs on <b>your</b> slips, picks you chose or kept. booker’s own published record is on the Results tab.</p>
        <div className="stats">
          <Stat k="Your settled legs" v={o.n} s={`${o.won} won`} />
          <Stat k="Legs won" v={pct(o.hitRate, 0)} s={`model expected ${pct(o.expected, 0)}${o.significant ? ' · real gap' : o.watch ? ' · worth watching' : ' · within normal luck'}`} />
          <Stat k="Profit per leg" v={sgn(o.roi)} vClass={tone(o.roi)} s={`${signed(o.units)} units at 1 unit each`} />
          <Stat k="Settled slips" v={s.n ? `${s.won}/${s.n}` : '–'} s={s.n ? `${signed(s.units)} units at 1 unit per slip` : 'none settled yet'} />
        </div>
        {r.insights.map((i, k) => <Msg key={k} tone={insightTone(i.tone)}>{i.text}</Msg>)}
        <div className="panel">
          <div className="card-h"><h3>Profit over time</h3><span className="sub">cumulative, 1 unit on every pick, in kick-off order</span></div>
          <div className="chart"><ProfitChart points={r.timeline.legs} width={(box.current?.clientWidth ?? 800) - 34} /></div>
        </div>
        <PerfTable title="By market" rows={r.byMarket} col="Market" />
        <PerfTable title="By pick odds" rows={r.byOdds} col="Odds" />
        <PerfTable title="By model edge" rows={r.byEdge} col="Edge" sub="if the edge is real, higher bands should return more" />
        <PerfTable title="By league" rows={r.byLeague.slice(0, 15)} col="League" sub={r.byLeague.length > 15 ? `top 15 of ${r.byLeague.length}` : ''} />
        <PerfTable title="Is the model honest?" rows={r.calibration} col="Model said" sub="picks the model gave X% should win about X% of the time" />
        {!!s.byKind.length && (
          <div className="panel"><div className="card-h"><h3>Slips by type</h3></div><div className="tablewrap"><table>
            <thead><tr><th>Type</th><th className="num">Slips</th><th className="num">Won</th><th className="num">Model expected</th><th className="num">Avg odds</th><th className="num">Profit (units)</th><th className="num">Staked profit</th></tr></thead>
            <tbody>{s.byKind.map((k) => (
              <tr key={k.key}><td className="fx">{KIND[k.key] ?? k.key}</td><td className="num">{k.n}</td><td className="num">{pct(k.hitRate, 0)}</td>
                <td className="num">{pct(k.expected, 0)}</td><td className="num">{k.avgOdds.toFixed(2)}</td>
                <td className={`num ${tone(k.units)}`}>{signed(k.units)}</td>
                <td className={`num ${k.staked ? tone(k.profit) : ''}`}>{k.staked ? (k.profit >= 0 ? '+' : '') + money(k.profit) : '–'}</td></tr>
            ))}</tbody></table></div></div>
        )}
        <ModelSection m={r.model} />
        <div className="scan"><span className="sig">*</span> = the gap from the model is bigger than normal luck explains. Same pick on several slips counts once.</div>
      </>
    )
  }
  return <section className="full"><div className="results" ref={box}>{body}</div></section>
}
