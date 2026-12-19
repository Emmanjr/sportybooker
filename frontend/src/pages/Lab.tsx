// Model lab: how the model works and how honest it is. Calibration status, the caution rules that decide
// what gets published, the backtest, and the grading of the AI news flag.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon, ICONS, PageHead, Q, StatCard, ago } from '../components/bk'
import { PerfTable } from '../components/PerfTable'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { PerfRow } from '../lib/types'
import { useStatus } from '../lib/status'
import Backtest from './Backtest'

interface Perf { model?: { newsRisk?: PerfRow[] } | null }

export const MIN_EDGE_TEXT = 'picks need at least +5% edge; smaller edges sit inside the model’s noise'

const RULES: [string, string][] = [
  ['Too good to trust', 'An edge above 20%, or the model 25 points away from the bookmaker, usually means it’s missing news. Held back.'],
  ['Clear value only', 'The feed publishes picks with at least +5% edge. Smaller edges sit inside the model’s noise.'],
  ['Long odds need more', 'Above 2.00 odds, every extra point of odds needs 3 more points of edge.'],
  ['Weak markets', 'Both-teams-to-score and the outer goal lines did worse than guessing in the backtest, so they’re held back or need extra edge.'],
  ['Medium confidence or better', 'Confidence drops for thin recent data, no league ratings, or a wide gap from the bookmaker. Low-confidence value isn’t published.'],
  ['One pick per match', 'Only the best-value pick on each match is published, so the record isn’t padded with correlated bets.'],
  ['Everything is graded', 'Held-back picks are logged and settled too. If they win more than expected, the rules are too strict.'],
]

export default function Lab({ active }: { active: boolean }) {
  const { status } = useStatus()
  const admin = !!useAuth().user?.admin
  const [perf, setPerf] = useState<Perf | null>(null)
  useEffect(() => { if (active) api<Perf>('/api/performance').then(setPerf).catch(() => setPerf(null)) }, [active])
  const cal = status?.calibration
  const flag = perf?.model?.newsRisk ?? []
  return (
    <>
      <PageHead title="Model lab" sub="How the model prices a match, the rules that decide what gets published, and the tests that keep it honest.">
        <Link className="btn" to="/how">How booker works</Link>
        {admin && <Link className="btn" to="/ops">Ops console</Link>}
      </PageHead>
      <section className="grid-stats">
        <StatCard k="Model" v={<>Poisson <small>+ ratings</small></>} s="Recent form, opponent-adjusted team ratings and a low-score correction, blended with the bookmaker’s price"
          help="Each team’s expected goals come from its last 10 games and season ratings that account for opponent strength. Every market is priced from those, then blended with the bookmaker’s de-vigged price: 40% model, 60% bookmaker, less when the data is thin." />
        <StatCard k="Calibration fitted" v={cal?.fitted ? ago(Date.parse(cal.fitted)) : 'never'}
          s={cal?.matches ? `${cal.matches.toLocaleString()} matches · a ${cal.a?.toFixed(2)}, b ${cal.b?.toFixed(3)}` : 'Run a backtest with Save to fit one'}
          help="A small correction fitted on past matches so the model’s 70% means 70%. a = 1 and b = 0 would mean no correction needed." />
        <StatCard k="Last scan" v={ago(status?.lastScanMs)} s={status?.fixtures != null ? `${status.fixtures} fixtures · ${status.published} published` : 'No scan yet'} />
      </section>
      {status?.calibrationStale && <div className="note-box wrn">{status.calibrationStale}</div>}

      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="sec-h"><h2>Built-in caution rules</h2><span className="t3" style={{ fontSize: 13 }}>Applied to every scan before anything is published</span></div>
        <div className="rules stagger">
          {RULES.map(([t, d]) => (
            <div key={t} className="card rule"><b style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Icon d={ICONS.shield} size={16} style={{ color: 'var(--br)' }} />{t}</b><p>{d}</p></div>
          ))}
        </div>
      </section>

      <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ fontSize: 18, display: 'flex', gap: 6, alignItems: 'center' }}>Grading the AI news flag <Q>When you open a prediction’s AI briefing, the news-risk flag is saved. Once the match settles, flagged and clear picks are compared here. Only if flagged picks clearly lose more than expected should the flag ever change a prediction.</Q></h2>
        {flag.length ? <PerfTable title="By Jev's news-risk flag" rows={flag} col="Jev flag" />
          : <p className="t3" style={{ fontSize: 13 }}>No graded flags yet. Open AI briefings on predictions; their flags are graded once the matches settle.</p>}
      </section>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="sec-h"><h2>Backtest</h2><span className="t3" style={{ fontSize: 13 }}>Replays recent finished matches: does the model beat simply guessing?</span></div>
        <Backtest />
      </section>
    </>
  )
}
