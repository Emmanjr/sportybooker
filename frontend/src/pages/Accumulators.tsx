// Accumulators cut from the latest scan's value picks (one ticket, or several that share no match), the
// picks you added yourself, and the older fully custom builders under their own tabs.
import { LongShot } from '../components/LongShot'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { CONF_LABELS, ConfBars, EmptyState, Icon, ICONS, PageHead, Q, Seg, ago, kickoff, pct0, signedPct } from '../components/bk'
import { BookingCode } from '../components/BookingCode'
import { PlacedPrompt } from '../components/PlacedPrompt'
import { RiskPicker } from '../components/RiskPicker'
import { StakeField } from '../components/StakeField'
import { Gauge, celebrate } from '../components/fx'
import { PostToX } from '../components/PostToX'
import { useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { basket, useBasket } from '../lib/basket'
import { useNow } from '../lib/clock'
import { pickWin, startedPicks } from '../lib/slip'
import { riskProfile, suggestStake } from '../lib/staking'
import { useStatus } from '../lib/status'
import { saveImage, ticketCanvas, ticketFile } from '../lib/ticketImage'
import { useToast } from '../lib/toast'
import type { Booking, Pick, Ticket } from '../lib/types'
import Build from './Build'
import { marketName } from './Predictions'

interface AccaResult { tickets: (Ticket & { selections: (Pick & { confidence?: number })[] })[]; poolSize: number; warnings: string[]; scanMs: number | null }
const TARGETS = ['1.5', '2', '3', '5', '10']
const SETTINGS_KEY = 'booker.acca'
interface Settings { mode: 'one' | 'separate'; count: number; target: string; medium: boolean; today: boolean; top5: boolean; bankroll: string; risk: string }
const DEFAULTS: Settings = { mode: 'one', count: 3, target: '3', medium: true, today: false, top5: false, bankroll: '', risk: 'balanced' }

function loadSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') } } catch { return DEFAULTS }
}

function fromPicks(ps: Pick[]): Ticket {
  const total = ps.reduce((a, p) => a * p.odds, 1)
  const win = ps.reduce((a, p) => a * pickWin(p), 1)
  return {
    number: 1, label: 'Your picks', legs: ps.length, totalOdds: total, modelWinProb: ps.length ? win : null,
    bookWinProb: ps.every((p) => p.bookProb != null) ? ps.reduce((a, p) => a * (p.bookProb as number), 1) : null,
    avgEdge: ps.length && ps.every((p) => p.edge != null) ? ps.reduce((a, p) => a + (p.edge as number), 0) / ps.length : null,
    expectedReturn: ps.length ? win * total - 1 : null, selections: ps, booking: null,
  }
}

