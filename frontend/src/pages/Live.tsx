// Live: published predictions in play (and kicking off soon), plus your own booked or tracked tickets, with
// scores from SportyBet's live feed. Refreshes every 30 s while open.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { EmptyState, ICONS, PageHead, kickoff, pct0, signedPct } from '../components/bk'
import { celebrate } from '../components/fx'
import { EASE_OUT, ScoreFlip, useBookerReducedMotion } from '../components/motion'
import { CopyButton } from '../components/ui'
import { api, errorText } from '../lib/api'
import { KIND, fmtOdds, fmtTotal } from '../lib/format'
import { useStatus } from '../lib/status'

const REFRESH_MS = 30_000

interface LiveState { phase: string; minute?: string; score?: string; state?: string | null; provisional?: boolean; locked?: boolean }
interface LivePred { eventId: string; fixture: string; league: string; market: string; pick: string; odds: number; winProb: number | null; edge: number | null; startMs: number; live: LiveState }
interface LiveLeg { fixture: string; league?: string; pick: string; market: string; odds: number | null; start_ms: number; live: LiveState }
interface LiveSlip { id: number; kind: string; share_code?: string; total_odds?: number; placed?: boolean; stake?: number | null; liveStatus: string; legsWon: number; legsLive: number; legs: LiveLeg[] }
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

function matchPct(l: LiveState): number | null {
  if (l.phase === 'ended' || l.phase === 'settled') return 100
  if (l.phase !== 'live') return null
  const m = (l.minute ?? '').toUpperCase()
  if (m.includes('HT')) return 50
  const num = parseInt(m, 10)
  if (Number.isNaN(num)) return 12
  return Math.max(4, Math.min(100, (num / 90) * 100))
}

function Clock({ l, startMs }: { l: LiveState; startMs: number }) {
  if (l.phase === 'live') return <span className="badge b-solid-neg"><span className="live-dot" style={{ background: 'currentColor', width: 6, height: 6 }} />{l.minute || 'LIVE'}</span>
  if (l.phase === 'upcoming') { const k = kickoff(startMs); return <span className="t3 tnum" style={{ fontSize: 12 }}>{k.day} {k.time}</span> }
  if (l.phase === 'settled' || l.phase === 'ended') return <span className="badge b-neu">FT</span>
  return <span className="badge b-inf">{l.phase === 'starting' ? 'Kick-off' : 'Awaiting'}</span>
}

