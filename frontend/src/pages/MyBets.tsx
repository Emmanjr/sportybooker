// My bets (docs/design-features/MyBets): bets you placed on SportyBet, tracked next to booker's public record.
// booker can't see your SportyBet account, so you mark what you placed: from a saved slip, or by pasting a code.
import { Link } from 'react-router-dom'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { EmptyState, ICONS, Icon, PageHead, Seg, StatCard } from '../components/bk'
import { LineChart } from '../components/LineChart'
import { naira, useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { fmtOdds } from '../lib/format'
import { useToast } from '../lib/toast'

interface Bet { id: number; created_ms: number; label: string; source: string; code: string | null; slip_id: number | null; legs: number | null
  odds: number | null; stake: number; suggested: number | null; status: 'open' | 'won' | 'lost' | 'void'; returned: number | null }
interface Report {
  bets: Bet[]; placed: number; open: number; won: number; lost: number; staked: number; returned: number; net: number; roi: number | null
  stuck: number | null; aboveSuggestion: number; bySource: Record<string, { n: number; net: number }>; bigTickets: { n: number; won: number }
  series: { ms: number; net: number }[]; bookerSeries: { ms: number; net: number }[]; bookerStake: number
}
interface SavedSlip { id: number; created_ms: number; share_code: string | null; total_odds: number | null; stake: number | null; status: string; legs: { fixture: string; pick: string }[] }

const signedNaira = (x: number) => `${x >= 0 ? '+' : '−'}₦${Math.abs(Math.round(x)).toLocaleString()}`

function AddBet({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [how, setHow] = useState<'slip' | 'code'>('slip')
  const [slips, setSlips] = useState<SavedSlip[]>([])
  const [slipId, setSlipId] = useState<number | null>(null)
  const [code, setCode] = useState('')
  const [stake, setStake] = useState<number>(1000)
  const [odds, setOdds] = useState<string>('')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    api<{ slips: SavedSlip[] }>('/api/history?limit=40').then((d) => {
      const withCode = d.slips.filter((s) => s.share_code)
      setSlips(withCode)
      if (withCode[0]) { setSlipId(withCode[0].id); setStake(withCode[0].stake || 1000); setOdds(withCode[0].total_odds?.toFixed(2) ?? '') }
    }).catch(() => {})
  }, [])
  const chosen = slips.find((s) => s.id === slipId)
  async function save(e: FormEvent) {
    e.preventDefault(); setErr(null)
    try {
      await api('/api/bets', how === 'slip'
        ? { slipId, stake, odds: odds ? +odds : null }
        : { code: code.trim().toUpperCase(), label: `Code ${code.trim().toUpperCase()}`, stake, odds: odds ? +odds : null })
      onDone(); onClose()
    } catch (x) { setErr(errorText(x)) }
  }
  return (
    <div className="modal-wrap" role="dialog" aria-modal="true" aria-label="Add a bet">
      <div className="scrim" onClick={onClose} aria-hidden />
      <form className="card modal" onSubmit={save}>
        <div className="sec-h"><h2>Add a bet</h2><button className="btn ghost sm icon" type="button" aria-label="Close" onClick={onClose}><Icon d={ICONS.x} size={14} /></button></div>
        <Seg<'slip' | 'code'> label="Source" value={how} onChange={setHow} options={[['slip', 'From a saved slip'], ['code', 'Paste a code']]} />
        {how === 'slip' ? (
          slips.length ? (
            <label className="fld"><span className="lab">Slip</span>
              <select className="inp" value={slipId ?? ''} onChange={(e) => { const s = slips.find((x) => x.id === +e.target.value); setSlipId(+e.target.value); if (s) { setOdds(s.total_odds?.toFixed(2) ?? ''); if (s.stake) setStake(s.stake) } }}>
                {slips.map((s) => <option key={s.id} value={s.id}>{s.share_code} · {s.legs.length} legs · {s.total_odds?.toFixed(2)}× · {new Date(s.created_ms).toLocaleDateString([], { day: 'numeric', month: 'short' })}</option>)}
              </select>
              {chosen && <span className="t3" style={{ fontSize: 12 }}>{chosen.legs.map((l) => `${l.fixture.split(' vs ')[0]} ${l.pick}`).join(' · ')}</span>}
            </label>
          ) : <p className="t3">No saved slips with a booking code yet. Paste a code instead.</p>
        ) : (
          <label className="fld"><span className="lab">SportyBet code</span><input className="inp mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="BK9F3T6R" required maxLength={20} /></label>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <label className="fld"><span className="lab">Stake you placed</span><span className="inp-pre"><span>₦</span><input className="inp tnum" type="number" min={1} value={stake || ''} onChange={(e) => setStake(+e.target.value)} required /></span></label>
          <label className="fld"><span className="lab">Odds you got</span><input className="inp mono" type="number" step="0.01" min={1.01} value={odds} onChange={(e) => setOdds(e.target.value)} placeholder="3.26" /></label>
        </div>
        {err && <div className="note-box neg">{err}</div>}
        <button className="btn pri" type="submit" disabled={how === 'slip' && !slipId}>Save bet <span className="kbd">⌘↵</span></button>
        <p className="t3" style={{ fontSize: 12, margin: 0 }}>Bets from a saved slip settle on their own. Pasted codes: mark them won or lost here.</p>
      </form>
    </div>
  )
}

export default function MyBets() {
  const [r, setR] = useState<Report | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'open' | 'settled'>('all')
  const [adding, setAdding] = useState(false)
  const { refresh } = useAccount()
  const toast = useToast()
  const load = useCallback(async () => { try { setR(await api<Report>('/api/bets')); setErr(null) } catch (e) { setErr(errorText(e)) } }, [])
  useEffect(() => { load() }, [load])
  // Saved tickets still being played that were never marked as placed: they're not counted here yet.
  const [unplaced, setUnplaced] = useState(0)
  useEffect(() => {
    api<{ slips: { status: string; placed?: boolean }[] }>('/api/history?limit=200')
      .then((d) => setUnplaced(d.slips.filter((x) => x.status === 'pending' && !x.placed).length)).catch(() => setUnplaced(0))
  }, [r])

  async function settle(b: Bet, status: Bet['status']) {
    try { await api(`/api/bets/${b.id}`, { status }, 'PATCH'); await load(); refresh() } catch (e) { toast(errorText(e), 'err') }
  }
  async function remove(b: Bet) {
    try { await api(`/api/bets/${b.id}`, undefined, 'DELETE'); await load(); refresh(); toast('Bet removed. It still counts toward this week’s Play safe limits.', 'ok') } catch (e) { toast(errorText(e), 'err') }
  }

  const bets = (r?.bets ?? []).filter((b) => filter === 'all' || (filter === 'open' ? b.status === 'open' : b.status !== 'open'))
  const booker = r?.bySource.booker, own = r?.bySource.own
  return (
    <>
      <PageHead eyebrow="Private to you · last 30 days" title="My bets"
        sub="Bets you placed on SportyBet, tracked next to booker’s public record. booker can’t see your SportyBet account, so you mark what you placed.">
        <button className="btn pri" type="button" onClick={() => setAdding(true)}>Add a bet</button>
      </PageHead>
      {err && <div className="note-box neg">{err}</div>}
      {unplaced > 0 && (
        <div className="note-box">You have {unplaced} saved ticket{unplaced === 1 ? '' : 's'} still being played that {unplaced === 1 ? 'isn’t' : 'aren’t'} marked as placed, so {unplaced === 1 ? 'it isn’t' : 'they aren’t'} counted here or in your limits.{' '}
          <Link to="/record/tickets">Open Your tickets</Link> and press <b>I placed this</b> on any you actually bet.</div>
      )}
      <section className="grid-stats stagger">
        <StatCard k="Bets placed" v={r ? r.placed : '…'} s={r ? <>{r.open} open · {r.won} won · <span className="neg">{r.lost} lost</span></> : ''} />
        <StatCard k="Staked" v={naira(r?.staked)} s={`Returned ${naira(r?.returned)}`} />
        <StatCard k="Net" tone={(r?.net ?? 0) >= 0 ? 'pos' : 'neg'} v={r ? signedNaira(r.net) : '–'}
          s={r?.roi != null ? `${r.roi >= 0 ? '+' : ''}${(r.roi * 100).toFixed(1)}% on stake, settled bets` : 'Settled bets only'} />
        <StatCard k="Stuck to suggested stakes" v={r?.stuck == null ? '–' : `${Math.round(r.stuck * 100)}%`}
          s={r?.stuck == null ? 'Shown once bets carry a suggestion' : `${r.aboveSuggestion} bet${r.aboveSuggestion === 1 ? '' : 's'} above the suggestion`}
          help="How often your stake stayed within the stake booker suggested for your bankroll and risk setting." />
      </section>
      <div className="rec-cols">
        <section className="card" style={{ padding: 18 }}>
          <div className="sec-h"><h2>You vs booker’s record</h2></div>
          <LineChart zero height={230}
            series={[
              { name: 'You, ₦', color: 'var(--ink)', points: (r?.series ?? []).map((p) => ({ x: p.ms, y: p.net })) },
              { name: `Every booker pick at ${naira(r?.bookerStake ?? 1000)}`, color: 'var(--br)', points: (r?.bookerSeries ?? []).map((p) => ({ x: p.ms, y: p.net })) },
            ]}
            fmtY={(v) => `${v < 0 ? '−' : ''}₦${Math.abs(Math.round(v / 100) * 100).toLocaleString()}`}
            fmtX={(v) => new Date(v).toLocaleDateString([], { day: 'numeric', month: 'short' })}
            empty="The comparison appears once a couple of your bets have settled." />
        </section>
        <section className="card" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ margin: 0 }}>What stands out</h2>
          {!r || !r.placed ? <p className="t3" style={{ fontSize: 13 }}>Add a few bets to see patterns here.</p> : <>
            {booker && <div className="insight pos">booker picks: {booker.n} bet{booker.n === 1 ? '' : 's'}, net <b>{signedNaira(booker.net)}</b></div>}
            {own && <div className={`insight ${own.net < 0 ? 'neg' : 'pos'}`}>Your own picks and changed codes: {own.n} bet{own.n === 1 ? '' : 's'}, net <b>{signedNaira(own.net)}</b></div>}
            {r.bigTickets.n > 0 && <div className="insight">Your 5+ leg tickets won {r.bigTickets.won} of {r.bigTickets.n}. Long accumulators lose most of the time, even with value in every leg.</div>}
            {r.aboveSuggestion > 0 && <div className="insight">{r.aboveSuggestion} stake{r.aboveSuggestion === 1 ? ' was' : 's were'} above booker’s suggestion. Bigger stakes don’t raise the chance of winning.</div>}
          </>}
        </section>
      </div>
      <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="sec-h" style={{ padding: '14px 16px' }}><h2>Bets</h2>
          <Seg<'all' | 'open' | 'settled'> label="Show" value={filter} onChange={setFilter} options={[['all', 'All'], ['open', 'Open'], ['settled', 'Settled']]} /></div>
        {!bets.length ? (
          <EmptyState title={r?.placed ? 'No bets in this view' : 'No bets yet'} icon={ICONS.mybets}>
            <p>After you place a booking code on SportyBet, tick “I placed this bet” on the slip, or add it here.</p>
            <button className="btn" type="button" onClick={() => setAdding(true)}>Add a bet</button>
          </EmptyState>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <thead><tr><th>Placed</th><th>Bet</th><th>Source</th><th className="r">Odds</th><th className="r">Stake</th><th className="r">Return</th><th>Status</th><th /></tr></thead>
              <tbody>
                {bets.map((b) => (
                  <tr key={b.id}>
                    <td className="tnum">{new Date(b.created_ms).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                    <td><b>{b.label}</b>{b.code && <div className="mono t3" style={{ fontSize: 12 }}>{b.code}</div>}</td>
                    <td><span className={`badge ${b.source === 'booker' ? 'b-pos' : 'b-neu'}`}>{b.source === 'booker' ? 'booker pick' : 'own pick'}</span></td>
                    <td className="r mono">{fmtOdds(b.odds)}</td>
                    <td className="r tnum">{naira(b.stake)}{b.suggested ? <div className="t3" style={{ fontSize: 11 }}>suggested {naira(b.suggested)}</div> : null}</td>
                    <td className={`r tnum ${b.status === 'won' ? 'pos' : ''}`}>{b.returned != null ? naira(b.returned) : '–'}</td>
                    <td>{b.status === 'open'
                      ? (b.slip_id ? <span className="badge b-inf">Open · settles itself</span> : (
                        <span style={{ display: 'inline-flex', gap: 6 }}>
                          <button className="btn sm" type="button" onClick={() => settle(b, 'won')}>Won</button>
                          <button className="btn sm" type="button" onClick={() => settle(b, 'lost')}>Lost</button>
                        </span>))
                      : <span className={`badge ${b.status === 'won' ? 'b-pos' : b.status === 'lost' ? 'b-neg' : 'b-neu'}`}>{b.status === 'won' ? '✓ Won' : b.status === 'lost' ? '✕ Lost' : 'Void'}</span>}</td>
                    <td className="r"><button className="btn ghost sm icon" type="button" aria-label="Remove bet" onClick={() => remove(b)}><Icon d={ICONS.x} size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {adding && <AddBet onDone={() => { load(); refresh() }} onClose={() => setAdding(false)} />}
    </>
  )
}
