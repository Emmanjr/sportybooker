// Public page: How booker works (docs/design-features/HowItWorks), with the live record from the server.
import { BacktestProof, useBacktest } from '../components/BacktestProof'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Logo, Q, units } from '../components/bk'
import { api } from '../lib/api'
import { MIN_EDGE_TEXT } from './Lab'

interface Rec { published: { n: number; settled: number; hitRate: number | null; expected: number | null }; worst: { units: number } | null }
interface Close { n: number; beat: number | null }

const STEPS: [string, string][] = [
  ['Read fixtures', 'Every upcoming match in the top leagues, plus SportyBet’s latest odds.'],
  ['Price every outcome', 'The model sets its own chance for each market, before looking at the odds.'],
  ['Compare with the bookmaker', 'Where the model’s chance beats the price, that gap is the edge.'],
  ['Publish only real value', 'Caution rules hold back anything that looks too good or too thin.'],
  ['Grade everything', 'Every pick is settled from the final score, published or not.'],
]
const FAQ: [string, string][] = [
  ['Does booker place bets for me?', 'No. booker makes a SportyBet booking code: a betslip you can load and review. You decide whether to place it, on SportyBet.'],
  ['Why do good picks lose?', 'A 60% pick loses 4 times in 10. The edge is an average over many picks, so judge booker on hundreds of results, not one weekend.'],
  ['How often are predictions updated?', 'Every 15 minutes while booker is running. Prices are re-checked on every scan, and a pick whose price falls below fair is withdrawn.'],
  ['Can the record be edited?', 'No. Each publish decision is written once and never changed, and held-back picks are graded next to the published ones.'],
  ['What is the closing price?', 'The bookmaker’s last price before kick-off. Publishing at better prices than that, again and again, is the clearest sign of real skill.'],
]

export default function HowItWorks() {
  const [rec, setRec] = useState<Rec | null>(null)
  const [close, setClose] = useState<Close | null>(null)
  const [calib, setCalib] = useState<string | null>(null)
  const bt = useBacktest()
  useEffect(() => {
    document.title = 'How booker works'
    api<Rec>('/api/record?period=season').then(setRec).catch(() => {})
    api<Close>('/api/record/closing?period=season').then(setClose).catch(() => {})
    api<{ calibration: { fitted?: string } | null }>('/api/status').then((s) => setCalib(s.calibration?.fitted ?? null)).catch(() => {})
  }, [])
  const p = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 100)}%`)
  return (
    <div className="pub">
      <header className="pub-top">
        <Link to="/how" className="logo-link"><Logo /><span className="logo-word">booker</span></Link>
        <nav>
          <a href="#how-steps" onClick={(e) => { e.preventDefault(); document.getElementById('how-steps')?.scrollIntoView({ behavior: 'smooth' }) }}>How it works</a>
          <Link to="/record">Track record</Link>
          <a href="#faq" onClick={(e) => { e.preventDefault(); document.getElementById('faq')?.scrollIntoView({ behavior: 'smooth' }) }}>FAQ</a>
        </nav>
        <Link className="btn pri sm" to="/predictions">Open booker</Link>
      </header>
      <section className="pub-hero">
        <div>
          <span className="eyebrow">How booker works</span>
          <h1>A football model that shows its working.</h1>
          <p className="t2">booker prices every match itself, compares that with the bookmaker, and only publishes where the price looks wrong. Then it grades every call in public, including the ones it lost and the ones it never published.</p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}><Link className="btn pri" to="/predictions">See today’s predictions</Link><Link className="btn" to="/record">Read the full record</Link></div>
        </div>
        <div className="card pub-rec">
          <span className="eyebrow">Live record · this season</span>
          <div className="pub-rec-g">
            {close?.n ? <div className="pub-rec-lead"><span className="t3">Beat the closing price <Q>The closing price is the bookmaker’s last, sharpest price before kick-off. Getting a better price than it, often, is the best sign a model finds real value. Hit rate swings with luck far more.</Q></span><b className="tnum">{p(close.beat)}</b><span className="t3">of {close.n} published picks</span></div> : null}
            <div><span className="t3">Graded</span><b className="tnum">{rec?.published.settled ?? '–'}</b></div>
            <div><span className="t3">Hit rate · expected</span><b className="tnum">{p(rec?.published.hitRate)} · {p(rec?.published.expected)}</b></div>
            {!close?.n && <div><span className="t3">Beat closing price</span><b className="tnum">–</b></div>}
            <div><span className="t3">Worst stretch</span><b className="tnum neg">{rec?.worst ? `${units(rec.worst.units)} u` : '–'}</b></div>
          </div>
          <span className="t3" style={{ fontSize: 12 }}>Updated after every match. Past results don’t predict future ones.</span>
        </div>
      </section>
      {bt && <BacktestProof bt={bt} />}
      <section id="how-steps">
        <h2>Five steps, every 15 minutes</h2>
        <div className="pub-steps">{STEPS.map(([t, d], i) => <div key={t} className="card"><span className="pub-n">{i + 1}</span><b>{t}</b><span className="t2">{d}</span></div>)}</div>
      </section>
      <section className="pub-cols">
        <div className="card">
          <h3>What goes into a price</h3>
          <ul>
            <li><b>Recent form</b> · the last 10 games, weighted to the latest</li>
            <li><b>Team ratings</b> · attack and defence, fitted to the whole season and adjusted for opponents</li>
            <li><b>Head-to-head</b> · a small nudge, never the main reason</li>
            <li><b>Low-scoring correction</b> · 0–0 and 1–0 happen more than simple models think</li>
            <li><b>Calibration</b> · learned by replaying past matches</li>
          </ul>
          <p className="t3">AI news briefings are shown and graded, but they never change the numbers.</p>
        </div>
        <div className="card">
          <h3>What we hold back</h3>
          <ul>
            <li><b>Thin value</b> · {MIN_EDGE_TEXT}</li>
            <li><b>Too good to trust</b> · a huge gap usually means the model missed news</li>
            <li><b>Long odds</b> · need a bigger edge before they’re published</li>
            <li><b>Weak markets</b> · both teams to score is held back until it beats guessing</li>
          </ul>
          <p className="t3">Held-back picks are logged and graded anyway, so you can check whether holding them was right.</p>
        </div>
        <div className="card">
          <h3>What booker is not</h3>
          <ul>
            <li><b>Not a bookmaker.</b> booker never takes or places bets.</li>
            <li><b>Not a tipster.</b> Nobody hand-picks anything, and nothing is guaranteed.</li>
            <li><b>Not a way to make money.</b> Most bets lose, including good ones.</li>
          </ul>
        </div>
      </section>
      <section id="faq">
        <h2>Questions</h2>
        <div className="card pub-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p className="t2">{a}</p></details>)}</div>
      </section>
      <footer className="pub-foot"><span>18+ · Predictions are not guarantees · Gamble responsibly</span><span className="t3">{calib ? `Calibration refitted ${new Date(calib).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}</span></footer>
    </div>
  )
}
