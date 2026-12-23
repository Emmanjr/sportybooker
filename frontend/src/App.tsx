// The booker shell: sidebar navigation (a top bar and bottom tabs on phones) around the sections.
// Pages that hold work in progress (accumulators, a checked code, rollover, backtest) stay mounted while
// hidden, so switching sections never loses it.
import { useEffect, useState } from 'react'
import { Link, NavLink, Navigate, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { Icon, ICONS, PageHead } from './components/bk'
import { BookingSlip } from './components/BookingSlip'
import { SlipDrawer } from './ui/slip/SlipDrawer'
import { BottomBar, Header } from './ui/Shell'
import { SlipBar } from './ui/parts'
import { BookerMotionProvider, EASE_OUT, SPRING_SNAPPY } from './components/motion'
import { naira, useAccount } from './lib/account'
import { useBasket } from './lib/basket'
import { askToSignIn, useAuth } from './lib/auth'
import { useOptions } from './lib/options'
import { useStatus } from './lib/status'
import Accumulators from './pages/Accumulators'
import Alerts from './pages/Alerts'
import Auth, { type AuthMode } from './pages/Auth'
import Check from './pages/Check'
import Fixtures from './pages/Fixtures'
import HowItWorks from './pages/HowItWorks'
import Lab from './pages/Lab'
import Live from './pages/Live'
import Match from './pages/Match'
import MyBets from './pages/MyBets'
import Onboarding from './pages/Onboarding'
import Ops from './pages/Ops'
import PlaySafe from './pages/PlaySafe'
import Predictions from './pages/Predictions'
import Price from './pages/Price'
import Record from './pages/Record'
import Rollover from './pages/Rollover'
import Settings from './pages/Settings'
import Teams, { SearchBox } from './pages/Teams'

interface Section { id: string; label: string; mobileLabel?: string; icon: string; title: string; lower?: boolean; risky?: boolean }
export const SECTIONS: Section[] = [
  { id: 'predictions', label: 'Predictions', icon: ICONS.predictions, title: 'Value predictions' },
  { id: 'accumulators', label: 'Accumulators', mobileLabel: 'Accas', icon: ICONS.accumulators, title: 'Accumulators' },
  { id: 'live', label: 'Live', icon: ICONS.live, title: 'Live' },
  { id: 'mybets', label: 'My bets', mobileLabel: 'My bets', icon: ICONS.mybets, title: 'My bets' },
  { id: 'record', label: 'Results & record', mobileLabel: 'Results', icon: ICONS.record, title: 'Results & record' },
  { id: 'check', label: 'Check a code', icon: ICONS.check, title: 'Check a code' },
  { id: 'rollover', label: 'Rollover', icon: ICONS.rollover, title: 'Rollover', risky: true },
  { id: 'fixtures', label: 'Fixtures', icon: ICONS.calendar, title: 'Fixtures' },
  { id: 'leagues', label: 'Teams & leagues', icon: ICONS.teams, title: 'Teams & leagues' },
  { id: 'lab', label: 'Model lab', icon: ICONS.lab, title: 'Model lab' },
  { id: 'alerts', label: 'Alerts', icon: ICONS.bell, title: 'Alerts', lower: true },
  { id: 'safe', label: 'Play safe', icon: ICONS.shield, title: 'Play safe', lower: true },
  { id: 'settings', label: 'Settings', icon: ICONS.settings, title: 'Settings', lower: true },
]
const MOBILE_TABS = ['predictions', 'accumulators', 'live', 'mybets', 'record']
// Old addresses from the previous layouts still work.
const REDIRECTS: Record<string, string> = {
  build: 'accumulators/custom', tickets: 'accumulators/custom', history: 'record/tickets', performance: 'record/yours',
  tables: 'leagues/tables', backtest: 'lab', '': 'predictions',
}
// Pages with the booking slip as a right-hand column on wide screens.
const SLIP_PAGES = new Set(['predictions', 'match', 'price', 'team', 'leagues'])
const STANDALONE = new Set(['how', 'ops', 'auth'])
// Sections that only make sense with an account: a visitor sees a "sign in to use this" card instead.
const PERSONAL: Record<string, string> = {
  mybets: 'Track the bets you place and see how you’re doing against booker’s picks.',
  alerts: 'Get told when there’s value in your leagues, a price in your slip moves, or a slip settles.',
  safe: 'Set daily and weekly limits that booker enforces, and take a break when you need one.',
  settings: 'Your leagues, bankroll, odds format and notifications.',
  rollover: 'Build a small daily rollover from the most likely picks.',
  check: 'Paste any SportyBet code and have booker rate every leg.',
}

/** The slip bar and drawer. Any price button on any page adds to the same basket, so this is the one
 *  place the slip is opened from. */
/** Account, alerts, play safe, settings, ops and sign out. The design puts these behind the account
 *  button rather than in the main menu. */
function AccountMenu({ admin, scanning, onScan }: { admin: boolean; scanning: boolean; onScan: () => void }) {
  const auth = useAuth()
  const [open, setOpen] = useState(false)
  const items: [string, string][] = [
    ['/alerts', 'Alerts'], ['/safe', 'Play safe'], ['/settings', 'Settings'],
    ...(admin ? ([['/ops', 'Ops console']] as [string, string][]) : []),
    ['/how', 'How booker works'],
  ]
  if (auth.accounts && !auth.user) {
    return <button type="button" className="h-[46px] rounded-pill bg-lime px-5 font-bold text-deep" onClick={() => askToSignIn('signin')}>Sign in</button>
  }
  return (
    <div className="relative" data-bk>
      {admin && <button type="button" disabled={scanning} onClick={onScan}
        className="mr-2 h-[46px] rounded-pill bg-deep-light px-4 font-bold text-white disabled:opacity-60">
        {scanning ? 'Scanning…' : 'Scan'}
      </button>}
      <button type="button" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}
        className="h-[46px] w-[46px] rounded-pill bg-lime font-black text-deep">
        {(auth.user?.name || auth.user?.email || 'B').slice(0, 1).toUpperCase()}
      </button>
      {open && (
        <>
          <button type="button" aria-label="Close menu" className="fixed inset-0 z-40 border-0 bg-transparent" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 z-50 mt-2 w-64 rounded-panel bg-panel p-2 text-ink shadow-[0_18px_40px_rgba(6,28,17,.22)]">
            <div className="px-2 pb-2"><StakeCard /></div>
            {items.map(([to, label]) => (
              <Link key={to} role="menuitem" to={to} onClick={() => setOpen(false)}
                className="block rounded-2xl px-4 py-2.5 font-bold no-underline hover:bg-panel-quiet">{label}</Link>
            ))}
            {auth.user && (
              <button type="button" role="menuitem" onClick={() => { setOpen(false); auth.signOut() }}
                className="block w-full rounded-2xl px-4 py-2.5 text-left font-bold hover:bg-panel-quiet">Sign out</button>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function SlipGate() {
  const legs = useBasket()
  const [open, setOpen] = useState(false)
  const total = legs.reduce((a, p) => a * p.odds, 1)
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener('booker:open-slip', show)
    return () => window.removeEventListener('booker:open-slip', show)
  }, [])
  return (
    <>
      {!open && <SlipBar count={legs.length} odds={total} onOpen={() => setOpen(true)} />}
      {open && <SlipDrawer onClose={() => setOpen(false)} />}
    </>
  )
}

function SignInWall({ section }: { section: string }) {
  const sec = SECTIONS.find((s) => s.id === section)
  return (
    <div className="card signin-wall">
      <span className="eyebrow">{sec?.label}</span>
      <h2>Create a free account to use this</h2>
      <p className="t2" style={{ margin: 0 }}>{PERSONAL[section]}</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn pri" type="button" onClick={() => askToSignIn('signup')}>Create account</button>
        <button className="btn" type="button" onClick={() => askToSignIn('signin')}>Sign in</button>
      </div>
    </div>
  )
}

function StakeCard() {
  const { usage } = useAccount()
  const lim = usage?.limits.daily_stake
  if (!usage) return null
  const pct = lim ? Math.min(100, (usage.stakedToday / lim) * 100) : 0
  return (
    <Link to="/safe" className="card stake-card">
      <b>{lim ? 'Today’s stake limit' : 'Staked today'}</b>
      <span className="tnum">{naira(usage.stakedToday)}{lim ? <> of {naira(lim)}</> : ''}</span>
      {lim ? <span className="trk"><span style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--neg)' : 'var(--br)' }} /></span> : <span className="t3" style={{ fontSize: 12 }}>No daily limit · set one in Play safe</span>}
      <span className="t3" style={{ fontSize: 12 }}>Resets at midnight · {usage.minutesToday} min on booker today</span>
    </Link>
  )
}

function BreakNote() {
  return <div className="note-box"><b>You’re on a break.</b> Accumulators, rollover and booking codes are off until it ends. <Link to="/safe">Play safe</Link></div>
}

function RealityCheck() {
  const { usage, settings } = useAccount()
  const [shown, setShown] = useState(() => +(sessionStorage.getItem('booker.reality') ?? 0))
  const every = settings?.realityMinutes ?? 0
  const due = every > 0 && usage ? Math.floor(usage.minutesToday / every) : 0
  const open = !!usage && !!every && due > shown && due > 0
  const close = () => { sessionStorage.setItem('booker.reality', String(due)); setShown(due) }
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <AnimatePresence>
      {open && usage && (
        <div className="modal-wrap" role="dialog" aria-modal="true" aria-label="Reality check">
          <motion.div className="scrim" aria-hidden initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} />
          <motion.div className="card modal" style={{ maxWidth: 420 }}
            initial={{ opacity: 0, y: 18, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.97 }} transition={SPRING_SNAPPY}>
            <span className="eyebrow">Reality check</span>
            <h2 style={{ margin: 0 }}>You’ve been on booker for {usage.minutesToday} min today</h2>
            <p className="t2" style={{ margin: 0 }}>Staked today {naira(usage.stakedToday)} · {usage.codesToday} booking code{usage.codesToday === 1 ? '' : 's'} · net this week {usage.netWeek >= 0 ? '+' : '−'}{naira(Math.abs(usage.netWeek))}</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" type="button" onClick={close}>Keep going</button>
              <Link className="btn inv" to="/safe" onClick={close}>Take a break</Link>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}

function SearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <AnimatePresence>
      {open && (
        <div className="modal-wrap top" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
          <motion.div className="scrim" onClick={onClose} aria-hidden initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} />
          <motion.div className="modal-search" initial={{ opacity: 0, y: -12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8, scale: 0.98 }} transition={{ duration: 0.2, ease: EASE_OUT }}>
            <SearchBox autoFocus onPick={onClose} />
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}

export default function App() {
  const { pathname } = useLocation()
  const { error } = useOptions()
  const { startScan, status, liveCount } = useStatus()
  const { settings, onBreak } = useAccount()
  const auth = useAuth()
  const { unread } = useAccount()
  const admin = !!auth.user?.admin
  const visitor = auth.accounts && !auth.user
  const [search, setSearch] = useState(false)
  const parts = pathname.slice(1).split('/')
  const [section, sub] = parts
  const current = SECTIONS.find((s) => s.id === section)

  useEffect(() => {
    const extra: Record<string, string> = { match: 'Match', price: 'Price', team: 'Team' }
    document.title = extra[section] ? `${extra[section]} · booker` : current ? `${current.label} · booker` : 'booker'
    requestAnimationFrame(() => window.scrollTo({ top: 0 }))
  }, [current, section, sub])

  // A visitor tried to change something that needs an account (book a code, save a slip...).
  useEffect(() => {
    const ask = () => askToSignIn('signup')
    window.addEventListener('booker:signin-needed', ask)
    return () => window.removeEventListener('booker:signin-needed', ask)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return
      if (e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); return }
      if (e.key !== 'Enter') return
      // Cmd/Ctrl + Enter: run the visible page's form, or start a scan on the predictions page.
      const form = [...document.querySelectorAll<HTMLFormElement>('main form, .modal form')].find((f) => f.offsetParent !== null)
      if (form) { e.preventDefault(); form.requestSubmit(); return }
      if (section === 'predictions' && admin && !status?.scan.running) { e.preventDefault(); startScan() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [startScan, status?.scan.running, section, admin])

  if (!auth.ready) return <div className="onb" aria-busy="true" />
  if (auth.recovering) return <BookerMotionProvider forceReduced={settings?.reduceMotion}><Auth mode="reset" /></BookerMotionProvider>
  if (section === 'auth') {
    const mode = (['signin', 'signup', 'forgot', 'reset'] as const).includes(sub as AuthMode) ? (sub as AuthMode) : 'signin'
    return <BookerMotionProvider forceReduced={settings?.reduceMotion}><Auth mode={mode} /></BookerMotionProvider>
  }
  if (section === 'how') return <BookerMotionProvider forceReduced={settings?.reduceMotion}><HowItWorks /></BookerMotionProvider>
  if (section === 'ops') return admin ? <BookerMotionProvider forceReduced={settings?.reduceMotion}><Ops /></BookerMotionProvider> : <Navigate to="/predictions" replace />
  if (settings && !settings.onboarded && !STANDALONE.has(section)) return <BookerMotionProvider forceReduced={settings?.reduceMotion}><Onboarding /></BookerMotionProvider>
  const known = current || ['match', 'price', 'team'].includes(section)
  if (section in REDIRECTS || !known) return <Navigate to={`/${REDIRECTS[section] ?? 'predictions'}`} replace />
  const show = (id: string) => ({ hidden: section !== id, className: 'page' })
  const slipCol = SLIP_PAGES.has(section)
  return (
    <BookerMotionProvider forceReduced={settings?.reduceMotion}>
      <div className="bk-shell">
        <Header onSearch={() => setSearch(true)} unread={unread}>
          <AccountMenu admin={admin} scanning={!!status?.scan.running} onScan={() => { startScan(); location.hash = '#/predictions' }} />
        </Header>
        <div style={{ minWidth: 0 }}>
          <main className="main bk-main">
            {error && <div className="note-box neg">Couldn't reach the booker server: {error}</div>}
            {section === 'predictions' && <Predictions tab={sub} />}
            {section === 'match' && <Match eventId={decodeURIComponent(sub ?? '')} />}
            {section === 'price' && <Price eventId={decodeURIComponent(parts[1] ?? '')} marketId={parts[2] ?? ''} outcomeId={parts[3] ?? ''}
              specifier={parts[4] && parts[4] !== '-' ? decodeURIComponent(parts[4]) : ''} />}
            <div {...show('accumulators')}>{onBreak && <BreakNote />}<Accumulators tab={section === 'accumulators' ? sub : undefined} /></div>
            {section === 'live' && <Live />}
            {visitor && section in PERSONAL && <SignInWall section={section} />}
            {!visitor && section === 'mybets' && <MyBets />}
            {section === 'record' && <Record tab={sub} />}
            {!visitor && <div {...show('check')}>
              <PageHead title="Check a code" sub="Paste any SportyBet booking code. booker rates every leg against the model and suggests safer or riskier swaps, then re-books it for you if you want." />
              <Check />
            </div>}
            {!visitor && <div {...show('rollover')}>
              <PageHead title="Rollover" sub="A small daily accumulator built from the most likely picks, with the chance of surviving each day of a ladder." />
              {onBreak ? <BreakNote /> : <Rollover />}
            </div>}
            {section === 'fixtures' && <Fixtures />}
            {(section === 'leagues' || section === 'team') && <Teams sub={section === 'leagues' ? sub : undefined} id={section === 'team' ? decodeURIComponent(sub ?? '') : undefined} />}
            <div {...show('lab')}><Lab active={section === 'lab'} /></div>
            {!visitor && section === 'alerts' && <Alerts />}
            {!visitor && section === 'safe' && <PlaySafe />}
            {!visitor && section === 'settings' && <Settings section={sub} />}
            <p className="legal">18+ · Predictions are not guarantees · Gamble responsibly. booker reads SportyBet's public odds; a booking code only reserves a betslip, it never places a bet. <Link to="/how">How booker works</Link></p>
          </main>
        </div>
        {slipCol && <div className="slip-col"><BookingSlip /></div>}
        <SlipGate />
        <BottomBar />
        <nav className="tabbar" aria-label="Mobile sections">
          {SECTIONS.filter((s) => MOBILE_TABS.includes(s.id)).map((s) => (
            <NavLink key={s.id} to={`/${s.id}`}>
              <Icon d={s.icon} size={20} />
              {s.id === 'live' && liveCount > 0 && <span className="dotc live-dot" aria-hidden="true" />}
              {s.mobileLabel ?? s.label}
            </NavLink>
          ))}
        </nav>
        <SearchModal open={search} onClose={() => setSearch(false)} />
        <RealityCheck />
      </div>
    </BookerMotionProvider>
  )
}
