// 02-alerts and 03-no-alerts-yet. booker writes an alert when a scan finds value in your leagues, when a
// price moves on a slip you saved, when a team you follow gets a pick, and when your slips settle.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAccount } from '../lib/account'
import { Card, Chip, btn } from '../ui/parts'

type Kind = 'value' | 'odds' | 'team' | 'result'
const KIND: Record<string, { label: string; tone: 'lime' | 'amber' | 'quiet' | 'green' }> = {
  value: { label: 'New pick', tone: 'lime' },
  odds: { label: 'Price moved', tone: 'amber' },
  team: { label: 'Team you follow', tone: 'quiet' },
  result: { label: 'Result', tone: 'green' },
}
const FILTERS: [string, string][] = [
  ['all', 'Everything'], ['result', 'Results'], ['value', 'New picks'], ['odds', 'Price changes'],
]

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 90) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'}`
}

export default function Alerts() {
  const { alerts, unread, markRead, settings } = useAccount()
  const [filter, setFilter] = useState('all')

  const shown = useMemo(
    () => alerts.filter((a) => filter === 'all' || a.kind === (filter as Kind)), [alerts, filter])

  // Today first, then the rest, as the design groups them.
  const midnight = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() }, [])
  const today = shown.filter((a) => a.at_ms >= midnight)
  const earlier = shown.filter((a) => a.at_ms < midnight)

  return (
    <div data-bk className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Alerts</h1>
        <div className="flex flex-wrap gap-2">
          <Link to="/settings/notifications" className={btn('secondary', 'md')}>Choose what to get</Link>
          <button type="button" disabled={!unread} onClick={() => markRead()} className={btn('primary', 'md')}>
            Mark all read
          </button>
        </div>
      </div>

      {alerts.length === 0 ? (
        <Card>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">All quiet</h2>
          <p className="mt-2 font-medium text-ink-soft">
            We'll tell you when there's a new pick in your leagues, a price moves on your slip, or a slip finishes.
          </p>
          <Link to="/settings/notifications" className={`${btn('primary', 'md')} mt-4`}>Choose what to get</Link>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap gap-1 self-start rounded-pill bg-panel p-1">
            {FILTERS.map(([v, l]) => (
              <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}
                className={`h-[38px] rounded-pill px-4 font-bold ${filter === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                {l}
              </button>
            ))}
          </div>

          {[['Today', today], ['Earlier', earlier]].map(([label, list]) => {
            const rows = list as typeof alerts
            if (!rows.length) return null
            return (
              <section key={label as string} className="flex flex-col gap-3">
                <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">{label as string}</h2>
                <Card>
                  <ul className="flex flex-col">
                    {rows.map((a) => {
                      const k = KIND[a.kind] ?? KIND.result
                      const body = (
                        <>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <b className="truncate">{a.title}</b>
                              {!a.read && <Chip tone="lime">New</Chip>}
                            </span>
                            <span className="mt-0.5 block font-medium text-ink-soft">{a.body}</span>
                          </span>
                          <Chip tone={k.tone}>{k.label}</Chip>
                          <span className="flex-none font-semibold text-ink-soft">{ago(a.at_ms)}</span>
                        </>
                      )
                      return (
                        <li key={a.id} className="border-b border-line last:border-0">
                          {a.link ? (
                            <Link to={a.link.replace(/^#/, '')} onClick={() => !a.read && markRead([a.id])}
                              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[22px] px-3.5 py-3 text-ink no-underline hover:bg-panel-quiet">
                              {body}
                            </Link>
                          ) : (
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3">
                              {body}
                              {!a.read && (
                                <button type="button" onClick={() => markRead([a.id])} className={btn('secondary', 'sm')}>
                                  Mark read
                                </button>
                              )}
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </Card>
              </section>
            )
          })}

          <Card>
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">How alerts stay useful</h2>
            <ul className="mt-2 flex flex-col gap-2 font-medium text-ink-soft">
              <li>At most one new-pick alert per scan, bundled by league.</li>
              <li>Price alerts only for picks in the slips you saved.</li>
              <li>
                Quiet hours {settings?.quiet.on ? `${settings.quiet.start} to ${settings.quiet.end}` : 'off'}:
                nothing pops up, but alerts still collect here.
              </li>
            </ul>
          </Card>
        </>
      )}

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}
