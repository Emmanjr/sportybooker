// The slip, as one piece every page shares. States follow 02-betslips: empty, picks, one ticket or separate
// bets, a kicked-off match, a moved price, waiting, code ready, and "did you place it?".
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { bookedStore, useBooked } from '../../components/BookingSlip'
import { useAccount, naira } from '../../lib/account'
import { api, errorText } from '../../lib/api'
import { basket, useBasket } from '../../lib/basket'
import { fmtOdds } from '../../lib/format'
import { pickWin } from '../../lib/slip'
import { saveImage, ticketCanvas, ticketFile } from '../../lib/ticketImage'
import { useToast } from '../../lib/toast'
import type { Booking, Pick, Ticket } from '../../lib/types'
import { ClubBadge } from '../ClubBadge'
import { TicketCard } from '../parts'
import { blockReason, slipTotals, suggestedStake, type SlipMode } from './totals'

const legKey = (p: { eventId: string; marketId: string; outcomeId: string; specifier?: string }) =>
  `${p.eventId}|${p.marketId}|${p.outcomeId}|${p.specifier ?? ''}`

interface CheckLeg { eventId: string; marketId: string; outcomeId: string; specifier?: string; now?: number | null; moved?: boolean; started?: boolean }

const teams = (fixture: string): [string, string] => {
  const m = fixture.split(/\s+(?:v|vs|V)\s+/)
  return [m[0]?.trim() ?? fixture, m[1]?.trim() ?? '']
}

