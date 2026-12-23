// 05 to 11: build your own. One sentence carries most people through it; "More options" opens the games
// you want, and "All options" opens every number booker's builder takes. The form, the helpers and the
// job endpoints are the same ones the old builder used, so nothing it could do has been dropped.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { LongShot } from '../../components/LongShot'
import { RiskSummary, useRisk } from '../../components/RiskPicker'
import { api } from '../../lib/api'
import { useStoredForm, type StoredForm } from '../../lib/forms'
import { useOptions } from '../../lib/options'
import type { Slip, TicketsResult } from '../../lib/types'
import { useJob } from '../../lib/useJob'
import {
  BUILD_DEFAULTS, COMMON_SPORTS, FOOTBALL_CHIPS, TARGETS, isoDay, join, num, pickBand, shape, tokens,
  whenKey, whenText, whenValues, type WhenKey,
} from '../../pages/Build'
import { Card, LoadingShape, btn } from '../parts'
import { BuiltSlip, BuiltTickets } from './BuiltTickets'

interface League { country: string; tournament: string; events: number }
const LEAGUE_CACHE = new Map<string, League[]>()
const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase())
const rowName = (r: League) => `${r.country} ${r.tournament}`.trim()

const WHENS: [WhenKey, string][] = [
  ['week', 'this week'], ['today', 'today'], ['tomorrow', 'tomorrow'], ['hours', 'in the next 48 hours'],
  ['dates', 'on my dates'],
]

