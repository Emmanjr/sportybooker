// The Matches section's Teams tab: the list you follow (14-find-a-team), one team's page (15-team), and
// the league tables under their own address. The ⌘K search box lives in the header.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { FindATeam, TeamPage, type WatchItem } from '../ui/pages/TeamsView'
import Tables from './Tables'

export type { WatchItem }

export default function Teams({ sub, id }: { sub?: string; id?: string }) {
  const [watch, setWatch] = useState<WatchItem[]>([])
  const load = useCallback(() => { api<WatchItem[]>('/api/watchlist').then(setWatch).catch(() => {}) }, [])
  useEffect(() => { load() }, [load])

  if (sub === 'tables') return <Tables />

  const openSearch = () => window.dispatchEvent(new CustomEvent('booker:search'))

  return (
    <div data-bk className="flex flex-col gap-5">
      {id ? <TeamPage id={id} onFollow={load} /> : <FindATeam watch={watch} onOpenSearch={openSearch} />}
      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}
