// 13-league-tables: the standings, what each club is playing for, and how much it has to play for.
// Every row comes from /api/tables. The motivation column is the model's own number, not a guess.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorText } from '../lib/api'
import { ClubBadge } from '../ui/ClubBadge'
import { Blocks, Card, Chip } from '../ui/parts'

const QUICK_LEAGUES: [string, string][] = [
  ['epl', 'Premier League'], ['laliga', 'La Liga'], ['seriea', 'Serie A'], ['bundesliga', 'Bundesliga'],
  ['ligue1', 'Ligue 1'], ['efl', 'Championship'], ['ucl', 'Champions League'], ['uel', 'Europa League'],
]

const ZONE: Record<string, { label: string; tone: 'lime' | 'green' | 'amber' | 'coral' | 'quiet' }> = {
  title: { label: 'Title', tone: 'lime' },
  europe: { label: 'Europe', tone: 'green' },
  promotion: { label: 'Promotion', tone: 'green' },
  relegation: { label: 'Relegation', tone: 'coral' },
  relegated: { label: 'Relegated', tone: 'coral' },
  midtable: { label: 'Mid-table', tone: 'quiet' },
  locked: { label: 'Settled', tone: 'quiet' },
  early: { label: 'Early season', tone: 'quiet' },
}

interface Row {
  pos: number; team: string; played: number; wins: number; draws: number; losses: number
  gd: number; points: number
  motivationZone?: string; motivationScore?: number | null; motivationDetail?: string
}
interface Table { table: string; competition: string; round: number; maxRounds: number; rows: Row[] }

const LEAGUE_KEY = 'booker.tables.league'

export default function Tables() {
  const [league, setLeague] = useState(() => {
    try { return localStorage.getItem(LEAGUE_KEY) || 'epl' } catch { return 'epl' }
  })
  const [tables, setTables] = useState<Table[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [sort, setSort] = useState<'pos' | 'mot'>('pos')

  useEffect(() => {
    try { localStorage.setItem(LEAGUE_KEY, league) } catch { /* private mode */ }
    let on = true
    setTables(null); setErr(null)
    api<Table[]>(`/api/tables?league=${encodeURIComponent(league)}`)
      .then((t) => on && setTables(t))
      .catch((e) => on && setErr(errorText(e)))
    return () => { on = false }
  }, [league])

  return (
    <div data-bk className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          {tables?.[0]?.table ?? QUICK_LEAGUES.find(([c]) => c === league)?.[1] ?? 'League tables'}
        </h1>
        <div className="flex gap-1 rounded-pill bg-panel p-1">
          {([['pos', 'Standings'], ['mot', 'Most to play for']] as const).map(([v, l]) => (
            <button key={v} type="button" aria-pressed={sort === v} onClick={() => setSort(v)}
              className={`h-[38px] rounded-pill px-4 font-bold ${sort === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
              {l}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {QUICK_LEAGUES.map(([code, label]) => (
          <button key={code} type="button" aria-pressed={league === code} onClick={() => setLeague(code)}
            className={`h-[42px] rounded-pill px-4 font-bold ${league === code ? 'bg-deep text-white' : 'bg-panel text-ink'}`}>
            {label}
          </button>
        ))}
      </div>

      {err && (
        <Card>
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">No table for that competition</h2>
          <p className="mt-2 font-medium text-ink-soft">{err}</p>
        </Card>
      )}

      {!tables && !err && <Blocks rows={1} height={420} />}

      {tables?.map((t) => {
        const rows = sort === 'mot'
          ? [...t.rows].sort((a, b) => (b.motivationScore ?? -1) - (a.motivationScore ?? -1))
          : t.rows
        return (
          <section key={t.table} className="overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
            <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pt-5">
              <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">{t.competition}</h2>
              <span className="font-semibold text-ink-soft">Round {t.round} of {t.maxRounds}</span>
            </div>
            <table className="mt-3 w-full text-left" style={{ minWidth: 760 }}>
              <thead>
                <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
                  <th className="px-4 py-3">Team</th>
                  <th className="px-4 py-3 text-right">Played</th>
                  <th className="px-4 py-3 text-right">Goal difference</th>
                  <th className="px-4 py-3 text-right">Points</th>
                  <th className="px-4 py-3">Playing for</th>
                  <th className="px-4 py-3 text-right">Motivation</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const zone = r.motivationZone ? ZONE[r.motivationZone] : undefined
                  return (
                    <tr key={r.team} className="border-b border-line font-semibold last:border-0 hover:bg-panel-quiet">
                      <th scope="row" className="px-4 py-3 text-left font-bold">
                        <span className="flex items-center gap-3">
                          <span className="w-6 flex-none text-right text-ink-soft tabular-nums">{r.pos}</span>
                          <ClubBadge name={r.team} size={32} />
                          <span className="min-w-0 truncate">{r.team}</span>
                        </span>
                      </th>
                      <td className="px-4 py-3 text-right tabular-nums">{r.played}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                      <td className="px-4 py-3 text-right font-black tabular-nums">{r.points}</td>
                      <td className="px-4 py-3">
                        {zone && <Chip tone={zone.tone} title={r.motivationDetail}>{zone.label}</Chip>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums" title={r.motivationDetail}>
                        {r.motivationScore == null ? '–' : `${Math.round(r.motivationScore * 100)}%`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        )
      })}

      <p className="font-semibold text-ink-soft">
        Motivation is how much the club still has riding on the season at this point in it. booker uses it
        when a table position is worth more than form.
      </p>

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}
