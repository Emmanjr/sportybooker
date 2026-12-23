// 08-loading-limits-and-errors: the states every page can fall into. The limit dialogs and the time
// reminder are Play safe's, so they are written plainly and give a real way out, never a nudge to carry
// on. Offline and not-found keep booker's voice without pretending anything is fine.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { naira, useAccount } from '../lib/account'
import { Card, LoadingShape, btn } from './parts'

function Dialog({ label, onClose, children }: {
  label: string; onClose: () => void; children: React.ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div data-bk role="dialog" aria-modal="true" aria-label={label}
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[16vh]">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0"
        style={{ backgroundColor: 'var(--color-scrim)' }} />
      <div className="relative w-full max-w-[460px] rounded-feature bg-panel p-7 shadow-lift bk-pop">{children}</div>
    </div>
  )
}

/** 06-time-reminder, and 04 and 05 when a limit is reached. One dialog, because they are the same idea. */
export function RealityCheck() {
  const { usage, settings } = useAccount()
  const [shownMinutes, setShownMinutes] = useState(() => +(sessionStorage.getItem('booker.reality') ?? 0))
  const [shownLimit, setShownLimit] = useState(() => sessionStorage.getItem('booker.limit') ?? '')

  const every = settings?.realityMinutes ?? 0
  const due = every > 0 && usage ? Math.floor(usage.minutesToday / every) : 0

  const L = usage?.limits
  const overDay = !!L?.daily_stake && (usage?.stakedToday ?? 0) >= L.daily_stake
  const overWeek = !!L?.weekly_loss && (usage?.lossWeek ?? 0) >= L.weekly_loss
  const limitKey = overWeek ? `week:${new Date().toISOString().slice(0, 10)}`
    : overDay ? `day:${new Date().toISOString().slice(0, 10)}` : ''

  if (usage && limitKey && limitKey !== shownLimit) {
    const close = () => { sessionStorage.setItem('booker.limit', limitKey); setShownLimit(limitKey) }
    return (
      <Dialog label="Limit reached" onClose={close}>
        <h2 className="text-[28px] font-black tracking-[-0.03em]">
          {overWeek ? "That's your limit for the week" : "That's your limit for today"}
        </h2>
        <p className="mt-2 font-medium text-ink-soft">
          {overWeek
            ? `You're ${naira(usage.lossWeek)} down. Codes come back on Monday.`
            : `You've staked ${naira(usage.stakedToday)}. It resets at midnight.`}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" onClick={close} className={btn('primary', 'lg')}>
            {overWeek ? 'OK' : 'OK, done for today'}
          </button>
          <Link to={overWeek ? '/safe' : '/mybets'} onClick={close} className={btn('secondary', 'lg')}>
            {overWeek ? 'Take a longer break' : 'See my bets'}
          </Link>
        </div>
      </Dialog>
    )
  }

  if (!usage || !every || due <= shownMinutes || due <= 0) return null
  const close = () => { sessionStorage.setItem('booker.reality', String(due)); setShownMinutes(due) }
  const hours = Math.floor(usage.minutesToday / 60)
  return (
    <Dialog label="How long you have been here" onClose={close}>
      <div className="text-[56px] font-black leading-[58px] tracking-[-0.05em] tabular-nums">{usage.minutesToday}</div>
      <div className="font-bold text-ink-soft">minutes</div>
      <h2 className="mt-3 text-[28px] font-black tracking-[-0.03em]">
        {hours >= 1 ? `You've been here ${hours === 1 ? 'an hour' : `${hours} hours`}` : "You've been here a while"}
      </h2>
      <p className="mt-2 font-medium text-ink-soft">
        Today you've staked {naira(usage.stakedToday)} and made {usage.codesToday} code{usage.codesToday === 1 ? '' : 's'}.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Link to="/safe" onClick={close} className={btn('primary', 'lg')}>Take a break</Link>
        <button type="button" onClick={close} className={btn('secondary', 'lg')}>Keep going</button>
      </div>
    </Dialog>
  )
}

/** 01-opening-booker: the whole screen while booker starts. */
export function Opening({ done, total }: { done?: number; total?: number }) {
  return (
    <div data-bk className="grid min-h-screen place-items-center bg-page text-ink">
      <div className="grid place-items-center gap-4">
        <LoadingShape size={180} label="Opening booker" />
        {total ? (
          <p className="text-center">
            <span className="block text-4xl font-black tabular-nums">{done ?? 0}</span>
            <span className="block font-semibold text-ink-soft">of {total} matches checked</span>
          </p>
        ) : null}
      </div>
    </div>
  )
}

/** 07-offline. */
export function Offline({ onRetry }: { onRetry: () => void }) {
  return (
    <Card>
      <h1 className="text-[32px] font-black tracking-[-0.04em]">You're offline</h1>
      <p className="mt-2 font-medium text-ink-soft">
        Your saved slips are safe. We'll try again by ourselves.
      </p>
      <button type="button" onClick={onRetry} className={`${btn('primary', 'md')} mt-4`}>Try now</button>
    </Card>
  )
}

/** 08-a-page-didnt-load. */
export function LoadFailed({ what, error, onRetry }: { what: string; error?: string; onRetry?: () => void }) {
  return (
    <Card>
      <h1 className="text-[32px] font-black tracking-[-0.04em]">We couldn't load {what}</h1>
      <p className="mt-2 font-medium text-ink-soft">It's us, not you.{error ? ` ${error}` : ''}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {onRetry && <button type="button" onClick={onRetry} className={btn('primary', 'md')}>Try again</button>}
        <Link to="/predictions" className={btn('secondary', 'md')}>Back to predictions</Link>
      </div>
    </Card>
  )
}

/** 09-page-not-found. */
export function NotFound() {
  return (
    <div data-bk className="flex flex-col gap-5">
      <Card>
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">Offside</h1>
        <p className="mt-2 text-lg font-medium text-ink-soft">That page isn't here.</p>
        <Link to="/predictions" className={`${btn('primary', 'lg')} mt-5`}>Back to matches</Link>
      </Card>
    </div>
  )
}

/** The note every page shows while a break is running. */
export function BreakNote() {
  return (
    <p className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">
      <strong className="font-extrabold">You're on a break.</strong> Accumulators, rollovers and codes are
      off until it ends. <Link to="/safe" className="underline">Play safe</Link>
    </p>
  )
}