export default function BuildYourOwn({ active = true }: { active?: boolean }) {
  const form = useStoredForm('f-build', BUILD_DEFAULTS)
  const { options } = useOptions()
  const { level, key: riskName, choices, set: setRisk } = useRisk()
  const slipJob = useJob<Slip>()
  const ticketsJob = useJob<TicketsResult>()
  const [ran, setRan] = useState<'slip' | 'tickets' | null>(null)
  const [autoBooked, setAutoBooked] = useState(false)
  const [depth, setDepth] = useState<'simple' | 'games' | 'all'>('simple')
  const [rows, setRows] = useState<League[] | null>(null)
  const [rowsBusy, setRowsBusy] = useState(false)
  const [moreSports, setMoreSports] = useState(false)
  const [moreLeagues, setMoreLeagues] = useState(false)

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
  const running = slipJob.running || ticketsJob.running

  // Which leagues have fixtures in this window: looked up in the background, never a button to press.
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
    if (hit) { setRows(hit); setRowsBusy(false); return }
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
        if (!dead) setRows(got)
      } catch { if (!dead) setRows(null) } finally { if (!dead) setRowsBusy(false) }
    }, 500)
    return () => { dead = true; window.clearTimeout(timer) }
  }, [active, probeKey, probe])

  const fits = rows ? rows.reduce((a, r) => a + r.events, 0) : null
  const reach = fits != null && sh ? bandMax ** Math.min(fits, sh.legs[1]) : null

  const setWhen = (k: WhenKey) => {
    for (const [key, val] of Object.entries(whenValues(k, form.values))) form.set(key, val)
  }
  const toggleSport = (name: string) =>
    form.update('sports', (cur) => {
      const list = tokens(cur)
      const next = list.includes(name) ? list.filter((x) => x !== name) : [...list, name]
      return join(next.length ? next : [name])
    })
  const toggleLeague = (token: string) => {
    form.update('league', (cur) => {
      const list = tokens(cur)
      return join(list.includes(token) ? list.filter((x) => x !== token) : [...list, token])
    })
    form.set('tier', '')
  }

  function build() {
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

  const job = ran === 'tickets' ? ticketsJob.state : slipJob.state

  // 08: building. The whole page becomes the progress, because nothing else is useful while it runs.
  if (running) {
    return (
      <div className="flex flex-col gap-5">
        <section className="flex flex-wrap items-center justify-center gap-x-16 gap-y-8 bg-deep px-10 py-12 text-white"
          style={{ borderRadius: 44 }} role="status">
          <LoadingShape size={200} label="Building your ticket" fill="var(--color-lime)" />
          <div style={{ flex: '0 1 420px' }}>
            <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">Building your ticket</h1>
            <ol className="mt-4 flex flex-col gap-2 text-xl font-extrabold">
              <li>Finding matches</li>
              <li>Rating every match</li>
              <li>Choosing your picks</li>
            </ol>
            <p className="mt-4 font-semibold">Usually under a minute. You can switch pages.</p>
          </div>
        </section>
      </div>
    )
  }

  if (job.status === 'error') {
    return (
      <div className="flex flex-col gap-5">
        <Card>
          <h1 className="text-[32px] font-black tracking-[-0.04em]">No ticket fits that</h1>
          <p className="mt-2 font-medium text-ink-soft">{job.error}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={btn('primary', 'md')}
              onClick={() => { form.set('parlay', '5'); build() }}>Aim for 5× instead</button>
            <button type="button" className={btn('secondary', 'md')}
              onClick={() => { form.set('league', ''); form.set('tier', 'all'); build() }}>Use every league</button>
            <button type="button" className={btn('secondary', 'md')} onClick={() => { slipJob.reset(); ticketsJob.reset() }}>
              Change options
            </button>
          </div>
        </Card>
      </div>
    )
  }

  if (job.status === 'done') {
    const again = () => { slipJob.reset(); ticketsJob.reset() }
    return ran === 'tickets'
      ? <BuiltTickets d={ticketsJob.state.status === 'done' ? ticketsJob.state.data : null}
          autoBooked={autoBooked} update={ticketsJob.set} onAgain={again} target={sh?.target ?? null} />
      : <BuiltSlip slip={slipJob.state.status === 'done' ? slipJob.state.data : null}
          onChange={slipJob.set} onAgain={again} />
  }

  // 07: all options.
  if (depth === 'all') {
    return (
      <AllOptions form={form} level={level} rated={rated} options={options} many={many}
        multiSport={multiSport} shLegs={sh ? `${sh.legs[0]}-${sh.legs[1]}` : 'auto'}
        onBack={() => setDepth('games')} onBuild={build} />
    )
  }

  // 06: choose your games.
  if (depth === 'games') {
    const names = sports[0] === 'football'
      ? FOOTBALL_CHIPS.map(([alias, name]) => ({ token: alias, name }))
      : (rows ?? []).slice(0, 12).map((r) => ({ token: rowName(r).toLowerCase(), name: rowName(r) }))
    const others = (rows ?? []).filter((r) => !names.some((c) => rowName(r).toLowerCase().includes(c.token)))
    return (
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Choose your games</h1>
          <button type="button" onClick={() => setDepth('simple')} className={btn('secondary', 'md')}>Back to simple</button>
        </div>

        <Card>
          <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Sports</h2>
          <div className="flex flex-wrap gap-1.5">
            {shownSports.map((s) => (
              <button key={s} type="button" aria-pressed={sports.includes(s)} onClick={() => toggleSport(s)}
                title={isRated(s) ? 'booker has a stats model for this sport' : "No stats model: picked from the bookmaker's prices"}
                className={`h-[42px] rounded-pill px-4 font-bold ${sports.includes(s) ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                {title(s)}
              </button>
            ))}
            {!moreSports && allSports.length > shownSports.length && (
              <button type="button" onClick={() => setMoreSports(true)}
                className="h-[42px] rounded-pill bg-panel-quieter px-4 font-bold text-ink-soft">More</button>
            )}
          </div>
          <p className="pt-3 text-[15px] font-medium text-ink-soft">
            booker rates football itself. Other sports use SportyBet's prices.
          </p>
        </Card>

        {!multiSport && (
          <Card>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Leagues with games</h2>
              <span className="font-semibold text-ink-soft">
                {chosen.length ? `${chosen.length} chosen` : v.tier === 'all' ? 'Every competition' : "booker's top leagues"}
                {rowsBusy ? ' · checking…' : fits != null ? ` · ${fits} games` : ''}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {sports[0] === 'football' && (
                <button type="button" aria-pressed={!chosen.length && v.tier !== 'all'}
                  onClick={() => { form.set('league', ''); form.set('tier', '') }}
                  className={`h-[42px] rounded-pill px-4 font-bold ${!chosen.length && v.tier !== 'all' ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                  Top leagues
                </button>
              )}
              <button type="button" aria-pressed={v.tier === 'all'}
                onClick={() => { form.set('league', ''); form.set('tier', 'all') }}
                className={`h-[42px] rounded-pill px-4 font-bold ${v.tier === 'all' ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                All leagues
              </button>
              {names.map((c) => (
                <button key={c.token} type="button" aria-pressed={chosen.includes(c.token)} onClick={() => toggleLeague(c.token)}
                  className={`h-[42px] rounded-pill px-4 font-bold ${chosen.includes(c.token) ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                  {c.name}
                </button>
              ))}
            </div>
            {others.length > 0 && (
              <>
                <button type="button" onClick={() => setMoreLeagues((o) => !o)} className="mt-3 font-bold underline">
                  {moreLeagues ? 'Hide other competitions' : `Other competitions with games (${others.length})`}
                </button>
                {moreLeagues && (
                  <div className="mt-2 flex max-h-72 flex-wrap gap-1.5 overflow-y-auto">
                    {others.slice(0, 60).map((r) => {
                      const token = rowName(r).toLowerCase()
                      return (
                        <button key={token} type="button" aria-pressed={chosen.includes(token)} onClick={() => toggleLeague(token)}
                          className={`h-10 rounded-pill px-3.5 text-sm font-bold ${chosen.includes(token) ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                          {rowName(r)} <span className="opacity-60 tabular-nums">{r.events}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </>
            )}
          </Card>
        )}

        <Card>
          <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">When</h2>
          <div className="flex flex-wrap gap-1.5">
            {WHENS.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={when === k} onClick={() => setWhen(k)}
                className={`h-[42px] rounded-pill px-4 font-bold ${when === k ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                {title(l)}
              </button>
            ))}
          </div>
          {(when === 'dates' || when === 'week') && (
            <div className="mt-3 flex flex-wrap gap-4">
              <label className="flex flex-col gap-1 font-bold">From
                <input type="date" value={String(v.date ?? '')} min={isoDay()} max={isoDay(60)}
                  onChange={(e) => {
                    form.set('date', e.target.value)
                    if (String(v.date_to ?? '') < e.target.value) form.set('date_to', e.target.value)
                  }}
                  className="h-[46px] rounded-pill border border-line-strong bg-panel px-4 font-semibold" />
              </label>
              <label className="flex flex-col gap-1 font-bold">To
                <input type="date" value={String(v.date_to ?? '')} min={String(v.date ?? '') || isoDay()} max={isoDay(60)}
                  onChange={(e) => form.set('date_to', e.target.value)}
                  className="h-[46px] rounded-pill border border-line-strong bg-panel px-4 font-semibold" />
              </label>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">What to make</h2>
          <div className="flex flex-wrap gap-1.5">
            {([['one', 'One ticket'], ['many', multiSport ? 'One per sport' : 'Several']] as const).map(([m, l]) => (
              <button key={m} type="button" aria-pressed={many === (m === 'many')}
                disabled={multiSport} onClick={() => form.set('mode', m)}
                className={`h-[42px] rounded-pill px-4 font-bold ${many === (m === 'many') ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                {l}
              </button>
            ))}
          </div>
          {many && !multiSport && (
            <>
              <h3 className="mt-4 font-bold">How many tickets</h3>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {['2', '3', '4', '5', '6'].map((n) => (
                  <button key={n} type="button" aria-pressed={String(count) === n} onClick={() => form.set('count', n)}
                    className={`h-10 w-12 rounded-pill font-bold ${String(count) === n ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                    {n}
                  </button>
                ))}
              </div>
              <label className="mt-4 flex max-w-xs flex-col gap-1 font-bold">
                Tickets one match can be in
                <input type="number" min={1} max={20} value={String(v.max_uses ?? '1')}
                  onChange={(e) => form.set('max_uses', e.target.value)}
                  className="h-[46px] rounded-pill border border-line-strong bg-panel px-4 font-semibold" />
                <span className="font-medium text-ink-soft">1 means a bad result only sinks one ticket.</span>
              </label>
            </>
          )}
        </Card>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={build} disabled={!sh} className={btn('primary', 'lg')}>
            {many ? `Build ${multiSport ? sports.length : count} tickets` : 'Build ticket'}
          </button>
          <button type="button" onClick={() => setDepth('all')} className={btn('secondary', 'lg')}>All options</button>
        </div>
      </div>
    )
  }

  // 05: the sentence.
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Build your own</h1>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setDepth('games')} className={btn('secondary', 'md')}>
            Choose sports and leagues
          </button>
          <button type="button" onClick={form.reset} className={btn('ghost', 'md')}>Start again</button>
        </div>
      </div>

      <section className="rounded-feature bg-panel p-7 text-[26px] font-bold leading-[1.7] shadow-panel bk-rise">
        Aim for{' '}
        <Pill label="target">
          <select value={TARGETS.includes(String(v.parlay)) ? String(v.parlay) : 'custom'}
            onChange={(e) => { if (e.target.value !== 'custom') form.set('parlay', e.target.value) }}>
            {TARGETS.map((t) => <option key={t} value={t}>{t}×</option>)}
            <option value="custom">my own</option>
          </select>
        </Pill>
        {!TARGETS.includes(String(v.parlay)) && (
          <input type="number" step="0.01" min="1.02" aria-label="Custom total odds" value={String(v.parlay ?? '')}
            onChange={(e) => form.set('parlay', e.target.value)}
            className="mx-1 w-28 rounded-pill bg-panel-quieter px-4 py-1 text-[26px] font-black" />
        )}
        {' '}from{' '}
        <Pill label="sport">
          <select value={sports[0]} onChange={(e) => form.set('sports', e.target.value)}>
            {shownSports.map((s) => <option key={s} value={s}>{s}</option>)}
            <option value={allSports.join(', ')}>every sport</option>
          </select>
        </Pill>
        {' '}games{' '}
        <Pill label="when">
          <select value={when} onChange={(e) => setWhen(e.target.value as WhenKey)}>
            {WHENS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Pill>
        {' '}and play it{' '}
        <Pill label="risk">
          <select value={riskName} onChange={(e) => setRisk(e.target.value)}>
            {choices.map((l) => <option key={l.key} value={l.key}>{l.label.toLowerCase()}</option>)}
          </select>
        </Pill>
        .
      </section>

      <div className="flex flex-wrap items-start gap-4">
        <Card className="min-w-0 flex-1 basis-[320px]" delay={0.05}>
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">What fits</h2>
          {rowsBusy ? (
            <p className="mt-2 font-medium text-ink-soft">Checking what has games…</p>
          ) : fits == null ? (
            <p className="mt-2 font-medium text-ink-soft">booker couldn't check which competitions have games. The build still works.</p>
          ) : (
            <p className="mt-2 text-lg font-semibold">
              <b className="text-4xl font-black tabular-nums">{fits}</b> match{fits === 1 ? '' : 'es'} fit.
              {reach != null && reach > 1 && <> The most they can reach is about {Math.round(reach)}×.</>}
            </p>
          )}
          {sh && <div className="mt-3"><LongShot odds={sh.target} win={null} legs={sh.legs[1]} /></div>}
          {sh?.tooFew != null && (
            <p className="mt-3 rounded-panel bg-amber px-4 py-3 font-semibold text-amber-ink">
              {sh.legs[1]} picks at {bandMax.toFixed(2)} can only reach {(bandMax ** sh.legs[1]).toFixed(2)}×.
              Allow at least {sh.tooFew} picks, or raise the top per-pick odds in All options.
            </p>
          )}
        </Card>

        <Card className="min-w-0 flex-1 basis-[320px]" delay={0.1}>
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">One ticket or several?</h2>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {([['one', 'One ticket'], ['many', multiSport ? 'One per sport' : 'Several tickets']] as const).map(([m, l]) => (
              <button key={m} type="button" aria-pressed={many === (m === 'many')} disabled={multiSport}
                onClick={() => form.set('mode', m)}
                className={`h-[42px] rounded-pill px-4 font-bold ${many === (m === 'many') ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                {l}
              </button>
            ))}
          </div>
          <p className="pt-3 text-[15px] font-medium text-ink-soft">
            {sports.map(title).join(', ')} · games {whenText(v)} · {level.label.toLowerCase()}
            {rated ? '' : ' · no stats model for this sport, so prices only'}.
          </p>
        </Card>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={build} disabled={!sh} className={btn('primary', 'lg')}>
          {many ? `Build ${multiSport ? sports.length : count} tickets` : 'Build ticket'}
        </button>
        <button type="button" onClick={() => setDepth('all')} className={btn('secondary', 'lg')}>More options</button>
      </div>

      <p className="font-semibold text-ink-soft">
        Nothing is booked until you ask for a code, and a code only reserves a betslip.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}

/** One choice inside the sentence: it reads as a word, and opens as a menu. */
function Pill({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span aria-label={label}
      className="mx-1 inline-flex items-center rounded-pill bg-lime px-4 py-1 text-[26px] font-black text-deep">
      {children}
    </span>
  )
}

function AllOptions({ form, level, rated, options, many, multiSport, shLegs, onBack, onBuild }: {
  form: StoredForm
  level: ReturnType<typeof useRisk>['level']
  rated: boolean
  options: ReturnType<typeof useOptions>['options']
  many: boolean
  multiSport: boolean
  shLegs: string
  onBack: () => void
  onBuild: () => void
}) {
  const v = form.values
  const Num = ({ name, label, hint, placeholder, type = 'number', step, min, max }: {
    name: string; label: string; hint?: string; placeholder?: string; type?: string; step?: string; min?: string; max?: string
  }) => (
    <label className="flex flex-col gap-1 font-bold">
      {label}
      <input type={type} step={step} min={min} max={max} placeholder={placeholder} value={String(v[name] ?? '')}
        onChange={(e) => form.set(name, e.target.value)}
        className="h-[46px] rounded-pill border border-line-strong bg-panel px-4 font-semibold" />
      {hint && <span className="font-medium text-ink-soft">{hint}</span>}
    </label>
  )
  const Pct = ({ name, label, hint, placeholder }: { name: string; label: string; hint?: string; placeholder?: string }) => (
    <label className="flex flex-col gap-1 font-bold">
      {label}
      <input type="number" step="1" min="0" max="100" placeholder={placeholder}
        value={v[name] === '' || v[name] == null ? '' : String(Math.round(Number(v[name]) * 100))}
        onChange={(e) => form.set(name, e.target.value === '' ? '' : String(Number(e.target.value) / 100))}
        className="h-[46px] rounded-pill border border-line-strong bg-panel px-4 font-semibold" />
      {hint && <span className="font-medium text-ink-soft">{hint}</span>}
    </label>
  )
  const Sel = ({ name, label, choices }: { name: string; label: string; choices: [string, string][] }) => (
    <label className="flex flex-col gap-1 font-bold">
      {label}
      <select value={String(v[name] ?? '')} onChange={(e) => form.set(name, e.target.value)}
        className="h-[46px] rounded-pill border border-line-strong bg-panel px-4 font-semibold">
        {choices.map(([val, l]) => <option key={val} value={val}>{l}</option>)}
      </select>
    </label>
  )
  const Chk = ({ name, label }: { name: string; label: string }) => (
    <label className="flex items-center gap-2.5 font-semibold">
      <input type="checkbox" checked={!!v[name]} onChange={(e) => form.set(name, e.target.checked)}
        className="h-5 w-5 accent-[var(--color-green)]" />
      {label}
    </label>
  )
  const grid = 'grid gap-4'
  const cols = { gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))' } as const

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">All options</h1>
        <button type="button" onClick={onBack} className={btn('secondary', 'md')}>Back to simple</button>
      </div>

      <p className="rounded-panel bg-mint px-5 py-4 font-semibold">
        <strong className="font-extrabold">{level.label}</strong> fills these in. Type over anything and booker
        uses your value instead.
      </p>
      <Card><RiskSummary level={level} rated={rated} /></Card>

      <Card>
        <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Each pick</h2>
        <div className={grid} style={cols}>
          <Num name="min_odds" label="Lowest odds" placeholder={level.min_odds.toFixed(2)} step="0.01" min="1.01" />
          <Num name="max_odds" label="Highest odds" placeholder={level.max_odds.toFixed(2)} step="0.01" min="1.01" />
          <Num name="legs" label="Number of picks" type="text" placeholder={`auto (${shLegs})`}
            hint="Blank lets booker work it out from your target." />
          <Num name="leg" label="Aim each pick near" placeholder="off" step="0.01" min="1.01" />
          <Pct name="tolerance" label="How close to target (%)" placeholder="10" />
          {many && !multiSport && (
            <Num name="max_uses" label="Tickets a match can join" min="1" max="20" step="1"
              hint="1 means one bad result only sinks one ticket." />
          )}
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Which picks count</h2>
        <div className={grid} style={cols}>
          <Pct name="min_edge" label="Model must beat the price by (%)" placeholder={String(Math.round(level.min_edge * 100))}
            hint="booker publishes at 5%. Below that a leg is marked as outside its rules." />
          <Pct name="min_prob" label="Win chance at least (%)" placeholder={String(Math.round(level.min_prob * 100))} />
          <Pct name="min_book_prob" label="Bookmaker's chance at least (%)" placeholder={String(Math.round(level.min_book_prob * 100))} />
          <Num name="outcome" label="Pick must contain" type="text" placeholder="e.g. Over 1.5" />
          <Num name="markets" label="Markets" type="text" placeholder="all of booker's, e.g. 1x2,dc,ou" />
          <Sel name="strategy" label="Order picks by"
            choices={[['', `Automatic (${level.label})`], ...((options?.strategies ?? []).map((s): [string, string] => [s, s]))]} />
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Matches</h2>
        <div className={grid} style={cols}>
          <Num name="hours" label="Hours ahead" min="0" step="1" />
          <Num name="time" label="Kick-off between" type="text" placeholder="e.g. 18:00-23:00" />
          <Num name="league" label="Only these leagues" type="text" placeholder="chips in Choose your games, or type names" />
          <Sel name="tier" label="League group"
            choices={[['', 'Automatic'], ...((options?.tiers ?? []).map((t): [string, string] => [t, t === 'all' ? 'all (every competition)' : t]))]} />
          <Num name="exclude" label="Skip anything matching" type="text" placeholder="booker's list: youth, women, reserve…" />
          <Sel name="region" label="SportyBet site"
            choices={(options?.regions ?? ['ng']).map((r): [string, string] => [r, r.toUpperCase()])} />
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Model</h2>
        <div className={grid} style={cols}>
          <Pct name="model_weight" label="Weight on the model (%)" placeholder="40" />
          <Num name="form_games" label="Form games" min="1" max="30" step="1" />
          <Num name="max_matches" label="Matches to rate" min="0" step="1" />
        </div>
        <div className="mt-4 flex flex-col gap-2.5">
          <Chk name="prefer_early" label="Earliest kick-offs first" />
          <Chk name="allow_unrated" label="Keep picks booker can't rate" />
          <Chk name="no_calibration" label="Ignore saved correction" />
          <Chk name="include_srl" label="Include simulated matches" />
          {many && <Chk name="book" label="Get every code straight away" />}
        </div>
      </Card>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onBuild} className={btn('primary', 'lg')}>Build ticket</button>
        <button type="button" onClick={form.reset} className={btn('ghost', 'lg')}>Reset</button>
      </div>
    </div>
  )
}
