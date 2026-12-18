// Every page stays mounted and only the active one is shown, so a built slip, generated tickets or a running
// job survive switching tabs (the original single-file UI behaved the same way).
import { NavLink, Navigate, useLocation } from 'react-router-dom'
import { Msg } from './components/ui'
import { useOptions } from './lib/options'
import Backtest from './pages/Backtest'
import Build from './pages/Build'
import Check from './pages/Check'
import History from './pages/History'
import Live from './pages/Live'
import Performance from './pages/Performance'
import Rollover from './pages/Rollover'
import Tables from './pages/Tables'
import Tickets from './pages/Tickets'

const TABS: [string, string][] = [
  ['build', 'Build'], ['tickets', 'Tickets'], ['check', 'Check code'], ['live', 'Live'], ['history', 'History'],
  ['performance', 'Performance'], ['rollover', 'Rollover'], ['tables', 'Tables'], ['backtest', 'Backtest'],
]

export default function App() {
  const { pathname } = useLocation()
  const { error } = useOptions()
  const tab = pathname.slice(1)
  if (!TABS.some(([id]) => id === tab)) return <Navigate to="/build" replace />
  const show = (id: string) => ({ hidden: tab !== id })
  return (
    <>
      <header>
        <h1>booker</h1>
        <nav>{TABS.map(([id, label]) => <NavLink key={id} to={`/${id}`}>{label}</NavLink>)}</nav>
      </header>
      {error && <div style={{ padding: '12px 24px' }}><Msg tone="err">Couldn't reach the booker server: {error}</Msg></div>}
      <div {...show('build')}><Build /></div>
      <div {...show('tickets')}><Tickets /></div>
      <div {...show('check')}><Check /></div>
      <div {...show('live')}><Live active={tab === 'live'} /></div>
      <div {...show('history')}><History active={tab === 'history'} /></div>
      <div {...show('performance')}><Performance active={tab === 'performance'} /></div>
      <div {...show('rollover')}><Rollover /></div>
      <div {...show('tables')}><Tables /></div>
      <div {...show('backtest')}><Backtest /></div>
      <footer>Uses SportyBet's public web endpoints. No login, no stake: a booking code only reserves a betslip. Gamble responsibly.</footer>
    </>
  )
}
