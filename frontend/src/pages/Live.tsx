import { useCallback, useEffect, useState } from 'react'
import { CopyButton, Empty, Msg } from '../components/ui'
import { Flash } from '../components/fx'
import { api, errorText } from '../lib/api'
import { KIND, when } from '../lib/format'

const LIVE_STATE: Record<string, string> = {
  winning: 'Winning', losing: 'Losing', level: 'Level', won: 'Won', lost: 'Lost', void: 'Void',
  'half-won': 'Half won', 'half-lost': 'Half lost', unknown: 'Unknown', live: 'Live',
}
const REFRESH_MS = 30_000

interface LiveLeg {
  fixture: string; league?: string; pick: string; market: string; odds: number | null; start_ms: number
  live: { phase: string; minute?: string; score?: string; state?: string; provisional?: boolean }
}
interface LiveSlip {
  id: number; kind: string; share_code?: string; total_odds?: number; liveStatus: string
  legsWon: number; legsLive: number; legs: LiveLeg[]
}
interface LiveData { updated: number; slips: LiveSlip[]; lastSettle?: { at: number; legsSettled: number } | null }

function Phase({ l }: { l: LiveLeg }) {
  const v = l.live
  if (v.phase === 'live') return <span className="badge live">{v.minute || 'LIVE'}</span>
  if (v.phase === 'upcoming') return <span className="sub">{when(l.start_ms)}</span>
  if (v.phase === 'starting') return <span className="badge pending">Kick-off</span>
  if (v.phase === 'awaiting') return <span className="badge pending">Awaiting result</span>
  return <span className="badge">FT</span>
}

export default function Live({ active }: { active: boolean }) {
  const [data, setData] = useState<LiveData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try { setData(await api<LiveData>('/api/live')); setError(null) } catch (e) { setError(errorText(e)) }
  }, [])
  useEffect(() => {
    if (!active) return
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, REFRESH_MS)
    return () => clearInterval(t)
  }, [active, load])

  if (error) return <section className="full"><div className="results"><Msg tone="err">{error}</Msg></div></section>
  if (!data) return <section className="full"><div className="results" /></section>
  const ls = data.lastSettle
  return (
    <section className="full">
      <div className="results">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <h3 style={{ flex: 1 }}>Open tickets</h3>
          <span className="sub">Updated {new Date(data.updated).toLocaleTimeString()} · refreshes every 30s</span>
          <button onClick={load}>Refresh now</button>
        </div>
        <Msg tone="note">
          Scores come from SportyBet's live feed. Finished games are settled automatically every 5 minutes from official
          final scores{ls ? ` (last check ${new Date(ls.at).toLocaleTimeString()}: ${ls.legsSettled} settled)` : ''}.
          “Won” during a game means the pick can no longer lose, e.g. Over 2.5 once three goals are in.
        </Msg>
        {data.slips.length ? data.slips.map((s, i) => (
          <div key={s.id} className="panel rise" style={{ '--i': Math.min(i, 8) } as React.CSSProperties}>
            <div className="card-h">
              <span className={`badge ${s.liveStatus === 'in progress' ? 'pending' : s.liveStatus === 'upcoming' ? '' : s.liveStatus}`}>{s.liveStatus}</span>
              <b>#{s.id} {KIND[s.kind] ?? s.kind}</b>
              {s.share_code && <CopyButton className="chip" text={s.share_code} />}
              <span><b>{s.total_odds ? s.total_odds.toFixed(2) : '–'}</b><span className="sub">x</span></span>
              <span className="grow" />
              <span className="sub">{s.legsWon}/{s.legs.length} through{s.legsLive ? ` · ${s.legsLive} live` : ''}</span>
            </div>
            <div className="tablewrap"><table><tbody>{s.legs.map((l, i) => (
              <tr key={i}>
                <td style={{ width: 110 }}><Phase l={l} /></td>
                <td className="wrap"><div className="fx">{l.fixture}</div><div className="sub">{l.league ?? ''}</div></td>
                <td className="wrap"><div>{l.pick}</div><div className="sub">{l.market}</div></td>
                <td className="num"><b>{l.odds != null ? l.odds.toFixed(2) : '–'}</b></td>
                <td className="num">{l.live.score ? <Flash watch={l.live.score}><b style={{ fontSize: 16 }}>{l.live.score}</b></Flash> : <span className="sub">–</span>}</td>
                <td style={{ width: 120 }}>{l.live.state && (
                  <span className={`badge ${l.live.state}`}>{LIVE_STATE[l.live.state] ?? l.live.state}{l.live.provisional ? '?' : ''}</span>)}</td>
              </tr>
            ))}</tbody></table></div>
          </div>
        )) : (
          <Empty title="No open tickets">Book or track a slip from Build, Tickets or Check code and it appears here with live scores while the games are on.</Empty>
        )}
      </div>
    </section>
  )
}
