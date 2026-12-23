// 15-ops-console: is publishing on, how the last scans went, whether every source is answering, and what
// the model's jobs are doing. Admins only. Pausing hides new picks; the record and settled picks stay
// public, and booking codes still obey Play safe.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorText } from '../lib/api'
import { useStatus } from '../lib/status'
import { useToast } from '../lib/toast'
import { Card, Chip, StatTile, btn } from '../ui/parts'

interface Source {
  name: string; status: string; latencyMs: number | null; error: string | null
  okMs: number | null; note?: string | null
}
interface ScanRow {
  started_ms: number; finished_ms: number | null; fixtures: number | null; prices: number | null
  rated: number | null; published: number | null; held: number | null; notes: string | null; error: string | null
}
interface OpsView {
  paused: boolean; pauseReason: string
  scan: { running: boolean; nextMs: number | null; intervalMin: number; scheduled?: string }
  budget?: string[]; published?: number; held?: number; fixtures?: number | null
  lastScan: ScanRow | null; publishedToday: number; heldToday: number; rated: number | null
  codesToday: number; unsettled: number
  sources: Source[]; scans: ScanRow[]; jobs: { name: string; detail: string; ok: boolean }[]
}

const tone = (s: string) => (s === 'Healthy' ? 'green' : s === 'Degraded' ? 'amber' : s === 'Down' ? 'coral' : 'quiet')
const hhmm = (ms: number | null | undefined) =>
  (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '–')
const dur = (r: ScanRow) => (r.finished_ms ? `${Math.round((r.finished_ms - r.started_ms) / 1000)} s` : '–')
const ago = (ms: number | null | undefined) => {
  if (!ms) return '–'
  const m = Math.round((Date.now() - ms) / 60000)
  if (m < 1) return 'Just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} days ago`
}

