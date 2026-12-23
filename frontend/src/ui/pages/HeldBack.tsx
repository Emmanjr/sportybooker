// 03-held-back-today: the picks booker found but would not publish, with the reason for each, and whether
// holding them back has paid off. The record line comes from /api/record's held block.
import { Link } from 'react-router-dom'
import { matchHref, splitTeams, type FeedPick } from '../../lib/feed'
import { fmtOdds } from '../../lib/format'
import { Blocks, Card, Chip, btn } from '../parts'
import { CrestPair } from './Picks'

export interface HeldRecord { hitRate: number | null; expected: number | null; settled: number }

const pct = (x: number | null | undefined) => (x == null ? '–' : `${Math.round(x * 100)}%`)

/** The API joins each caution rule with a middot and explains it after a colon. The chip is the rule's
 *  name; the explanation stays on the chip as its title, so nothing is lost. */
function reasons(reason?: string): { label: string; detail: string }[] {
  if (!reason) return []
  return reason.split('·').map((part) => {
    const text = part.trim()
    const cut = text.indexOf(':')
    return cut > 0 ? { label: text.slice(0, cut), detail: text } : { label: text, detail: text }
  }).filter((r) => r.label)
}

export function HeldBack({ held, record, loading }: {
  held: FeedPick[]
  record: HeldRecord | null
  loading: boolean
}) {
  if (loading && !held.length) return <Blocks rows={1} height={340} />

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3.5">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Held back today</h1>
        <Link to="/predictions/all" className={btn('secondary', 'md')}>Predictions</Link>
      </div>
      <p className="font-medium text-ink-soft">The gap looked good, but booker didn't trust it.</p>

      {held.length === 0 ? (
        <Card>
          <p className="text-xl font-extrabold">Nothing held back right now.</p>
          <p className="mt-1 font-medium text-ink-soft">Every pick in the last scan either passed the rules or had no gap worth taking.</p>
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
          <table className="w-full border-collapse text-left" style={{ minWidth: 900 }}>
            <thead>
              <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
                <th className="px-4 py-3">Match</th>
                <th className="px-4 py-3">Pick</th>
                <th className="px-4 py-3 text-right">Odds</th>
                <th className="px-4 py-3 text-right">booker</th>
                <th className="px-4 py-3 text-right">SportyBet</th>
                <th className="px-4 py-3 text-right">Edge</th>
                <th className="px-4 py-3">Why it was held back</th>
              </tr>
            </thead>
            <tbody>
              {held.map((p) => {
                const [home, away] = splitTeams(p.fixture)
                return (
                  <tr key={`${p.eventId}-${p.outcomeId}`} className="border-b border-line last:border-0 hover:bg-panel-quiet">
                    <th scope="row" className="px-4 py-3 text-left font-bold">
                      <Link to={matchHref(p.eventId)} className="flex items-center gap-3 text-ink no-underline">
                        <CrestPair home={home} away={away} homeId={p.homeId} awayId={p.awayId} size={34} />
                        <span className="min-w-0">
                          <span className="block truncate">{home} v {away}</span>
                          <span className="block truncate text-sm font-semibold text-ink-soft">{p.league}</span>
                        </span>
                      </Link>
                    </th>
                    <td className="px-4 py-3 font-semibold">{p.pick}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums">{fmtOdds(p.odds)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{pct(p.winProb)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{pct(p.bookProb)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {p.edge == null ? '' : `${p.edge >= 0 ? '+' : ''}${Math.round(p.edge * 100)}%`}
                    </td>
                    <td className="px-4 py-3">
                      <span className="flex flex-wrap gap-1.5">
                        {reasons(p.reason).map((r) => (
                          <Chip key={r.label} tone="amber" title={r.detail}
                            className="inline-block max-w-[220px] truncate align-middle">
                            {r.label}
                          </Chip>
                        ))}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {record && record.settled > 0 && record.hitRate != null && (
        <Card>
          <p className="text-xl font-extrabold">Were they right to hold these?</p>
          <p className="mt-1 font-medium">
            {pct(record.hitRate)} of held-back picks have won, against {pct(record.expected)} expected.
            {' '}So far, {record.expected != null && record.hitRate <= record.expected ? 'yes' : 'the caution has cost something'}.
          </p>
          <Link to="/record" className={`${btn('primary', 'md')} mt-4`}>See the record</Link>
        </Card>
      )}
    </div>
  )
}
