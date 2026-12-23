// 10 to 13: the model lab. The rules that decide what booker publishes, the test that replays past
// matches to check the model is honest, and the deliberate press that makes a test public. Admins only
// run and publish; everyone can read the rules and the last published test.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalibChart, type CalibRow } from '../components/charts'
import { api, errorText, runJob } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useStoredForm } from '../lib/forms'
import { networkVerdict, networkWarnings, type LearnedGoals, type LearnedNet } from '../lib/learnedDiagnostics'
import { useOptions } from '../lib/options'
import { useStatus } from '../lib/status'
import { useToast } from '../lib/toast'
import { Card, Chip, LoadingShape, StatTile, btn } from '../ui/parts'

interface MarketRow {
  n: number; hitRate: number; avgPredicted: number; brier: number; baselineBrier: number; verdict: string
}
interface Result {
  matches: number; predictions: number; from: string; to: string; saved: boolean
  overall: { brier: number; baselineBrier: number; brierSkillScore?: number }
  platt: { a: number; b: number; brierAfter: number; brierBefore?: number; outOfSample?: number }
  markets: Record<string, MarketRow>; marketOrder: string[]
  calibration: CalibRow[]; calibrationAfter: CalibRow[]
}

const DEFAULTS = {
  sport: 'football', days: '30', teams: '160', samples: '600', tier: '', league: '',
  no_h2h: false, save: false,
}

export const MIN_EDGE_TEXT = "picks need at least +5% edge; smaller edges sit inside the model's noise"

const RULES: [string, string][] = [
  ['Too good to trust', 'Gaps over 20% usually mean missing news, so they are held back.'],
  ['Clear value only', 'At least 5% better than the price. Smaller edges sit inside the noise.'],
  ['Long odds need more', 'The longer the odds, the bigger the edge booker needs before it publishes.'],
  ['Weak markets', 'Both teams to score and the outer goal lines did worse than guessing, so they are held back.'],
  ['Medium confidence', 'Thin data means no pick, however good the gap looks.'],
  ['One pick per match', "So the record isn't padded with bets that rise and fall together."],
  ['Everything is graded', 'Held-back picks settle too. If they win more than expected, the rules are too strict.'],
]

