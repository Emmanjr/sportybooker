// The booker shell: sidebar navigation (a top bar and bottom tabs on phones) around the sections.
// Pages that hold work in progress (accumulators, a checked code, rollover, backtest) stay mounted while
// hidden, so switching sections never loses it.
import { useEffect, useState } from 'react'
import { NavLink, Navigate, useLocation } from 'react-router-dom'
import { Icon, ICONS, Logo, PageHead, Seg, ago, until } from './components/bk'
import { useOptions } from './lib/options'
import { useStatus } from './lib/status'
import { useTheme, type Theme } from './lib/theme'
import Accumulators from './pages/Accumulators'
import Check from './pages/Check'
import Lab from './pages/Lab'
import Leagues from './pages/Leagues'
import Live from './pages/Live'
import Match from './pages/Match'
import Predictions from './pages/Predictions'
import Record from './pages/Record'
import Rollover from './pages/Rollover'

interface Section { id: string; label: string; icon: string; title: string }
export const SECTIONS: Section[] = [
  { id: 'predictions', label: 'Predictions', icon: ICONS.predictions, title: 'Value predictions' },
  { id: 'accumulators', label: 'Accumulators', icon: ICONS.accumulators, title: 'Accumulators' },
  { id: 'live', label: 'Live', icon: ICONS.live, title: 'Live' },
  { id: 'record', label: 'Results & record', icon: ICONS.record, title: 'Results & record' },
  { id: 'check', label: 'Check a code', icon: ICONS.check, title: 'Check a code' },
  { id: 'rollover', label: 'Rollover', icon: ICONS.rollover, title: 'Rollover' },
  { id: 'leagues', label: 'League tables', icon: ICONS.leagues, title: 'League tables' },
  { id: 'lab', label: 'Model lab', icon: ICONS.lab, title: 'Model lab' },
]
const MOBILE_TABS = ['predictions', 'accumulators', 'live', 'record', 'check']
// Old addresses from the previous layout still work.
const REDIRECTS: Record<string, string> = {
  build: 'accumulators/custom', tickets: 'accumulators/tickets', history: 'record/tickets', performance: 'record/yours',
  tables: 'leagues', backtest: 'lab', '': 'predictions',
}

