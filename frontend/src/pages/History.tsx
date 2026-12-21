import { useCallback, useEffect, useState } from 'react'
import { OutcomeWhy } from '../components/Research'
import { AsyncButton, CopyButton, Empty, Msg, Stat, type MsgTone } from '../components/ui'
import { api, errorText } from '../lib/api'
import { KIND, money, pct, sgn, tone, when } from '../lib/format'

interface Leg { result: string; fixture: string; league?: string; start_ms?: number; pick: string; market: string; odds: number | null; score?: string; model_prob?: number | null }
interface SlipRow { id: number; status: string; kind: string; created_ms: number; total_odds?: number; share_code?: string; stake?: number | null; payout_factor?: number | null; placed?: boolean; legs: Leg[] }
interface Summary { slips: number; slipsSettled: number; slipsWon: number; slipHitRate: number | null; slipModelExpected: number | null; legsSettled: number; legsWon: number; legHitRate: number | null; legModelExpected: number | null; staked: number; openStaked?: number; profit: number; roi: number | null }
interface HistoryData { summary: Summary; slips: SlipRow[]; db: string }

const vs = (a: number | null, b: number | null) => (a == null || b == null ? '' : `· model expected ${pct(b, 0)}`)

function StakeInput({ slip, onSaved }: { slip: SlipRow; onSaved: () => void }) {
  const [v, setV] = useState(slip.stake != null ? String(slip.stake) : '')
  useEffect(() => setV(slip.stake != null ? String(slip.stake) : ''), [slip.stake])
  return (
    <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>Stake{' '}
      <input className="stake-in" type="number" min="1" placeholder="₦ amount" aria-label="Stake you placed" value={v} onChange={(e) => setV(e.target.value)}
        onBlur={async () => {
          const n = Number(v)
          if ((n > 0 ? n : null) === (slip.stake ?? null)) return
          try { await api(`/api/history/${slip.id}`, { stake: n > 0 ? n : null }, 'PATCH') } catch { /* reload shows the saved value */ }
          onSaved()
        }} />
    </label>
  )
}

/** What Live is seeing for a slip that history still calls pending: the settle job runs on a schedule, so
 *  a finished game would otherwise read "pending" here and "Won" there. Same words, marked provisional. */
const LIVE_BADGE: Record<string, { badge: string; label: string; title: string }> = {
  won: { badge: 'won', label: 'won (confirming)', title: 'Every leg is through on the live score. The final result is confirmed when booker settles it.' },
  lost: { badge: 'lost', label: 'lost (confirming)', title: 'A leg is already lost on the live score. Confirmed when booker settles it.' },
  live: { badge: 'pending', label: 'in play', title: 'At least one game is being played right now.' },
  'in progress': { badge: 'pending', label: 'in play', title: 'Some games have been played; others are still to come.' },
}

interface LiveSlip { id: number; liveStatus: string }