export default function Ops() {
  const [d, setD] = useState<OpsView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const { startScan } = useStatus()
  const toast = useToast()

  const load = useCallback(async () => {
    try {
      const x = await api<OpsView>('/api/ops')
      setD(x); setReason(x.pauseReason); setErr(null)
    } catch (e) { setErr(errorText(e)) }
  }, [])

  useEffect(() => {
    document.title = 'Ops · booker'
    load()
    const id = window.setInterval(load, 60000)
    return () => window.clearInterval(id)
  }, [load])

  async function pause(paused: boolean) {
    try {
      setD(await api<OpsView>('/api/ops/pause', { paused, reason }))
      toast(paused ? 'Publishing paused' : 'Publishing is back on', 'ok')
    } catch (e) { toast(errorText(e), 'err') }
  }

  const last = d?.lastScan
  const field = 'h-[46px] rounded-pill border border-line-strong bg-panel px-4 font-semibold'

  return (
    <div data-bk className="mx-auto box-border flex w-full max-w-shell flex-col gap-5 px-8 py-7">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="flex items-center gap-3 text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          Ops console <Chip tone="amber">Internal</Chip>
        </h1>
        <Link to="/predictions" className={btn('secondary', 'md')}>Back to booker</Link>
      </div>

      {err && <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>}
      {(d?.budget ?? []).map((b) => (
        <p key={b} className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">
          <strong className="font-extrabold">Running low.</strong> {b}
        </p>
      ))}

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
        <StatTile tone="lime" value={last ? dur(last) : '–'} label="Last scan"
          sub={d?.scan.running ? 'Scanning now' : d?.scan.nextMs ? `Next at ${hhmm(d.scan.nextMs)}` : 'Manual only'} />
        <StatTile tone="mint" delay={0.05} value={d?.published ?? '–'}
          label={`Pick${(d?.published ?? 0) === 1 ? '' : 's'} live`} sub={`${d?.held ?? 0} held back`} />
        <StatTile delay={0.1} value={d?.codesToday ?? '–'} label="Codes today" sub="Saved with a slip" />
        <StatTile delay={0.15} value={d?.unsettled ?? '–'} label="Waiting to settle"
          sub="Published picks 3 h past kick-off" />
      </div>

      <div className="overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
        <h2 className="px-5 pt-5 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Sources</h2>
        <table className="mt-3 w-full text-left" style={{ minWidth: 640 }}>
          <thead>
            <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
              <th className="px-4 py-3">Source</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last worked</th>
              <th className="px-4 py-3">Note</th>
            </tr>
          </thead>
          <tbody>
            {(d?.sources ?? []).map((s) => (
              <tr key={s.name} className="border-b border-line font-semibold last:border-0">
                <th scope="row" className="px-4 py-3 text-left font-bold">{s.name}</th>
                <td className="px-4 py-3"><Chip tone={tone(s.status)}>{s.status}</Chip></td>
                <td className="px-4 py-3 tabular-nums">{ago(s.okMs)}</td>
                <td className={`px-4 py-3 font-medium ${s.error ? 'text-delete' : 'text-ink-soft'}`}>
                  {s.error ?? s.note ?? (s.latencyMs != null ? `${s.latencyMs} ms` : '')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1 basis-[480px] overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5">
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Scans</h2>
            <button type="button" disabled={d?.scan.running} className={btn('secondary', 'md')}
              onClick={async () => { await startScan(); load() }}>
              {d?.scan.running ? 'Scanning…' : 'Scan now'}
            </button>
          </div>
          {!d?.scans.length ? (
            <p className="px-5 pb-5 pt-3 font-medium text-ink-soft">Scans are logged from now on.</p>
          ) : (
            <table className="mt-3 w-full text-left" style={{ minWidth: 520 }}>
              <thead>
                <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
                  <th className="px-4 py-3">Scan</th>
                  <th className="px-4 py-3 text-right">Took</th>
                  <th className="px-4 py-3 text-right">Rated</th>
                  <th className="px-4 py-3 text-right">Live</th>
                  <th className="px-4 py-3 text-right">Held</th>
                </tr>
              </thead>
              <tbody>
                {d.scans.map((r) => (
                  <tr key={r.started_ms} className="border-b border-line font-semibold last:border-0"
                    title={r.error ?? r.notes ?? undefined}>
                    <th scope="row" className="px-4 py-3 text-left font-bold tabular-nums">{hhmm(r.started_ms)}</th>
                    <td className="px-4 py-3 text-right tabular-nums">{dur(r)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.rated ?? '–'}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.published ?? '–'}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.held ?? '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="flex min-w-0 flex-1 basis-[320px] flex-col gap-4">
          <Card>
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">
              Publishing is {d?.paused ? 'paused' : 'on'}
            </h2>
            <p className="mt-2 font-medium text-ink-soft">
              {d?.paused
                ? 'Scans still run and held-back picks are still logged, but nothing new goes live until you resume.'
                : 'New picks go live after each scan. Pausing hides new ones; the record stays public.'}
            </p>
            {!d?.paused && (
              <label className="mt-4 flex flex-col gap-1 font-bold">Reason, shown on Matches
                <input className={field} maxLength={200} value={reason}
                  onChange={(e) => setReason(e.target.value)} />
              </label>
            )}
            <button type="button" onClick={() => pause(!d?.paused)}
              className={`${btn(d?.paused ? 'primary' : 'danger', 'lg')} mt-4`}>
              {d?.paused ? 'Resume publishing' : 'Pause publishing'}
            </button>
          </Card>

          <Card delay={0.05}>
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Jobs</h2>
            <ul className="mt-3 flex flex-col">
              {(d?.jobs ?? []).map((j) => (
                <li key={j.name} className="flex items-center justify-between gap-3 border-b border-line py-3 last:border-0">
                  <span className="min-w-0">
                    <b className="block">{j.name}</b>
                    <span className="block font-medium text-ink-soft">{j.detail}</span>
                  </span>
                  <Chip tone={j.ok ? 'green' : 'amber'}>{j.ok ? 'ok' : 'check'}</Chip>
                </li>
              ))}
            </ul>
            <Link to="/lab" className={`${btn('secondary', 'md')} mt-4`}>Model lab</Link>
          </Card>
        </div>
      </div>
    </div>
  )
}
