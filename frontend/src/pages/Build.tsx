// Build your own — the one custom builder. Three steps carry anyone through it (how big a win, when,
// which leagues) and every expert knob lives under Advanced, so each setting has exactly one control.
// The same form builds one slip or several tickets, so there is only ever one Build button.
import { useEffect, useMemo, useState } from 'react'
import { EmptyState, Icon, ICONS, Q, Seg } from '../components/bk'
import { LongShot } from '../components/LongShot'
import { SlipView } from '../components/SlipView'
import { Msg, Progress, Spinner, addLeague, fromPct, toPct } from '../components/ui'
import { useAccount } from '../lib/account'
import { api, errorText } from '../lib/api'
import { useStoredForm, type FormValues, type StoredForm } from '../lib/forms'
import { useOptions } from '../lib/options'
import { useReveal } from '../lib/reveal'
import type { Slip, TicketsResult } from '../lib/types'
import { useJob, type JobState } from '../lib/useJob'
import { TicketsView } from './Tickets'

// One stored form behind both the steps and Advanced. `mode` is the only browser-only key: it picks which
// job runs. The rest are the API's own names, so nothing has to be translated twice.
const DEFAULTS = {
  mode: 'one', parlay: '3', count: '3', max_uses: '1', book: false,
  day: 'any', hours: '48', date: '', time: '',
  league: '', tier: '', exclude: '',
  leg: '', min_odds: '', max_odds: '', legs: '', tolerance: '0.10',
  sport: 'football', region: 'ng', strategy: '', markets: '', min_edge: '', min_prob: '', min_book_prob: '',
  model_weight: '0.40', form_games: '10', max_matches: '120', outcome: '',
  edge: false, prefer_early: false, allow_unrated: false, no_calibration: false, include_srl: false,
}

interface League { country: string; tournament: string; events: number }

const num = (v: unknown): number | null => {
  const t = String(v ?? '').trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
const tokens = (s: unknown) => String(s ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean)

// ---------------------------------------------------------------- what the server will actually do
// Mirrors booker/service.py so the steps can show the legs and per-pick odds instead of asking for them.
const LEG_HEADROOM = 0.20
const MAX_AUTO_LEGS = 16
const AUTO_MIN_ODDS = 1.20
const AUTO_MAX_ODDS = 2.00

/** The per-pick odds band the build will really use, after `leg` and the defaults are applied. */
function pickBand(v: FormValues): [number, number] {
  const leg = num(v.leg)
  let min = num(v.min_odds)
  let max = num(v.max_odds)
  if (leg != null && leg > 1) {
    if (min == null) min = leg
    if (max == null) max = Math.max(min + 0.01, leg * (1 + LEG_HEADROOM))
  }
  return [min ?? AUTO_MIN_ODDS, max ?? AUTO_MAX_ODDS]
}

/** service.auto_legs: the leg range that can actually reach `total` with this per-pick band. */
export function autoLegs(min: number, max: number, total: number, tol: number): [number, number] {
  const lo = total * (1 - tol)
  const hi = total * (1 + tol)
  const nMin = Math.max(1, Math.ceil(Math.log(lo) / Math.log(max)))
  const nMax = Math.min(MAX_AUTO_LEGS, Math.max(nMin, Math.floor(Math.log(hi) / Math.log(min))))
  const avg = Math.exp(0.5 * (Math.log(min) + Math.log(max)))
  const need = Math.max(nMin, Math.min(nMax, Math.ceil(Math.log(total) / Math.log(avg))))
  let a = Math.max(nMin, need - 2)
  let b = Math.min(nMax, Math.max(need + 1, a))
  if (a > b) { a = nMin; b = Math.max(nMin, nMax) }
  return [a, b]
}

interface Shape {
  target: number
  legs: [number, number]
  each: [number, number]
  autoLegs: boolean
  tooFew: number | null  // picks needed if the chosen leg cap can't reach the target
}

/** What the current settings add up to: how many picks, at what odds each. */
export function shape(v: FormValues): Shape | null {
  const target = num(v.parlay)
  const tol = num(v.tolerance) ?? 0.10
  const [min, max] = pickBand(v)
  if (target == null || target <= 1.01 || min <= 1 || max <= min || tol <= 0 || tol >= 1) return null
  const set = String(v.legs ?? '').trim()
  const m = /^(\d+)(?:-(\d+))?$/.exec(set)
  const legs: [number, number] = m
    ? [Number(m[1]), Number(m[2] ?? m[1])]
    : autoLegs(min, max, target, tol)
  if (legs[0] < 1 || legs[1] < legs[0]) return null
  const need = Math.ceil(Math.log(target * (1 - tol)) / Math.log(max))
  return {
    target,
    legs,
    each: [target ** (1 / legs[1]), target ** (1 / legs[0])],
    autoLegs: !m,
    tooFew: max ** legs[1] < target * (1 - tol) ? need : null,
  }
}

const odds1 = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2))
const legsText = (s: Shape) => (s.legs[0] === s.legs[1] ? `${s.legs[0]} picks` : `${s.legs[0]}–${s.legs[1]} picks`)
const eachText = (s: Shape) =>
  s.each[0].toFixed(2) === s.each[1].toFixed(2) ? `${s.each[0].toFixed(2)}` : `${s.each[0].toFixed(2)}–${s.each[1].toFixed(2)}`

