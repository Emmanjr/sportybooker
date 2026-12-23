// 09-price-history: one pick's price since booker first stored it, the fair price from the model, the
// price now, and the same selection at other bookmakers. Every number is from /api/price; when there is
// only one stored price the page says the price is holding rather than drawing a line out of one point.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorText } from '../lib/api'
import { basket, useBasket } from '../lib/basket'
import { matchHref, splitTeams } from '../lib/feed'
import { fmtOdds } from '../lib/format'
import { useToast } from '../lib/toast'
import type { Pick } from '../lib/types'
import { ClubBadge } from '../ui/ClubBadge'
import { Blocks, Card, Chip, btn } from '../ui/parts'

interface PriceView {
  pick: Pick & { country?: string; homeId?: string | null; awayId?: string | null }
  status: string; startMs: number | null
  published: { odds: number | null; ms: number | null; edge: number | null }
  now: { odds: number | null; edge: number | null; checkedMs: number | null }
  fair: number | null; modelProb: number | null; winProb: number | null
  history: { at_ms: number; odds: number }[]
  compare: { books: { book: string; odds: number; implied: number; edge: number | null }[]; note: string | null; checkedMs?: number }
}

const pctSigned = (x: number | null | undefined) =>
  x == null ? '–' : `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`

/** The price line, drawn only when there is more than one stored price. */
function PriceLine({ history, fair }: { history: { at_ms: number; odds: number }[]; fair: number | null }) {
  if (history.length < 2) return null
  const xs = history.map((h) => h.at_ms)
  const ys = history.map((h) => h.odds)
  const lo = Math.min(...ys, fair ?? Infinity), hi = Math.max(...ys, fair ?? -Infinity)
  const span = hi - lo || 1
  const x0 = Math.min(...xs), xSpan = Math.max(...xs) - x0 || 1
  const pt = (h: { at_ms: number; odds: number }) =>
    `${((h.at_ms - x0) / xSpan) * 600},${16 + (1 - (h.odds - lo) / span) * 100}`
  const fairY = fair == null ? null : 16 + (1 - (fair - lo) / span) * 100
  return (
    <svg viewBox="0 0 600 132" width="100%" height="160" preserveAspectRatio="none" role="img"
      aria-label={`Price from ${fmtOdds(history[0].odds)} to ${fmtOdds(history[history.length - 1].odds)}`}>
      {fairY != null && (
        <line x1="0" x2="600" y1={fairY} y2={fairY} stroke="var(--color-line-strong)" strokeWidth="2" strokeDasharray="6 6" />
      )}
      <polyline points={history.map(pt).join(' ')} fill="none" stroke="var(--color-green)" strokeWidth="5"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export default function Price({ eventId, marketId, outcomeId, specifier }: {
  eventId: string; marketId: string; outcomeId: string; specifier: string
}) {
  const [d, setD] = useState<PriceView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const inSlip = useBasket()
  const toast = useToast()

  useEffect(() => {
    let live = true
    setD(null); setErr(null)
    const q = new URLSearchParams({ eventId, marketId, outcomeId, specifier })
    api<PriceView>(`/api/price?${q}`).then((x) => live && setD(x)).catch((e) => live && setErr(errorText(e)))
    return () => { live = false }
  }, [eventId, marketId, outcomeId, specifier])

  if (err) {
    return (
      <div data-bk><Card>
        <h1 className="text-[28px] font-black tracking-[-0.03em]">No price story for this pick</h1>
        <p className="mt-2 font-medium text-ink-soft">{err}</p>
        <Link to="/predictions" className={`${btn('primary', 'md')} mt-4`}>Back to predictions</Link>
      </Card></div>
    )
  }
  if (!d) return <div data-bk className="flex flex-col gap-4"><Blocks rows={1} height={180} /><Blocks rows={2} /></div>

  const p = d.pick
  const [home, away] = splitTeams(p.fixture)
  const from = d.published.odds, now = d.now.odds
  const moved = from != null && now != null && Math.abs(from - now) >= 0.005
  const down = moved && (now as number) < (from as number)
  const on = inSlip.some((x) => x.eventId === p.eventId && x.outcomeId === p.outcomeId && x.marketId === p.marketId)
  const add = () => {
    if (on) { basket.remove(p.eventId); return }
    basket.add({ ...p, odds: now ?? p.odds })
    toast('Added to your slip', 'ok')
  }

  return (
    <div data-bk className="flex flex-col gap-5">
      <Link to={matchHref(p.eventId)} className="flex items-center gap-3 text-ink no-underline">
        <ClubBadge name={home} teamId={p.homeId} size={34} />
        <ClubBadge name={away} teamId={p.awayId} size={34} />
        <span className="font-bold">{home} v {away}</span>
      </Link>

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          {moved ? (down ? 'The price has shortened' : 'The price has drifted') : 'The price is holding'}
        </h1>
        <Chip tone={moved ? 'amber' : 'lime'}>{moved ? `${down ? '▼' : '▲'} from ${fmtOdds(from)}` : 'Steady'}</Chip>
      </div>
      <p className="font-semibold text-ink-soft">{p.pick} · {p.market} · {p.league}</p>

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
        <Card>
          <div className="text-4xl font-black leading-10 tracking-[-0.04em] tabular-nums">{fmtOdds(from)}</div>
          <div className="mt-1 font-bold">When published</div>
          <div className="text-[15px] font-medium text-ink-soft">Edge {pctSigned(d.published.edge)}</div>
        </Card>
        <Card delay={0.05}>
          <div className="text-4xl font-black leading-10 tracking-[-0.04em] tabular-nums">{fmtOdds(now)}</div>
          <div className="mt-1 font-bold">SportyBet now</div>
          <div className="text-[15px] font-medium text-ink-soft">Edge {pctSigned(d.now.edge)}</div>
        </Card>
        <Card delay={0.1}>
          <div className="text-4xl font-black leading-10 tracking-[-0.04em] tabular-nums">{fmtOdds(d.fair)}</div>
          <div className="mt-1 font-bold">Fair price</div>
          <div className="text-[15px] font-medium text-ink-soft">
            From booker's {d.winProb == null ? '–' : `${Math.round(d.winProb * 100)}%`}
          </div>
        </Card>
      </div>

      {d.history.length > 1 && (
        <Card>
          <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Every price booker has seen</h2>
          <PriceLine history={d.history} fair={d.fair} />
          <p className="pt-2 text-[15px] font-medium text-ink-soft">
            {d.history.length} readings since {new Date(d.history[0].at_ms).toLocaleString()}. The dashed line is the fair price.
          </p>
        </Card>
      )}

      <Card>
        <h2 className="mb-3.5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Where else you can get it</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left" style={{ minWidth: 520 }}>
            <thead>
              <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
                <th className="py-2.5 pr-4">Bookmaker</th>
                <th className="py-2.5 pr-4 text-right">Price</th>
                <th className="py-2.5 pr-4 text-right">Implied</th>
                <th className="py-2.5 pr-4 text-right">Edge</th>
                <th className="py-2.5" />
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-line font-semibold">
                <th scope="row" className="py-3 pr-4 text-left font-bold">SportyBet</th>
                <td className="py-3 pr-4 text-right font-black tabular-nums">{fmtOdds(now)}</td>
                <td className="py-3 pr-4 text-right tabular-nums">
                  {now ? `${Math.round((1 / now) * 100)}%` : '–'}
                </td>
                <td className="py-3 pr-4 text-right tabular-nums">{pctSigned(d.now.edge)}</td>
                <td className="py-3 text-right">
                  <button type="button" aria-pressed={on} onClick={add}
                    className={btn(on ? 'primary' : 'lime', 'sm', on ? 'bg-green text-white' : '')}>
                    {on ? 'In slip' : 'Add'}
                  </button>
                </td>
              </tr>
              {d.compare.books.map((b) => (
                <tr key={b.book} className="border-b border-line font-semibold last:border-0">
                  <th scope="row" className="py-3 pr-4 text-left font-bold capitalize">{b.book}</th>
                  <td className="py-3 pr-4 text-right font-black tabular-nums">{fmtOdds(b.odds)}</td>
                  <td className="py-3 pr-4 text-right tabular-nums">{Math.round(b.implied * 100)}%</td>
                  <td className="py-3 pr-4 text-right tabular-nums">{pctSigned(b.edge)}</td>
                  <td className="py-3" />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {d.compare.note && <p className="pt-3 text-[15px] font-medium text-ink-soft">{d.compare.note}</p>}
      </Card>

      <p className="font-semibold text-ink-soft">
        <strong className="font-extrabold">How to read this.</strong>{' '}
        If the price falls, the market agrees with booker, but there is less value left for you.
      </p>

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}
