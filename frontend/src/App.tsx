// The booker shell: sidebar navigation (a top bar and bottom tabs on phones) around the sections.
// Pages that hold work in progress (accumulators, a checked code, rollover, backtest) stay mounted while
// hidden, so switching sections never loses it.
import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { SlipDrawer } from './ui/slip/SlipDrawer'
import { BottomBar, Header } from './ui/Shell'
import { SearchOverlay } from './ui/Search'
import { BreakNote, NotFound, RealityCheck } from './ui/States'
import { Card, SlipBar, btn } from './ui/parts'
import { BookerMotionProvider } from './ui/motion'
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
import Teams from './pages/Teams'

// Every address booker answers to, and what to call it in the tab title and the sign-in wall.
const TITLES: Record<string, string> = {
  predictions: 'Predictions', accumulators: 'Accumulators', live: 'Live', mybets: 'My bets',
  record: 'Results', check: 'Check a code', rollover: 'Rollover', fixtures: 'Fixtures',
  leagues: 'Teams', lab: 'Model lab', alerts: 'Alerts', safe: 'Play safe', settings: 'Settings',
  match: 'Match', price: 'Price', team: 'Team', how: 'How booker works', ops: 'Ops',
}

// Old addresses from the previous layouts still work.
const REDIRECTS: Record<string, string> = {
  build: 'accumulators/custom', tickets: 'accumulators/custom', history: 'mybets/slips', performance: 'record/yours',
  tables: 'leagues/tables', backtest: 'lab', '': 'predictions',
}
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
        className="mr-2 hidden h-[46px] rounded-pill bg-deep-light px-4 font-bold text-white disabled:opacity-60 md:inline-block">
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

/** 07-01: a page that needs an account, asked for plainly rather than behind a locked door. */
function SignInWall({ section }: { section: string }) {
  return (
    <div data-bk>
      <Card>
        <p className="font-bold text-ink-soft">{TITLES[section]}</p>
        <h1 className="mt-1 text-[38px] font-black leading-[42px] tracking-[-0.04em]">
          Create a free account to use this
        </h1>
        <p className="mt-2 text-lg font-medium text-ink-soft">{PERSONAL[section]}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" onClick={() => askToSignIn('signup')} className={btn('primary', 'lg')}>
            Create account
          </button>
          <button type="button" onClick={() => askToSignIn('signin')} className={btn('secondary', 'lg')}>
            Sign in
          </button>
        </div>
        <p className="pt-5 text-[15px] font-medium text-ink-soft">
          Predictions, results and the record stay open to everyone.
        </p>
      </Card>
    </div>
  )
}

function StakeCard() {
  const { usage } = useAccount()
  const lim = usage?.limits.daily_stake
  if (!usage) return null
  const pct = lim ? Math.min(100, (usage.stakedToday / lim) * 100) : 0
  return (
    <Link to="/safe" className="block rounded-panel bg-panel-quiet px-4 py-3 text-ink no-underline">
      <b className="block">{lim ? "Today's limit" : 'Staked today'}</b>
      <span className="block text-xl font-black tabular-nums">
        {naira(usage.stakedToday)}{lim ? <> of {naira(lim)}</> : ''}
      </span>
      {lim ? (
        <span className="mt-2 block h-1.5 rounded-pill bg-panel-quieter">
          <span className="block h-1.5 rounded-pill"
            style={{ width: `${pct}%`, background: pct >= 100 ? 'var(--color-delete)' : 'var(--color-green)' }} />
        </span>
      ) : (
        <span className="block font-medium text-ink-soft">No daily limit set</span>
      )}
      <span className="mt-1 block text-[15px] font-medium text-ink-soft">
        {usage.minutesToday} min here today
      </span>
    </Link>
  )
}