function StatusCard() {
  const { status, error, startScan } = useStatus()
  const [, tick] = useState(0)
  useEffect(() => { const id = window.setInterval(() => tick((n) => n + 1), 30000); return () => window.clearInterval(id) }, [])
  const scan = status?.scan
  const fitted = status?.calibration?.fitted
  const next = until(scan?.nextMs)
  return (
    <div className="card status-card">
      <div className="line">
        <span className={error ? 'live-dot' : 'ok-dot'} />
        {error ? 'Server not reachable' : scan?.running ? 'Model scanning…' : 'Model running'}
      </div>
      <div className="meta">
        {fitted ? `Calibrated ${ago(Date.parse(fitted))}` : 'Not calibrated yet'}<br />
        {scan?.running
          ? `Scanning: ${scan.stages[scan.stage]?.label.toLowerCase() ?? ''}`
          : `Last scan ${ago(status?.lastScanMs)}${next ? ` · next in ${next}` : scan?.intervalMin === 0 ? ' · auto-scan off' : ''}`}
      </div>
      <button className="btn sm" type="button" style={{ width: '100%' }} disabled={!!scan?.running || !!error}
        onClick={() => { startScan(); location.hash = '#/predictions' }}>
        {scan?.running ? 'Scanning…' : <>Run a scan <span className="kbd">⌘↵</span></>}
      </button>
    </div>
  )
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [theme, , setTheme] = useTheme()
  const { liveCount } = useStatus()
  return (
    <>
      {open && <div className="scrim" onClick={onClose} aria-hidden />}
      <aside className={`side${open ? ' open' : ''}`} aria-label="Main">
        <a className="logo-link" href="#/predictions" onClick={onClose}><Logo /><span className="logo-word">booker</span></a>
        <nav className="snav" aria-label="Sections">
          {SECTIONS.map((s) => (
            <NavLink key={s.id} to={`/${s.id}`} onClick={onClose}>
              <Icon d={s.icon} /><span className="grow">{s.label}</span>
              {s.id === 'live' && liveCount > 0 && <span className="badge b-neg tnum" style={{ height: 20 }}>{liveCount}</span>}
            </NavLink>
          ))}
        </nav>
        <StatusCard />
        <Seg<Theme> label="Theme" value={theme} onChange={setTheme}
          options={[['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]} />
        <p className="side-foot">18+ · Predictions are not guarantees · Gamble responsibly</p>
      </aside>
    </>
  )
}

export default function App() {
  const { pathname } = useLocation()
  const { error } = useOptions()
  const { startScan, status } = useStatus()
  const [menu, setMenu] = useState(false)
  const [section, sub] = pathname.slice(1).split('/')
  const current = SECTIONS.find((s) => s.id === section)

  useEffect(() => {
    document.title = section === 'match' ? 'Match · booker' : current ? `${current.label} · booker` : 'booker'
    requestAnimationFrame(() => window.scrollTo({ top: 0 }))
  }, [current, section, sub])

  // Cmd/Ctrl + Enter: run the visible page's form, or start a scan on the predictions page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
      const form = [...document.querySelectorAll<HTMLFormElement>('main form')].find((f) => f.offsetParent !== null)
      if (form) { e.preventDefault(); form.requestSubmit(); return }
      if (!status?.scan.running) { e.preventDefault(); startScan() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [startScan, status?.scan.running])

  if (section in REDIRECTS || (!current && section !== 'match')) return <Navigate to={`/${REDIRECTS[section] ?? 'predictions'}`} replace />
  const show = (id: string) => ({ hidden: section !== id, className: 'page' })
  return (
    <div className="shell">
      <Sidebar open={menu} onClose={() => setMenu(false)} />
      <div style={{ minWidth: 0 }}>
        <div className="topbar">
          <button className="btn ghost icon" type="button" aria-label="Open menu" onClick={() => setMenu(true)}><Icon d={ICONS.menu} /></button>
          <a className="logo-link" href="#/predictions"><Logo size={24} /><span className="logo-word" style={{ fontSize: 18 }}>booker</span></a>
          <span className="grow" />
          <button className="btn sm pri" type="button" disabled={!!status?.scan.running} onClick={() => { startScan(); location.hash = '#/predictions' }}>
            {status?.scan.running ? 'Scanning…' : 'Scan'}
          </button>
        </div>
        <main className="main">
          {error && <div className="note-box neg">Couldn't reach the booker server: {error}</div>}
          {section === 'predictions' && <Predictions />}
          {section === 'match' && <Match eventId={decodeURIComponent(sub ?? '')} />}
          <div {...show('accumulators')}><Accumulators tab={section === 'accumulators' ? sub : undefined} /></div>
          {section === 'live' && <Live />}
          {section === 'record' && <Record tab={sub} />}
          <div {...show('check')}>
            <PageHead title="Check a code" sub="Paste any SportyBet booking code. booker rates every leg against the model and suggests safer or riskier swaps, then re-books it for you if you want." />
            <Check />
          </div>
          <div {...show('rollover')}>
            <PageHead title="Rollover" sub="A small daily accumulator built from the most likely picks, with the chance of surviving each day of a ladder." />
            <Rollover />
          </div>
          <div {...show('leagues')}><Leagues /></div>
          <div {...show('lab')}><Lab active={section === 'lab'} /></div>
          <p className="legal">18+ · Predictions are not guarantees · Gamble responsibly. booker reads SportyBet's public odds; a booking code only reserves a betslip, it never places a bet.</p>
        </main>
      </div>
      <nav className="tabbar" aria-label="Sections">
        {SECTIONS.filter((s) => MOBILE_TABS.includes(s.id)).map((s) => (
          <NavLink key={s.id} to={`/${s.id}`}>
            <Icon d={s.icon} size={20} />{s.label.split(' ')[0]}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
