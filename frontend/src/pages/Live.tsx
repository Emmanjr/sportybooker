// Live: published predictions in play (and kicking off soon), plus your own booked or tracked tickets, with
// scores from SportyBet's live feed. Refreshes every 30 s while open.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState, ICONS, PageHead, kickoff, pct0, signedPct } from '../components/bk'
import { Flash } from '../components/fx'
import { CopyButton } from '../components/ui'
import { api, errorText } from '../lib/api'
import { KIND } from '../lib/format'
import { useStatus } from '../lib/status'

const REFRESH_MS = 30_000

interface LiveState { phase: string; minute?: string; score?: string; state?: string | null; provisional?: boolean; locked?: boolean }
interface LivePred { eventId: string; fixture: string; league: string; market: string; pick: string; odds: number; winProb: number | null; edge: number | null; startMs: number; live: LiveState }
interface LiveLeg { fixture: string; league?: string; pick: string; market: string; odds: number | null; start_ms: number; live: LiveState }
interface LiveSlip { id: number; kind: string; share_code?: string; total_odds?: number; liveStatus: string; legsWon: number; legsLive: number; legs: LiveLeg[] }
interface LiveData { updated: number; slips: LiveSlip[]; predictions?: LivePred[]; lastSettle?: { at: number; legsSettled: number } | null }

/** The design's pick status: Won / On track / Behind / Level / Lost / Not started. */
function status(l: LiveState): [string, string] {
  if (l.phase === 'settled' || (l.phase === 'ended' && l.state)) {
    const s = l.state ?? ''
    if (s.includes('won')) return ['Won', 'b-pos']
    if (s.includes('lost')) return ['Lost', 'b-neg']
    return ['Void', 'b-neu']
  }
  if (l.phase === 'live') {
    if (l.locked && l.state === 'won') return ['Won', 'b-pos']
    if (l.locked && l.state === 'lost') return ['Lost', 'b-neg']
    if (l.state === 'winning') return ['On track', 'b-pos']
    if (l.state === 'losing') return ['Behind', 'b-neg']
    return ['Level', 'b-neu']
  }
  if (l.phase === 'starting') return ['Kick-off', 'b-inf']
  if (l.phase === 'awaiting' || l.phase === 'ended') return ['Awaiting result', 'b-inf']
  return ['Not started', 'b-neu']
}

function Clock({ l, startMs }: { l: LiveState; startMs: number }) {
  if (l.phase === 'live') return <span className="badge b-solid-neg"><span className="live-dot" style={{ background: '#fff', width: 6, height: 6 }} />{l.minute || 'LIVE'}</span>
  if (l.phase === 'upcoming') { const k = kickoff(startMs); return <span className="t3 tnum" style={{ fontSize: 12 }}>{k.day} {k.time}</span> }
  if (l.phase === 'settled' || l.phase === 'ended') return <span className="badge b-neu">FT</span>
  return <span className="badge b-inf">{l.phase === 'starting' ? 'Kick-off' : 'Awaiting'}</span>
}