export default function History({ active }: { active: boolean }) {
  const [data, setData] = useState<HistoryData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: MsgTone; text: string } | null>(null)
  const [liveSlips, setLiveSlips] = useState<LiveSlip[] | null>(null)
  const [liveErr, setLiveErr] = useState(false)
  const load = useCallback(async () => {
    try { setData(await api<HistoryData>('/api/history')); setError(null) } catch (e) { setError(errorText(e)) }
  }, [])
  useEffect(() => { if (active) load() }, [active, load])
  useEffect(() => {
    if (!active) return
    let dead = false
    api<{ slips: LiveSlip[] }>('/api/live')
      .then((d) => { if (!dead) { setLiveSlips(d.slips); setLiveErr(false) } })
      .catch(() => { if (!dead) { setLiveSlips(null); setLiveErr(true) } })
    return () => { dead = true }
  }, [active])
  const liveOf = (id: number) => {
    const found = liveSlips?.find((x) => x.id === id)
    return found ? LIVE_BADGE[found.liveStatus] : undefined
  }

  if (!data) return (
    <section className="full"><div className="results">
      {error ? <Msg tone="err">{error}</Msg> : (
        <>
          <span className="t3" style={{ fontSize: 13 }}>Loading your tickets…</span>
          {[0, 1, 2].map((i) => <div key={i} className="sk" style={{ height: 96, borderRadius: 12 }} />)}
        </>
      )}
    </div></section>
  )
  const s = data.summary
  return (
    <section className="full">
      <div className="results">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <h3 style={{ flex: 1 }}>Your slips</h3>
          <AsyncButton className="primary" busyLabel="Checking…" onClick={async () => {
            try {
              const r = await api<{ checked: number; legsSettled: number; slipsSettled: number }>('/api/history/settle', {})
              setMsg({ tone: r.legsSettled ? 'ok' : 'note', text: `Checked ${r.checked} finished leg(s): ${r.legsSettled} settled, ${r.slipsSettled} slip(s) closed.`
                + (r.checked && !r.legsSettled ? ' Results usually appear a few hours after full time.' : '') })
              await load()
            } catch (e) { setMsg({ tone: 'err', text: errorText(e) }) }
          }}>Check results</AsyncButton>
        </div>
        {error && <Msg tone="err">{error}</Msg>}
        {msg && <Msg tone={msg.tone}>{msg.text}</Msg>}
        <div className="stats">
          <Stat k="Slips" v={s.slips} s={`${s.slipsSettled} settled`} />
          <Stat k="Slips won" v={pct(s.slipHitRate, 0)} s={`${s.slipsWon}/${s.slipsSettled} ${vs(s.slipHitRate, s.slipModelExpected)}`} />
          <Stat k="Legs won" v={pct(s.legHitRate, 0)} s={`${s.legsWon}/${s.legsSettled} ${vs(s.legHitRate, s.legModelExpected)}`} />
          <Stat k="Profit" v={s.staked ? (s.profit >= 0 ? '+' : '') + money(s.profit) : '–'} vClass={s.staked ? tone(s.profit) : ''}
            s={s.staked ? `staked ${money(s.staked)} · ROI ${sgn(s.roi)}${s.openStaked ? ` · ${money(s.openStaked)} still in play` : ''}`
              : s.openStaked ? `${money(s.openStaked)} staked on slips still in play · profit shows when they settle` : 'add a stake to a slip to track profit'} />
        </div>
        {liveErr && <Msg tone="note">Couldn’t reach the live scores, so these show their saved status only.</Msg>}
        {data.slips.length ? data.slips.map((sl, i) => (
          <div key={sl.id} className="panel rise" style={{ '--i': Math.min(i, 8) } as React.CSSProperties}>
            <div className="card-h">
              <span className={`badge ${liveOf(sl.id)?.badge ?? sl.status}`}
                title={liveOf(sl.id)?.title ?? undefined}>{liveOf(sl.id)?.label ?? sl.status}</span>
              <b>#{sl.id} {KIND[sl.kind] ?? sl.kind}</b>
              <span className="sub">{when(sl.created_ms)}</span>
              <span><b>{sl.total_odds ? sl.total_odds.toFixed(2) : '–'}</b><span className="sub">x</span></span>
              {sl.share_code && <CopyButton className="chip" text={sl.share_code} />}
              <span className="grow" />
              <StakeInput slip={sl} onSaved={load} />
              {sl.placed ? <span className="badge won" title="Counted on My bets and in your Play safe limits">Placed</span>
                : sl.status === 'pending' && (
                  <button className="ghost" type="button" disabled={!sl.stake}
                    title={sl.stake ? 'Add this slip to My bets so it counts towards your limits' : 'Enter the stake you placed first'}
                    onClick={async () => {
                      try { await api('/api/bets', { slipId: sl.id, stake: sl.stake }); setMsg({ tone: 'ok', text: `Slip #${sl.id} added to My bets.` }) }
                      catch (e) { setMsg({ tone: 'err', text: errorText(e) }) }
                      load()
                    }}>I placed this</button>
                )}
              {sl.payout_factor != null && sl.stake ? (
                <span className={sl.payout_factor >= 1 ? 'pos' : 'neg'}>{sl.payout_factor >= 1 ? '+' : ''}{money(sl.stake * sl.payout_factor - sl.stake)}</span>
              ) : null}
              <button className="ghost" onClick={async () => {
                if (!confirm(`Delete slip #${sl.id} from history?`)) return
                try { await api(`/api/history/${sl.id}`, undefined, 'DELETE') } catch { /* already gone */ }
                load()
              }}>Delete</button>
            </div>
            <div className="tablewrap"><table><tbody>{sl.legs.map((l, i) => (
              <tr key={i}>
                <td style={{ width: 90 }}><span className={`badge ${l.result}`}>{l.result}</span></td>
                <td className="wrap"><div className="fx">{l.fixture}</div><div className="sub">{l.league ?? ''}{l.start_ms ? ' · ' + when(l.start_ms) : ''}</div></td>
                <td className="wrap"><div>{l.pick}</div><div className="sub">{l.market}</div></td>
                <td className="num"><b>{l.odds != null ? l.odds.toFixed(2) : '–'}</b></td>
                <td className="num">{l.score ? <b>{l.score}</b> : <span className="sub">–</span>}</td>
                <td className="num sub wide">{l.model_prob != null ? 'model ' + pct(l.model_prob, 0) : ''}</td>
                <td className="num">{(l.result === 'won' || l.result === 'lost') && <OutcomeWhy leg={l} />}</td>
              </tr>
            ))}</tbody></table></div>
          </div>
        )) : (
          <Empty title="No slips yet">Slips you book (or “Track only”) from Build, Tickets or Rollover show up here, along with slips booked
            from the command line. Press <b>Check results</b> after the games to settle them.</Empty>
        )}
        <div className="scan">Stored in {data.db}</div>
      </div>
    </section>
  )
}
