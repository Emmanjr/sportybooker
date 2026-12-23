// 19-scan-running, 21-before-the-first-scan, 22-scan-failed, 23-new-picks-paused. Every stage, count and
// time comes from /api/status, so the panel is a window on the real scan, not a mock of one.
import { Link } from 'react-router-dom'
import { useStatus } from '../../lib/status'
import { Icon, ICONS } from '../../components/bk'
import { LoadingShape, btn } from '../parts'
import { clipPath } from '../shapes'

const cookie = { clipPath: clipPath('cookie') }

/** The deep green panel while the scan runs. Picks already on the page stay up behind it. */
export function ScanRunning() {
  const { status, cancelScan } = useStatus()
  const scan = status?.scan
  if (!scan?.running) return null
  const [done, total] = scan.progress ?? [0, 0]

  return (
    <>
      <section role="status" aria-label="Checking matches"
        className="flex flex-wrap items-center justify-center gap-x-20 gap-y-10 bg-deep px-10 py-11 text-white"
        style={{ borderRadius: 44 }}>
        <LoadingShape size={240} label="Checking matches" fill="var(--color-lime)" />
        <div style={{ flex: '0 1 440px' }}>
          <h1 className="mb-3.5 text-[46px] font-black leading-[50px] tracking-[-0.045em]">Checking matches</h1>
          <ol>
            {scan.stages.map((st, i) => {
              const state = i < scan.stage ? 'done' : i === scan.stage ? 'now' : 'todo'
              return (
                <li key={st.label} className="flex items-center gap-4 py-2.5 text-xl font-extrabold"
                  style={{ opacity: state === 'todo' ? 0.7 : 1 }}>
                  <span aria-hidden="true"
                    className={`grid flex-none place-items-center font-black ${state === 'now' ? 'bk-pulse' : ''}`}
                    style={{
                      ...cookie, width: 50, height: 50,
                      background: state === 'todo' ? '#2F7552' : 'var(--color-lime)',
                      color: state === 'todo' ? '#FFFFFF' : 'var(--color-deep)',
                    }}>
                    {state === 'done' ? <Icon d={ICONS.check2} size={22} /> : i + 1}
                  </span>
                  <span className="leading-[1.25]">
                    {st.label}
                    {st.detail && <><br /><span className="text-base font-medium tabular-nums">{st.detail}</span></>}
                  </span>
                </li>
              )
            })}
          </ol>
          {total > 0 && (
            <div className="my-4 h-1.5 overflow-hidden rounded-pill" style={{ background: '#2F7552' }}>
              <div className="h-full rounded-pill bg-lime transition-[width] duration-500"
                style={{ width: `${Math.min(100, (done / total) * 100)}%` }} />
            </div>
          )}
          <button type="button" onClick={() => cancelScan()} className={btn('secondary', 'md', 'bg-deep-light text-white')}>
            Stop
          </button>
        </div>
      </section>
      <p className="text-center font-semibold">You can leave this page. Your current picks stay up until it finishes.</p>
    </>
  )
}

/** 21: nothing has ever been scanned on this install. */
export function BeforeFirstScan({ admin, onScan }: { admin: boolean; onScan: () => void }) {
  return (
    <section className="flex flex-wrap items-center justify-center gap-x-16 gap-y-8 bg-deep px-10 py-12 text-white bk-rise"
      style={{ borderRadius: 44 }}>
      <LoadingShape size={200} label="Waiting for the first scan" fill="var(--color-lime)" />
      <div style={{ flex: '0 1 440px' }}>
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">Your first picks are close</h1>
        <p className="mt-3.5 text-lg font-medium">
          booker checks every big league and keeps only the good prices. It takes about a minute.
        </p>
        {admin ? (
          <button type="button" onClick={onScan} className={`${btn('lime', 'lg')} mt-6`}>Start checking</button>
        ) : (
          <p className="mt-6 font-semibold">The next check runs automatically.</p>
        )}
      </div>
    </section>
  )
}

/** 22: the last scan failed, and the picks on screen are the ones from before it. */
export function ScanFailed({ error, sinceMs, onRetry }: { error: string; sinceMs?: number | null; onRetry?: () => void }) {
  const at = sinceMs ? new Date(sinceMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-panel bg-coral px-5 py-4 text-coral-ink bk-rise">
      <p className="min-w-0 flex-1 font-semibold">
        <b>The last scan didn't finish.</b> {error}
        {at && <> These picks are from {at}.</>}
      </p>
      {onRetry && <button type="button" onClick={onRetry} className={btn('secondary', 'md', 'bg-panel')}>Try again</button>}
    </div>
  )
}

/** 23: publishing is paused on purpose. The record and settled picks stay open. */
export function PicksPaused({ reason }: { reason?: string }) {
  return (
    <section className="rounded-feature-lg bg-amber px-10 py-11 text-amber-ink bk-rise">
      <h1 className="text-[38px] font-black leading-[42px] tracking-[-0.04em]">
        New picks are paused while we check something.
      </h1>
      <p className="mt-3 text-lg font-medium">
        {reason ? `${reason} ` : ''}The record is still open, and picks you already have still settle.
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Link to="/record" className={btn('primary', 'md')}>See the record</Link>
        <Link to="/fixtures" className={btn('secondary', 'md', 'bg-panel')}>Browse fixtures</Link>
      </div>
    </section>
  )
}