export function TicketCard({ t, bankroll, risk, onChange, onRemove, i = 0 }: {
  t: Ticket; bankroll: number; risk: string; onChange: (t: Ticket) => void; onRemove?: (p: Pick) => void; i?: number
}) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  // Your stake, typed by you. booker shows what it would suggest but never fills the box in for you, and
  // Play safe checks whatever you enter against your limits.
  const [stake, setStake] = useState('')
  const [bookedWithStake, setBookedWithStake] = useState(false)
  const started = startedPicks(t.selections, useNow())
  const outside = t.selections.filter((p) => p.rulesNote || ((p as Pick & { confidence?: number }).confidence ?? 3) < 3)
  const advice = bankroll > 0 && t.modelWinProb != null ? suggestStake(bankroll, t.modelWinProb, t.totalOdds, riskProfile(risk)) : null
  async function book() {
    setBusy(true)
    try {
      const booking = await api<Booking>('/api/book', {
        region: 'ng', selections: t.selections, kind: 'ticket', totalOdds: t.totalOdds, modelWinProb: t.modelWinProb,
        bookWinProb: t.bookWinProb, stake: Number(stake) > 0 ? Number(stake) : undefined,
      })
      celebrate()
      setBookedWithStake(Number(stake) > 0)
      onChange({ ...t, booking, bookingError: undefined })
    } catch (e) { onChange({ ...t, bookingError: errorText(e) }) } finally { setBusy(false) }
  }
  return (
    <article className="card acc-t" style={{ animationDelay: `${i * 60}ms` }}>
      <div className="head">
        <div>
          <span className="eyebrow">{t.label ?? `Ticket ${t.number}`} · {t.legs} leg{t.legs === 1 ? '' : 's'}</span>
          <div className="acc-t-odds"><span className="odds tnum">{t.totalOdds.toFixed(2)}</span><span className="t3" style={{ marginLeft: 6 }}>total odds</span></div>
          {t.offTarget && <span className="badge b-wrn" style={{ marginTop: 6 }}>Off target</span>}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
          <Gauge value={t.modelWinProb} compare={t.bookWinProb} size={72} />
          <span className="t3" style={{ fontSize: 11, textAlign: 'center' }}>win chance<br />book {pct0(t.bookWinProb)}</span>
        </div>
      </div>
      <div className="acc-legs">
        {t.selections.map((p) => {
          const ko = kickoff(p.startTime)
          const conf = (p as Pick & { confidence?: number }).confidence
          return (
            <div className="acc-leg" key={`${p.eventId}-${p.outcomeId}`}>
              <div style={{ minWidth: 0 }}>
                <Link className="fx" to={`/match/${encodeURIComponent(p.eventId)}`}>{p.fixture}</Link>
                <div className="meta">{ko.day} {ko.time} · {p.league}</div>
                <div style={{ marginTop: 4, fontSize: 13 }}><b>{p.pick}</b> <span className="t3">· {marketName(p.market)}</span></div>
                <div style={{ marginTop: 3, display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, flexWrap: 'wrap' }}>
                  <span className="tnum">win <b>{pct0(pickWin(p))}</b> · model {pct0(p.modelProb)} · book <span className="t2">{pct0(p.bookProb)}</span></span>
                  {conf != null && <ConfBars level={conf} />}
                  {conf != null && conf < 3 && <span className="badge b-wrn">{CONF_LABELS[conf]} confidence</span>}
                </div>
                {p.rulesNote && <div className="t3 wrn" style={{ fontSize: 11.5, marginTop: 3 }}>Outside booker’s published rules: {p.rulesNote}</div>}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                <span className="od">{p.odds.toFixed(2)}</span>
                {p.edge != null && <span className={`tnum ${p.edge >= 0 ? 'pos' : 'neg'}`} style={{ fontSize: 12, fontWeight: 600 }}>{signedPct(p.edge)}</span>}
                {onRemove && !t.booking && <button className="btn ghost sm icon" type="button" aria-label={`Remove ${p.fixture}`} onClick={() => onRemove(p)}><Icon d={ICONS.x} size={14} /></button>}
              </div>
            </div>
          )
        })}
      </div>
      <div className="nums">
        <div><span className="k">Exp. return <Q>If the model is right, the average return per ₦1 staked over many tickets like this one.</Q></span><span className={`v tnum ${(t.expectedReturn ?? 0) >= 0 ? 'pos' : 'neg'}`}>{signedPct(t.expectedReturn)}</span></div>
        <div><span className="k">Avg edge</span><span className="v tnum">{signedPct(t.avgEdge, 1)}</span></div>
        <div><span className="k">Stake <Q>A fraction of the Kelly stake for your risk setting, capped at a share of your bankroll. Set your bankroll on the left.</Q></span><span className="v tnum">{advice ? `₦${advice.stake.toLocaleString()}` : '–'}</span></div>
      </div>
      {!!outside.length && (
        <div className="note-box wrn" style={{ margin: 0 }}>
          {outside.length} of {t.selections.length} leg{t.selections.length === 1 ? '' : 's'}{outside.length === 1 ? ' sits' : ' sit'} outside the feed’s rules (it publishes at +5% edge and
          Medium confidence). Accumulators accept smaller edges because several legs average out — these are labelled above.
        </div>
      )}
      <LongShot odds={t.totalOdds} win={t.modelWinProb} legs={t.selections.length} />
      {t.booking ? <BookingCode b={t.booking} /> : t.bookingError ? <div className="note-box neg">{t.bookingError}</div> : null}
      {t.booking?.shareCode && !bookedWithStake && (
        <PlacedPrompt booking={t.booking} totalOdds={t.totalOdds} suggestion={advice?.stake} />
      )}
      {!t.booking && !!started.length && (
        <div className="note-box wrn" style={{ margin: 0 }}>
          {started.length === 1 ? `${started[0].fixture} has already started` : `${started.length} of these games have already started`},
          so this ticket can't be booked. Rebuild to pick up the next games.
        </div>
      )}
      <div className="acts">
        {!t.booking && !started.length && <StakeField value={stake} onChange={setStake} suggestion={advice?.stake} />}
        {!t.booking && <button className="btn pri sm" type="button" disabled={busy || !!started.length} onClick={book}>{busy ? 'Booking…' : 'Get booking code'}</button>}
        <button className="btn sm" type="button" onClick={async () => {
          try { await saveImage(await ticketCanvas(t), ticketFile(t)); toast('Ticket image saved', 'ok') } catch (e) { toast(errorText(e), 'err') }
        }}><Icon d={ICONS.download} size={15} />Image</button>
        <PostToX t={t} />
      </div>
    </article>
  )
}