export default function App() {
  const { pathname } = useLocation()
  const { error } = useOptions()
  const { startScan, status } = useStatus()
  const { settings, onBreak } = useAccount()
  const auth = useAuth()
  const { unread } = useAccount()
  const admin = !!auth.user?.admin
  const visitor = auth.accounts && !auth.user
  const [search, setSearch] = useState(false)
  const parts = pathname.slice(1).split('/')
  const [section, sub] = parts
  const title = TITLES[section]

  useEffect(() => {
    document.title = title ? `${title} · booker` : 'booker'
    requestAnimationFrame(() => window.scrollTo({ top: 0 }))
  }, [title, section, sub])

  // A visitor tried to change something that needs an account (book a code, save a slip...).
  useEffect(() => {
    const ask = () => askToSignIn('signup')
    window.addEventListener('booker:signin-needed', ask)
    return () => window.removeEventListener('booker:signin-needed', ask)
  }, [])

  useEffect(() => {
    const open = () => setSearch(true)
    window.addEventListener('booker:search', open)
    return () => window.removeEventListener('booker:search', open)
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

  if (!auth.ready) return <div data-bk className="min-h-screen bg-page" aria-busy="true" />
  if (auth.recovering) return <BookerMotionProvider forceReduced={settings?.reduceMotion}><Auth mode="reset" /></BookerMotionProvider>
  if (section === 'auth') {
    const mode = (['signin', 'signup', 'forgot', 'reset'] as const).includes(sub as AuthMode) ? (sub as AuthMode) : 'signin'
    return <BookerMotionProvider forceReduced={settings?.reduceMotion}><Auth mode={mode} /></BookerMotionProvider>
  }
  if (section === 'how') return <BookerMotionProvider forceReduced={settings?.reduceMotion}><HowItWorks /></BookerMotionProvider>
  if (section === 'ops') return admin ? <BookerMotionProvider forceReduced={settings?.reduceMotion}><Ops /></BookerMotionProvider> : <Navigate to="/predictions" replace />
  if (settings && !settings.onboarded && !STANDALONE.has(section)) return <BookerMotionProvider forceReduced={settings?.reduceMotion}><Onboarding /></BookerMotionProvider>
  const known = !!title
  // An old address still works; anything else gets the Offside page rather than a silent bounce.
  if (section in REDIRECTS) return <Navigate to={`/${REDIRECTS[section]}`} replace />
  const show = (id: string) => ({ hidden: section !== id, className: 'page' })
  return (
    <BookerMotionProvider forceReduced={settings?.reduceMotion}>
      <div className="bk-shell">
        <Header onSearch={() => setSearch(true)} unread={unread}>
          <AccountMenu admin={admin} scanning={!!status?.scan.running} onScan={() => { startScan(); location.hash = '#/predictions' }} />
        </Header>
        <div style={{ minWidth: 0 }}>
          <main data-bk className="bk-main mx-auto box-border flex w-full max-w-shell flex-col gap-5 px-4 pb-28 pt-6 md:px-8 md:pb-10 md:pt-7">
            {error && (
              <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">
                Couldn't reach the booker server: {error}
              </p>
            )}
            {!known && <NotFound />}
            {section === 'predictions' && <Predictions tab={sub} />}
            {section === 'match' && <Match eventId={decodeURIComponent(sub ?? '')} />}
            {section === 'price' && <Price eventId={decodeURIComponent(parts[1] ?? '')} marketId={parts[2] ?? ''} outcomeId={parts[3] ?? ''}
              specifier={parts[4] && parts[4] !== '-' ? decodeURIComponent(parts[4]) : ''} />}
            <div {...show('accumulators')}>{onBreak && <BreakNote />}<Accumulators tab={section === 'accumulators' ? sub : undefined} /></div>
            {section === 'live' && <Live />}
            {visitor && section in PERSONAL && <SignInWall section={section} />}
            {!visitor && section === 'mybets' && <MyBets tab={sub} />}
            {section === 'record' && <Record tab={sub} />}
            {!visitor && <div {...show('check')}><Check /></div>}
            {!visitor && <div {...show('rollover')}>{onBreak ? <BreakNote /> : <Rollover />}</div>}
            {section === 'fixtures' && <Fixtures />}
            {(section === 'leagues' || section === 'team') && <Teams sub={section === 'leagues' ? sub : undefined} id={section === 'team' ? decodeURIComponent(sub ?? '') : undefined} />}
            <div {...show('lab')}><Lab active={section === 'lab'} /></div>
            {!visitor && section === 'alerts' && <Alerts />}
            {!visitor && section === 'safe' && <PlaySafe />}
            {!visitor && section === 'settings' && <Settings section={sub} />}
            <p className="pt-4 text-[15px] font-medium text-ink-soft">
              18+ · Predictions are not guarantees · Gamble responsibly. booker reads SportyBet's public
              odds; a booking code only reserves a betslip, it never places a bet.{' '}
              <Link to="/how" className="underline">How booker works</Link>
            </p>
          </main>
        </div>
        <SlipGate />
        <BottomBar />
        <SearchOverlay open={search} onClose={() => setSearch(false)} />
        <RealityCheck />
      </div>
    </BookerMotionProvider>
  )
}