// ---------------------------------------------------------------- when
type WhenKey = 'today' | 'tomorrow' | 'hours' | 'date'
const whenKey = (v: FormValues): WhenKey =>
  String(v.date ?? '').trim() ? 'date' : v.day === 'today' ? 'today' : v.day === 'tomorrow' ? 'tomorrow' : 'hours'

const isoDay = (offset = 0) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function setWhen(form: StoredForm, k: WhenKey) {
  if (k === 'date') {
    form.set('day', 'any')
    if (!String(form.values.date ?? '').trim()) form.set('date', isoDay(1))
    return
  }
  form.set('date', '')
  form.set('day', k === 'hours' ? 'any' : k)
}

// ---------------------------------------------------------------- leagues
const TARGETS = ['2', '3', '5', '10']
const LEAGUE_CHIPS: [string, string][] = [
  ['epl', 'Premier League'], ['laliga', 'La Liga'], ['seriea', 'Serie A'], ['bundesliga', 'Bundesliga'],
  ['ligue1', 'Ligue 1'], ['ucl', 'Champions League'], ['uel', 'Europa League'], ['efl', 'Championship & EFL'],
]
const rowName = (r: League) => `${r.country} ${r.tournament}`

function gamesFor(alias: string, rows: League[], targets: Record<string, string[]> | undefined): number {
  const want = targets?.[alias] ?? [alias]
  return rows.reduce((a, r) => (want.some((w) => rowName(r).toLowerCase().includes(w)) ? a + r.events : a), 0)
}

// One league lookup per time window, kept for the session: switching back and forth costs nothing.
const LEAGUE_CACHE = new Map<string, League[]>()

// ---------------------------------------------------------------- small fields in the new design system
function Fld({ label, help, hint, children }: {
  label: React.ReactNode; help?: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode
}) {
  return (
    <label className="fld">
      <span className="lab">{label}{help && <> <Q>{help}</Q></>}</span>
      {children}
      {hint && <span className="t3" style={{ fontSize: 11.5, fontWeight: 400 }}>{hint}</span>}
    </label>
  )
}

function NumFld({ form, name, label, help, hint, placeholder, step, min, max, type = 'number' }: {
  form: StoredForm; name: string; label: React.ReactNode; help?: React.ReactNode; hint?: React.ReactNode
  placeholder?: string; step?: string; min?: string; max?: string; type?: 'number' | 'text' | 'date'
}) {
  return (
    <Fld label={label} help={help} hint={hint}>
      <span className="inp">
        <input name={name} type={type} step={step} min={min} max={max} placeholder={placeholder} autoComplete="off"
          value={String(form.values[name] ?? '')} onChange={(e) => form.set(name, e.target.value)} />
      </span>
    </Fld>
  )
}

