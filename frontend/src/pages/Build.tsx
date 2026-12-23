// Build your own — the one custom builder. Three questions carry anyone through it (how big a win, when,
// which games) and every expert knob lives under Advanced, where each one says which risk appetite set it.
// One slip, or one ticket per sport; never two controls for the same setting.
import { useEffect, useMemo, useState } from 'react'
import { EmptyState, Icon, ICONS, Q, Seg } from '../components/bk'
import { LongShot } from '../components/LongShot'
import { RiskPicker, RiskSummary, useRisk } from '../components/RiskPicker'
import { SlipView } from '../components/SlipView'
import { Msg, Progress, Spinner, fromPct, toPct } from '../components/ui'
import { api, errorText } from '../lib/api'
import { useStoredForm, type FormValues, type StoredForm } from '../lib/forms'
import { useOptions } from '../lib/options'
import { useReveal } from '../lib/reveal'
import type { RiskLevel, Slip, TicketsResult } from '../lib/types'
import { useJob, type JobState } from '../lib/useJob'
import { TicketsView } from './Tickets'

// One stored form behind the steps and Advanced. `mode` and `sports` are the only browser-side keys; the
// rest are the API's own names, so nothing is translated twice.
export const BUILD_DEFAULTS = {
  mode: 'one', sports: 'football', parlay: '3', count: '3', max_uses: '1', book: false,
  day: 'any', hours: '48', date: '', date_to: '', time: '',
  league: '', tier: '', exclude: '',
  leg: '', min_odds: '', max_odds: '', legs: '', tolerance: '0.10',
  region: 'ng', strategy: '', markets: '', min_edge: '', min_prob: '', min_book_prob: '',
  model_weight: '0.40', form_games: '10', max_matches: '120', outcome: '',
  prefer_early: false, allow_unrated: false, no_calibration: false, include_srl: false,
}

interface League { country: string; tournament: string; events: number }

export const num = (v: unknown): number | null => {
  const t = String(v ?? '').trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
/** A comma list as clean, lower-case, de-duplicated tokens. */
export const tokens = (s: unknown): string[] =>
  [...new Set(String(s ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))]
export const join = (list: string[]) => [...new Set(list)].join(', ')

// ---------------------------------------------------------------- what the server will actually do
// Mirrors booker/service.py so the steps can show the legs and per-pick odds instead of asking for them.
const LEG_HEADROOM = 0.20
const MAX_AUTO_LEGS = 16

interface Band { min_odds: number; max_odds: number }

/** The per-pick odds band the build will really use, after `leg` and the risk level are applied. */
export function pickBand(v: FormValues, level?: Band): [number, number] {
  const leg = num(v.leg)
  let min = num(v.min_odds)
  let max = num(v.max_odds)
  if (leg != null && leg > 1) {
    if (min == null) min = leg
    if (max == null) max = Math.max(min + 0.01, leg * (1 + LEG_HEADROOM))
  }
  return [min ?? level?.min_odds ?? 1.2, max ?? level?.max_odds ?? 2]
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
export function shape(v: FormValues, level?: Band): Shape | null {
  const target = num(v.parlay)
  const tol = num(v.tolerance) ?? 0.10
  const [min, max] = pickBand(v, level)
  if (target == null || target <= 1.01 || min <= 1 || max <= min || tol <= 0 || tol >= 1) return null
  const set = String(v.legs ?? '').trim()
  const m = /^(\d+)(?:-(\d+))?$/.exec(set)
  const legs: [number, number] = m ? [Number(m[1]), Number(m[2] ?? m[1])] : autoLegs(min, max, target, tol)
  if (legs[0] < 1 || legs[1] < legs[0]) return null
  return {
    target,
    legs,
    each: [target ** (1 / legs[1]), target ** (1 / legs[0])],
    autoLegs: !m,
    tooFew: max ** legs[1] < target * (1 - tol) ? Math.ceil(Math.log(target * (1 - tol)) / Math.log(max)) : null,
  }
}

const odds1 = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2))
const legsText = (s: Shape) => (s.legs[0] === s.legs[1] ? `${s.legs[0]} picks` : `${s.legs[0]}–${s.legs[1]} picks`)
const eachText = (s: Shape) =>
  s.each[0].toFixed(2) === s.each[1].toFixed(2) ? s.each[0].toFixed(2) : `${s.each[0].toFixed(2)}–${s.each[1].toFixed(2)}`

