import { useState } from 'react'
import { Empty, Field, LeagueChips, Msg, Progress, RegionSelect, Spinner } from '../components/ui'
import { api, errorText } from '../lib/api'
import { useStoredForm } from '../lib/forms'

const DEFAULTS = { league: 'epl', region: 'ng' }
const ZONE: Record<string, string> = {
  title: 'Title', europe: 'Europe', promotion: 'Promotion', relegation: 'Relegation', midtable: 'Mid-table',
  locked: 'Settled', relegated: 'Relegated', early: 'Early',
}

interface Row { pos: number; team: string; played: number; wins: number; draws: number; losses: number; gd: number; points: number
  motivationZone?: string; motivationScore?: number | null; motivationDetail?: string }
interface Table { table: string; competition: string; round: number; maxRounds: number; rows: Row[] }

export default function Tables() {
  const form = useStoredForm('f-tables', DEFAULTS)
  const [state, setState] = useState<{ loading?: boolean; tables?: Table[]; league?: string; error?: string }>({})
  return (
    <section className="full">
      <form className="panel bar" autoComplete="off" onSubmit={async (e) => {
        e.preventDefault()
        form.save()
        const p = form.params(), league = String(p.league || 'epl')
        setState({ loading: true })
        try {
          setState({ tables: await api<Table[]>(`/api/tables?league=${encodeURIComponent(league)}&region=${p.region || 'ng'}`), league })
        } catch (err) { setState({ error: errorText(err) }) }
      }}>
        <Field form={form} name="league" label="League" placeholder="epl, laliga, seriea, 'england championship'..." />
        <RegionSelect form={form} style={{ maxWidth: 140 }} />
        <button className="primary" type="submit" disabled={state.loading}>{state.loading ? <><Spinner />Loading…</> : 'Load tables'}</button>
        <LeagueChips form={form} replace />
      </form>
      <div className="results">
        {state.loading ? <Progress p="Fetching standings…" />
          : state.error ? <Msg tone="err">{state.error}</Msg>
          : !state.tables ? (
            <Empty title="League tables & motivation">
              Live standings, with each team's table motivation: title race, European or promotion spots, or a relegation fight.
              Mid-table teams with nothing to play for score low.
            </Empty>
          ) : !state.tables.length ? <Empty>No active league tables match “{state.league}”. Try an alias like epl, laliga or seriea.</Empty>
          : state.tables.map((t) => (
            <div key={t.table + t.competition} className="panel">
              <div className="card-h"><h3>{t.table}</h3><span className="sub">{t.competition} · round {t.round} of {t.maxRounds}</span></div>
              <div className="tablewrap"><table>
                <thead><tr><th className="num">#</th><th>Team</th><th className="num">P</th><th className="num wide">W</th><th className="num wide">D</th><th className="num wide">L</th>
                  <th className="num">GD</th><th className="num">Pts</th><th>Playing for</th><th>Motivation</th><th className="wide">Why</th></tr></thead>
                <tbody>{t.rows.map((r) => (
                  <tr key={r.pos + r.team}>
                    <td className="num">{r.pos}</td><td className="fx">{r.team}</td><td className="num">{r.played}</td>
                    <td className="num wide">{r.wins}</td><td className="num wide">{r.draws}</td><td className="num wide">{r.losses}</td>
                    <td className="num">{r.gd > 0 ? '+' : ''}{r.gd}</td><td className="num"><b>{r.points}</b></td>
                    <td>{r.motivationZone ? <span className={`badge z-${r.motivationZone}`}>{ZONE[r.motivationZone] ?? r.motivationZone}</span> : '–'}</td>
                    <td>{r.motivationScore != null ? <><span className="meter"><i style={{ width: `${(r.motivationScore * 100).toFixed(0)}%` }} /></span> {Math.round(r.motivationScore * 100)}%</> : '–'}</td>
                    <td className="sub wide">{r.motivationDetail ?? ''}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </div>
          ))}
      </div>
    </section>
  )
}
