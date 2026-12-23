// The page frame every screen sits in: deep green header, four main sections, search, alerts and the
// account menu on the right, and a bar across the bottom on phones.
import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { Icon, ICONS } from '../components/bk'

/** The four sections, and what lives under each. The twelve features the design never drew are placed
 *  here rather than left homeless: fixtures and league tables under Matches, rollover and check a code
 *  under Accumulators, closing price and the model lab under Results. */
export interface SubItem {
  label: string
  to: string
  /** Addresses that belong to this tab but are not under it, so the tab stays lit on them. */
  covers?: string[]
}
export interface Section { id: string; label: string; to: string; owns: string[]; sub: SubItem[] }

export const SECTIONS: Section[] = [
  {
    id: 'matches', label: 'Matches', to: '/predictions',
    owns: ['predictions', 'match', 'price', 'fixtures', 'leagues', 'team'],
    sub: [
      { label: 'Predictions', to: '/predictions', covers: ['/match', '/price'] },
      { label: 'Fixtures', to: '/fixtures' },
      { label: 'League tables', to: '/leagues/tables' },
      { label: 'Teams', to: '/leagues', covers: ['/team'] },
    ],
  },
  {
    id: 'accumulators', label: 'Accumulators', to: '/accumulators',
    owns: ['accumulators', 'rollover', 'check'],
    sub: [
      { label: 'Ready-made', to: '/accumulators' },
      { label: 'Build your own', to: '/accumulators/custom' },
      { label: 'Rollover', to: '/rollover' },
      { label: 'Check a code', to: '/check' },
    ],
  },
  {
    id: 'mybets', label: 'My bets', to: '/mybets',
    owns: ['mybets', 'live'],
    sub: [
      { label: 'Your bets', to: '/mybets' },
      { label: 'Betslips', to: '/mybets/slips' },
      { label: 'Live', to: '/live' },
    ],
  },
  {
    id: 'results', label: 'Results', to: '/record',
    owns: ['record', 'lab', 'how'],
    sub: [
      { label: 'Record', to: '/record' },
      { label: 'Closing price', to: '/record/closing' },
      { label: 'Your picks', to: '/record/yours' },
      { label: 'How it works', to: '/how' },
      { label: 'Model lab', to: '/lab' },
    ],
  },
]

export const sectionFor = (path: string): Section | undefined => {
  const first = path.replace(/^\/+/, '').split('/')[0]
  return SECTIONS.find((s) => s.owns.includes(first))
}

const navLink = 'h-[46px] px-5 grid place-items-center rounded-pill font-bold no-underline transition-transform duration-500'

export function Header({ onSearch, unread = 0, children }: {
  onSearch: () => void
  unread?: number
  children?: React.ReactNode
}) {
  const { pathname } = useLocation()
  const here = sectionFor(pathname)
  return (
    <header data-bk className="bg-deep text-white">
      <div className="mx-auto box-border flex max-w-shell flex-wrap items-center gap-x-2.5 gap-y-2.5 px-4 py-3 md:gap-x-7 md:px-8 md:py-3.5">
        <Link to="/predictions" className="mr-auto text-[30px] font-black leading-[34px] tracking-[-0.05em] text-white no-underline">
          booker
        </Link>
        <nav aria-label="Main" className="hidden flex-1 flex-wrap gap-0.5 md:flex">
          {SECTIONS.map((s) => (
            <NavLink
              key={s.id}
              to={s.to}
              aria-current={here?.id === s.id ? 'page' : undefined}
              className={`${navLink} ${here?.id === s.id ? 'bg-lime text-deep' : 'text-white'}`}
            >
              {s.label}
            </NavLink>
          ))}
        </nav>
        <button
          type="button"
          onClick={onSearch}
          className="flex h-[46px] items-center gap-2.5 rounded-pill bg-deep-light px-3 font-semibold text-white sm:pl-4 sm:pr-2"
        >
          <Icon d={ICONS.search} size={20} />
          <span className="hidden sm:inline">Search</span>
          <kbd className="hidden h-7 place-items-center rounded-[9px] bg-deep px-2 text-xs font-bold sm:grid">⌘K</kbd>
        </button>
        <Link to="/alerts" className="relative grid h-[46px] w-[46px] place-items-center rounded-pill bg-deep-light text-white" aria-label={unread ? `Alerts, ${unread} unread` : 'Alerts'}>
          <Icon d={ICONS.bell} size={20} />
          {unread > 0 && (
            <span className="absolute right-1.5 top-1.5 grid h-5 min-w-5 place-items-center rounded-pill bg-lime px-1 text-[11px] font-bold text-deep">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Link>
        {children}
      </div>
      <SubNav />
    </header>
  )
}

function SubNav() {
  const { pathname } = useLocation()
  const here = sectionFor(pathname)
  if (!here) return null
  return (
    <div className="border-t border-white/10">
      <nav aria-label={here.label} className="mx-auto flex max-w-shell gap-0.5 overflow-x-auto px-4 pb-2.5 md:flex-wrap md:px-8">
        {here.sub.map((item, i) => {
          // A match or a team page has no tab of its own, so it names the tab it belongs under and that
          // tab stays lit rather than leaving the row with nothing selected.
          const under = (to: string) => pathname === to || pathname.startsWith(`${to}/`)
          const claimed = here.sub.some((s) => under(s.to) || (s.covers ?? []).some(under))
          const on = claimed ? under(item.to) || (item.covers ?? []).some(under) : i === 0
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={`h-10 flex-none rounded-pill px-4 text-[15px] font-bold no-underline grid place-items-center ${
                on ? 'bg-white/15 text-white' : 'text-white/75 hover:text-white'
              }`}
            >
              {item.label}
            </NavLink>
          )
        })}
      </nav>
    </div>
  )
}

/** On a phone the four sections move to the bottom, as the design's phone screens show. */
export function BottomBar() {
  const { pathname } = useLocation()
  const here = sectionFor(pathname)
  const icons: Record<string, string> = {
    matches: ICONS.predictions, accumulators: ICONS.accumulators, mybets: ICONS.mybets, results: ICONS.record,
  }
  return (
    <nav aria-label="Sections" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] md:hidden">
      {SECTIONS.map((s) => (
        <NavLink
          key={s.id}
          to={s.to}
          className={`flex flex-col items-center gap-1 py-2 text-[11px] font-bold no-underline ${
            here?.id === s.id ? 'text-deep' : 'text-ink-soft'
          }`}
        >
          <Icon d={icons[s.id]} size={20} />
          {s.id === 'accumulators' ? 'Tickets' : s.label}
        </NavLink>
      ))}
    </nav>
  )
}

export function Page({ children }: { children: React.ReactNode }) {
  return <main data-bk className="mx-auto box-border w-full max-w-shell px-8 pb-28 pt-7 md:pb-10">{children}</main>
}

/** Used by screens that have not been rebuilt yet, so they keep their own styling untouched. */
export function useBodyTheme(on: boolean) {
  useEffect(() => {
    document.body.classList.toggle('bk-new', on)
    return () => document.body.classList.remove('bk-new')
  }, [on])
}

export function useUnread(): number {
  const [n] = useState(0)
  return n
}
