// Internal ops console (docs/design-features/Ops): is publishing on, how the last scans went, the health of
// every data source, and the model jobs. Pausing hides new picks (booking codes still need Play safe).
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Logo, StatCard, ago } from '../components/bk'
import { api, errorText } from '../lib/api'
import { useStatus } from '../lib/status'
import { useToast } from '../lib/toast'

interface Source { name: string; status: string; latencyMs: number | null; error: string | null; okMs: number | null; note?: string | null }
interface ScanRow { started_ms: number; finished_ms: number | null; fixtures: number | null; prices: number | null; rated: number | null; published: number | null; held: number | null; notes: string | null; error: string | null }
interface OpsView {
  paused: boolean; pauseReason: string; scan: { running: boolean; nextMs: number | null; intervalMin: number; scheduled?: string }
  budget?: string[]; published?: number; held?: number; fixtures?: number | null
  lastScan: ScanRow | null; publishedToday: number; heldToday: number; rated: number | null; codesToday: number; unsettled: number
  sources: Source[]; scans: ScanRow[]; jobs: { name: string; detail: string; ok: boolean }[]
}
const cls = (s: string) => (s === 'Healthy' ? 'b-pos' : s === 'Degraded' ? 'b-wrn' : s === 'Down' ? 'b-neg' : 'b-neu')
const hhmm = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '–')
const hm = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '–')
const dur = (r: ScanRow) => (r.finished_ms ? `${Math.round((r.finished_ms - r.started_ms) / 1000)} s` : '–')

export default function Ops() {
  const [d, setD] = useState<OpsView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const { startScan } = useStatus()
  const toast = useToast()
  const load = useCallback(async () => { try { const x = await api<OpsView>('/api/ops'); setD(x); setReason(x.pauseReason); setErr(null) } catch (e) { setErr(errorText(e)) } }, [])
  useEffect(() => { document.title = 'Ops · booker'; load(); const id = window.setInterval(load, 60000); return () => window.clearInterval(id) }, [load])
  async function pause(paused: boolean) {
    try { setD(await api<OpsView>('/api/ops/pause', { paused, reason })); toast(paused ? 'Publishing paused' : 'Publishing is back on', 'ok') } catch (e) { toast(errorText(e), 'err') }
  }
  const last = d?.lastScan
  return (
    <div className="ops">
      <header className="pub-top">
        <Link to="/lab" className="logo-link"><Logo /><span className="logo-word">booker ops</span></Link><span className="badge b-wrn">Internal</span>
        <span className="grow" />
        <Link to="/lab" className="btn sm">← Back to booker</Link>
        <span className="mono t3" style={{ fontSize: 12 }}>{new Date().toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
      </header>
      {err && <div className="note-box neg">{err}</div>}
      {(d?.budget ?? []).map((b) => <div key={b} className="note-box wrn"><b>Running low.</b> {b}</div>)}
      <section className="card ops-pub">
        <div>
          <span className="eyebrow">Publishing</span>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span className={d?.paused ? 'live-dot' : 'ok-dot'} />Publishing is {d?.paused ? 'paused' : 'on'}</h1>
          <p className="t2" style={{ margin: 0 }}>{d?.paused ? 'Scans still run and held-back picks are still logged, but nothing new is published until you resume.' : 'New picks go live after each scan. Pausing hides new picks; settled records stay public.'}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {!d?.paused && <input className="inp" style={{ width: 240 }} placeholder="Reason (shown on Predictions)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />}
          <button className={`btn ${d?.paused ? 'pri' : 'inv'}`} type="button" onClick={() => pause(!d?.paused)}>{d?.paused ? 'Resume publishing' : 'Pause publishing'}</button>
        </div>
      </section>
      <section className="grid-stats">
        <StatCard k="Last scan" v={last ? <>{hhmm(last.started_ms)} <small>· {dur(last)}</small></> : '–'} s={d?.scan.running ? 'Scanning now…' : d?.scan.nextMs ? `Next about ${hhmm(d.scan.nextMs)} · every ${d.scan.intervalMin} min` : d?.scan.intervalMin ? `Every ${d.scan.intervalMin} min` : 'Manual scans only'} />
        <StatCard k="Published now" v={<>{d?.published ?? '–'} <small>+{d?.held ?? 0} held back</small></>} s={`Latest scan, same as Predictions · ${d?.fixtures ?? '–'} fixtures, ${d?.rated ?? '–'} rated`} />
        <StatCard k="Codes created today" v={d?.codesToday ?? '–'} s="Booking codes saved with a slip" />
        <StatCard k="Unsettled after full time" tone={(d?.unsettled ?? 0) > 0 ? 'wrn' : ''} v={d?.unsettled ?? '–'} s="Published picks 3 h+ after kick-off, waiting on results" />
      </section>
      <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="sec-h" style={{ padding: '14px 16px' }}><h2>Data sources</h2><span className="t3" style={{ fontSize: 12 }}>Checked every 60 s</span></div>
        <div style={{ overflowX: 'auto' }}><table className="tbl">
          <thead><tr><th>Source</th><th>Status</th><th className="r">Latency</th><th>Last success</th><th>Notes</th></tr></thead>
          <tbody>{(d?.sources ?? []).map((s) => (
            <tr key={s.name}><td><b>{s.name}</b></td><td><span className={`badge ${cls(s.status)}`}>{s.status}</span></td>
              <td className="r tnum">{s.latencyMs != null ? `${s.latencyMs} ms` : '–'}</td><td className="tnum">{s.okMs ? ago(s.okMs) : '–'}</td>
              <td className={s.error ? 'neg' : 't3'} style={{ fontSize: 12.5 }}>{s.error ?? s.note ?? ''}</td></tr>
          ))}</tbody>
        </table></div>
      </section>
      <div className="rec-cols">
        <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="sec-h" style={{ padding: '14px 16px' }}><h2>Scan log</h2><button className="btn sm" type="button" disabled={d?.scan.running} onClick={async () => { await startScan(); load() }}>Run a scan now</button></div>
          {!d?.scans.length ? <p className="t3" style={{ padding: '0 16px 16px', fontSize: 13 }}>Scans are logged from now on.</p> : (
            <div style={{ overflowX: 'auto' }}><table className="tbl">
              <thead><tr><th>Started</th><th className="r">Duration</th><th className="r">Rated</th><th className="r">Published</th><th className="r">Held</th><th>Notes</th></tr></thead>
              <tbody>{d.scans.map((r) => (
                <tr key={r.started_ms}><td className="tnum">{hm(r.started_ms)}</td><td className="r tnum">{dur(r)}</td><td className="r tnum">{r.rated ?? '–'}</td>
                  <td className="r tnum">{r.published ?? '–'}</td><td className="r tnum">{r.held ?? '–'}</td>
                  <td className={r.error ? 'neg' : 't3'} style={{ fontSize: 12.5 }}>{r.error ?? r.notes ?? '—'}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
        <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ margin: 0 }}>Model jobs</h2>
          {(d?.jobs ?? []).map((j) => (
            <div key={j.name} className="kv"><span><b>{j.name}</b><span className="t3" style={{ display: 'block', fontSize: 12 }}>{j.detail}</span></span><span className={`badge ${j.ok ? 'b-pos' : 'b-wrn'}`}>{j.ok ? 'ok' : 'check'}</span></div>
          ))}
          <Link className="btn sm" to="/lab">Run backtest in Model lab</Link>
        </section>
      </div>
    </div>
  )
}