function FromPredictions() {
  const { scanVersion, status, startScan } = useStatus()
  const [s, setS] = useState<Settings>(loadSettings)
  const [res, setRes] = useState<AccaResult | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const mine = useBasket()
  const [mineTicket, setMineTicket] = useState<Ticket | null>(null)
  const account = useAccount()
  const [bankDraft, setBankDraft] = useState('')
  useEffect(() => { setBankDraft(account.settings?.bankroll != null ? String(account.settings.bankroll) : '') }, [account.settings?.bankroll])
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((o) => ({ ...o, [k]: v }))
  useEffect(() => { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)) }, [s])
  useEffect(() => { setMineTicket((t) => (t?.booking ? t : mine.length ? fromPicks(mine) : null)) }, [mine])

  async function run(e?: FormEvent) {
    e?.preventDefault()
    setBusy(true); setErr(null)
    try {
      setRes(await api<AccaResult>('/api/accumulators', {
        target: +s.target || 3, count: s.mode === 'one' ? 1 : s.count, minConfidence: s.medium ? 3 : 1, todayOnly: s.today, top5Only: s.top5,
      }))
    } catch (x) { setErr(errorText(x)); setRes(null) } finally { setBusy(false) }
  }
  // Build once there's a scan, and again whenever a new scan lands.
  useEffect(() => { if (scanVersion) void run() }, [scanVersion]) // eslint-disable-line react-hooks/exhaustive-deps

  const bankroll = account.settings?.bankroll || 0
  const risk = account.settings?.risk || 'balanced'
  return (
    <div className="acc-cols">
      <form className="card acc-panel" onSubmit={run}>
        <div className="fld">How many tickets
          <Seg label="Tickets" value={s.mode} onChange={(v) => set('mode', v)} options={[['one', 'One ticket'], ['separate', 'Separate tickets']]} />
        </div>
        {s.mode === 'separate' && (
          <div className="fld">Number of tickets <span className="t3" style={{ fontWeight: 400 }}>No match appears on two tickets.</span>
            <Seg label="Count" value={String(s.count)} onChange={(v) => set('count', +v)} options={['2', '3', '4', '5'].map((n) => [n, n] as [string, string])} />
          </div>
        )}
        <div className="fld">Target odds per ticket
          <div className="chips-row">
            {TARGETS.filter((t) => !account.settings?.hideRisky || +t < 5).map((t) => <button key={t} type="button" className={`chip${s.target === t ? ' on' : ''}`} onClick={() => set('target', t)}>{t}×</button>)}
          </div>
        </div>
        <div className="fld">Only use
          <div className="chips-row">
            <button type="button" className={`chip${s.medium ? ' on' : ''}`} aria-pressed={s.medium}
              title={s.medium ? 'Only picks the model is at least moderately sure of' : 'Low and Very low confidence picks are being allowed in'}
              onClick={() => set('medium', !s.medium)}>Medium+ confidence</button>
            <button type="button" className={`chip${s.today ? ' on' : ''}`} aria-pressed={s.today} onClick={() => set('today', !s.today)}>Today only</button>
            <button type="button" className={`chip${s.top5 ? ' on' : ''}`} aria-pressed={s.top5} onClick={() => set('top5', !s.top5)}>Top 5 leagues</button>
          </div>
          {!s.medium && <span className="t3" style={{ fontSize: 12, fontWeight: 400 }}>
            Low and Very low confidence picks are allowed in. They are labelled on each ticket.
          </span>}
        </div>
        <label className="fld">Bankroll (for stake suggestions)
          <span className="inp"><span className="unit">₦</span><input inputMode="numeric" value={bankDraft} placeholder="e.g. 10000"
            onChange={(e) => setBankDraft(e.target.value.replace(/[^\d.]/g, ''))}
            onBlur={() => { const v = bankDraft.trim() ? +bankDraft : null; if (v !== (account.settings?.bankroll ?? null)) void account.update({ bankroll: v }) }} /></span>
          <span className="t3" style={{ fontSize: 12, fontWeight: 400 }}>Same bankroll as in Settings</span>
        </label>
        <div className="fld">Risk appetite <span className="t3" style={{ fontWeight: 400 }}>Shared with Build your own and Settings.</span>
          <RiskPicker showWhat={false} />
        </div>
        <button className="btn pri" type="submit" disabled={busy || !status?.lastScanMs}>{busy ? 'Building…' : <>Rebuild accumulators <span className="kbd">⌘↵</span></>}</button>
        <span className="t3" style={{ fontSize: 12 }}>
          {status?.lastScanMs ? (
            <>Uses value picks from the scan {ago(status.lastScanMs)}. Accumulators take smaller edges than the
            published feed (+2% against +5%), because several legs average out. Anomalies, weak markets and
            outer goal lines are still refused, and any leg outside the feed’s rules is labelled on the ticket.</>
          ) : 'Needs a scan first.'}
        </span>
      </form>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
        {mineTicket && (
          <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="sec-h"><h2>Your picks</h2>
              <button className="btn ghost sm" type="button" onClick={() => { basket.clear(); setMineTicket(null) }}>Clear</button></div>
            <div className="acc-tickets">
              <TicketCard t={mineTicket} bankroll={bankroll} risk={risk} onChange={setMineTicket}
                onRemove={(p) => basket.remove(p.eventId)} />
            </div>
          </section>
        )}
        {err && (status?.lastScanMs ? <div className="note-box neg">{err}</div> : (
          <section className="card"><EmptyState title="No scan yet" icon={ICONS.accumulators}>
            <p>Accumulators are cut from the model’s latest scan. Run one; it takes about half a minute.</p>
            <button className="btn pri" type="button" onClick={() => startScan()}>Run a scan</button>
          </EmptyState></section>
        ))}
        {res && (
          <>
            {res.warnings.map((w) => <div key={w} className="note-box wrn">{w}</div>)}
            <div className="sec-h"><h2>{res.tickets.length === 1 ? 'Accumulator' : `${res.tickets.length} accumulators`}</h2>
              <span className="t3" style={{ fontSize: 13 }}>From {res.poolSize} matches with value · ring = model’s win chance, faint ring = bookmaker’s</span></div>
            <div className="acc-tickets stagger">
              {res.tickets.map((t, i) => (
                <TicketCard key={t.selections.map((p) => p.eventId).join()} t={t} i={i} bankroll={bankroll} risk={risk}
                  onChange={(nt) => setRes((r) => r && { ...r, tickets: r.tickets.map((x, j) => (j === i ? { ...x, ...nt } : x)) })} />
              ))}
            </div>
          </>
        )}
        {busy && !res && <div className="sk" style={{ height: 320, borderRadius: 12 }} />}
      </div>
    </div>
  )
}

export default function Accumulators({ tab }: { tab?: string }) {
  // "tickets" was the old second builder; it is now the "Several tickets" mode of Build your own.
  const t = tab === 'custom' || tab === 'tickets' ? 'custom' : 'model'
  return (
    <>
      <PageHead title="Accumulators"
        sub="Tickets cut from the model’s value picks, sized to your bankroll. Book one to get a SportyBet code; nothing is ever staked for you." />
      <nav className="utabs" aria-label="Accumulator builders">
        <NavLink to="/accumulators" end className={t === 'model' ? 'on' : ''}>Ready-made</NavLink>
        <NavLink to="/accumulators/custom" className={t === 'custom' ? 'on' : ''}>Build your own</NavLink>
      </nav>
      <div hidden={t !== 'model'} className="page"><FromPredictions /></div>
      <div hidden={t !== 'custom'} className="page"><Build active={t === 'custom'} /></div>
    </>
  )
}