export default function Live() {
  const [data, setData] = useState<LiveData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { setLiveCount } = useStatus()
  const reduced = useBookerReducedMotion()
  const prevWon = useRef<Set<string> | null>(null)

  const load = useCallback(async () => {
    try {
      const d = await api<LiveData>('/api/live')
      // Celebrate softly when a tracked/published pick transitions to Won while watching Live.
      const wonNow = new Set<string>()
      ;(d.predictions ?? []).forEach((p) => { if (status(p.live)[0] === 'Won') wonNow.add(`p:${p.eventId}`) })
      d.slips.forEach((s) => s.legs.forEach((l, idx) => { if (status(l.live)[0] === 'Won') wonNow.add(`s:${s.id}:${idx}`) }))
      if (prevWon.current) {
        for (const k of wonNow) {
          if (!prevWon.current.has(k)) { celebrate(); break }
        }
      }
      prevWon.current = wonNow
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
      <AnimatePresence mode="wait">
        {goal && (
          <motion.div
            className="card bk-flash live-banner"
            key={goal.eventId + goal.live.score}
            initial={reduced ? false : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: EASE_OUT }}
          >
            <span className="live-dot" />
            <b>{goal.fixture}</b>
            <ScoreFlip score={goal.live.score ?? ''} className="tnum" style={{ fontWeight: 700 }} />
            <span className="t3">{goal.live.minute}</span>
            <span style={{ flex: 1 }} />
            <span className={`badge ${status(goal.live)[1]}`}>{goal.pick}: {status(goal.live)[0]}</span>
          </motion.div>
        )}
      </AnimatePresence>
      {!data && !error ? <div className="sk" style={{ height: 240, borderRadius: 12 }} /> : data && (
        <div className="rec-cols">
          <section style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            <div className="sec-h"><h2>Predictions in play</h2><span className="t3" style={{ fontSize: 13 }}>Kicked off in the last 3 hours, or starting in the next 3</span></div>
            {preds.length ? (
              <div className="held-grid stagger" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
                {preds.map((p) => {
                  const [label, cls] = status(p.live)
                  const prog = matchPct(p.live)
                  return (
                    <Link key={p.eventId} to={`/match/${encodeURIComponent(p.eventId)}`} className={`card live-card${cls === 'b-pos' && p.live.phase === 'live' ? ' on-track' : ''}`}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                        <span className="t3" style={{ fontSize: 12 }}>{p.league}</span><Clock l={p.live} startMs={p.startMs} />
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                        <b style={{ fontSize: 15 }}>{p.fixture}</b>
                        {p.live.score && <ScoreFlip score={p.live.score} className="tnum" style={{ fontSize: 22, fontFamily: 'var(--f-head)', fontWeight: 700 }} />}
                      </div>
                      {prog != null && (
                        <div className="live-prog" aria-label={`Match progress ${Math.round(prog)}%`}>
                          <span className={p.live.phase === 'live' ? 'running' : ''} style={{ width: `${prog}%` }} />
                        </div>
                      )}
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', padding: '8px 10px', background: 'var(--sf2)', borderRadius: 8 }}>
                        <span style={{ fontSize: 13 }}><b>{p.pick}</b> <span className="mono t2">@ {fmtOdds(p.odds)}</span> <span className="t3">· {pct0(p.winProb)} · {signedPct(p.edge)}</span></span>
                        <span className={`badge ${cls}`}>{label}{p.live.provisional ? '?' : ''}</span>
                      </div>
                    </Link>
                  )
                })}
              </div>
            ) : (
              <section className="card"><EmptyState scene="stadium" title="No predictions in play" icon={ICONS.live}>
                <p>Published predictions show up here from three hours before kick-off until they finish.</p>
                <Link className="btn" to="/predictions">See upcoming predictions</Link>
              </EmptyState></section>
            )}
          </section>
          <section style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            <div className="sec-h"><h2>Your saved tickets</h2><span className="t3" style={{ fontSize: 13 }}>{data.slips.length} open · {data.slips.filter((s) => s.placed).length} placed</span></div>
            {data.slips.length ? data.slips.map((s) => (
              <article key={s.id} className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <b>#{s.id} {KIND[s.kind] ?? s.kind}</b>
                  {s.share_code && <CopyButton className="chip" text={s.share_code} />}
                  <span className="tnum"><b>{s.total_odds ? fmtTotal(s.total_odds) : '–'}</b></span>
                  {s.placed ? <span className="badge won" title="On My bets">Placed</span>
                    : <Link className="t3" style={{ fontSize: 12 }} to="/record/tickets" title="Saved, but not marked as placed: it isn't on My bets or in your limits">Not marked placed</Link>}
                  <span style={{ flex: 1 }} />
                  <span className="t3" style={{ fontSize: 12 }}>{s.legsWon}/{s.legs.length} through{s.legsLive ? ` · ${s.legsLive} live` : ''}</span>
                </div>
                {s.legs.map((l, i) => {
                  const [label, cls] = status(l.live)
                  return (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto auto', gap: 10, alignItems: 'center', fontSize: 13, borderTop: '1px solid var(--bd)', paddingTop: 8 }}>
                      <span style={{ minWidth: 0 }}><b>{l.fixture}</b><br /><span className="t3">{l.pick} · {l.market}</span></span>
                      {l.live.score ? <ScoreFlip score={l.live.score} className="tnum" style={{ fontWeight: 700 }} /> : <Clock l={l.live} startMs={l.start_ms} />}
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