const pct = (x: number | null | undefined, d = 1) => (x == null ? '–' : `${(x * 100).toFixed(d)}%`)
const units = (x: number | null | undefined) => (x == null ? '–' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(3)}`)

interface PolicyWalk {
  folds?: number; published?: number
  unitsAfter?: number; unitsBefore?: number; gain?: number; helps?: boolean; note?: string
}
interface Learned {
  fittedMs?: number; rows?: number
  net?: LearnedNet
  policy?: { walk?: PolicyWalk; helps?: boolean; cells?: { key: string; n: number; trust: number; perPick?: number; claim?: number }[] }
  goals?: LearnedGoals
  live?: boolean; liveAllowed?: boolean
}

/** What booker has learned from its own graded picks, and whether it is allowed to act on it.
 *
 *  Both halves are judged the same way: refit along the history and score only on windows they could not
 *  have seen. Whichever fails that walk stays in shadow, and the panel says so rather than hiding it. */
function LearnedPanel({ d, admin, onRefit, busy }: {
  d: Learned | null; admin: boolean; onRefit: () => void; busy: boolean
}) {
  if (!d?.rows) {
    return (
      <Card>
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">What booker has learned</h2>
        <p className="mt-2 font-medium text-ink-soft">
          Nothing fitted yet. It needs a few hundred settled picks before it can say anything honest.
        </p>
        {admin && (
          <button type="button" onClick={onRefit} disabled={busy} className={`${btn('primary', 'md')} mt-4`}>
            {busy ? 'Fitting…' : 'Fit it now'}
          </button>
        )}
      </Card>
    )
  }
  const nw = d.net?.walk ?? {}
  const nr = d.net?.report ?? null
  const pw = d.policy?.walk ?? {}
  const gw = d.goals?.walk ?? {}
  const verdict = networkVerdict(d.net)
  const warnings = networkWarnings(d.net)
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">What booker has learned</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone={d.live ? 'green' : 'quiet'}>{d.live ? 'Changing picks' : 'Watching only'}</Chip>
          {admin && (
            <button type="button" onClick={onRefit} disabled={busy} className={btn('secondary', 'md')}>
              {busy ? 'Fitting…' : 'Fit again'}
            </button>
          )}
        </div>
      </div>

      <p className="font-medium text-ink-soft">
        Fitted on {d.rows.toLocaleString()} settled picks, published and held back alike. Each part below is
        scored only on games it was never fitted on; anything that fails stays in shadow.
      </p>

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))' }}>
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b className="text-lg">The network</b>
            <Chip tone={verdict.tone}>{verdict.label}</Chip>
          </div>
          <p className="mt-2 font-medium text-ink-soft">
            It reads what the stats model and the bookmaker each said, and is penalised harder for a
            confident wrong pick than it is rewarded for a right one.
          </p>
          {nw.picks ? (
            <dl className="mt-3 flex flex-col">
              {([
                ['Its best picks', units(nw.unitsNet)],
                ["booker's rules, same games", units(nw.unitsRules)],
                ['Its worst window', units(nw.worstNet)],
                ["The rules' worst window", units(nw.worstRules)],
                ...(nr?.brier != null && nr?.baseline_brier != null
                  ? [['Brier (net / bookmaker)', `${nr.brier.toFixed(3)} / ${nr.baseline_brier.toFixed(3)}`] as [string, string]]
                  : []),
                ...(nr?.model_brier != null
                  ? [["booker's model Brier", nr.model_brier.toFixed(3)] as [string, string]]
                  : []),
                ...(nr?.threshold != null
                  ? [['Publish cutoff', pct(nr.threshold, 0)] as [string, string]]
                  : []),
                ['Picks judged', `${nw.picks} over ${nw.folds} windows`],
              ] as [string, string][]).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 border-b border-line py-2 font-semibold last:border-0">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd className="text-right font-extrabold tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          ) : <p className="mt-3 font-medium text-ink-soft">{nw.note ?? 'Not enough settled picks yet.'}</p>}
          {warnings.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1.5 rounded-panel bg-amber px-4 py-3 text-sm font-semibold text-amber-ink">
              {warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
        </Card>

        <Card delay={0.05}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b className="text-lg">The policy</b>
            <Chip tone={d.policy?.helps ? 'lime' : 'coral'}>{d.policy?.helps ? 'Helps' : 'Does not help'}</Chip>
          </div>
          <p className="mt-2 font-medium text-ink-soft">
            It learns which kinds of pick booker's claimed edge comes true on, and discounts the claim
            where it does not. It can only ever hold a pick back, never publish one.
          </p>
          {pw.published ? (
            <dl className="mt-3 flex flex-col">
              {([['After it', units(pw.unitsAfter)],
                 ['Before it', units(pw.unitsBefore)],
                 ['Picks judged', `${pw.published} over ${pw.folds} windows`]] as [string, string][]).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 border-b border-line py-2 font-semibold last:border-0">
                  <dt className="text-ink-soft">{k}</dt>
                  <dd className="text-right font-extrabold tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          ) : <p className="mt-3 font-medium text-ink-soft">{pw.note ?? 'Not enough published picks yet.'}</p>}
        </Card>

        {d.goals && (
          <Card delay={0.1}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b className="text-lg">The goals model</b>
              <Chip tone={d.goals.helps ? 'lime' : 'coral'}>{d.goals.helps ? 'Helps' : 'Does not help'}</Chip>
            </div>
            <p className="mt-2 font-medium text-ink-soft">
              A learned correction to expected goals trained on finished matches (one row per match),
              judged by Poisson deviance against booker's own model. Lower is better.
            </p>
            {gw.matches ? (
              <dl className="mt-3 flex flex-col">
                {([
                  ['Learned deviance', gw.deviance != null ? gw.deviance.toFixed(4) : '–'],
                  ["booker's model deviance", gw.devianceForm != null ? gw.devianceForm.toFixed(4) : '–'],
                  ['Windows beaten', `${gw.windowsWon ?? 0} of ${gw.folds ?? 0}`],
                  ['Matches judged', `${gw.matches.toLocaleString()}${d.goals.matches ? ` of ${d.goals.matches.toLocaleString()}` : ''}`],
                ] as [string, string][]).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4 border-b border-line py-2 font-semibold last:border-0">
                    <dt className="text-ink-soft">{k}</dt>
                    <dd className="text-right font-extrabold tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
            ) : <p className="mt-3 font-medium text-ink-soft">{gw.note ?? 'No harvested matches yet.'}</p>}
          </Card>
        )}
      </div>

      {!!d.policy?.cells?.length && (
        <div className="overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
          <h3 className="px-5 pt-5 text-lg font-extrabold">Where booker's edge came true</h3>
          <table className="mt-3 w-full text-left" style={{ minWidth: 560 }}>
            <thead>
              <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
                <th className="px-4 py-3">Kind of pick</th>
                <th className="px-4 py-3 text-right">Picks</th>
                <th className="px-4 py-3 text-right">It claimed</th>
                <th className="px-4 py-3 text-right">It got</th>
                <th className="px-4 py-3 text-right">Trust</th>
              </tr>
            </thead>
            <tbody>
              {d.policy.cells.filter((c) => (c.claim ?? 0) > 0 && c.n >= 12).slice(0, 12).map((c) => (
                <tr key={c.key} className="border-b border-line font-semibold last:border-0">
                  <th scope="row" className="px-4 py-3 text-left font-bold">{c.key.replace('|', ', ')}</th>
                  <td className="px-4 py-3 text-right tabular-nums">{c.n}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{units(c.claim)}</td>
                  <td className={`px-4 py-3 text-right tabular-nums ${(c.perPick ?? 0) >= 0 ? 'text-green' : 'text-delete'}`}>
                    {units(c.perPick)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{pct(c.trust, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-5 pb-5 pt-3 text-[15px] font-medium text-ink-soft">
            Trust is how much of booker's claim came true. It is measured whether or not it is acted on.
          </p>
        </div>
      )}
    </section>
  )
}
const field = 'h-[46px] w-full rounded-pill border border-line-strong bg-panel px-4 font-semibold'

export default function Lab({ active }: { active: boolean }) {
  const { status } = useStatus()
  const { options } = useOptions()
  const admin = !!useAuth().user?.admin
  const toast = useToast()
  const form = useStoredForm('f-backtest', DEFAULTS)
  const [job, setJob] = useState<{ status: 'idle' | 'running' | 'error' | 'done'; data?: Result; error?: string }>({ status: 'idle' })
  const [live, setLive] = useState<{ ranMs: number; matches: number } | null | undefined>(undefined)
  const [confirm, setConfirm] = useState(false)
  const [learned, setLearned] = useState<Learned | null>(null)
  const [fitting, setFitting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [published, setPublished] = useState(false)
  const cal = status?.calibration

  useEffect(() => {
    if (!active) return
    api<{ backtest: { ranMs: number; matches: number } | null }>('/api/backtest')
      .then((d) => setLive(d.backtest))
      .catch(() => setLive(null))
    api<Learned>('/api/learned').then(setLearned).catch(() => setLearned(null))
  }, [active, published])

  async function refit() {
    setFitting(true)
    try {
      await runJob('/api/jobs/learned', {}, 'Learning from the record', () => {})
      setLearned(await api<Learned>('/api/learned'))
      toast('Fitted. The lab shows what it is worth.', 'ok')
    } catch (e) { toast(errorText(e), 'err') } finally { setFitting(false) }
  }

  async function run() {
    form.save()
    setJob({ status: 'running' })
    try {
      const data = await runJob<Result>('/api/jobs/backtest', form.params(), 'Testing the model', () => {})
      setJob({ status: 'done', data })
    } catch (e) { setJob({ status: 'error', error: errorText(e) }) }
  }

  async function publish() {
    if (!job.data) return
    setBusy(true)
    try {
      await api('/api/backtest/publish', { report: job.data })
      setPublished(true)
      setConfirm(false)
      toast('This test is what everyone sees now', 'ok')
    } catch (e) { toast(errorText(e), 'err') } finally { setBusy(false) }
  }

  // 11: the whole page is the progress while a test runs.
  if (job.status === 'running') {
    return (
      <div data-bk className="flex flex-col gap-5">
        <section className="flex flex-wrap items-center justify-center gap-x-16 gap-y-8 bg-deep px-10 py-12 text-white"
          style={{ borderRadius: 44 }} role="status">
          <LoadingShape size={200} label="Testing the model" fill="var(--color-lime)" />
          <div style={{ flex: '0 1 420px' }}>
            <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">Testing the model</h1>
            <ol className="mt-4 flex flex-col gap-2 text-xl font-extrabold">
              <li>Finding teams</li>
              <li>Reading past results</li>
              <li>Replaying each match</li>
            </ol>
            <p className="mt-4 font-semibold">1 to 3 minutes the first time. You can switch pages.</p>
          </div>
        </section>
      </div>
    )
  }

  const r = job.data

  return (
    <div data-bk className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          {r ? 'Test result' : 'Model lab'}
        </h1>
        <div className="flex flex-wrap gap-2">
          <Link to="/how" className={btn('secondary', 'md')}>How booker works</Link>
          {admin && <Link to="/ops" className={btn('secondary', 'md')}>Ops console</Link>}
        </div>
      </div>

      {r ? (
        <>
          <section className="rounded-feature bg-lime p-7 text-ink bk-rise">
            <p className="text-[28px] font-black leading-9 tracking-[-0.03em]">
              {r.platt.a < 0.97 ? 'The model is a little overconfident.'
                : r.platt.a > 1.03 ? 'The model is a little timid.'
                  : 'The model is about right.'}
            </p>
            <p className="mt-2 text-lg font-semibold">
              {r.platt.a < 0.97 ? 'Its probabilities should shrink towards 50%.'
                : r.platt.a > 1.03 ? 'Its probabilities could be bolder.'
                  : 'Its probabilities land where it says they will.'}
              {r.saved ? ' The correction is saved, so picks use it already.'
                : ' Tick "use the result to correct picks" and run again to apply it.'}
            </p>
          </section>

          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
            <StatTile tone="mint" value={r.matches.toLocaleString()} label="Matches tested" sub={`${r.from} to ${r.to}`} />
            <StatTile delay={0.05} value={r.overall.brier.toFixed(3)} label="Score"
              sub={`Base rate ${r.overall.baselineBrier.toFixed(3)}${r.overall.brierSkillScore != null ? ` · skill ${pct(r.overall.brierSkillScore, 1)}` : ''}. Lower is better`} />
            <StatTile delay={0.1} value={r.predictions.toLocaleString()} label="Predictions checked"
              sub={`After correction ${r.platt.brierAfter.toFixed(3)}`} />
          </div>

          <div className="overflow-x-auto rounded-panel bg-panel shadow-panel bk-rise">
            <table className="w-full text-left" style={{ minWidth: 640 }}>
              <thead>
                <tr className="border-b border-line text-sm font-bold uppercase tracking-wide text-ink-soft">
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3 text-right">Tests</th>
                  <th className="px-4 py-3 text-right">Happened</th>
                  <th className="px-4 py-3 text-right">booker said</th>
                  <th className="px-4 py-3">Verdict</th>
                </tr>
              </thead>
              <tbody>
                {r.marketOrder.map((k) => {
                  const m = r.markets[k]
                  const good = m.verdict.startsWith('beats')
                  const bad = m.verdict.startsWith('WORSE')
                  return (
                    <tr key={k} className="border-b border-line font-semibold last:border-0">
                      <th scope="row" className="px-4 py-3 text-left font-bold">{k}</th>
                      <td className="px-4 py-3 text-right tabular-nums">{m.n}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{pct(m.hitRate)}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{pct(m.avgPredicted)}</td>
                      <td className="px-4 py-3">
                        <Chip tone={good ? 'lime' : bad ? 'coral' : 'quiet'}>{m.verdict}</Chip>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <Card>
            <h2 className="mb-1 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">
              When the model says 70%, how often does it happen?
            </h2>
            <p className="mb-4 font-medium text-ink-soft">
              Dots on the dashed line are exactly right. The second colour is after the correction; a bigger
              dot means more predictions.
            </p>
            <CalibChart rows={r.calibration} after={r.calibrationAfter} />
          </Card>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setJob({ status: 'idle' })} className={btn('secondary', 'lg')}>
              Test again
            </button>
            {admin && !published && (
              <button type="button" onClick={() => setConfirm(true)} className={btn('primary', 'lg')}>
                Show everyone
              </button>
            )}
            {published && <Chip tone="green">Everyone sees this test now</Chip>}
          </div>
        </>
      ) : (
        <>
          <section className="flex flex-col gap-4">
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">The rules behind every pick</h2>
            <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))' }}>
              {RULES.map(([t, d], i) => (
                <Card key={t} delay={Math.min(i, 6) * 0.04}>
                  <b className="text-lg">{t}</b>
                  <p className="mt-1 font-medium text-ink-soft">{d}</p>
                </Card>
              ))}
            </div>
          </section>

          <LearnedPanel d={learned} admin={admin} onRefit={refit} busy={fitting} />

          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))' }}>
            <StatTile tone="lime" value={cal?.fitted ? new Date(cal.fitted).toLocaleDateString([], { day: 'numeric', month: 'short' }) : 'never'}
              label="Last corrected" sub={cal?.matches ? `${cal.matches.toLocaleString()} matches` : 'Run a test with save to fit one'} />
            <StatTile tone="mint" delay={0.05} value={live ? live.matches.toLocaleString() : '–'}
              label="The public test" sub={live ? `From ${new Date(live.ranMs).toLocaleDateString()}` : 'Nothing published yet'} />
            <StatTile delay={0.1} value={status?.published ?? '–'} label="Published last scan"
              sub={status?.fixtures != null ? `${status.fixtures} fixtures rated` : 'No scan yet'} />
          </div>

          {status?.calibrationStale && (
            <p className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">{status.calibrationStale}</p>
          )}

          {job.status === 'error' && (
            <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{job.error}</p>
          )}

          {admin && (
            <Card>
              <h2 className="mb-4 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Test the model on past matches</h2>
              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))' }}>
                <label className="flex flex-col gap-1 font-bold">Sport
                  <select className={field} value={String(form.values.sport ?? 'football')}
                    onChange={(e) => form.set('sport', e.target.value)}>
                    {(options?.sports?.map((s) => s.name) ?? ['football']).map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 font-bold">Days back
                  <input className={field} type="number" min={3} max={120} value={String(form.values.days ?? '30')}
                    onChange={(e) => form.set('days', e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 font-bold">Teams
                  <input className={field} type="number" min={10} max={600} value={String(form.values.teams ?? '160')}
                    onChange={(e) => form.set('teams', e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 font-bold">Most matches
                  <input className={field} type="number" min={20} max={3000} value={String(form.values.samples ?? '600')}
                    onChange={(e) => form.set('samples', e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 font-bold">Leagues
                  <select className={field} value={String(form.values.tier ?? '')}
                    onChange={(e) => form.set('tier', e.target.value)}>
                    <option value="">All</option>
                    {(options?.tiers ?? []).map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 font-bold">Only this league
                  <input className={field} placeholder="all" value={String(form.values.league ?? '')}
                    onChange={(e) => form.set('league', e.target.value)} />
                </label>
              </div>
              <div className="mt-4 flex flex-col gap-2.5">
                <label className="flex items-center gap-2.5 font-semibold">
                  <input type="checkbox" checked={!!form.values.no_h2h}
                    onChange={(e) => form.set('no_h2h', e.target.checked)}
                    className="h-5 w-5 accent-[var(--color-green)]" />
                  Skip past meetings, which runs faster
                </label>
                <label className="flex items-center gap-2.5 font-semibold">
                  <input type="checkbox" checked={!!form.values.save}
                    onChange={(e) => form.set('save', e.target.checked)}
                    className="h-5 w-5 accent-[var(--color-green)]" />
                  Use the result to correct picks
                </label>
              </div>
              <button type="button" onClick={run} className={`${btn('primary', 'lg')} mt-5`}>Run the test</button>
              <p className="pt-3 text-[15px] font-medium text-ink-soft">
                booker rebuilds each team's form as it stood before every finished match, runs the model, and
                checks how often it was right.
              </p>
            </Card>
          )}
        </>
      )}

      {confirm && r && (
        <div data-bk role="dialog" aria-modal="true" aria-label="Show this test to everyone"
          className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[14vh]">
          <button type="button" aria-label="Not now" onClick={() => setConfirm(false)}
            className="absolute inset-0" style={{ backgroundColor: 'var(--color-scrim)' }} />
          <div className="relative w-full max-w-[480px] rounded-feature bg-panel p-7 shadow-lift bk-pop">
            <h2 className="text-[28px] font-black tracking-[-0.03em]">Show this test to everyone?</h2>
            <p className="mt-2 font-medium text-ink-soft">
              It replaces the one visitors see now on Predictions, Results and How it works.
            </p>
            <div className="mt-4 flex flex-wrap gap-4">
              <div className="rounded-panel bg-panel-quiet px-4 py-3">
                <div className="font-bold">Now public</div>
                <div className="text-ink-soft">{live ? `${live.matches.toLocaleString()} matches` : 'Nothing yet'}</div>
              </div>
              <div className="rounded-panel bg-mint px-4 py-3">
                <div className="font-bold">This test</div>
                <div className="text-ink-soft">{r.matches.toLocaleString()} matches</div>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" onClick={() => setConfirm(false)} className={btn('secondary', 'lg')}>Not now</button>
              <button type="button" disabled={busy} onClick={publish} className={btn('primary', 'lg')}>
                {busy ? 'Publishing…' : 'Show it'}
              </button>
            </div>
          </div>
        </div>
      )}

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}