// ---------------------------------------------------------------- when
export type WhenKey = 'today' | 'tomorrow' | 'week' | 'hours' | 'dates'

export const isoDay = (offset = 0, from = new Date()) => {
  const d = new Date(from)
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Which "when" chip the stored window adds up to. "This week" is just today..+6, so it reads back as itself. */
export function whenKey(v: FormValues): WhenKey {
  const from = String(v.date ?? '').trim()
  const to = String(v.date_to ?? '').trim()
  if (from && to && from === isoDay() && to === isoDay(6)) return 'week'
  if (from) return 'dates'
  if (v.day === 'today') return 'today'
  if (v.day === 'tomorrow') return 'tomorrow'
  return 'hours'
}

/** Set the window from one chip: exactly one of day / date range / rolling hours ever applies. */
export function whenValues(k: WhenKey, current: FormValues): Record<string, string> {
  if (k === 'week') return { day: 'any', date: isoDay(), date_to: isoDay(6) }
  if (k === 'dates') {
    const from = String(current.date ?? '').trim() || isoDay()
    const to = String(current.date_to ?? '').trim()
    return { day: 'any', date: from, date_to: to && to >= from ? to : from }
  }
  return { day: k === 'hours' ? 'any' : k, date: '', date_to: '' }
}

const dayName = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  if (!y) return iso
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}

/** Plain English for the chosen window. */
export function whenText(v: FormValues): string {
  const k = whenKey(v)
  if (k === 'today') return 'today'
  if (k === 'tomorrow') return 'tomorrow'
  if (k === 'week') return 'this week'
  if (k === 'hours') return `next ${num(v.hours) ?? 48}h`
  const from = String(v.date ?? ''), to = String(v.date_to ?? '')
  return !to || to === from ? dayName(from) : `${dayName(from)} – ${dayName(to)}`
}

// ---------------------------------------------------------------- leagues
export const FOOTBALL_CHIPS: [string, string][] = [
  ['epl', 'Premier League'], ['laliga', 'La Liga'], ['seriea', 'Serie A'], ['bundesliga', 'Bundesliga'],
  ['ligue1', 'Ligue 1'], ['ucl', 'Champions League'], ['uel', 'Europa League'], ['efl', 'Championship & EFL'],
]
const rowName = (r: League) => `${r.country} ${r.tournament}`
const gamesFor = (targets: string[], rows: League[]) =>
  rows.reduce((a, r) => (targets.some((w) => rowName(r).toLowerCase().includes(w)) ? a + r.events : a), 0)

// One league lookup per sport and window, kept for the session.
const LEAGUE_CACHE = new Map<string, League[]>()

// ---------------------------------------------------------------- sports
export const TARGETS = ['2', '3', '5', '10']
export const COMMON_SPORTS = ['football', 'basketball', 'tennis', 'ice hockey', 'american football', 'baseball']
const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase())

// ---------------------------------------------------------------- fields (new design system)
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

/** A field the risk appetite fills in: the level's value is the placeholder, and when you type over it
 *  the field says so and offers the level's value back. One source of truth, visible either way. */
