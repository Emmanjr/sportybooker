// 01 to 04 of my bets: what you actually placed on SportyBet, next to booker's public record. booker
// can't see your SportyBet account, so you mark what you placed. Everything here is private to you and
// comes from /api/bets and /api/history.
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { LineChart } from '../components/LineChart'
import { naira, useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { fmtOdds } from '../lib/format'
import { useToast } from '../lib/toast'
import { Blocks, Card, Chip, StatTile, btn } from '../ui/parts'
import { Betslips } from '../ui/pages/Betslips'

interface Bet {
  id: number; created_ms: number; label: string; source: string; code: string | null
  slip_id: number | null; legs: number | null; odds: number | null; stake: number
  suggested: number | null; status: 'open' | 'won' | 'lost' | 'void'; returned: number | null
}
interface Report {
  bets: Bet[]; placed: number; open: number; won: number; lost: number; staked: number; returned: number
  net: number; roi: number | null; stuck: number | null; aboveSuggestion: number
  bySource: Record<string, { n: number; net: number }>; bigTickets: { n: number; won: number }
  series: { ms: number; net: number }[]; bookerSeries: { ms: number; net: number }[]; bookerStake: number
}
interface SavedSlip {
  id: number; created_ms: number; share_code: string | null; total_odds: number | null
  stake: number | null; status: string; legs: { fixture: string; pick: string }[]
}

const signedNaira = (x: number) => `${x >= 0 ? '+' : '−'}₦${Math.abs(Math.round(x)).toLocaleString()}`
const field = 'h-[46px] w-full rounded-pill border border-line-strong bg-panel px-4 font-semibold'

export default function MyBets({ tab }: { tab?: string }) {
  const [r, setR] = useState<Report | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'open' | 'settled'>('all')
  const [adding, setAdding] = useState(false)
  const [unplaced, setUnplaced] = useState(0)
  const { refresh } = useAccount()
  const toast = useToast()
  const all = tab === 'all'

  const load = useCallback(async () => {
    try { setR(await api<Report>('/api/bets')); setErr(null) } catch (e) { setErr(errorText(e)) }
  }, [])
  useEffect(() => { load() }, [load])

  // Saved tickets still being played that were never marked as placed: they are not counted here yet.
  useEffect(() => {
    api<{ slips: { status: string; placed?: boolean }[] }>('/api/history?limit=200')
      .then((d) => setUnplaced(d.slips.filter((x) => x.status === 'pending' && !x.placed).length))
      .catch(() => setUnplaced(0))
  }, [r])

  async function settle(b: Bet, status: Bet['status']) {
    try { await api(`/api/bets/${b.id}`, { status }, 'PATCH'); await load(); refresh() }
    catch (e) { toast(errorText(e), 'err') }
  }
  async function remove(b: Bet) {
    try {
      await api(`/api/bets/${b.id}`, undefined, 'DELETE')
      await load(); refresh()
      toast("Bet removed. It still counts toward this week's Play safe limits.", 'ok')
    } catch (e) { toast(errorText(e), 'err') }
  }

  const bets = (r?.bets ?? []).filter((b) =>
    filter === 'all' || (filter === 'open' ? b.status === 'open' : b.status !== 'open'))
  const booker = r?.bySource.booker
  const own = r?.bySource.own

  if (tab === 'slips') return <div data-bk><Betslips /></div>

  return (
    <div data-bk className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          {all ? 'All your bets' : 'Your bets'}
        </h1>
        <div className="flex flex-wrap gap-2">
          {!all && r?.placed ? <Link to="/mybets/all" className={btn('secondary', 'md')}>See all</Link> : null}
          {all && <Link to="/mybets" className={btn('secondary', 'md')}>Back</Link>}
          <button type="button" onClick={() => setAdding(true)} className={btn('primary', 'md')}>Add a bet</button>
        </div>
      </div>

      {err && <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>}

      {unplaced > 0 && (
        <p className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">
          {unplaced} saved ticket{unplaced === 1 ? '' : 's'} still being played {unplaced === 1 ? 'is' : 'are'} not
          marked as placed, so {unplaced === 1 ? 'it is' : 'they are'} not counted here or in your limits.{' '}
          <Link to="/mybets/slips" className="underline">Open your betslips</Link> and say whether you placed them.
        </p>
      )}

      {!r ? <Blocks rows={2} height={140} /> : r.placed === 0 ? (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">No bets yet</h2>
          <p className="mt-2 font-medium text-ink-soft">
            After you place a code on SportyBet, tap "Yes, I did" and it shows up here.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/predictions" className={btn('primary', 'md')}>See predictions</Link>
            <button type="button" onClick={() => setAdding(true)} className={btn('secondary', 'md')}>Add a bet</button>
          </div>
        </Card>
      ) : (
        <>
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
            <StatTile tone="lime" value={r.placed} label={`Bet${r.placed === 1 ? '' : 's'}`}
              sub={`${r.open} still playing`} />
            <StatTile tone="mint" delay={0.05} value={naira(r.staked)} label="Staked"
              sub={`Returned ${naira(r.returned)}`} />
            <StatTile delay={0.1} value={signedNaira(r.net)} label={r.net >= 0 ? 'Up overall' : 'Down overall'}
              sub={r.roi != null ? `${r.roi >= 0 ? '+' : ''}${(r.roi * 100).toFixed(1)}% on stake, finished bets` : 'On finished bets'} />
            <StatTile delay={0.15} value={r.stuck == null ? '–' : `${Math.round(r.stuck * 100)}%`}
              label="Kept to the suggested stake"
              sub={r.stuck == null ? 'Shown once bets carry a suggestion'
                : `${r.placed - r.aboveSuggestion} of ${r.placed} bet${r.placed === 1 ? '' : 's'}`} />
          </div>

          {!all && (
            <div className="flex flex-wrap items-start gap-4">
              <Card className="min-w-0 flex-1 basis-[420px]" delay={0.05}>
                <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">You and booker</h2>
                <LineChart zero height={230}
                  series={[
                    { name: 'You, ₦', color: 'var(--color-deep)', points: r.series.map((p) => ({ x: p.ms, y: p.net })) },
                    { name: `Every booker pick at ${naira(r.bookerStake || 1000)}`, color: 'var(--color-green)', points: r.bookerSeries.map((p) => ({ x: p.ms, y: p.net })) },
                  ]}
                  fmtY={(x) => `${x < 0 ? '−' : ''}₦${Math.abs(Math.round(x / 100) * 100).toLocaleString()}`}
                  fmtX={(x) => new Date(x).toLocaleDateString([], { day: 'numeric', month: 'short' })}
                  empty="The comparison appears once a couple of your bets have settled." />
              </Card>

              <Card className="min-w-0 flex-1 basis-[320px]" delay={0.1}>
                <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">What stands out</h2>
                <ul className="flex flex-col gap-2.5 font-semibold">
                  {booker && <li>booker's picks: {booker.n} bet{booker.n === 1 ? '' : 's'}, net <b>{signedNaira(booker.net)}</b>.</li>}
                  {own && <li>Your own picks and changed codes: {own.n} bet{own.n === 1 ? '' : 's'}, net <b>{signedNaira(own.net)}</b>.</li>}
                  {r.bigTickets.n > 0 && (
                    <li>Your 5-match-and-up tickets have won {r.bigTickets.won} of {r.bigTickets.n}. Long
                      accumulators lose most of the time, even with value in every leg.</li>
                  )}
                  {r.aboveSuggestion > 0 && (
                    <li>{r.aboveSuggestion} stake{r.aboveSuggestion === 1 ? ' was' : 's were'} above booker's
                      suggestion. A bigger stake does not raise the chance of winning.</li>
                  )}
                </ul>
              </Card>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Bets</h2>
            <div className="flex gap-1 rounded-pill bg-panel p-1">
              {([['all', 'All'], ['open', 'Playing'], ['settled', 'Finished']] as const).map(([v, l]) => (
                <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}
                  className={`h-[38px] rounded-pill px-4 font-bold ${filter === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>

          {bets.length === 0 ? (
            <Card><p className="font-medium text-ink-soft">No bets in this view.</p></Card>
          ) : (
            <div className="overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
              <table className="w-full text-left" style={{ minWidth: 820 }}>
                <thead>
                  <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
                    <th className="px-4 py-3">Bet</th>
                    <th className="px-4 py-3">Placed</th>
                    <th className="px-4 py-3">From</th>
                    <th className="px-4 py-3 text-right">Odds</th>
                    <th className="px-4 py-3 text-right">Stake</th>
                    <th className="px-4 py-3 text-right">Return</th>
                    <th className="px-4 py-3">Result</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {bets.map((b) => (
                    <tr key={b.id} className="border-b border-line font-semibold last:border-0 hover:bg-panel-quiet">
                      <th scope="row" className="px-4 py-3 text-left font-bold">
                        {b.label}
                        {b.code && <span className="block text-sm font-semibold tracking-wider text-ink-soft">{b.code}</span>}
                      </th>
                      <td className="px-4 py-3 tabular-nums">
                        {new Date(b.created_ms).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
                      </td>
                      <td className="px-4 py-3">
                        <Chip tone={b.source === 'booker' ? 'lime' : 'quiet'}>
                          {b.source === 'booker' ? "booker's" : 'Your own'}
                        </Chip>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{fmtOdds(b.odds)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {naira(b.stake)}
                        {b.suggested ? <span className="block text-sm font-medium text-ink-soft">suggested {naira(b.suggested)}</span> : null}
                      </td>
                      <td className={`px-4 py-3 text-right tabular-nums ${b.status === 'won' ? 'text-green' : ''}`}>
                        {b.returned != null ? naira(b.returned) : '–'}
                      </td>
                      <td className="px-4 py-3">
                        {b.status === 'open' ? (
                          b.slip_id ? <Chip>Playing</Chip> : (
                            <span className="flex gap-1.5">
                              <button type="button" onClick={() => settle(b, 'won')} className={btn('secondary', 'sm')}>Won</button>
                              <button type="button" onClick={() => settle(b, 'lost')} className={btn('secondary', 'sm')}>Lost</button>
                            </span>
                          )
                        ) : (
                          <Chip tone={b.status === 'won' ? 'green' : b.status === 'lost' ? 'coral' : 'quiet'}>
                            {b.status === 'won' ? 'Won' : b.status === 'lost' ? 'Lost' : 'Void'}
                          </Chip>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button type="button" aria-label={`Remove ${b.label}`} onClick={() => remove(b)}
                          className="grid h-9 w-9 place-items-center rounded-pill text-ink-soft hover:bg-panel-quieter">✕</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="font-semibold text-ink-soft">
            <strong className="font-extrabold">Pasted a code?</strong> Mark it won or lost here yourself.
            Slips booked in booker settle on their own.
          </p>
        </>
      )}

      {adding && <AddBet onDone={() => { load(); refresh() }} onClose={() => setAdding(false)} />}

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}

/** 03-add-a-bet. */
function AddBet({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [how, setHow] = useState<'slip' | 'code'>('slip')
  const [slips, setSlips] = useState<SavedSlip[]>([])
  const [slipId, setSlipId] = useState<number | null>(null)
  const [code, setCode] = useState('')
  const [stake, setStake] = useState(1000)
  const [odds, setOdds] = useState('')
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    api<{ slips: SavedSlip[] }>('/api/history?limit=40').then((d) => {
      const withCode = d.slips.filter((s) => s.share_code)
      setSlips(withCode)
      if (withCode[0]) {
        setSlipId(withCode[0].id)
        setStake(withCode[0].stake || 1000)
        setOdds(withCode[0].total_odds?.toFixed(2) ?? '')
      }
    }).catch(() => {})
  }, [])

  async function save(e: FormEvent) {
    e.preventDefault()
    setErr(null)
    try {
      await api('/api/bets', how === 'slip'
        ? { slipId, stake, odds: odds ? +odds : null }
        : { code: code.trim().toUpperCase(), label: `Code ${code.trim().toUpperCase()}`, stake, odds: odds ? +odds : null })
      onDone()
      onClose()
    } catch (x) { setErr(errorText(x)) }
  }

  return (
    <div data-bk role="dialog" aria-modal="true" aria-label="Add a bet"
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[10vh]"
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0"
        style={{ backgroundColor: 'var(--color-scrim)' }} />
      <form onSubmit={save}
        className="relative flex w-full max-w-[520px] flex-col gap-4 rounded-feature bg-panel p-7 shadow-lift bk-pop">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[28px] font-black tracking-[-0.03em]">Add a bet</h2>
          <button type="button" aria-label="Close" onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-pill text-ink-soft hover:bg-panel-quieter">✕</button>
        </div>

        <div className="flex gap-1 self-start rounded-pill bg-panel-quieter p-1">
          {([['slip', 'From a slip'], ['code', 'Paste a code']] as const).map(([v, l]) => (
            <button key={v} type="button" aria-pressed={how === v} onClick={() => setHow(v)}
              className={`h-[38px] rounded-pill px-4 font-bold ${how === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
              {l}
            </button>
          ))}
        </div>

        {how === 'slip' ? (
          slips.length ? (
            <label className="flex flex-col gap-1 font-bold">Slip
              <select className={field} value={slipId ?? ''} onChange={(e) => {
                const s = slips.find((x) => x.id === +e.target.value)
                setSlipId(+e.target.value)
                if (s) { setOdds(s.total_odds?.toFixed(2) ?? ''); if (s.stake) setStake(s.stake) }
              }}>
                {slips.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.share_code}, {s.legs.length} match{s.legs.length === 1 ? '' : 'es'} at {s.total_odds?.toFixed(2)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="font-medium text-ink-soft">No saved slips with a booking code yet. Paste a code instead.</p>
          )
        ) : (
          <label className="flex flex-col gap-1 font-bold">SportyBet code
            <input className={`${field} tracking-[0.12em]`} value={code} required maxLength={20}
              placeholder="BK9F3T6R" onChange={(e) => setCode(e.target.value.toUpperCase())} />
          </label>
        )}

        <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' }}>
          <label className="flex flex-col gap-1 font-bold">Stake you placed (₦)
            <input className={field} type="number" min={1} required value={stake || ''}
              onChange={(e) => setStake(+e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 font-bold">Odds you got
            <input className={field} type="number" step="0.01" min={1.01} value={odds} placeholder="3.26"
              onChange={(e) => setOdds(e.target.value)} />
          </label>
        </div>

        {err && <p className="rounded-panel bg-coral px-4 py-3 font-semibold text-coral-ink">{err}</p>}

        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={how === 'slip' && !slipId} className={btn('primary', 'lg')}>Save bet</button>
          <button type="button" onClick={onClose} className={btn('secondary', 'lg')}>Cancel</button>
        </div>
        <p className="text-[15px] font-medium text-ink-soft">
          Bets from a saved slip settle on their own. A pasted code you mark won or lost yourself.
        </p>
      </form>
    </div>
  )
}