/** Stored as a fraction (0.55), typed as a percentage (55). */
function PctFld({ form, name, label, help, placeholder }: {
  form: StoredForm; name: string; label: React.ReactNode; help?: React.ReactNode; placeholder?: string
}) {
  const stored = String(form.values[name] ?? '')
  const [text, setText] = useState(() => toPct(stored))
  useEffect(() => { setText((t) => (fromPct(t) === fromPct(toPct(stored)) ? t : toPct(stored))) }, [stored])
  return (
    <Fld label={label} help={help}>
      <span className="inp">
        <input name={name} type="text" inputMode="decimal" placeholder={placeholder} autoComplete="off" value={text}
          onChange={(e) => { const t = e.target.value.replace(/[%\s]/g, ''); setText(t); form.set(name, fromPct(t)) }} />
        <span className="unit" aria-hidden>%</span>
      </span>
    </Fld>
  )
}

function Sel({ form, name, label, help, options }: {
  form: StoredForm; name: string; label: React.ReactNode; help?: React.ReactNode; options: [string, string][]
}) {
  return (
    <Fld label={label} help={help}>
      <span className="inp">
        <select name={name} value={String(form.values[name] ?? '')} onChange={(e) => form.set(name, e.target.value)}>
          {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </span>
    </Fld>
  )
}

function Chk({ form, name, label }: { form: StoredForm; name: string; label: React.ReactNode }) {
  return (
    <label className="bld-chk">
      <input type="checkbox" name={name} checked={!!form.values[name]} onChange={(e) => form.set(name, e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

/** The results column for whichever job ran last. */
function Out<T>({ state, idle, done }: { state: JobState<T>; idle: React.ReactNode; done: (d: T) => React.ReactNode }) {
  if (state.status === 'idle') return <>{idle}</>
  if (state.status === 'running') return <Progress p={state.progress} />
  if (state.status === 'error') return <Msg tone="err">{state.error}</Msg>
  return <>{done(state.data)}</>
}

// ---------------------------------------------------------------- the page
export default function Build({ active = true }: { active?: boolean }) {
  const form = useStoredForm('f-build', DEFAULTS)
  const { options } = useOptions()
  const { settings } = useAccount()
  const slipJob = useJob<Slip>()
  const ticketsJob = useJob<TicketsResult>()
  const [ran, setRan] = useState<'slip' | 'tickets' | null>(null)
  const [autoBooked, setAutoBooked] = useState(false)
  const job = ran === 'tickets' ? ticketsJob : slipJob
  const reveal = useReveal<HTMLDivElement>(job.state.status)
  const [rows, setRows] = useState<League[] | null>(null)
  const [rowsBusy, setRowsBusy] = useState(false)
  const [rowsErr, setRowsErr] = useState<string | null>(null)
  const [moreLeagues, setMoreLeagues] = useState(false)
  // Whether step 1 is on a preset or a typed target. Kept here, not derived from the value, so typing
  // "1000" doesn't close the box as it passes through "10".
  const [custom, setCustom] = useState(() => !TARGETS.includes(String(form.values.parlay ?? '')))

  const v = form.values
  const many = v.mode === 'many'
  const sh = shape(v)
  const [, bandMax] = pickBand(v)
  const chosen = tokens(v.league)
  const hideRisky = !!settings?.hideRisky
  const myLeagues = settings?.leagues ?? []
  const count = Math.max(1, Math.min(20, num(v.count) ?? 3))

  // --- which leagues have fixtures in this window: looked up in the background, never a button to press
  const probe = useMemo(() => ({
    sport: String(v.sport || 'football'), region: String(v.region || 'ng'), day: String(v.day || 'any'),
    hours: num(v.hours) ?? 48, date: String(v.date ?? '').trim(), time: String(v.time ?? '').trim(),
    include_srl: !!v.include_srl,
  }), [v.sport, v.region, v.day, v.hours, v.date, v.time, v.include_srl])
  const probeKey = JSON.stringify(probe)

  useEffect(() => {
    if (!active) return
    const hit = LEAGUE_CACHE.get(probeKey)
    if (hit) { setRows(hit); setRowsErr(null); setRowsBusy(false); return }
    let dead = false
    setRowsBusy(true)
    const timer = window.setTimeout(async () => {
      const body: Record<string, string | number | boolean> = {
        sport: probe.sport, region: probe.region, day: probe.day, hours: probe.hours,
      }
      if (probe.date) body.date = probe.date
      if (probe.time) body.time = probe.time
      if (probe.include_srl) body.include_srl = true
      try {
        const got = await api<League[]>('/api/leagues', body)
        LEAGUE_CACHE.set(probeKey, got)
        if (!dead) { setRows(got); setRowsErr(null) }
      } catch (e) {
        if (!dead) { setRows(null); setRowsErr(errorText(e)) }
      } finally {
        if (!dead) setRowsBusy(false)
      }
    }, 500)
    return () => { dead = true; window.clearTimeout(timer) }
  }, [active, probeKey, probe])

  const used = new Set(LEAGUE_CHIPS.flatMap(([a]) => options?.leagueTargets?.[a] ?? [a]))
  const others = (rows ?? []).filter((r) => {
    const name = rowName(r).toLowerCase()
    return ![...used].some((w) => name.includes(w))
  })

  function toggleLeague(alias: string) {
    const next = chosen.includes(alias) ? chosen.filter((x) => x !== alias) : [...chosen, alias]
    form.set('league', next.join(', '))
    if (next.length) form.set('tier', '')  // an explicit list wins; a tier would widen it again
  }

  function submit(e?: React.FormEvent) {
    e?.preventDefault()
    form.save()
    const p = form.params()
    delete p.mode
    if (many) {
      setRan('tickets')
      setAutoBooked(!!v.book)
      void ticketsJob.run('/api/jobs/tickets', p, v.book ? 'Building and booking tickets' : 'Building tickets')
    } else {
      delete p.count
      delete p.max_uses
      delete p.book
      setRan('slip')
      void slipJob.run('/api/jobs/slip', p, 'Building slip')
    }
  }

  const idle = (
    <section className="card">
      <EmptyState scene="ticket" title={many ? 'Build several tickets at once' : 'Build a slip to your own shape'}>
        <p>
          Pick a target, a time window and the leagues you want. booker scans SportyBet, rates every pick with its
          stats model and keeps the ones the bookmaker underprices — the same rules as the published feed, with a
          warning on any leg that falls outside them.
        </p>
      </EmptyState>
    </section>
  )

  const goLabel = sh
    ? many
      ? `Build ${count} tickets · ${odds1(sh.target)}× each · ~${legsText(sh)}`
      : `Build slip · ${odds1(sh.target)}× · ~${legsText(sh)}`
    : 'Build slip'

  return (
    <div className="bld-cols">
      <form className="card bld" autoComplete="off" onSubmit={submit}>
        <div className="bld-top">
          <Seg label="What to build" value={many ? 'many' : 'one'} onChange={(m) => form.set('mode', m)}
            options={[['one', 'One slip'], ['many', 'Several tickets']]} />
          {many && (
            <div className="chips-row" role="group" aria-label="How many tickets">
              {['2', '3', '4', '5'].map((n) => (
                <button key={n} type="button" className={`chip${String(count) === n ? ' on' : ''}`}
                  onClick={() => form.set('count', n)}>{n} tickets</button>
              ))}
            </div>
          )}
        </div>

        <ol className="bld-steps">
          <li>
            <span className="n">1</span>
            <div className="bd">
              <b>How big a win?</b>
              <span className="t3">Total odds for the whole {many ? 'ticket' : 'slip'}</span>
              <div className="chips-row">
                {TARGETS.filter((t) => !hideRisky || +t < 5).map((t) => (
                  <button key={t} type="button" className={`chip${!custom && String(v.parlay) === t ? ' on' : ''}`}
                    onClick={() => { setCustom(false); form.set('parlay', t) }}>{t}×</button>
                ))}
                <button type="button" className={`chip${custom ? ' on' : ''}`} onClick={() => setCustom(true)}>Custom</button>
              </div>
              {custom && (
                <span className="inp" style={{ maxWidth: 160, marginTop: 2 }}>
                  <input name="parlay" type="number" step="0.01" min="1.02" placeholder="e.g. 7.5" autoComplete="off"
                    aria-label="Custom total odds" value={String(v.parlay ?? '')} onChange={(e) => form.set('parlay', e.target.value)} />
                  <span className="unit" aria-hidden>×</span>
                </span>
              )}
              {sh ? (
                <span className="bld-hint">
                  <Icon d={ICONS.target} size={14} />
                  About <b>{legsText(sh)}</b> at <b>{eachText(sh)}</b> each
                  {sh.autoLegs ? '' : ' (you set the number of picks under Advanced)'}
                </span>
              ) : (
                <span className="bld-hint wrn">Pick a target above 1.01× to see how many picks it needs.</span>
              )}
              {sh?.tooFew != null && (
                <div className="note-box wrn" style={{ margin: 0 }}>
                  {sh.legs[1]} picks at {bandMax.toFixed(2)} can only reach {(bandMax ** sh.legs[1]).toFixed(2)}×.
                  Allow at least {sh.tooFew} picks, or raise the max per-pick odds under Advanced.
                </div>
              )}
              {sh && <LongShot odds={sh.target} win={null} legs={sh.legs[1]} />}
            </div>
          </li>

          <li>
            <span className="n">2</span>
            <div className="bd">
              <b>When?</b>
              <span className="t3">Only matches kicking off in this window are used</span>
              <div className="chips-row">
                {([['today', 'Today'], ['tomorrow', 'Tomorrow'], ['hours', `Next ${num(v.hours) ?? 48}h`], ['date', 'Pick a date']] as [WhenKey, string][])
                  .map(([k, l]) => (
                    <button key={k} type="button" className={`chip${whenKey(v) === k ? ' on' : ''}`} onClick={() => setWhen(form, k)}>{l}</button>
                  ))}
              </div>
              {whenKey(v) === 'date' && (
                <span className="inp" style={{ maxWidth: 190, marginTop: 2 }}>
                  <input name="date" type="date" aria-label="Date" value={String(v.date ?? '')} min={isoDay()}
                    onChange={(e) => form.set('date', e.target.value)} />
                </span>
              )}
              {whenKey(v) === 'hours' && String(v.time ?? '').trim() && (
                <span className="bld-hint wrn">
                  The kick-off window {String(v.time)} set under Advanced only applies to one day, so this builds from today's games.
                </span>
              )}
            </div>
          </li>

          <li>
            <span className="n">3</span>
            <div className="bd">
              <b>Which leagues?</b>
              <span className="t3">
                {chosen.length ? `${chosen.length} chosen` : v.sport === 'football' ? 'Top leagues, unless you choose some' : 'All leagues, unless you choose some'}
                {rowsBusy ? ' · checking which have games…' : rows ? ` · ${rows.reduce((a, r) => a + r.events, 0)} games in this window` : ''}
              </span>
              <div className="chips-row">
                <button type="button" className={`chip${chosen.length ? '' : ' on'}`}
                  onClick={() => { form.set('league', ''); form.set('tier', '') }}>Top leagues</button>
                {!!myLeagues.length && (
                  <button type="button" className="chip" title="The leagues you follow in Settings"
                    onClick={() => { form.set('league', myLeagues.join(', ')); form.set('tier', '') }}>My leagues</button>
                )}
                {LEAGUE_CHIPS.map(([alias, name]) => {
                  const n = rows ? gamesFor(alias, rows, options?.leagueTargets) : null
                  const empty = n === 0
                  return (
                    <button key={alias} type="button" className={`chip${chosen.includes(alias) ? ' on' : ''}${empty ? ' off' : ''}`}
                      disabled={empty && !chosen.includes(alias)}
                      title={empty ? `No ${name} games in this window` : n ? `${name}: ${n} game${n === 1 ? '' : 's'} in this window` : undefined}
                      onClick={() => toggleLeague(alias)}>
                      {name}{n ? <span className="n">{n}</span> : null}
                    </button>
                  )
                })}
              </div>
              {chosen.some((c) => !LEAGUE_CHIPS.some(([a]) => a === c)) && (
                <span className="bld-hint">
                  Also using: {chosen.filter((c) => !LEAGUE_CHIPS.some(([a]) => a === c)).join(', ')}
                  {' '}<button type="button" className="link-btn" onClick={() => form.set('league', chosen.filter((c) => LEAGUE_CHIPS.some(([a]) => a === c)).join(', '))}>clear</button>
                </span>
              )}
              {rowsErr && <span className="bld-hint wrn">Couldn’t check which leagues have games ({rowsErr}). The chips still work.</span>}
              {!!others.length && (
                <>
                  <button type="button" className="link-btn" onClick={() => setMoreLeagues((o) => !o)}>
                    {moreLeagues ? 'Hide other leagues' : `Other leagues with games (${others.length})`}
                  </button>
                  {moreLeagues && (
                    <div className="bld-more">
                      {others.slice(0, 60).map((r) => {
                        const name = rowName(r)
                        const on = chosen.includes(name.toLowerCase())
                        return (
                          <button key={name} type="button" className={`chip${on ? ' on' : ''}`}
                            onClick={() => form.set('league', on
                              ? chosen.filter((x) => x !== name.toLowerCase()).join(', ')
                              : addLeague(String(v.league ?? ''), name))}>
                            {name}<span className="n">{r.events}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </li>
        </ol>

        <details className="bld-adv">
          <summary>Advanced<span className="t3">per-pick odds, number of picks, model filters, sport &amp; site</span></summary>

          <span className="eyebrow">Odds per pick</span>
          <div className="bld-grid">
            <NumFld form={form} name="min_odds" label="Lowest pick odds" placeholder={AUTO_MIN_ODDS.toFixed(2)} step="0.01" min="1.01" />
            <NumFld form={form} name="max_odds" label="Highest pick odds" placeholder={AUTO_MAX_ODDS.toFixed(2)} step="0.01" min="1.01" />
            <NumFld form={form} name="leg" label="Aim each pick near" help="Sets the band around one price: lowest = this, highest = 20% above it."
              placeholder="off" step="0.01" min="1.01" />
            <NumFld form={form} name="legs" label="Number of picks" type="text"
              help="Blank lets booker work it out from your target and the odds band."
              placeholder={sh?.autoLegs ? `auto (${sh.legs[0]}-${sh.legs[1]})` : 'auto, e.g. 3-6'} />
            <PctFld form={form} name="tolerance" label="How close to the target" help="A slip counts as on target if its odds land within this much of your target." placeholder="10" />
            {many && (
              <NumFld form={form} name="max_uses" label="Tickets a match can join" min="1" max="20" step="1"
                help="1 means every ticket uses different matches, so one bad result only sinks one ticket." />
            )}
          </div>

          <span className="eyebrow">Time window</span>
          <div className="bld-grid">
            <NumFld form={form} name="hours" label="Hours ahead" help="Used by the “Next Nh” choice in step 2." min="0" step="1" />
            <NumFld form={form} name="time" label="Kick-off between" type="text" placeholder="e.g. 12:00-23:59"
              help="Narrows a single day to a window of the clock." />
          </div>

          <span className="eyebrow">Leagues</span>
          <div className="bld-grid">
            <NumFld form={form} name="league" label="League filter" type="text" placeholder="chips in step 3, or type names"
              help="Comma-separated. Anything booker doesn't know is matched against the competition name." />
            <Sel form={form} name="tier" label="League bundle" help="A named group of leagues. Football already uses the top bundle when you choose none."
              options={[['', v.sport === 'football' ? 'Automatic (top leagues)' : 'All leagues'], ...(options?.tiers ?? []).map((t): [string, string] => [t, t])]} />
            <NumFld form={form} name="exclude" label="Skip anything matching" type="text" placeholder="booker’s list: youth, women, reserve…"
              help="Comma-separated words matched against competition and team names. Blank keeps booker's own list for football." />
          </div>

          <span className="eyebrow">Model &amp; filters</span>
          <div className="bld-grid">
            <Sel form={form} name="strategy" label="How picks are ordered"
              options={[['', 'Automatic (best value first)'], ...(options?.strategies ?? []).map((s): [string, string] => [s, s])]} />
            <NumFld form={form} name="markets" label="Markets" type="text" placeholder="all of booker’s, e.g. 1x2,dc,ou" />
            <PctFld form={form} name="min_edge" label="Least edge per pick" help="How much better than the bookmaker's price the model must rate a pick. booker publishes at 5%." placeholder="5" />
            <PctFld form={form} name="min_prob" label="Least win chance" placeholder="55" />
            <PctFld form={form} name="min_book_prob" label="Least bookmaker chance" placeholder="50" />
            <PctFld form={form} name="model_weight" label="Weight on the model" help="The rest of the weight goes to the bookmaker's price." placeholder="40" />
            <NumFld form={form} name="form_games" label="Form games" min="1" max="30" step="1" />
            <NumFld form={form} name="max_matches" label="Most fixtures rated" min="0" step="1" />
            <NumFld form={form} name="outcome" label="Pick must contain" type="text" placeholder="e.g. Over 1.5" />
          </div>
          <div className="bld-checks">
            <Chk form={form} name="edge" label="Use the stats model (always on for football)" />
            <Chk form={form} name="prefer_early" label="Prefer the earliest kick-offs" />
            <Chk form={form} name="allow_unrated" label="Keep picks the model couldn’t rate" />
            <Chk form={form} name="no_calibration" label="Ignore saved calibration" />
            <Chk form={form} name="include_srl" label="Include simulated (SRL) fixtures" />
            {many && <Chk form={form} name="book" label="Get a booking code for every ticket straight away" />}
          </div>

          <span className="eyebrow">Sport &amp; site</span>
          <div className="bld-grid">
            <Sel form={form} name="sport" label="Sport"
              options={(options?.sports ?? [{ id: '', name: 'football' }]).map((s): [string, string] => [s.name, s.name.replace(/\b\w/g, (c) => c.toUpperCase())])} />
            <Sel form={form} name="region" label="SportyBet site"
              options={(options?.regions ?? ['ng']).map((r): [string, string] => [r, r.toUpperCase()])} />
          </div>
          <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={form.reset}>
            Reset everything to booker’s defaults
          </button>
        </details>

        <div className="bld-go">
          <button className="btn pri lg" type="submit" disabled={job.running || !sh}>
            {job.running ? <><Spinner />Building…</> : goLabel}
          </button>
          <span className="t3" style={{ fontSize: 12 }}>
            Football rates every pick on form and head-to-head, so a build takes 20–60 seconds.
            Nothing is booked until you press Book.
          </span>
        </div>
      </form>

      <div className="bld-out" ref={reveal}>
        {ran === 'tickets' ? (
          <Out state={ticketsJob.state} idle={idle} done={(d) => <TicketsView d={d} autoBooked={autoBooked} update={ticketsJob.set} />} />
        ) : (
          <Out state={slipJob.state} idle={idle} done={(d) => <SlipView slip={d} onChange={slipJob.set} kind="slip" />} />
        )}
      </div>
    </div>
  )
}