function FromRisk({ form, name, level, children }: {
  form: StoredForm; name: string; level: RiskLevel; children: React.ReactNode
}) {
  const set = String(form.values[name] ?? '').trim() !== ''
  return (
    <div className="bld-ovr">
      {children}
      <span className={`bld-ovr-note${set ? ' on' : ''}`}>
        {set ? (
          <>your own · <button type="button" className="link-btn" onClick={() => form.set(name, '')}>use {level.label}</button></>
        ) : <>from {level.label}</>}
      </span>
    </div>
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
  const form = useStoredForm('f-build', BUILD_DEFAULTS)
  const { options } = useOptions()
  const { level, key: riskName } = useRisk()
  const slipJob = useJob<Slip>()
  const ticketsJob = useJob<TicketsResult>()
  const [ran, setRan] = useState<'slip' | 'tickets' | null>(null)
  const [autoBooked, setAutoBooked] = useState(false)
  const reveal = useReveal<HTMLDivElement>(`${ran}:${slipJob.state.status}:${ticketsJob.state.status}`)
  const [rows, setRows] = useState<League[] | null>(null)
  const [rowsBusy, setRowsBusy] = useState(false)
  const [rowsErr, setRowsErr] = useState<string | null>(null)
  const [moreLeagues, setMoreLeagues] = useState(false)
  const [moreSports, setMoreSports] = useState(false)
  // Whether step 1 is on a preset or a typed target. Kept here, not derived from the value, so typing
  // "1000" doesn't close the box as it passes through "10".
  const [custom, setCustom] = useState(() => !TARGETS.includes(String(form.values.parlay ?? '')))

  const v = form.values
  const sports = tokens(v.sports).length ? tokens(v.sports) : ['football']
  const multiSport = sports.length > 1
  const many = multiSport || v.mode === 'many'
  const sh = shape(v, level)
  const [, bandMax] = pickBand(v, level)
  const chosen = tokens(v.league)
  const count = Math.max(1, Math.min(20, num(v.count) ?? 3))
  const when = whenKey(v)
  const ratedIds = new Set(options?.ratedSports ?? ['sr:sport:1'])
  const sportId = (name: string) => options?.sports?.find((s) => s.name === name)?.id ?? ''
  const isRated = (name: string) => ratedIds.has(sportId(name)) || name === 'football'
  const rated = sports.some(isRated)
  const allSports = options?.sports?.map((s) => s.name) ?? COMMON_SPORTS
  const shownSports = moreSports ? allSports : [...new Set([...COMMON_SPORTS, ...sports])]

  // --- which leagues have fixtures in this window: looked up in the background, never a button to press
  const probe = useMemo(() => ({
    sport: sports[0], region: String(v.region || 'ng'), day: String(v.day || 'any'), hours: num(v.hours) ?? 48,
    date: String(v.date ?? '').trim(), date_to: String(v.date_to ?? '').trim(), time: String(v.time ?? '').trim(),
    include_srl: !!v.include_srl,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [sports[0], v.region, v.day, v.hours, v.date, v.date_to, v.time, v.include_srl])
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
      if (probe.date_to) body.date_to = probe.date_to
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

  // Football has named leagues worth offering up front; every other sport gets its own busiest competitions.
  const chips = sports[0] === 'football'
    ? FOOTBALL_CHIPS.map(([alias, name]) => ({ token: alias, name, targets: options?.leagueTargets?.[alias] ?? [alias] }))
    : (rows ?? []).slice(0, 8).map((r) => ({ token: rowName(r).toLowerCase(), name: rowName(r), targets: [rowName(r).toLowerCase()] }))
  const covered = [...new Set(chips.flatMap((c) => c.targets))]
  const others = (rows ?? []).filter((r) => !covered.some((w) => rowName(r).toLowerCase().includes(w)))
  const extras = chosen.filter((c) => !chips.some((x) => x.token === c))

  const toggleLeague = (token: string) => {
    form.update('league', (cur) => {
      const list = tokens(cur)
      return join(list.includes(token) ? list.filter((x) => x !== token) : [...list, token])
    })
    form.set('tier', '')  // a named league is the filter; a bundle underneath would only widen it again
  }

  const toggleSport = (name: string) =>
    form.update('sports', (cur) => {
      const list = tokens(cur)
      const next = list.includes(name) ? list.filter((x) => x !== name) : [...list, name]
      return join(next.length ? next : [name])
    })

  const setWhen = (k: WhenKey) => {
    for (const [key, val] of Object.entries(whenValues(k, form.values))) form.set(key, val)
  }

  function submit(e?: React.FormEvent) {
    e?.preventDefault()
    form.save()
    const p = form.params() as Record<string, unknown>
    delete p.mode
    delete p.sports
    p.risk = riskName
    p.sport = sports[0]
    if (many) {
      if (multiSport) { p.sports = sports; delete p.count }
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

  const goLabel = !sh ? 'Build slip'
    : multiSport ? `Build ${sports.length} tickets · one per sport · ${odds1(sh.target)}×`
    : many ? `Build ${count} tickets · ${odds1(sh.target)}× each · ~${legsText(sh)}`
    : `Build slip · ${odds1(sh.target)}× · ~${legsText(sh)}`

  const idle = (
    <section className="card">
      <EmptyState scene="ticket" title={many ? 'Build several tickets at once' : 'Build a slip to your own shape'}>
        <p>
          Set the risk you're comfortable with, how big a win you want, when the games are and which ones count.
          booker scans SportyBet, rates every football pick with its stats model and keeps the ones the bookmaker
          underprices — the same rules as the published feed, with a warning on any leg that falls outside them.
        </p>
      </EmptyState>
    </section>
  )

  return (
    <div className="bld-cols">
      <form className="card bld" autoComplete="off" onSubmit={submit}>
        <div className="bld-top">
          <Seg label="What to build" value={many ? 'many' : 'one'}
            onChange={(m) => { if (!multiSport) form.set('mode', m) }}
            options={[['one', 'One slip'], ['many', multiSport ? 'A ticket per sport' : 'Several tickets']]} />
          {many && !multiSport && (
            <div className="chips-row" role="group" aria-label="How many tickets">
              {['2', '3', '4', '5'].map((n) => (
                <button key={n} type="button" className={`chip${String(count) === n ? ' on' : ''}`}
                  onClick={() => form.set('count', n)}>{n} tickets</button>
              ))}
            </div>
          )}
          {multiSport && (
            <span className="t3" style={{ fontSize: 12 }}>
              One ticket for each sport you picked, so a football ticket stays model-rated. A single slip is one
              sport, so that choice waits until you pick one.
            </span>
          )}
        </div>

        <ol className="bld-steps">
          <li>
            <span className="n">1</span>
            <div className="bd">
              <b>How big a win?</b>
              <span className="t3">Risk appetite picks what booker will take; the target is for the whole {many ? 'ticket' : 'slip'}.</span>
              <RiskPicker showWhat={false} rated={rated} onPick={(l) => { setCustom(!TARGETS.includes(String(l.parlay))); form.set('parlay', String(l.parlay)) }} />
              <div className="chips-row">
                {TARGETS.map((t) => (
                  <button key={t} type="button" className={`chip${!custom && String(v.parlay) === t ? ' on' : ''}`}
                    onClick={() => { setCustom(false); form.set('parlay', t) }}>{t}×</button>
                ))}
                <button type="button" className={`chip${custom ? ' on' : ''}`} onClick={() => setCustom(true)}>Custom</button>
              </div>
              {custom && (
                <span className="inp" style={{ maxWidth: 160 }}>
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
                  Allow at least {sh.tooFew} picks, or raise the top per-pick odds under Advanced.
                </div>
              )}
              {sh && <LongShot odds={sh.target} win={null} legs={sh.legs[1]} />}
            </div>
          </li>

          <li>
            <span className="n">2</span>
            <div className="bd">
              <b>When?</b>
              <span className="t3">Only games kicking off in this window are used</span>
              <div className="chips-row">
                {([['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'This week'],
                   ['hours', `Next ${num(v.hours) ?? 48}h`], ['dates', 'Dates…']] as [WhenKey, string][]).map(([k, l]) => (
                  <button key={k} type="button" className={`chip${when === k ? ' on' : ''}`} onClick={() => setWhen(k)}>{l}</button>
                ))}
              </div>
              {(when === 'dates' || when === 'week') && (
                <div className="bld-dates">
                  <Fld label="From">
                    <span className="inp">
                      <input type="date" value={String(v.date ?? '')} min={isoDay()} max={isoDay(60)}
                        onChange={(e) => {
                          const from = e.target.value
                          form.set('date', from)
                          if (String(v.date_to ?? '') < from) form.set('date_to', from)
                        }} />
                    </span>
                  </Fld>
                  <Fld label="To" hint="Same day for a single date">
                    <span className="inp">
                      <input type="date" value={String(v.date_to ?? '')} min={String(v.date ?? '') || isoDay()} max={isoDay(60)}
                        onChange={(e) => form.set('date_to', e.target.value)} />
                    </span>
                  </Fld>
                </div>
              )}
              <span className="bld-hint">
                <Icon d={ICONS.live} size={14} />
                Games <b>{whenText(v)}</b>
                {String(v.time ?? '').trim() ? <>, kicking off between <b>{String(v.time)}</b></> : null}
              </span>
            </div>
          </li>

          <li>
            <span className="n">3</span>
            <div className="bd">
              <b>Which games?</b>
              <span className="t3">
                {chosen.length ? `${chosen.length} chosen`
                  : v.tier === 'all' ? 'Every competition, including ones the model knows little about'
                  : sports[0] === 'football' ? 'booker’s top leagues' : 'Every competition'}
                {rowsBusy ? ' · checking what has games…'
                  : rows ? ` · ${rows.reduce((a, r) => a + r.events, 0)} ${title(sports[0])} games in this window` : ''}
              </span>
              <div className="chips-row" role="group" aria-label="Sports">
                {shownSports.map((s) => (
                  <button key={s} type="button" className={`chip${sports.includes(s) ? ' on' : ''}`} aria-pressed={sports.includes(s)}
                    aria-label={`${title(s)}: ${isRated(s) ? 'booker has a stats model for this sport' : 'no stats model, picked from the bookmaker’s prices'}`}
                    title={isRated(s) ? 'booker has a stats model for this sport' : 'No stats model: picked from the bookmaker’s prices'}
                    onClick={() => toggleSport(s)}>
                    {title(s)}{isRated(s) && <span className="n">model</span>}
                  </button>
                ))}
                {!moreSports && allSports.length > shownSports.length && (
                  <button type="button" className="chip" onClick={() => setMoreSports(true)}>More sports…</button>
                )}
              </div>

              {multiSport ? (
                <div className="note-box" style={{ margin: 0 }}>
                  Each sport gets its own ticket with its own competitions. To choose leagues, build one sport at a
                  time — or set a league filter under Advanced, which applies to all of them.
                </div>
              ) : (
                <>
                  <div className="chips-row">
                    {sports[0] === 'football' && (
                      <button type="button" className={`chip${!chosen.length && v.tier !== 'all' ? ' on' : ''}`}
                        title="booker’s 21 strongest leagues, where the model has the most history"
                        onClick={() => { form.set('league', ''); form.set('tier', '') }}>Top leagues</button>
                    )}
                    <button type="button" className={`chip${v.tier === 'all' ? ' on' : ''}`}
                      title="Every competition SportyBet lists for this sport, including ones the model knows little about"
                      onClick={() => { form.set('league', ''); form.set('tier', 'all') }}>
                      All leagues{rows ? <span className="n">{rows.reduce((a, r) => a + r.events, 0)}</span> : null}
                    </button>
                    {chips.map((c) => {
                      const n = rows ? gamesFor(c.targets, rows) : null
                      const empty = n === 0
                      const on = chosen.includes(c.token)
                      return (
                        <button key={c.token} type="button" className={`chip${on ? ' on' : ''}${empty ? ' off' : ''}`}
                          disabled={empty && !on} aria-pressed={on}
                          aria-label={n == null ? c.name : `${c.name}: ${n} game${n === 1 ? '' : 's'} in this window`}
                          title={empty ? `No ${c.name} games in this window`
                            : n ? `${c.name}: ${n} game${n === 1 ? '' : 's'} in this window` : undefined}
                          onClick={() => toggleLeague(c.token)}>
                          {c.name}{n ? <span className="n">{n}</span> : null}
                        </button>
                      )
                    })}
                  </div>
                  {!!extras.length && (
                    <span className="bld-hint">
                      Also using: {extras.join(', ')}{' '}
                      <button type="button" className="link-btn"
                        onClick={() => form.update('league', (cur) => join(tokens(cur).filter((c) => chips.some((x) => x.token === c))))}>
                        clear
                      </button>
                    </span>
                  )}
                  {rowsErr && <span className="bld-hint wrn">Couldn’t check which competitions have games ({rowsErr}). The chips still work.</span>}
                  {!!others.length && (
                    <>
                      <button type="button" className="link-btn" onClick={() => setMoreLeagues((o) => !o)}>
                        {moreLeagues ? 'Hide other competitions' : `Other competitions with games (${others.length})`}
                      </button>
                      {moreLeagues && (
                        <div className="bld-more">
                          {others.slice(0, 60).map((r) => {
                            const token = rowName(r).toLowerCase()
                            const on = chosen.includes(token)
                            return (
                              <button key={token} type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on}
                                onClick={() => toggleLeague(token)}>
                                {rowName(r)}<span className="n">{r.events}</span>
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </li>
        </ol>

        <details className="bld-adv">
          <summary>Advanced<span className="t3">every number {level.label} sets, and how to override it</span></summary>

          <div className="note-box info">
            <b>{level.label}</b> fills these in. Type over anything and booker uses your value instead — each
            field says which it is.
            <RiskSummary level={level} rated={rated} />
          </div>

          <span className="eyebrow">Odds per pick</span>
          <div className="bld-grid">
            <FromRisk form={form} name="min_odds" level={level}>
              <NumFld form={form} name="min_odds" label="Lowest pick odds" placeholder={level.min_odds.toFixed(2)} step="0.01" min="1.01" />
            </FromRisk>
            <FromRisk form={form} name="max_odds" level={level}>
              <NumFld form={form} name="max_odds" label="Highest pick odds" placeholder={level.max_odds.toFixed(2)} step="0.01" min="1.01" />
            </FromRisk>
            <NumFld form={form} name="legs" label="Number of picks" type="text"
              help="Blank lets booker work it out from your target and the odds band."
              placeholder={sh?.autoLegs ? `auto (${sh.legs[0]}-${sh.legs[1]})` : 'auto, e.g. 3-6'} />
            <PctFld form={form} name="tolerance" label="How close to the target"
              help="A slip counts as on target if its odds land within this much of your target." placeholder="10" />
            <NumFld form={form} name="leg" label="Aim each pick near"
              help="Sets the band around one price: lowest = this, highest = 20% above it." placeholder="off" step="0.01" min="1.01" />
            {many && !multiSport && (
              <NumFld form={form} name="max_uses" label="Tickets a match can join" min="1" max="20" step="1"
                help="1 means every ticket uses different matches, so one bad result only sinks one ticket." />
            )}
          </div>

          <span className="eyebrow">Which picks qualify</span>
          <div className="bld-grid">
            <FromRisk form={form} name="min_edge" level={level}>
              <PctFld form={form} name="min_edge" label="Model must beat the price by"
                help="booker publishes at 5%. Below that, a leg is labelled as outside booker's own rules."
                placeholder={String(Math.round(level.min_edge * 100))} />
            </FromRisk>
            <FromRisk form={form} name="min_prob" level={level}>
              <PctFld form={form} name="min_prob" label="Win chance at least" placeholder={String(Math.round(level.min_prob * 100))} />
            </FromRisk>
            <FromRisk form={form} name="min_book_prob" level={level}>
              <PctFld form={form} name="min_book_prob" label="Bookmaker’s chance at least" placeholder={String(Math.round(level.min_book_prob * 100))} />
            </FromRisk>
            <Sel form={form} name="strategy" label="Order picks by"
              help={`Leave this alone to let ${level.label} decide: the cautious levels take the likeliest pick, the greedy ones the biggest payout worth having.`}
              options={[['', `Automatic (${level.label})`], ...(options?.strategies ?? []).map((s): [string, string] => [s, s])]} />
          </div>

          <span className="eyebrow">Time &amp; competitions</span>
          <div className="bld-grid">
            <NumFld form={form} name="hours" label="Hours ahead" help="Used by the “Next Nh” choice in step 2." min="0" step="1" />
            <NumFld form={form} name="time" label="Kick-off between" type="text" placeholder="e.g. 18:00-23:00"
              help="Applies to every day in the window, so it works with a date range too." />
            <NumFld form={form} name="league" label="League filter" type="text" placeholder="chips in step 3, or type names"
              help="Comma-separated. Anything booker doesn't know is matched against the competition name." />
            <Sel form={form} name="tier" label="League bundle"
              help="Which leagues booker searches. Football uses its top bundle unless you say otherwise; “all” searches every competition SportyBet lists."
              options={[['', sports[0] === 'football' ? 'Automatic (top leagues)' : 'All leagues'],
                        ...(options?.tiers ?? []).map((t): [string, string] => [t, t === 'all' ? 'all (every competition)' : t])]} />
            <NumFld form={form} name="exclude" label="Skip anything matching" type="text" placeholder="booker’s list: youth, women, reserve…"
              help="Comma-separated words matched against competition and team names. Blank keeps booker's own list for football." />
            <NumFld form={form} name="markets" label="Markets" type="text" placeholder="all of booker’s, e.g. 1x2,dc,ou" />
            <NumFld form={form} name="outcome" label="Pick must contain" type="text" placeholder="e.g. Over 1.5" />
            <Sel form={form} name="region" label="SportyBet site"
              options={(options?.regions ?? ['ng']).map((r): [string, string] => [r, r.toUpperCase()])} />
          </div>

          <div className="bld-checks">
            <Chk form={form} name="prefer_early" label="Prefer the earliest kick-offs" />
            <Chk form={form} name="allow_unrated" label="Keep picks the model couldn’t rate" />
            {many && <Chk form={form} name="book" label="Get a booking code for every ticket straight away" />}
          </div>

          <details className="bld-expert">
            <summary>Model internals<span className="t3">rarely worth changing</span></summary>
            <div className="bld-grid">
              <PctFld form={form} name="model_weight" label="Weight on the model"
                help="The rest of the weight goes to the bookmaker's price." placeholder="40" />
              <NumFld form={form} name="form_games" label="Form games" min="1" max="30" step="1" />
              <NumFld form={form} name="max_matches" label="Most fixtures rated" min="0" step="1" />
            </div>
            <div className="bld-checks">
              <Chk form={form} name="no_calibration" label="Ignore saved calibration" />
              <Chk form={form} name="include_srl" label="Include simulated (SRL) fixtures" />
            </div>
          </details>

          <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={form.reset}>
            Reset everything to booker’s defaults
          </button>
        </details>

        <div className="bld-go">
          <button className="btn pri lg" type="submit" disabled={slipJob.running || ticketsJob.running || !sh}>
            {slipJob.running || ticketsJob.running ? <><Spinner />Building…</> : goLabel}
          </button>
          <span className="t3" style={{ fontSize: 12 }}>
            {sports.map(title).join(', ')} · {whenText(v)} · {level.label}
            {rated ? '' : ' · no stats model for this sport, so prices only'}. Nothing is booked until you press Book.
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
