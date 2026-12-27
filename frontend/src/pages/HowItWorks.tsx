// 09-how-it-works: the public explanation, with the live record and the published test in it. This page
// stands on its own, outside the signed-in shell, because it is what booker shows a stranger.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useBacktest } from '../components/BacktestProof'
import { api } from '../lib/api'
import { useStatus } from '../lib/status'
import { Card, StatTile, btn } from '../ui/parts'
import { clipPath, SHAPE_ORDER } from '../ui/shapes'

interface Rec {
  published: { n: number; settled: number; hitRate: number | null; expected: number | null }
  worst: { units: number } | null
}
interface Close { n: number; beat: number | null }

const STEPS: [string, string][] = [
  ['Read', "Every upcoming match and SportyBet's latest prices"],
  ['Rate', 'booker sets its own chance before it looks at the price'],
  ['Compare', 'A better chance than the price means value'],
  ['Filter', 'Anything too good or too thin is held back'],
  ['Grade', 'Every pick is settled from the final score'],
]

const NOT: string[] = [
  'Not a bookmaker. It never takes or places bets.',
  'Not a tipster. Nobody hand-picks anything.',
  'Not a way to make money. Most bets lose, including good ones.',
]

const UPDATED_Q = 'How often are picks updated?'
const FAQ: [string, string][] = [
  ['Does booker place bets for me?', 'No. It gives you a SportyBet code. You check it and place the bet yourself.'],
  ['Why do good picks lose?', 'A 64% chance still loses about one time in three. Judge booker on hundreds of results, not one weekend.'],
  [UPDATED_Q, 'On every scan. A pick whose price falls below fair is withdrawn, and that is recorded too.'],
  ['Can the record be edited?', 'No. Every pick stays on the record, including the ones that lost.'],
  ['What is the closing price?', "The bookmaker's last price before kick-off. Beating it again and again is the clearest sign of real skill."],
]

const pct = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 100)}%`)

export default function HowItWorks() {
  const [rec, setRec] = useState<Rec | null>(null)
  const [close, setClose] = useState<Close | null>(null)
  const bt = useBacktest()
  const { status } = useStatus()

  useEffect(() => {
    api<Rec>('/api/record?period=season').then(setRec).catch(() => setRec(null))
    api<Close>('/api/record/closing?period=season').then(setClose).catch(() => setClose(null))
  }, [])

  const after = (bt?.calibrationAfter ?? bt?.calibration ?? []).filter((r) => r.n >= 20)

  return (
    <div data-bk className="min-h-screen bg-page text-ink">
      <header className="bg-deep text-white">
        <div className="mx-auto box-border flex max-w-shell flex-wrap items-center gap-4 px-8 py-5">
          <Link to="/predictions" className="text-[30px] font-black leading-[34px] tracking-[-0.05em] text-white no-underline">
            booker
          </Link>
          <span className="flex-1" />
          <Link to="/predictions" className={btn('lime', 'md')}>Open booker</Link>
        </div>
      </header>

      <main className="mx-auto box-border flex w-full max-w-shell flex-col gap-6 px-8 pb-12 pt-8">
        <section className="rounded-feature-lg bg-lime px-9 py-10 text-ink bk-rise">
          <h1 className="text-[52px] font-black leading-[56px] tracking-[-0.05em]">
            A football model that shows its working
          </h1>
          <p className="mt-4 max-w-2xl text-xl font-semibold">
            booker rates every match itself, compares that with the bookmaker, and shows you only where the
            price looks wrong.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Link to="/predictions" className={btn('primary', 'lg')}>See today's pick</Link>
            <Link to="/record" className={btn('secondary', 'lg', 'bg-panel')}>See the record</Link>
          </div>
        </section>

        <section className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))' }}>
          {STEPS.map(([t, d], i) => (
            <Card key={t} delay={i * 0.05}>
              <span aria-hidden="true" className="grid h-12 w-12 place-items-center text-xl font-black text-deep"
                style={{ clipPath: clipPath(SHAPE_ORDER[i % SHAPE_ORDER.length]), background: 'var(--color-lime)' }}>
                {i + 1}
              </span>
              <b className="mt-3 block text-lg">{t}</b>
              <p className="mt-1 font-medium text-ink-soft">{d}</p>
            </Card>
          ))}
        </section>

        {(rec?.published.settled || close?.n) ? (
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
            {rec?.published.settled ? (
              <StatTile tone="mint" value={pct(rec.published.hitRate)} label="Won, this season"
                sub={`${rec.published.settled} settled, ${pct(rec.published.expected)} expected`} />
            ) : null}
            {close?.n ? (
              <StatTile delay={0.05} value={pct(close.beat)} label="Beat the closing price"
                sub={`${close.n} picks. Guessing gets about 50%`} />
            ) : null}
            {rec?.worst ? (
              <StatTile delay={0.1} value={rec.worst.units.toFixed(1)} label="Worst stretch, units"
                sub="Shown because it is part of the truth" />
            ) : null}
          </div>
        ) : null}

        {after.length > 0 && bt && (
          <Card>
            <h2 className="mb-1 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">
              When it says 70%, is it 70%?
            </h2>
            <p className="mb-4 font-medium text-ink-soft">
              The bar is what happened; the number after it is what booker said. Tested on{' '}
              {bt.matches.toLocaleString()} past matches.
            </p>
            <div className="flex flex-col gap-2.5">
              {after.map((r) => (
                <div key={r.band} className="grid items-center gap-3 font-semibold"
                  style={{ gridTemplateColumns: '96px 1fr 84px' }}>
                  <span>{r.band}</span>
                  <span className="h-3 rounded-md bg-panel-quieter">
                    <span className="bk-growx block h-3 rounded-md bg-green"
                      style={{ width: `${Math.max(0, Math.min(1, r.actual)) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums">
                    {pct(r.actual)} <span className="font-medium text-ink-soft">/ {pct(r.predicted)}</span>
                  </span>
                </div>
              ))}
            </div>
          </Card>
        )}

        <Card>
          <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">What booker is not</h2>
          <ul className="flex flex-col gap-2.5 text-lg font-semibold">
            {NOT.map((t) => <li key={t}>{t}</li>)}
          </ul>
        </Card>

        <section className="flex flex-col gap-3">
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Questions</h2>
          {FAQ.map(([q, text]) => [q, q === UPDATED_Q && status?.schedule ? text.replace('On every scan', `Scans run ${status.schedule}`) : text]).map(([q, a]) => (
            <Card key={q}>
              <b className="text-lg">{q}</b>
              <p className="mt-1 font-medium text-ink-soft">{a}</p>
            </Card>
          ))}
        </section>

        <p className="pt-2 text-[15px] font-medium text-ink-soft">
          18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.
          Gamble responsibly.
        </p>
      </main>
    </div>
  )
}
