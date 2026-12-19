// League tables & motivation (docs/design/Leagues): live standings with zone stripes, geometric club
// shields, animated table-motivation meters, and Standings vs Most motivated sorting.
import { useState } from 'react'
import { motion } from 'motion/react'
import { EmptyState, Icon, ICONS, Seg } from '../components/bk'
import { EASE_OUT, TeamShield, useBookerReducedMotion } from '../components/motion'
import { api, errorText } from '../lib/api'
import { useStoredForm } from '../lib/forms'
import { useOptions } from '../lib/options'

const DEFAULTS = { league: 'epl', region: 'ng' }
const QUICK_LEAGUES: [string, string][] = [
  ['epl', 'Premier League'],
  ['laliga', 'La Liga'],
  ['seriea', 'Serie A'],
  ['bundesliga', 'Bundesliga'],
  ['ligue1', 'Ligue 1'],
  ['efl', 'Championship'],
  ['ucl', 'Champions League'],
  ['uel', 'Europa League'],
]
const ZONE: Record<string, [string, string]> = {
  title: ['Title race', 'b-inf'],
  europe: ['Europe', 'b-inf'],
  promotion: ['Promotion', 'b-pos'],
  relegation: ['Relegation', 'b-neg'],
  midtable: ['Mid-table', 'b-neu'],
  locked: ['Settled', 'b-neu'],
  relegated: ['Relegated', 'b-neg'],
  early: ['Early season', 'b-neu'],
}

interface Row {
  pos: number; team: string; played: number; wins: number; draws: number; losses: number; gd: number; points: number
  motivationZone?: string; motivationScore?: number | null; motivationDetail?: string
}
interface Table { table: string; competition: string; round: number; maxRounds: number; rows: Row[] }