export default function Live() {
  const [data, setData] = useState<LiveData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { setLiveCount } = useStatus()
  const load = useCallback(async () => {
    try {
      const d = await api<LiveData>('/api/live')
      setData(d); setError(null)
      setLiveCount((d.predictions ?? []).filter((p) => p.live.phase === 'live').length + d.slips.filter((s) => s.legsLive).length)
    } catch (e) { setError(errorText(e)) }
  }, [setLiveCount])
  useEffect(() => {
    load()
    const t = window.setInterval(() => { if (!document.hidden) load() }, REFRESH_MS)
    return () => window.clearInterval(t)
  }, [load])

  const preds = data?.predictions ?? []
  const inPlay = preds.filter((p) => p.live.phase === 'live')
  const goal = inPlay.find((p) => p.live.score && p.live.score !== '0-0')
  return (
    <>
      <PageHead title={<span style={{ display: 'inline-flex', gap: 12, alignItems: 'center' }}>Live {inPlay.length > 0 && <span className="live-dot" />}</span>}
        sub="Published predictions and your tickets while the games are on. Finished games settle on their own from official final scores.">
        {data && <span className="t3" style={{ fontSize: 12 }}>Updated {new Date(data.updated).toLocaleTimeString()} · every 30 s</span>}
        <button className="btn" type="button" onClick={load}>Refresh now</button>
      </PageHead>
      {error && <div className="note-box neg">{error}</div>}
      {goal && (
        <div className="card bk-flash" style={{ padding: '12px 16px', display: 'flex', gap: 12, alignItems: 'center' }} key={goal.eventId + goal.live.score}>
          <span className="live-dot" />
          <b>{goal.fixture}</b><span className="tnum" style={{ fontWeight: 700 }}>{goal.live.score}</span>
          <span className="t3">{goal.live.minute}</span>
          <span style={{ flex: 1 }} /><span className={`badge ${status(goal.live)[1]}`}>{goal.pick}: {status(goal.live)[0]}</span>
        </div>
      )}
      {!data && !error ? <div className="sk" style={{ height: 240, borderRadius: 12 }} /> : data && (
        <div className="rec-cols">
          <section style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            <div className="sec-h"><h2>Predictions in play</h2><span className="t3" style={{ fontSize: 13 }}>Kicked off in the last 3 hours, or starting in the next 3</span></div>
            {preds.length ? (
              <div className="held-grid stagger" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
                {preds.map((p) => {
                  const [label, cls] = status(p.live)
                  return (
                    <Link key={p.eventId} to={`/match/${encodeURIComponent(p.eventId)}`} className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, textDecoration: 'none', color: 'var(--tx)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                        <span className="t3" style={{ fontSize: 12 }}>{p.league}</span><Clock l={p.live} startMs={p.startMs} />
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                        <b style={{ fontSize: 15 }}>{p.fixture}</b>
                        {p.live.score && <Flash watch={p.live.score}><b className="tnum" style={{ fontSize: 22, fontFamily: 'var(--f-head)' }}>{p.live.score}</b></Flash>}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '8px 10px', background: 'var(--sf2)', borderRadius: 8 }}>
                        <span style={{ fontSize: 13 }}><b>{p.pick}</b> <span className="mono t2">@ {p.odds.toFixed(2)}</span> <span className="t3">· {pct0(p.winProb)} · {signedPct(p.edge)}</span></span>
                        <span className={`badge ${cls}`}>{label}{p.live.provisional ? '?' : ''}</span>
                      </div>
                    </Link>
                  )
                })}
              </div>
            ) : (
              <section className="card"><EmptyState title="No predictions in play" icon={ICONS.live}>
                <p>Published predictions show up here from three hours before kick-off until they finish.</p>
                <Link className="btn" to="/predictions">See upcoming predictions</Link>
              </EmptyState></section>
            )}
          </section>
          <section style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            <div className="sec-h"><h2>Your tickets</h2><span className="t3" style={{ fontSize: 13 }}>{data.slips.length} open</span></div>
            {data.slips.length ? data.slips.map((s) => (
              <article key={s.id} className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <b>#{s.id} {KIND[s.kind] ?? s.kind}</b>
                  {s.share_code && <CopyButton className="chip" text={s.share_code} />}
                  <span className="tnum"><b>{s.total_odds ? s.total_odds.toFixed(2) : '–'}</b><span className="t3">×</span></span>
                  <span style={{ flex: 1 }} />
                  <span className="t3" style={{ fontSize: 12 }}>{s.legsWon}/{s.legs.length} through{s.legsLive ? ` · ${s.legsLive} live` : ''}</span>
                </div>
                {s.legs.map((l, i) => {
                  const [label, cls] = status(l.live)
                  return (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto auto', gap: 10, alignItems: 'center', fontSize: 13, borderTop: '1px solid var(--bd)', paddingTop: 8 }}>
                      <span style={{ minWidth: 0 }}><b>{l.fixture}</b><br /><span className="t3">{l.pick} · {l.market}</span></span>
                      {l.live.score ? <Flash watch={l.live.score}><b className="tnum">{l.live.score}</b></Flash> : <Clock l={l.live} startMs={l.start_ms} />}
                      <span className={`badge ${cls}`}>{label}</span>
                    </div>
                  )
                })}
              </article>
            )) : (
              <div className="card" style={{ padding: 16 }}>
                <p className="t2" style={{ fontSize: 13 }}>No open tickets. Book or track one from <Link to="/accumulators">Accumulators</Link> or <Link to="/check">Check a code</Link> and it shows here with live scores.</p>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  )
}