function Legs({ legs, onRemove, check, onAccept }: {
  legs: Pick[]; onRemove: (p: Pick) => void; check: Record<string, CheckLeg>; onAccept: (p: Pick) => void
}) {
  return (
    <ul className="flex flex-col gap-2">
      {legs.map((p) => {
        const c = check[legKey(p)]
        const [home, away] = teams(p.fixture)
        return (
          <li key={legKey(p)} className="rounded-panel bg-panel-quiet p-3 bk-rise">
            <div className="flex items-start gap-3">
              <span className="flex -space-x-2">
                <ClubBadge name={home} teamId={(p as Pick & { homeId?: string }).homeId} size={30} />
                <ClubBadge name={away} teamId={(p as Pick & { awayId?: string }).awayId} size={30} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-bold leading-tight">{p.pick}</p>
                <p className="truncate text-sm text-ink-soft">{p.fixture}</p>
              </div>
              <span className="font-black tabular-nums">{fmtOdds(p.odds)}</span>
              <button type="button" onClick={() => onRemove(p)} aria-label={`Remove ${p.fixture}`}
                className="grid h-7 w-7 place-items-center rounded-pill text-ink-soft hover:bg-panel-quieter">✕</button>
            </div>
            {c?.started && (
              <p className="mt-2 rounded-2xl bg-coral px-3 py-2 text-sm font-semibold text-coral-ink">
                This match has kicked off. Remove it to get a code.
              </p>
            )}
            {c?.moved && c.now != null && !c.started && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-2xl bg-amber px-3 py-2 text-sm font-semibold text-amber-ink">
                <span>Price moved to {fmtOdds(c.now)}.</span>
                <button type="button" onClick={() => onAccept(p)} className="rounded-pill bg-amber-ink px-3 py-1 text-white">Accept</button>
                <button type="button" onClick={() => onRemove(p)} className="rounded-pill px-3 py-1 underline">Remove</button>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function CodeLetters({ code }: { code: string }) {
  return (
    <span className="flex gap-1.5" aria-label={`Booking code ${code}`}>
      {[...code].map((ch, i) => (
        <span key={i} role="presentation"
          className="grid h-12 w-10 place-items-center rounded-2xl bg-deep text-2xl font-black text-lime"
          style={{ animation: `bk-flip .45s var(--ease-spring) ${i * 70}ms backwards`, transformOrigin: 'top' }}>
          {ch}
        </span>
      ))}
    </span>
  )
}

export function SlipDrawer({ onClose }: { onClose: () => void }) {
  const legs = useBasket()
  const booked = useBooked()
  const { settings, usage, onBreak, refresh } = useAccount()
  const toast = useToast()
  const [mode, setMode] = useState<SlipMode>(settings?.slipMode ?? 'acca')
  const [stake, setStake] = useState(1000)
  const [check, setCheck] = useState<Record<string, CheckLeg>>({})
  const [serverBlock, setServerBlock] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [undo, setUndo] = useState<Pick[] | null>(null)
  const [placed, setPlaced] = useState<'ask' | 'yes' | 'no'>('ask')
  const touched = useRef(false)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => { if (settings && !touched.current) setMode(settings.slipMode) }, [settings])
  useEffect(() => { panel.current?.focus() }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const keys = legs.map((p) => `${legKey(p)}@${p.odds}`).join(',')
  const runCheck = useCallback(async () => {
    if (!legs.length) { setCheck({}); return }
    try {
      const r = await api<{ legs: CheckLeg[] }>('/api/slip/check', {
        legs: legs.map((p) => ({ eventId: p.eventId, marketId: p.marketId, outcomeId: p.outcomeId, specifier: p.specifier ?? '', odds: p.odds })),
      })
      setCheck(Object.fromEntries(r.legs.map((l) => [legKey(l), l])))
    } catch { /* advisory only */ }
  }, [keys]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    runCheck()
    const id = window.setInterval(() => { if (!document.hidden) runCheck() }, 60_000)
    return () => window.clearInterval(id)
  }, [runCheck])

  const t = slipTotals(legs, mode, stake)
  const suggestion = useMemo(
    () => suggestedStake(legs, mode, settings?.bankroll ?? 0, settings?.risk),
    [legs, mode, settings?.bankroll, settings?.risk],
  )
  useEffect(() => {
    let on = true
    const id = window.setTimeout(async () => {
      try {
        const r = await api<{ block: string | null }>(`/api/account/check?stake=${t.totalStake || 0}`)
        if (on) setServerBlock(r.block)
      } catch { /* advisory */ }
    }, 250)
    return () => { on = false; window.clearTimeout(id) }
  }, [t.totalStake, usage?.stakedToday])

  const started = legs.filter((p) => check[legKey(p)]?.started).map(legKey)
  const moved = legs.filter((p) => check[legKey(p)]?.moved && check[legKey(p)]?.now != null).map(legKey)
  const blocked = blockReason({
    legs, startedKeys: started, movedKeys: moved, warnOnMovedPrice: !!settings?.warnPriceMoved,
    stake: t.totalStake, onBreak, serverBlock,
  })
  const daily = usage?.limits.daily_stake
  const left = daily != null ? daily - ((usage?.stakedToday ?? 0) + t.totalStake) : null

  const accept = (p: Pick) => {
    const now = check[legKey(p)]?.now
    if (now == null) return
    setCheck((prev) => ({ ...prev, [legKey(p)]: { ...prev[legKey(p)], now, moved: false } }))
    basket.add({ ...p, odds: now, edge: pickWin(p) * now - 1 })
  }

  async function getCode() {
    setBusy(true); setErr(null)
    try {
      const booking = await api<Booking>('/api/book', {
        region: 'ng', selections: legs, kind: 'slip', stake: t.totalStake || undefined,
        totalOdds: mode === 'acca' ? t.total : null,
        modelWinProb: mode === 'acca' ? t.win : null,
        bookWinProb: mode === 'acca' ? t.book : null,
      })
      bookedStore.set({ booking, legs: [...legs], stake, totalOdds: t.total, win: t.win, book: t.book, createdMs: Date.now(), mode })
      basket.clear()
      setPlaced('ask')
      refresh()
    } catch (e) { setErr(errorText(e)) } finally { setBusy(false) }
  }

  async function markPlaced() {
    try {
      await api('/api/bets', {
        slipId: booked?.booking.historyId ?? null, code: booked?.booking.shareCode,
        stake: mode === 'acca' ? stake : stake * (booked?.legs.length ?? 1),
        odds: mode === 'acca' ? booked?.totalOdds ?? null : null,
      })
      setPlaced('yes'); refresh(); toast('Added to My bets', 'ok')
    } catch (e) { toast(errorText(e), 'err') }
  }

  const asTicket = (): Ticket => ({
    number: 1, label: 'Slip', legs: legs.length, totalOdds: t.total, modelWinProb: t.win, bookWinProb: t.book,
    avgEdge: legs.length ? legs.reduce((a, p) => a + (p.edge ?? 0), 0) / legs.length : null,
    expectedReturn: t.expectedReturn, selections: legs, booking: null,
  })

  return (
    <>
      <button type="button" aria-label="Close the slip" onClick={onClose}
        data-bk
        style={{ background: 'var(--color-scrim)' }}
        className="fixed inset-0 z-40 border-0 animate-[bk-rise_.3s_backwards]" />
      <aside
        ref={panel}
        data-bk
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Your slip"
        className="fixed inset-y-3 right-3 z-50 flex w-[460px] max-w-[calc(100vw-24px)] flex-col gap-4 overflow-y-auto rounded-[36px] bg-panel p-6 outline-none max-md:inset-x-2 max-md:bottom-2 max-md:top-auto max-md:max-h-[88vh] max-md:w-auto"
      >
        {booked ? (
          <>
            <header className="flex items-center justify-between">
              <h2 className="text-2xl font-black">Code ready</h2>
              <button type="button" onClick={onClose} className="rounded-pill px-3 py-2 font-bold text-ink-soft">Close</button>
            </header>
            <p className="text-sm font-semibold text-ink-soft">Your SportyBet code</p>
            <div className="flex flex-wrap items-center gap-3">
              <CodeLetters code={booked.booking.shareCode} />
              <button type="button" className="h-[46px] rounded-pill bg-panel-quieter px-5 font-bold"
                onClick={async () => {
                  try { await navigator.clipboard.writeText(booked.booking.shareCode); toast('Code copied', 'ok') }
                  catch { toast('Could not copy', 'err') }
                }}>Copy code</button>
            </div>
            <TicketCard className="p-4">
              <Legs legs={booked.legs} onRemove={() => {}} check={{}} onAccept={() => {}} />
            </TicketCard>
            <div className="flex flex-wrap gap-2">
              <a className="grid h-[46px] place-items-center rounded-pill bg-deep px-5 font-bold text-white no-underline"
                href={booked.booking.shareUrl} target="_blank" rel="noopener">Open SportyBet</a>
              <button type="button" className="h-[46px] rounded-pill bg-panel-quieter px-5 font-bold"
                onClick={async () => {
                  try { await saveImage(await ticketCanvas(asTicket()), ticketFile(asTicket())); toast('Image saved', 'ok') }
                  catch (e) { toast(errorText(e), 'err') }
                }}>Save image</button>
            </div>
            <p className="text-sm text-ink-soft">Use it before the first kick-off. This is a code, not a placed bet. 18+</p>
            {placed === 'ask' && (
              <div className="rounded-panel bg-panel-quiet p-4">
                <p className="font-bold">Did you place it?</p>
                <p className="text-sm text-ink-soft">Saying yes keeps your limit accurate.</p>
                <div className="mt-3 flex gap-2">
                  <button type="button" className="h-[46px] rounded-pill bg-panel-quieter px-5 font-bold" onClick={() => setPlaced('no')}>Not yet</button>
                  <button type="button" className="h-[46px] rounded-pill bg-green px-5 font-bold text-white" onClick={markPlaced}>Yes, I did</button>
                </div>
              </div>
            )}
            {placed === 'yes' && <p className="font-bold text-green">Added to My bets.</p>}
          </>
        ) : !legs.length ? (
          <>
            <header className="flex items-center justify-between">
              <h2 className="text-2xl font-black">Your slip</h2>
              <button type="button" onClick={onClose} className="rounded-pill px-3 py-2 font-bold text-ink-soft">Close</button>
            </header>
            <p className="font-bold">Nothing in your slip</p>
            <p className="text-ink-soft">Tap any price to add it here.</p>
            <div className="flex flex-wrap gap-2">
              <Link to="/predictions" onClick={onClose} className="grid h-[46px] place-items-center rounded-pill bg-deep px-5 font-bold text-white no-underline">See today's picks</Link>
              <Link to="/accumulators" onClick={onClose} className="grid h-[46px] place-items-center rounded-pill bg-panel-quieter px-5 font-bold no-underline">Build a ticket for me</Link>
            </div>
            {undo && (
              <button type="button" className="h-[46px] rounded-pill bg-lime px-5 font-bold text-deep"
                onClick={() => { undo.forEach((p) => basket.add(p)); setUndo(null) }}>Put them back</button>
            )}
          </>
        ) : (
          <>
            <header className="flex items-center justify-between">
              <h2 className="text-2xl font-black">Your slip <span className="text-ink-soft">{legs.length}</span></h2>
              <button type="button" className="rounded-pill px-3 py-2 font-bold text-ink-soft"
                onClick={() => { setUndo([...legs]); basket.clear() }}>Clear</button>
            </header>

            {legs.length > 1 && (
              <div className="flex gap-1" role="group" aria-label="How to bet">
                {([['acca', 'One ticket'], ['singles', 'Separate bets']] as const).map(([v, label]) => (
                  <button key={v} type="button" aria-pressed={mode === v}
                    onClick={() => { touched.current = true; setMode(v) }}
                    className={`h-12 flex-1 border-0 text-base font-bold transition-[flex-grow,border-radius,background-color] duration-500 ${
                      mode === v ? 'grow-[1.4] rounded-3xl bg-green text-white' : 'rounded-xl bg-[#E1EDE3] text-ink'
                    }`}
                    style={{ transitionTimingFunction: 'var(--ease-spring)' }}>{label}</button>
                ))}
              </div>
            )}

            <Legs legs={legs} onRemove={(p) => basket.remove(p.eventId)} check={check} onAccept={accept} />

            {mode === 'acca' && legs.length > 1 && (
              <div className="rounded-panel bg-lime p-4 text-deep">
                <p className="text-sm font-bold">Total odds</p>
                <p className="text-4xl font-black tabular-nums">{t.total.toFixed(2)}</p>
                {t.win != null && <p className="text-sm font-semibold">{Math.round(t.win * 100)}% chance all win</p>}
              </div>
            )}

            <label className="flex flex-col gap-1.5">
              <span className="font-bold">{mode === 'acca' ? 'Stake' : 'Stake on each bet'}</span>
              <span className="flex h-[50px] items-center gap-2 rounded-2xl border-2 border-line-strong bg-panel px-4">
                <span className="text-ink-soft">₦</span>
                <input inputMode="numeric" value={stake || ''} onChange={(e) => setStake(Number(e.target.value.replace(/\D/g, '')) || 0)}
                  className="w-full border-0 bg-transparent text-base font-semibold outline-none" aria-label="Your stake" />
              </span>
            </label>
            <div className="flex flex-wrap gap-2">
              {[suggestion, 500, 1000].filter((v): v is number => !!v && v > 0).map((v, i) => (
                <button key={`${v}-${i}`} type="button" onClick={() => setStake(v)}
                  className={`h-11 rounded-pill px-4 font-bold ${stake === v ? 'bg-green text-white' : 'bg-panel-quieter'}`}>
                  {naira(v)}
                </button>
              ))}
            </div>
            {suggestion != null && (
              <p className="text-sm text-ink-soft">{naira(suggestion)} is booker's suggestion{mode === 'singles' ? ' for each bet' : ''}.</p>
            )}

            <div className="rounded-panel bg-panel-quiet p-4">
              <p className="text-sm font-bold">{mode === 'acca' ? 'Returns if all win' : 'Returns if they all win'}</p>
              <p className="text-3xl font-black tabular-nums">{naira(t.returns)}</p>
              {left != null && (
                <p className={`text-sm font-semibold ${left < 0 ? 'text-coral-ink' : 'text-ink-soft'}`}>
                  {left < 0 ? `${naira(-left)} over today's limit` : `${naira(left)} of today's limit left after this`}
                </p>
              )}
            </div>

            {(blocked || err) && (
              <p className="rounded-2xl bg-coral px-4 py-3 font-semibold text-coral-ink" role="status">{err ?? blocked}</p>
            )}

            <button type="button" disabled={!!blocked || busy} onClick={getCode}
              className="grid h-[58px] w-full place-items-center rounded-pill bg-deep text-lg font-bold text-white transition-transform active:scale-95 disabled:bg-[#C9D6CC] disabled:text-ink-soft">
              {busy ? 'Getting your code…' : 'Get SportyBet code'}
            </button>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="h-[46px] rounded-pill bg-panel-quieter px-5 font-bold"
                onClick={async () => {
                  try {
                    await api('/api/history', { region: 'ng', selections: legs, totalOdds: t.total, modelWinProb: t.win, bookWinProb: t.book, stake: t.totalStake || null })
                    toast('Slip saved', 'ok')
                  } catch (e) { toast(errorText(e), 'err') }
                }}>Save slip</button>
              <button type="button" className="h-[46px] rounded-pill bg-panel-quieter px-5 font-bold"
                onClick={async () => {
                  try { await saveImage(await ticketCanvas(asTicket()), ticketFile(asTicket())); toast('Image saved', 'ok') }
                  catch (e) { toast(errorText(e), 'err') }
                }}>Share as image</button>
            </div>
          </>
        )}
      </aside>
    </>
  )
}