export default function Tables() {
  const form = useStoredForm('f-tables', DEFAULTS)
  const { options } = useOptions()
  const reduced = useBookerReducedMotion()
  const [sort, setSort] = useState<'pos' | 'mot'>('pos')
  const [state, setState] = useState<{ loading?: boolean; tables?: Table[]; league?: string; error?: string }>({})
  const regions = options?.regions ?? ['ng', 'gh', 'ke', 'tz', 'ug', 'zm']

  async function fetchLeague(leagueName: string, regionCode = String(form.values.region || 'ng')) {
    const q = leagueName.trim() || 'epl'
    form.set('league', q)
    form.save()
    setState({ loading: true, league: q })
    try {
      const tables = await api<Table[]>(`/api/tables?league=${encodeURIComponent(q)}&region=${regionCode}`)
      setState({ tables, league: q })
    } catch (err) {
      setState({ error: errorText(err), league: q })
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <form
        className="card league-bar"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          void fetchLeague(String(form.values.league || 'epl'))
        }}
      >
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {QUICK_LEAGUES.map(([code, label]) => (
            <button
              key={code}
              type="button"
              className={`chip${String(form.values.league).toLowerCase() === code ? ' on' : ''}`}
              onClick={() => void fetchLeague(code)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="league-bar-row">
          <label className="fld" style={{ flex: 1, minWidth: 200 }}>
            <span className="lab">Competition or alias</span>
            <input
              className="inp"
              placeholder="epl, laliga, seriea, 'england championship'..."
              value={String(form.values.league ?? '')}
              onChange={(e) => form.set('league', e.target.value)}
            />
          </label>
          <label className="fld" style={{ width: 108 }}>
            <span className="lab">Region</span>
            <select className="inp" value={String(form.values.region ?? 'ng')} onChange={(e) => form.set('region', e.target.value)}>
              {regions.map((r) => <option key={r} value={r}>{r.toUpperCase()}</option>)}
            </select>
          </label>
          <button className="btn pri" type="submit" disabled={state.loading}>
            <Icon d={ICONS.trophy} size={15} />
            {state.loading ? 'Loading…' : 'Load table'}
          </button>
          {state.tables && state.tables.length > 0 && (
            <Seg<'pos' | 'mot'>
              label="Sort table"
              value={sort}
              onChange={setSort}
              options={[['pos', 'Standings'], ['mot', 'Most motivated']]}
            />
          )}
        </div>
      </form>

      {state.loading ? (
        <section className="card" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="ok-dot scan-pulse" /><b>Loading standings and motivation…</b>
          </div>
          {[0, 1, 2, 3, 4].map((i) => <div key={i} className="sk" style={{ height: 34 }} />)}
        </section>
      ) : state.error ? (
        <div className="note-box neg">{state.error}</div>
      ) : !state.tables ? (
        <section className="card">
          <EmptyState scene="stadium" title="League standings & what’s at stake">
            <p>Pick any league above to see live standings paired with table motivation—title races, European spots, promotion chases, and relegation battles.</p>
          </EmptyState>
        </section>
      ) : !state.tables.length ? (
        <section className="card">
          <EmptyState title={`No active tables matched “${state.league}”`}>
            <p>Try one of the league chips above, or an alias like <code>epl</code>, <code>laliga</code>, or <code>seriea</code>.</p>
          </EmptyState>
        </section>
      ) : (
        state.tables.map((t) => {
          const ordered = sort === 'mot'
            ? [...t.rows].sort((a, b) => (b.motivationScore ?? -1) - (a.motivationScore ?? -1) || a.pos - b.pos)
            : t.rows
          return (
            <section key={t.table + t.competition} className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', borderBottom: '1px solid var(--bd)' }}>
                <h2 style={{ fontSize: 18 }}>{t.table}</h2>
                <span className="t3" style={{ fontSize: 12.5 }}>{t.competition} · Round {t.round} of {t.maxRounds}</span>
              </div>
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th className="r">#</th>
                      <th>Team</th>
                      <th className="r">P</th>
                      <th className="r wide">W</th>
                      <th className="r wide">D</th>
                      <th className="r wide">L</th>
                      <th className="r">GD</th>
                      <th className="r">Pts</th>
                      <th>Playing for</th>
                      <th>Motivation</th>
                      <th className="wide">Context</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ordered.map((r, idx) => {
                      const z = r.motivationZone
                      const [zLabel, zCls] = (z && ZONE[z]) || [z ?? '–', 'b-neu']
                      const mScore = r.motivationScore
                      return (
                        <tr key={`${r.pos}-${r.team}`} className={z ? `zone-${z}` : ''}>
                          <td className="r tnum t3" style={{ fontWeight: 600 }}>{r.pos}</td>
                          <td>
                            <span className="ptable-team">
                              <TeamShield name={r.team} size={24} />
                              <b>{r.team}</b>
                            </span>
                          </td>
                          <td className="r tnum">{r.played}</td>
                          <td className="r tnum wide t2">{r.wins}</td>
                          <td className="r tnum wide t2">{r.draws}</td>
                          <td className="r tnum wide t2">{r.losses}</td>
                          <td className={`r tnum ${r.gd > 0 ? 'pos' : r.gd < 0 ? 'neg' : 't3'}`}>{r.gd > 0 ? '+' : ''}{r.gd}</td>
                          <td className="r tnum"><b>{r.points}</b></td>
                          <td>{z ? <span className={`badge ${zCls}`}>{zLabel}</span> : <span className="t3">–</span>}</td>
                          <td>
                            {mScore != null ? (
                              <span className="tbl-mot">
                                <span className="trk">
                                  <motion.span
                                    className="fm"
                                    style={{
                                      width: `${Math.round(mScore * 100)}%`,
                                      background: mScore >= 0.7 ? 'var(--br)' : mScore >= 0.4 ? 'var(--wrn)' : 'var(--tx3)',
                                      transformOrigin: 'left',
                                    }}
                                    initial={reduced ? false : { scaleX: 0 }}
                                    animate={{ scaleX: 1 }}
                                    transition={{ duration: 0.42, delay: Math.min(idx, 12) * 0.02, ease: EASE_OUT }}
                                  />
                                </span>
                                <span className="tnum" style={{ fontSize: 12, fontWeight: 600 }}>{Math.round(mScore * 100)}%</span>
                              </span>
                            ) : <span className="t3">–</span>}
                          </td>
                          <td className="t3 wrap wide" style={{ fontSize: 12.5 }}>{r.motivationDetail ?? ''}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}
