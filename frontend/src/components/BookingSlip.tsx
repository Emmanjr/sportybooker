// The booking slip (docs/design-features: Main, PhoneSlip, SlipCard). Picks added from Predictions or a match
// page collect here. Before a code is made booker re-checks every price, shows any that moved (Accept or remove),
// checks your Play safe limits, then books it on SportyBet. booker only makes a code: you place the bet there.
import { LongShot } from './LongShot'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { naira, useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { basket, useBasket } from '../lib/basket'
import { fmtOdds, fmtTotal } from '../lib/format'
import { qrMatrix, qrPath, type QrMatrix } from '../lib/qr'
import { pickWin } from '../lib/slip'
import { riskProfile, suggestStake } from '../lib/staking'
import { saveImage, ticketCanvas, ticketFile } from '../lib/ticketImage'
import { useToast } from '../lib/toast'
import type { Booking, Pick, Ticket } from '../lib/types'
import { Icon, ICONS, Logo, Q, Seg, kickoff, pct0, signedPct } from './bk'
import { EmptySceneSVG, NumberRoll, SPRING_SNAPPY, SlipItem, StampedSealSVG, useBookerReducedMotion } from './motion'
import { PlacedPrompt } from './PlacedPrompt'
import { PostToX } from './PostToX'

interface CheckLeg { eventId: string; marketId: string; outcomeId: string; specifier: string; odds: number; now: number | null; moved: boolean; started: boolean }
const legKey = (p: { eventId: string; marketId: string; outcomeId: string; specifier?: string }) => `${p.eventId}|${p.marketId}|${p.specifier ?? ''}|${p.outcomeId}`

export interface Booked { booking: Booking; legs: Pick[]; stake: number; totalOdds: number; win: number | null; book: number | null; createdMs: number; mode: 'acca' | 'singles' }

// Keep the latest server-returned booking slip in memory across sheet toggles/navigation so closing
// the mobile sheet doesn't discard a freshly generated code (clears on reload or "Start a new slip").
let bookedCache: Booked | null = null
const bookedListeners = new Set<() => void>()
export const bookedStore = {
  get: () => bookedCache,
  set(next: Booked | null) {
    bookedCache = next
    bookedListeners.forEach((fn) => fn())
  },
  sub(fn: () => void) { bookedListeners.add(fn); return () => bookedListeners.delete(fn) },
}
export const useBooked = () => useSyncExternalStore(bookedStore.sub, bookedStore.get, () => null)
// A booking code belongs to whoever made it: forget it when they sign out.
if (typeof window !== 'undefined') window.addEventListener('booker:signed-out', () => bookedStore.set(null))

export function QR({ text, size = 72 }: { text: string; size?: number }) {
  const [m, setM] = useState<QrMatrix | null>(null)
  useEffect(() => { let on = true; qrMatrix(text).then((x) => on && setM(x)).catch(() => {}); return () => { on = false } }, [text])
  return m ? (
    <svg width={size} height={size} viewBox={`-1 -1 ${m.size + 2} ${m.size + 2}`} role="img" aria-label="QR code for this booking"
      style={{ background: '#fff', borderRadius: 6, flex: 'none' }}><path d={qrPath(m)} fill="#0B0C0E" /></svg>
  ) : <span className="sk" style={{ width: size, height: size, borderRadius: 6 }} />
}

/** The slip card shown after "Get booking code": ready, a leg has started, or expired. */
export function SlipCard({ s, onRebook, onClose }: { s: Booked; onRebook?: (legs: Pick[]) => void; onClose?: () => void }) {
  const toast = useToast()
  const { usage, refresh } = useAccount()
  const reduced = useBookerReducedMotion()
  const [placed, setPlaced] = useState(false)
  const now = Date.now()
  const starts = s.legs.map((p) => Date.parse(p.startTime))
  const started = s.legs.filter((_, i) => starts[i] <= now)
  const first = Math.min(...starts)
  const state = started.length === s.legs.length ? 'expired' : started.length ? 'started' : 'ready'
  const left = first - now
  const ret = s.mode === 'acca' ? s.stake * s.totalOdds : s.legs.reduce((a, p) => a + s.stake * p.odds, 0)
  const t: Ticket = {
    number: 1, label: 'Slip', legs: s.legs.length, totalOdds: s.totalOdds, modelWinProb: s.win, bookWinProb: s.book,
    avgEdge: s.legs.reduce((a, p) => a + (p.edge ?? 0), 0) / s.legs.length, expectedReturn: s.win != null ? s.win * s.totalOdds - 1 : null,
    selections: s.legs, booking: s.booking,
  }
  async function markPlaced() {
    try {
      await api('/api/bets', { slipId: s.booking.historyId ?? null, code: s.booking.shareCode, stake: s.mode === 'acca' ? s.stake : s.stake * s.legs.length,
        odds: s.mode === 'acca' ? s.totalOdds : null })
      setPlaced(true)
      void refresh()
      toast('Added to My bets', 'ok')
    } catch (e) { toast(errorText(e), 'err') }
  }
  return (
    <motion.article
      className={`card slipcard spotlight-card ${state}`}
      aria-label="Booking slip"
      initial={reduced ? false : { opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={SPRING_SNAPPY}
    >
      <div className="sc-head">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
          {state === 'ready' ? <StampedSealSVG /> : <Logo size={22} />}booking slip
        </span>
        {state === 'ready' && <span className="badge b-pos">Ready{left < 3_600_000 ? ` · ${Math.max(1, Math.round(left / 60000))} min left` : ` · expires ${kickoff(first).time}`}</span>}
        {state === 'started' && <span className="badge b-wrn">{started.length} leg{started.length === 1 ? '' : 's'} started</span>}
        {state === 'expired' && <span className="badge b-neu">Expired</span>}
        {onClose && <button className="btn ghost sm icon" type="button" aria-label="Close" onClick={onClose}><Icon d={ICONS.x} size={14} /></button>}
      </div>
      <div className="sc-code">
        <QR text={s.booking.shareUrl || s.booking.shareCode} />
        <div>
          <span className="eyebrow">SportyBet code</span>
          <div className={`sc-big mono${state === 'expired' ? ' struck' : ''}`}>{s.booking.shareCode}</div>
          <span className="t3" style={{ fontSize: 12 }}>Created {new Date(s.createdMs).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
        </div>
      </div>
      <div className="sc-perf" aria-hidden="true" />
      <div className="sc-legs">
        {s.legs.map((p, i) => (
          <div key={legKey(p)} className="sc-leg">
            <div><b>{p.pick}</b><span className="t3">{p.fixture.replace(' vs ', ' v ')} · {kickoff(p.startTime).day} {kickoff(p.startTime).time}</span>
              {state === 'started' && starts[i] <= now && <span className="neg" style={{ fontSize: 12 }}>Kicked off · can’t be re-booked</span>}
            </div>
            <span className="mono">{fmtOdds(p.odds)}</span>
          </div>
        ))}
      </div>
      <div className="sc-nums">
        <div><span className="k">{s.mode === 'acca' ? 'Total odds' : 'Singles'}</span><b className="tnum">{s.mode === 'acca' ? fmtTotal(s.totalOdds) : `${s.legs.length} bets`}</b></div>
        <div><span className="k">Stake{s.mode === 'singles' ? ' each' : ''}</span><b className="tnum">{naira(s.stake)}</b></div>
        <div><span className="k">Could return</span><b className="tnum">{naira(ret)}</b></div>
      </div>
      {s.mode === 'acca' && s.win != null && (
        <div className="sc-win">Win chance <b>{pct0(s.win)}</b> model · {pct0(s.book)} bookmaker <span className="pos tnum" style={{ marginLeft: 'auto' }}>avg edge {signedPct(t.avgEdge)}</span></div>
      )}
      <div className="sc-acts">
        {state === 'ready' && <>
          <a className="btn pri sm" href={s.booking.shareUrl} target="_blank" rel="noopener">Open on SportyBet ↗</a>
          <button className="btn sm" type="button" onClick={async () => { try { await navigator.clipboard.writeText(s.booking.shareCode); toast('Code copied', 'ok') } catch { toast('Couldn’t copy', 'err') } }}>Copy code</button>
        </>}
        {state === 'started' && onRebook && <button className="btn pri sm" type="button" onClick={() => onRebook(s.legs.filter((_, i) => starts[i] > now))}>Re-book the {s.legs.length - started.length} remaining leg{s.legs.length - started.length === 1 ? '' : 's'}</button>}
        {state === 'expired' && <Link className="btn sm" to="/predictions">Rebuild from the latest picks</Link>}
        <button className="btn sm" type="button" onClick={async () => { try { await saveImage(await ticketCanvas(t), ticketFile(t)); toast('Slip image saved', 'ok') } catch (e) { toast(errorText(e), 'err') } }}>
          <Icon d={ICONS.download} size={15} />Image</button>
        <PostToX t={t} />
      </div>
      {state !== 'expired' && (
        s.stake > 0 ? (
          <label className="sc-placed">
            <input type="checkbox" checked={placed} disabled={placed} onChange={markPlaced} />
            I placed this bet on SportyBet <span className="t3">(adds it to My bets{usage?.limits.daily_stake ? ' and today’s limit' : ''})</span>
          </label>
        ) : (
          // Booked without naming a stake: ask for the number rather than recording a zero.
          <PlacedPrompt booking={s.booking} totalOdds={s.totalOdds} />
        )
      )}
      <p className="t3" style={{ fontSize: 11.5, margin: 0 }}>A booking code, not a placed bet. Odds on SportyBet may differ. 18+</p>
    </motion.article>
  )
}

export function BookingSlip({ sheet = false, onClose }: { sheet?: boolean; onClose?: () => void }) {
  const legs = useBasket()
  const booked = useBooked()
  const { settings, usage, onBreak, refresh } = useAccount()
  const toast = useToast()
  const [mode, setMode] = useState<'acca' | 'singles'>(settings?.slipMode ?? 'acca')
  const [stake, setStake] = useState<number>(1000)
  const [check, setCheck] = useState<Record<string, CheckLeg>>({})
  const [block, setBlock] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const touched = useRef(false)
  useEffect(() => { if (settings && !touched.current) setMode(settings.slipMode) }, [settings])

  // Include each leg's odds so accepting a moved price immediately re-validates.
  const keys = legs.map((p) => `${legKey(p)}@${p.odds}`).join(',')
  const runCheck = useCallback(async () => {
    if (!legs.length) { setCheck({}); return }
    try {
      const r = await api<{ legs: CheckLeg[] }>('/api/slip/check', { legs: legs.map((p) => ({ eventId: p.eventId, marketId: p.marketId, outcomeId: p.outcomeId, specifier: p.specifier ?? '', odds: p.odds })) })
      setCheck(Object.fromEntries(r.legs.map((l) => [legKey(l), l])))
    } catch { /* the check is advisory */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys])
  useEffect(() => {
    runCheck()
    const id = window.setInterval(() => { if (!document.hidden) runCheck() }, 60000)
    return () => window.clearInterval(id)
  }, [runCheck])

  const total = legs.reduce((a, p) => a * p.odds, 1)
  const win = legs.length ? legs.reduce((a, p) => a * pickWin(p), 1) : null
  const book = legs.length && legs.every((p) => p.bookProb != null) ? legs.reduce((a, p) => a * (p.bookProb as number), 1) : null
  const expRet = win != null ? win * total - 1 : null
  const bankroll = settings?.bankroll ?? 0
  const suggested = useMemo(() => {
    if (!bankroll || !legs.length) return null
    const prof = riskProfile(settings?.risk)
    if (mode === 'acca') return win != null ? suggestStake(bankroll, win, total, prof).stake : null
    const each = legs.map((p) => suggestStake(bankroll, pickWin(p), p.odds, prof).stake)
    return Math.floor(each.reduce((a, b) => a + b, 0) / each.length)
  }, [bankroll, legs, mode, settings?.risk, total, win])
  const totalStake = mode === 'acca' ? stake : stake * legs.length
  const ret = mode === 'acca' ? stake * total : legs.reduce((a, p) => a + stake * p.odds, 0)
  const moved = legs.filter((p) => check[legKey(p)]?.moved && check[legKey(p)]?.now != null)
  const started = legs.filter((p) => check[legKey(p)]?.started)

  useEffect(() => {
    let on = true
    const id = window.setTimeout(async () => {
      try { const r = await api<{ block: string | null }>(`/api/account/check?stake=${totalStake || 0}`); if (on) setBlock(r.block) } catch { /* advisory */ }
    }, 250)
    return () => { on = false; window.clearTimeout(id) }
  }, [totalStake, usage?.stakedToday])

  const accept = (p: Pick) => {
    const k = legKey(p)
    const now = check[k]?.now
    if (now == null) return
    const w = pickWin(p)
    setCheck((prev) => ({ ...prev, [k]: { ...prev[k], odds: now, now, moved: false } }))
    basket.add({ ...p, odds: now, edge: w * now - 1 })
  }
  const daily = usage?.limits.daily_stake
  const afterThis = (usage?.stakedToday ?? 0) + totalStake
  const blockedByMoves = !!settings?.warnPriceMoved && moved.length > 0

  async function getCode() {
    setBusy(true); setErr(null)
    try {
      const booking = await api<Booking>('/api/book', {
        region: 'ng', selections: legs, kind: 'slip', stake: totalStake || undefined,
        totalOdds: mode === 'acca' ? total : null, modelWinProb: mode === 'acca' ? win : null, bookWinProb: mode === 'acca' ? book : null,
      })
      bookedStore.set({ booking, legs: [...legs], stake, totalOdds: total, win, book, createdMs: Date.now(), mode })
      basket.clear(); refresh()
      toast(`Booking code ready: ${booking.shareCode}`, 'ok')
    } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }
  async function saveSlip() {
    try {
      await api('/api/history', { region: 'ng', selections: legs, totalOdds: total, modelWinProb: win, bookWinProb: book, stake: totalStake || null })
      toast('Saved to Your tickets (no code yet)', 'ok')
    } catch (e) { toast(errorText(e), 'err') }
  }
  async function shareImage() {
    const t: Ticket = { number: 1, label: 'Slip', legs: legs.length, totalOdds: total, modelWinProb: win, bookWinProb: book,
      avgEdge: legs.reduce((a, p) => a + (p.edge ?? 0), 0) / legs.length, expectedReturn: expRet, selections: legs, booking: null }
    try { await saveImage(await ticketCanvas(t), ticketFile(t)); toast('Slip image saved', 'ok') } catch (e) { toast(errorText(e), 'err') }
  }

  if (booked && !legs.length) {
    return (
      <aside className={`bslip${sheet ? ' sheet' : ''}`} aria-label="Booking slip">
        <div className="bs-head">
          <h2>Booking slip</h2>
          <span className="grow" />
          {onClose && <button className="btn ghost sm icon" type="button" aria-label="Close" onClick={onClose}><Icon d={ICONS.x} size={14} /></button>}
        </div>
        <div style={{ padding: 14 }}>
          <SlipCard s={booked} onRebook={(rest) => { rest.forEach((p) => basket.add(p)); bookedStore.set(null) }} />
          <button className="btn sm ghost" type="button" style={{ marginTop: 10, width: '100%' }} onClick={() => bookedStore.set(null)}>Start a new slip</button>
        </div>
      </aside>
    )
  }

  return (
    <aside className={`bslip${sheet ? ' sheet' : ''}`} aria-label="Booking slip">
      <div className="bs-head">
        <h2>Booking slip {legs.length > 0 && (
          <motion.span key={legs.length} className="badge b-neu tnum" initial={{ scale: 1.28 }} animate={{ scale: 1 }} transition={SPRING_SNAPPY}>
            {legs.length}
          </motion.span>
        )}</h2>
        <span className="grow" />
        {legs.length > 0 && <button className="btn ghost sm" type="button" onClick={() => basket.clear()}>Clear</button>}
        {onClose && <button className="btn ghost sm icon" type="button" aria-label="Close" onClick={onClose}><Icon d={ICONS.x} size={14} /></button>}
      </div>
      <div style={{ padding: '0 14px 12px' }}>
        <Seg<'acca' | 'singles'> label="Slip type" value={mode} onChange={(m) => { touched.current = true; setMode(m) }}
          options={[['acca', 'Accumulator'], ['singles', 'Singles']]} />
      </div>
      {onBreak ? (
        <div className="bs-empty">
          <EmptySceneSVG kind="breathe" />
          <b>You’re on a break</b>
          <p className="t2">Booking codes are paused until {new Date(usage?.breakUntil ?? 0).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Predictions and results stay readable.</p>
          <Link className="btn sm" to="/safe">See Play safe</Link>
        </div>
      ) : !legs.length ? (
        <div className="bs-empty">
          <EmptySceneSVG kind="ticket" />
          <b>Your slip is empty</b>
          <p className="t2">Add value predictions from the list, or build an accumulator.</p>
          <Link className="btn sm" to="/accumulators">Build an accumulator</Link>
        </div>
      ) : (
        <>
          <div className="bs-legs">
            <AnimatePresence initial={false}>
              {legs.map((p) => {
                const c = check[legKey(p)]
                const w = pickWin(p)
                return (
                  <SlipItem key={legKey(p)} className="bs-leg">
                    <div className="r1"><b>{p.pick}</b><span className="mono">{fmtOdds(p.odds)}</span>
                      <button className="btn ghost sm icon" type="button" aria-label={`Remove ${p.fixture}`} onClick={() => basket.remove(p.eventId)}><Icon d={ICONS.x} size={13} /></button></div>
                    <span className="t3" style={{ fontSize: 12 }}>{p.fixture.replace(' vs ', ' v ')} · {kickoff(p.startTime).time}</span>
                    <div className="r2"><span>Win <b>{pct0(pickWin(p))}</b> · model {pct0(p.modelProb)} · book {pct0(p.bookProb)}</span><span className={(p.edge ?? 0) >= 0 ? 'pos' : 'neg'}>Edge {signedPct(p.edge)}</span></div>
                    {c?.started && <div className="bs-warn neg">Kicked off: it can’t be booked any more. Remove it.</div>}
                    {c?.moved && c.now != null && !c.started && (
                      <div className="bs-warn">
                        <span>Price moved <span className="mono">{fmtOdds(p.odds)} → {fmtOdds(c.now)}</span>. Edge now <b>{signedPct(w * c.now - 1)}</b>, was {signedPct(p.edge)}.
                          {w * c.now - 1 < 0 && ' No longer value.'}</span>
                        <button className="btn sm" type="button" onClick={() => accept(p)}>Accept</button>
                      </div>
                    )}
                  </SlipItem>
                )
              })}
            </AnimatePresence>
          </div>
          <div className="bs-foot">
            {mode === 'acca' && (
              <>
                <div className="bs-total"><span className="t2">Total odds</span><b className="mono"><NumberRoll value={total} format={fmtTotal} ms={380} /></b></div>
                <div className="bs-bars">
                  <div><span>Win chance</span><span className="trk"><span className="fm" style={{ width: `${(win ?? 0) * 100}%` }} /></span><b>{pct0(win)}</b></div>
                  <div><span>Bookmaker</span><span className="trk"><span className="fb" style={{ width: `${(book ?? 0) * 100}%` }} /></span><span>{pct0(book)}</span></div>
                </div>
                <span className="t3" style={{ fontSize: 12 }}>{legs.length === 1 ? 'Chance it wins' : `Chance all ${legs.length} legs win`} · expected return <b className={(expRet ?? 0) >= 0 ? 'pos' : 'neg'}>{signedPct(expRet)}</b>
                  <Q>If the model is right, the average return per ₦1 over many slips like this. Most single slips still lose.</Q></span>
                <LongShot odds={total} win={win} legs={legs.length} />
              </>
            )}
            <label className="fld" style={{ marginTop: 6 }}>
              <span className="lab">Stake{mode === 'singles' ? ' per single' : ''}</span>
              <span className="inp-pre"><span>₦</span><input className="inp tnum" type="number" inputMode="numeric" min={0} step="any" value={stake || ''} onChange={(e) => setStake(Math.max(0, +e.target.value))} /></span>
            </label>
            <div className="bs-chips">
              {suggested != null && suggested > 0 && <button type="button" className={`chip${stake === suggested ? ' on' : ''}`} onClick={() => setStake(suggested)}>Suggested {naira(suggested)}</button>}
              {[500, 1000, 2000].map((v) => <button key={v} type="button" className={`chip${stake === v ? ' on' : ''}`} onClick={() => setStake(v)}>{naira(v)}</button>)}
            </div>
            {!bankroll && <span className="t3" style={{ fontSize: 12 }}>Set your bankroll in <Link to="/settings">Settings</Link> for a suggested stake.</span>}
            <div className="bs-total"><span className="t2">Potential return</span><b className="tnum"><NumberRoll value={ret} format={(n) => naira(n)} ms={360} /></b></div>
            {daily != null && <span className={`t3${afterThis > daily ? ' neg' : ''}`} style={{ fontSize: 12 }}>Today’s limit {naira(afterThis)} of {naira(daily)} after this</span>}
            {block && <div className="bs-warn neg">{block}</div>}
            {blockedByMoves && <div className="bs-warn">Accept or remove the changed price{moved.length === 1 ? '' : 's'} first.</div>}
            {err && <div className="bs-warn neg">{err}</div>}
            <button className="btn pri" type="button" style={{ width: '100%' }} disabled={busy || !!block || blockedByMoves || started.length > 0 || !stake}
              onClick={getCode}>{busy ? 'Booking…' : 'Get SportyBet booking code'}</button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn sm" type="button" style={{ flex: 1 }} onClick={saveSlip}>Save slip</button>
              <button className="btn sm" type="button" style={{ flex: 1 }} onClick={shareImage}>Share as image</button>
            </div>
            <p className="t3" style={{ fontSize: 11.5, margin: 0 }}>booker only creates a booking code. You review and place the bet on SportyBet, and odds there may differ.</p>
          </div>
        </>
      )}
    </aside>
  )
}

/** Floating "Booking slip N" bar on phones/tablets (and on desktop pages without the pinned slip column). */
export function SlipSheetButton({ showOnDesktop = false }: { showOnDesktop?: boolean }) {
  const legs = useBasket()
  const booked = useBooked()
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const reduced = useBookerReducedMotion()
  // A new page, or Escape, closes the sheet.
  useEffect(() => { setOpen(false) }, [pathname])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  const hasContent = legs.length > 0 || booked != null
  if (!hasContent && !open) return null
  return (
    <>
      <AnimatePresence>
        {!open && hasContent && (
          <motion.button
            key="fab"
            className={`slip-fab${showOnDesktop ? ' desktop-ok' : ''}`}
            type="button"
            onClick={() => setOpen(true)}
            initial={reduced ? false : { y: 24, opacity: 0, scale: 0.94 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { y: 20, opacity: 0, scale: 0.94 }}
            transition={SPRING_SNAPPY}
            whileTap={reduced ? undefined : { scale: 0.98 }}
          >
            {legs.length > 0 ? (
              <>
                <span>Booking slip</span>
                <motion.span key={legs.length} className="badge b-pos tnum" initial={{ scale: 1.3 }} animate={{ scale: 1 }} transition={SPRING_SNAPPY}>
                  {legs.length}
                </motion.span>
                <span className="mono" style={{ marginLeft: 'auto' }}>
                  <NumberRoll value={legs.reduce((a, p) => a * p.odds, 1)} format={fmtTotal} ms={320} />
                </span>
                <span aria-hidden>↑</span>
              </>
            ) : booked ? (
              <>
                <span className="ok-dot" />
                <span>Code ready</span>
                <span className="mono" style={{ marginLeft: 'auto' }}>{booked.booking.shareCode}</span>
                <span aria-hidden>↑</span>
              </>
            ) : null}
          </motion.button>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {open && (
          <>
            <motion.div className="scrim slip-scrim" onClick={() => setOpen(false)} aria-hidden
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} />
            <motion.div className="slip-sheet-wrap"
              initial={reduced ? false : { y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={reduced ? { opacity: 0 } : { y: 36, opacity: 0 }}
              transition={SPRING_SNAPPY}>
              <BookingSlip sheet onClose={() => setOpen(false)} />
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  )
}
