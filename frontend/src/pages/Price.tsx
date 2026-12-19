// Price movement & bookmaker comparison (docs/design-features/OddsMovement): one pick's price since booker
// first stored it, the fair price from the model, the price now, and the same selection at other bookmakers.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHead, Q, StatCard, ago, kickoff, signedPct } from '../components/bk'
import { LineChart } from '../components/LineChart'
import { api, errorText } from '../lib/api'
import { basket, useBasket } from '../lib/basket'
import { fmtOdds } from '../lib/format'
import { useToast } from '../lib/toast'
import type { Pick } from '../lib/types'

interface PriceView {
  pick: Pick & { country?: string }
  status: string; startMs: number | null
  published: { odds: number | null; ms: number | null; edge: number | null }
  now: { odds: number | null; edge: number | null; checkedMs: number | null }
  fair: number | null; modelProb: number | null; winProb: number | null
  history: { at_ms: number; odds: number }[]
  compare: { books: { book: string; odds: number; implied: number; edge: number | null }[]; note: string | null; checkedMs?: number }
}

export default function Price({ eventId, marketId, outcomeId, specifier }: { eventId: string; marketId: string; outcomeId: string; specifier: string }) {
  const [d, setD] = useState<PriceView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const legs = useBasket()
  const toast = useToast()
  useEffect(() => {
    let on = true
    setD(null)
    api<PriceView>(`/api/price?eventId=${encodeURIComponent(eventId)}&marketId=${marketId}&outcomeId=${outcomeId}&specifier=${encodeURIComponent(specifier)}`)
      .then((x) => on && setD(x)).catch((e) => on && setErr(errorText(e)))
    return () => { on = false }
  }, [eventId, marketId, outcomeId, specifier])

  if (err) return <><PageHead title="Price" crumb={<><Link to="/predictions">Predictions</Link> / Price</>} /><div className="note-box neg">{err}</div></>
  if (!d) return <><PageHead title="Price" crumb={<><Link to="/predictions">Predictions</Link> / Price</>} /><div className="card" style={{ padding: 16 }}><div className="sk" style={{ height: 200 }} /></div></>

  const p = d.pick
  const pub = d.published.odds, now = d.now.odds, fair = d.fair
  const best = d.compare.books[0]
  const bestNow = best && now != null && best.odds > now ? { odds: best.odds, edge: best.edge, who: best.book } : now != null ? { odds: now, edge: d.now.edge, who: 'SportyBet' } : null
  const dropping = pub != null && now != null && now < pub - 0.004
  const gone = fair != null && now != null && now < fair
  const verdict = gone ? 'No longer value' : dropping ? 'Edge shrinking' : now != null && pub != null && now > pub + 0.004 ? 'Price drifting out' : 'Steady'
  const headline = gone ? 'This pick is no longer value' : dropping ? 'The price is moving against this pick' : 'The price is holding'
  const ko = d.startMs ? kickoff(d.startMs) : null
  const hist = d.history.map((h) => ({ x: h.at_ms, y: h.odds }))
  if (hist.length && now != null) hist.push({ x: Date.now(), y: now })
  const inSlip = legs.find((x) => x.eventId === eventId && x.marketId === marketId && x.outcomeId === outcomeId)
  const movedInSlip = inSlip && now != null && Math.abs(inSlip.odds - now) >= 0.005 ? inSlip : null
  const total = legs.reduce((a, x) => a * x.odds, 1)
  const win = (x: Pick) => x.winProb ?? (x.edge != null ? (x.edge + 1) / x.odds : 0)
  const totalNew = movedInSlip && now ? (total / movedInSlip.odds) * now : null
  const expOld = legs.reduce((a, x) => a * win(x), 1) * total - 1
  const expNew = totalNew ? legs.reduce((a, x) => a * win(x), 1) * totalNew - 1 : null

  return (
    <>
      <PageHead crumb={<><Link to="/predictions">Predictions</Link> / <Link to={`/match/${encodeURIComponent(eventId)}`}>{p.fixture.replace(' vs ', ' v ')}</Link> / Price</>}
        eyebrow={<>{p.pick}{ko && <> · {ko.day} {ko.time}</>}</>} title={headline}
        sub={pub != null && now != null ? <>Published at {fmtOdds(pub)} with a {signedPct(d.published.edge)} edge. SportyBet now offers {fmtOdds(now)}{best && best.odds > now ? <>; {best.book} still offers {fmtOdds(best.odds)}</> : ''}.</> : 'booker stores the price on every scan.'}>
        <span className={`badge ${gone ? 'b-neg' : dropping ? 'b-wrn' : 'b-pos'}`}>{verdict}</span>
        <span className="t3" style={{ fontSize: 12 }}>Checked {ago(d.now.checkedMs)}</span>
      </PageHead>

      <section className="grid-stats stagger">
        <StatCard k="Fair price" v={fmtOdds(fair)} s={<>From model {Math.round((d.winProb ?? 0) * 100)}%. Below this, no value.</>}
          help="The price at which the model sees no edge: 1 ÷ the model’s win chance. Any price above it is value; below it isn’t." />
        <StatCard k="When published" v={fmtOdds(pub)} s={<span className="pos">Edge {signedPct(d.published.edge)}</span>} />
        <StatCard k="SportyBet now" v={<>{fmtOdds(now)} {dropping && <span className="wrn" style={{ fontSize: 16 }}>▼</span>}</>}
          s={<span className={(d.now.edge ?? 0) >= 0 ? 'pos' : 'neg'}>Edge {signedPct(d.now.edge)}</span>} />
        <StatCard k="Best price now" v={fmtOdds(bestNow?.odds)} s={bestNow ? <><span className={(bestNow.edge ?? 0) >= 0 ? 'pos' : 'neg'}>Edge {signedPct(bestNow.edge)}</span> · {bestNow.who}</> : '–'} />
      </section>

      <section className="card" style={{ padding: 18 }}>
        <div className="sec-h"><h2>Price since booker started tracking it</h2></div>
        <LineChart height={260}
          series={[{ name: 'SportyBet', color: 'var(--ink)', points: hist, step: true }]}
          refs={fair != null ? [{ y: fair, label: `Fair price ${fmtOdds(fair)}`, color: 'var(--br)', dashed: true, shadeAbove: true }] : []}
          markers={pub != null && d.published.ms ? [{ x: d.published.ms, y: pub, label: `Published ${fmtOdds(pub)}`, color: 'var(--br)' }] : []}
          fmtY={(v) => v.toFixed(2)} fmtX={(v) => new Date(v).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
          empty="booker records the price on every scan once a pick is published. The line appears after the next scan." />
        <p className="t3" style={{ fontSize: 12, margin: '6px 0 0' }}>Shaded: the value zone above the fair price. Prices are stored only when they change.</p>
      </section>

      <div className="price-cols">
        <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '16px 18px 6px' }}>
            <h2 style={{ margin: 0 }}>Compare bookmakers</h2>
            <p className="t3" style={{ fontSize: 13, margin: '4px 0 10px' }}>Same selection, same moment. Booking codes are only available for SportyBet.</p>
          </div>
          <div className="tbl-wrap"><table className="tbl">
            <thead><tr><th>Bookmaker</th><th className="r">Odds</th><th className="r">Implied <Q>The chance the odds imply: 1 ÷ odds (before removing the bookmaker’s margin).</Q></th><th className="r">Edge</th><th className="r">Action</th></tr></thead>
            <tbody>
              {now != null && (
                <tr className="hl"><td><b>SportyBet</b></td><td className="r mono">{fmtOdds(now)}</td><td className="r tnum">{Math.round(100 / now)}%</td>
                  <td className={`r tnum ${(d.now.edge ?? 0) >= 0 ? 'pos' : 'neg'}`}>{signedPct(d.now.edge)}</td>
                  <td className="r">{(d.now.edge ?? -1) > 0 ? <button className="btn sm" type="button" disabled={!!inSlip}
                    onClick={() => { basket.add({ ...p, odds: now, edge: d.now.edge, winProb: d.winProb ?? undefined, modelProb: d.modelProb } as Pick); toast('Added to your booking slip', 'ok') }}>{inSlip ? 'In slip' : 'Add to slip'}</button> : <span className="t3">No value</span>}</td></tr>
              )}
              {d.compare.books.map((b, i) => (
                <tr key={b.book}><td>{b.book} {i === 0 && <span className="badge b-pos">Best</span>}</td><td className="r mono">{fmtOdds(b.odds)}</td>
                  <td className="r tnum">{Math.round(b.implied * 100)}%</td>
                  <td className={`r tnum ${(b.edge ?? 0) >= 0 ? 'pos' : 'neg'}`}>{signedPct(b.edge)}</td>
                  <td className="r">{(b.edge ?? -1) > 0 ? <span className="t3">Their site</span> : <span className="t3">No value</span>}</td></tr>
              ))}
            </tbody>
          </table></div>
          {d.compare.note && <p className="t3" style={{ fontSize: 12.5, padding: '10px 18px 14px', margin: 0 }}>{d.compare.note}</p>}
        </section>

        <aside style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {movedInSlip && now != null ? (
            <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span className="eyebrow">Before booking · price check</span>
              <h3 style={{ margin: 0 }}>1 price changed since you added it</h3>
              <div className="bs-warn"><span>{p.fixture.replace(' vs ', ' v ')} · {p.pick}</span><span className="mono">{fmtOdds(movedInSlip.odds)} → {fmtOdds(now)}</span></div>
              <div className="kv"><span>Total odds</span><b className="mono">{fmtOdds(total)} → {fmtOdds(totalNew)}</b></div>
              <div className="kv"><span>Expected return</span><b className="tnum">{signedPct(expOld)} → {signedPct(expNew)}</b></div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn pri sm" type="button" onClick={() => { basket.add({ ...movedInSlip, odds: now, edge: win(movedInSlip) * now - 1 }); toast('New price accepted', 'ok') }}>Accept new price</button>
                <button className="btn sm" type="button" onClick={() => basket.remove(eventId)}>Remove that leg</button>
              </div>
            </section>
          ) : gone ? (
            <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="eyebrow">When the edge closes</span>
              <h3 style={{ margin: 0 }}>No longer value</h3>
              <p className="t2" style={{ fontSize: 13.5, margin: 0 }}>{fmtOdds(pub)} → {fmtOdds(now)} · fair {fmtOdds(fair)}. The price is now worse than fair, so booker withdraws the pick and warns you if it’s in a saved slip. It still counts in the record from the moment it was published.</p>
            </section>
          ) : (
            <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="eyebrow">How to read this</span>
              <p className="t2" style={{ fontSize: 13.5, margin: 0 }}>When a price falls after booker publishes, the market has moved towards the model: a good sign for the pick, but less value left for you. If it falls below the fair price, booker withdraws it.</p>
            </section>
          )}
        </aside>
      </div>
    </>
  )
}
