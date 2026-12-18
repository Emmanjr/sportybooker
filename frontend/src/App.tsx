// Every page stays mounted and only the active one is shown, so a built slip, generated tickets or a running
// job survive switching tabs (the original single-file UI behaved the same way).
import { useEffect } from 'react'
import { NavLink, Navigate, useLocation } from 'react-router-dom'
import { Msg } from './components/ui'
import { useOptions } from './lib/options'
import { useTheme } from './lib/theme'
import Backtest from './pages/Backtest'
import Build from './pages/Build'
import Check from './pages/Check'
import History from './pages/History'
import Live from './pages/Live'
import Performance from './pages/Performance'
import Rollover from './pages/Rollover'
import Tables from './pages/Tables'
import Tickets from './pages/Tickets'

const TABS: [string, string, string][] = [
  ['build', 'Build', 'Build a slip'], ['tickets', 'Tickets', 'Several tickets at once'], ['check', 'Check code', 'Rate any booking code'],
  ['live', 'Live', 'Open tickets, live scores'], ['history', 'History', 'Your slips and results'],
  ['performance', 'Performance', 'How the picks are doing'], ['rollover', 'Rollover', 'Daily rollover ladder'],
  ['tables', 'Tables', 'League tables & motivation'], ['backtest', 'Backtest', 'Is the model honest?'],
]
const THEME_LABEL = { system: 'Auto', light: 'Light', dark: 'Dark' } as const
const THEME_ICON = { system: '◐', light: '☀', dark: '☾' } as const

export default function App() {
  const { pathname } = useLocation()
  const { error } = useOptions()
  const [theme, cycleTheme] = useTheme()
  const tab = pathname.slice(1)
  const current = TABS.find(([id]) => id === tab)

  useEffect(() => {
    document.title = current ? `${current[1]} · booker` : 'booker'
    window.scrollTo({ top: 0 })
  }, [current])

  // Cmd/Ctrl + Enter runs the form on the visible tab.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
      const form = document.querySelector<HTMLFormElement>('.page:not([hidden]) form')
      if (form) { e.preventDefault(); form.requestSubmit() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!current) return <Navigate to="/build" replace />
  const show = (id: string) => ({ hidden: tab !== id, className: 'page' })
  return (
    <>
      <header>
        <a className="brand" href="#/build" aria-label="booker home">
          <span className="logo" aria-hidden>b</span>booker
        </a>
        <nav aria-label="Sections">{TABS.map(([id, label, hint]) => <NavLink key={id} to={`/${id}`} title={hint}>{label}</NavLink>)}</nav>
        <button type="button" className="theme" onClick={cycleTheme} title={`Theme: ${THEME_LABEL[theme]} (click to change)`}>
          <span aria-hidden>{THEME_ICON[theme]}</span> {THEME_LABEL[theme]}
        </button>
      </header>
      <div className="page-title">
        <h2>{current[1]}</h2><span className="sub">{current[2]}</span>
        {!['live', 'history', 'performance'].includes(tab) && (
          <span className="kbd-hint sub"><kbd>⌘</kbd>/<kbd>Ctrl</kbd> + <kbd>Enter</kbd> to run</span>
        )}
      </div>
      {error && <div className="page-msg"><Msg tone="err">Couldn't reach the booker server: {error}</Msg></div>}
      <div {...show('build')}><Build /></div>
      <div {...show('tickets')}><Tickets /></div>
      <div {...show('check')}><Check /></div>
      <div {...show('live')}><Live active={tab === 'live'} /></div>
      <div {...show('history')}><History active={tab === 'history'} /></div>
      <div {...show('performance')}><Performance active={tab === 'performance'} /></div>
      <div {...show('rollover')}><Rollover /></div>
      <div {...show('tables')}><Tables /></div>
      <div {...show('backtest')}><Backtest /></div>
      <footer>Uses SportyBet's public web endpoints. No login, no stake: a booking code only reserves a betslip. 18+ · Gamble responsibly.</footer>
    </>
  )
}
