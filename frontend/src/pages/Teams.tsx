// Teams & leagues (docs/design-features/Team): search (⌘K anywhere), a team page with ratings, form, booker's
// record on the team and its next fixtures, the watchlist, and the league tables.
import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { EmptyState, FormSquares, ICONS, Icon, PageHead, StatCard, initials, kickoff, signedPct, units } from '../components/bk'
import { useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { useToast } from '../lib/toast'
import Tables from './Tables'

interface Hit { type: 'team' | 'league' | 'fixture'; id: string; name: string; league?: string; fixtures?: number; startMs?: number }
interface TeamView {
  id: string; name: string; league: string | null
  rating: { attack: number; defence: number; matches: number } | null; trend: { attack: number; defence: number } | null
  form: { r: string; score: string; ms: number; home: boolean }[]
  booker: { picks: number; graded: number; hitRate: number | null; expected: number | null; units: number }
  next: { eventId: string; home: string; away: string; startMs: number; league: string; model: { home?: number; draw?: number; away?: number } | null
    booker: { pick: string; edge: number; odds: number } | null; rated: boolean }[]
  following: boolean
}
export interface WatchItem { id: string; name: string; league: string | null; next: { eventId: string; opponent: string; home: boolean; startMs: number; value: number | null } | null }

const hitHref = (h: Hit) => (h.type === 'team' ? `/team/${encodeURIComponent(h.id)}` : h.type === 'fixture' ? `/match/${encodeURIComponent(h.id)}` : `/predictions?league=${encodeURIComponent(h.id)}`)

/** The ⌘K search: teams, leagues and fixtures from the last scan. */
export function SearchBox({ autoFocus, onPick }: { autoFocus?: boolean; onPick?: () => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [sel, setSel] = useState(0)
  const nav = useNavigate()
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (autoFocus) ref.current?.focus() }, [autoFocus])
  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return }
    let on = true
    const id = window.setTimeout(() => api<Hit[]>(`/api/search?q=${encodeURIComponent(q)}`).then((h) => { if (on) { setHits(h); setSel(0) } }).catch(() => {}), 150)
    return () => { on = false; window.clearTimeout(id) }
  }, [q])
  const go = (h: Hit) => { nav(h.type === 'league' ? '/predictions' : hitHref(h)); setQ(''); setHits([]); onPick?.() }
  return (
    <div className="search">
      <label className="inp search-inp"><Icon d={ICONS.search} size={16} />
        <input ref={ref} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search teams, leagues or fixtures" aria-label="Search"
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)) }
            if (e.key === 'Enter' && hits[sel]) { e.preventDefault(); go(hits[sel]) }
          }} />
        <span className="kbd">⌘K</span></label>
      {hits.length > 0 && (
        <ul className="card search-hits" role="listbox">
          {hits.map((h, i) => (
            <li key={`${h.type}${h.id}`} role="option" aria-selected={i === sel} className={i === sel ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); go(h) }}>
              <span className="badge b-neu">{h.type}</span><b>{h.name}</b>
              <span className="t3">{h.type === 'league' ? `${h.fixtures} fixtures` : h.league}{h.startMs ? ` · ${kickoff(h.startMs).day} ${kickoff(h.startMs).time}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {q.trim().length >= 2 && !hits.length && <div className="card search-hits t3" style={{ padding: 12, fontSize: 13 }}>Nothing in the last scan matches “{q}”.</div>}
    </div>
  )
}

export function Watchlist({ items }: { items: WatchItem[] }) {
  return (
    <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="sec-h"><h2 style={{ fontSize: 16 }}>Watchlist</h2><span className="t3" style={{ fontSize: 12 }}>{items.length} team{items.length === 1 ? '' : 's'}</span></div>
      {!items.length ? <p className="t3" style={{ fontSize: 13, margin: 0 }}>Follow a team from its page. You’ll get an alert when a followed team gets a value pick.</p> : items.map((w) => (
        <Link key={w.id} to={`/team/${encodeURIComponent(w.id)}`} className="watch-row">
          <div><b>{w.name}</b><span className="t3">{w.next ? `${w.next.home ? 'v' : '@'} ${w.next.opponent} · ${kickoff(w.next.startMs).day} ${kickoff(w.next.startMs).time}` : 'No fixture in the scan window'}</span></div>
          {w.next?.value != null && <span className="badge b-pos">Value · {signedPct(w.next.value)}</span>}
        </Link>
      ))}
      {items.length > 0 && <p className="t3" style={{ fontSize: 12, margin: 0 }}>You’ll get an alert when a followed team gets a value pick.</p>}
    </section>
  )
}

function TeamPage({ id, onFollow }: { id: string; onFollow: () => void }) {
  const [t, setT] = useState<TeamView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const toast = useToast()
  const { refreshAlerts } = useAccount()
  useEffect(() => { let on = true; setT(null); setErr(null); api<TeamView>(`/api/team/${encodeURIComponent(id)}`).then((x) => on && setT(x)).catch((e) => on && setErr(errorText(e))); return () => { on = false } }, [id])
  if (err) return <div className="note-box neg">{err}</div>
  if (!t) return <div className="card" style={{ padding: 16 }}><div className="sk" style={{ height: 160 }} /></div>
  async function follow() {
    if (!t) return
    try {
      await api('/api/watchlist', { teamId: t.id, name: t.name, league: t.league, on: !t.following })
      setT({ ...t, following: !t.following }); onFollow(); refreshAlerts()
      toast(t.following ? `Unfollowed ${t.name}` : `Following ${t.name}`, 'ok')
    } catch (e) { toast(errorText(e), 'err') }
  }
  const p = (x?: number) => (x == null ? '–' : `${Math.round(x * 100)}%`)
  return (
    <>
      <section className="card team-head">
        <span className="team-mark">{initials(t.name)}</span>
        <div style={{ flex: 1, minWidth: 0 }}><h1 style={{ margin: 0 }}>{t.name}</h1><span className="t2">{t.league ?? 'League not in this scan'}</span></div>
        <button className={`btn ${t.following ? 'inv' : ''}`} type="button" onClick={follow}><Icon d={ICONS.star} size={15} />{t.following ? 'Following' : 'Follow'}</button>
      </section>
      <section className="grid-stats stagger">
        <StatCard k="Attack rating" v={t.rating ? <>{t.rating.attack.toFixed(2)} {t.trend && <small className={t.trend.attack >= 0 ? 'pos' : 'neg'}>{t.trend.attack >= 0 ? '▲' : '▼'} {Math.abs(t.trend.attack).toFixed(2)}</small>}</> : '–'}
          s={t.trend ? 'Change over the last 30 days' : 'Fitted to the whole season'} help="Goals scored relative to the league average, adjusted for the defences faced. 1.00 = league average." />
        <StatCard k="Defence rating" v={t.rating ? <>{t.rating.defence.toFixed(2)} {t.trend && <small className={t.trend.defence >= 0 ? 'pos' : 'neg'}>{t.trend.defence >= 0 ? '▲' : '▼'} {Math.abs(t.trend.defence).toFixed(2)}</small>}</> : '–'}
          s="1.00 = league average; higher concedes less" help="How well the team keeps goals out, adjusted for the attacks faced. Above 1.00 is better than the league average." />
        <StatCard k="Form, last 10" v={<FormSquares form={t.form.map((f) => f.r).join('')} n={10} />} s={`${t.form.filter((f) => f.r === 'W').length}W ${t.form.filter((f) => f.r === 'D').length}D ${t.form.filter((f) => f.r === 'L').length}L`} />
        <StatCard k={`booker on ${t.name}`} v={<>{t.booker.picks} <small>pick{t.booker.picks === 1 ? '' : 's'}</small></>}
          s={t.booker.graded ? <>{p(t.booker.hitRate ?? undefined)} hit vs {p(t.booker.expected ?? undefined)} expected · <span className={t.booker.units >= 0 ? 'pos' : 'neg'}>{units(t.booker.units)} u</span></> : 'None settled yet'} />
      </section>
      <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ padding: '14px 16px' }}><h2 style={{ margin: 0 }}>Next fixtures</h2></div>
        {!t.next.length ? <p className="t3" style={{ padding: '0 16px 16px', fontSize: 13 }}>No fixture in the current scan window.</p> : (
          <div style={{ overflowX: 'auto' }}><table className="tbl">
            <thead><tr><th>When</th><th>Fixture</th><th>Model: home · draw · away</th><th>booker</th></tr></thead>
            <tbody>{t.next.map((f) => (
              <tr key={f.eventId}>
                <td className="tnum">{kickoff(f.startMs).day} {kickoff(f.startMs).time}</td>
                <td><Link to={`/match/${encodeURIComponent(f.eventId)}`}><b>{f.home} v {f.away}</b></Link></td>
                <td className="tnum">{f.model ? `${p(f.model.home)} · ${p(f.model.draw)} · ${p(f.model.away)}` : '–'}</td>
                <td>{f.booker ? <Link className="badge b-pos" to={`/match/${encodeURIComponent(f.eventId)}`}>{f.booker.pick} · {signedPct(f.booker.edge)}</Link> : f.rated ? <span className="badge b-neu">Rated · no value yet</span> : <span className="badge b-neu">Not rated yet</span>}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </section>
      {t.form.length > 0 && (
        <section className="card" style={{ padding: 16 }}>
          <h2 style={{ margin: '0 0 10px' }}>Last {t.form.length} results</h2>
          <div className="form-list">{t.form.map((f, i) => (
            <span key={i} className={`fres ${f.r.toLowerCase()}`} title={new Date(f.ms).toLocaleDateString()}>{f.r} <b className="tnum">{f.score}</b><span className="t3">{f.home ? 'home' : 'away'}</span></span>
          ))}</div>
        </section>
      )}
    </>
  )
}

export default function Teams({ sub, id }: { sub?: string; id?: string }) {
  const [watch, setWatch] = useState<WatchItem[]>([])
  const load = () => api<WatchItem[]>('/api/watchlist').then(setWatch).catch(() => {})
  useEffect(() => { load() }, [])
  const tab = id ? 'team' : sub === 'tables' ? 'tables' : 'teams'
  return (
    <>
      <PageHead title="Teams & leagues" sub="Every team in the scan: ratings fitted to the whole season, recent form, booker’s record on them, and what’s next." />
      <nav className="utabs" aria-label="Teams and leagues">
        <NavLink to="/leagues" end className={tab !== 'tables' ? 'on' : ''}>Teams</NavLink>
        <NavLink to="/leagues/tables" className={tab === 'tables' ? 'on' : ''}>League tables</NavLink>
      </nav>
      {tab === 'tables' ? <Tables /> : (
        <div className="team-cols">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
            <SearchBox />
            {id ? <TeamPage id={id} onFollow={load} /> : (
              <section className="card"><EmptyState title="Find a team" icon={ICONS.teams}><p>Search above (or press ⌘K anywhere) for any team, league or fixture in the latest scan. Team pages show ratings, form, booker’s record on them and their next matches.</p></EmptyState></section>
            )}
          </div>
          <Watchlist items={watch} />
        </div>
      )}
    </>
  )
}
