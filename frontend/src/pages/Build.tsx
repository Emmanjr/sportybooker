import { useRef, useState } from 'react'
import { SlipView } from '../components/SlipView'
import {
  AsyncButton, Check, Empty, Field, Presets, LeagueChips, Msg, Progress, RegionSelect, Select, SportSelect, Spinner,
  StrategySelect, TierSelect, addLeague,
} from '../components/ui'
import { api, errorText } from '../lib/api'
import { useStoredForm } from '../lib/forms'
import type { Slip } from '../lib/types'
import { useJob } from '../lib/useJob'
import { useReveal } from '../lib/reveal'

const DEFAULTS = {
  sport: 'football', region: 'ng', parlay: '', leg: '', min_odds: '', max_odds: '', legs: '', tolerance: '0.10',
  day: 'any', hours: '48', date: '', time: '', league: '', tier: '', exclude: '',
  strategy: '', markets: '', min_edge: '', min_prob: '', min_book_prob: '', model_weight: '0.40', form_games: '10',
  max_matches: '120', outcome: '',
  edge: false, prefer_early: false, allow_unrated: false, no_calibration: false, include_srl: false,
}
export const DAY_OPTIONS: [string, string][] = [['any', 'Next N hours'], ['today', 'Today'], ['tomorrow', 'Tomorrow']]

interface League { country: string; tournament: string; events: number }

export default function Build() {
  const form = useStoredForm('f-build', DEFAULTS)
  const job = useJob<Slip>()
  const reveal = useReveal<HTMLDivElement>(job.state.status)
  const [leagues, setLeagues] = useState<League[] | null>(null)
  const [leagueError, setLeagueError] = useState<string | null>(null)
  const [added, setAdded] = useState<Set<string>>(new Set())
  const formRef = useRef<HTMLFormElement>(null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    form.save()
    setLeagues(null)
    job.run('/api/jobs/slip', form.params(), 'Building slip')
  }

  return (
    <section className="split">
      <form className="panel" autoComplete="off" onSubmit={submit} ref={formRef}>
        <fieldset>
          <legend>What</legend>
          <div className="grid2"><SportSelect form={form} /><RegionSelect form={form} /></div>
        </fieldset>
        <fieldset>
          <legend>Odds</legend>
          <div className="grid2">
            <Field form={form} name="parlay" label="Total odds (parlay)" type="number" step="0.01" min="1.01" placeholder="3" />
            <Field form={form} name="leg" label="Per-pick odds" type="number" step="0.01" min="1.01" placeholder="auto" />
            <Field form={form} name="min_odds" label="Min pick odds" type="number" step="0.01" min="1.01" placeholder="1.20" />
            <Field form={form} name="max_odds" label="Max pick odds" type="number" step="0.01" min="1.01" placeholder="2.00" />
            <Field form={form} name="legs" label="Legs" placeholder="auto, e.g. 3-6" />
            <Field form={form} name="tolerance" label="Tolerance ±" type="number" step="0.01" min="0" max="1" />
          </div>
          <div className="preset-row"><span className="sub">Total odds</span><Presets form={form} name="parlay" values={['1.5', '2', '3', '5', '10']} suffix="x" /></div>
        </fieldset>
        <fieldset>
          <legend>When</legend>
          <div className="grid2">
            <Select form={form} name="day" label="Day" options={DAY_OPTIONS} />
            <Field form={form} name="hours" label="Hours ahead" type="number" min="0" step="1" />
            <Field form={form} name="date" label="Date" type="date" />
            <Field form={form} name="time" label="Kick-off time" placeholder="e.g. 12:00-23:59" />
          </div>
        </fieldset>
        <fieldset>
          <legend>Leagues</legend>
          <Field form={form} name="league" label="League filter" placeholder="all (football: top tier)" />
          <LeagueChips form={form} />
          <div className="grid2" style={{ marginTop: 10 }}>
            <TierSelect form={form} />
            <Field form={form} name="exclude" label="Exclude" placeholder="default" />
          </div>
          <div style={{ marginTop: 10 }}>
            <AsyncButton busyLabel="Loading…" className="" onClick={async () => {
              setLeagueError(null)
              try {
                const p = form.params()
                delete p.league
                delete p.tier
                setLeagues(await api<League[]>('/api/leagues', p))
                setAdded(new Set())
              } catch (err) { setLeagueError(errorText(err)) }
            }}>Show leagues with games in this window</AsyncButton>
          </div>
        </fieldset>
        <details>
          <summary>Model &amp; filters</summary>
          <div className="grid2">
            <StrategySelect form={form} />
            <Field form={form} name="markets" label="Markets" placeholder="default, e.g. 1x2,dc,ou" />
            <Field form={form} name="min_edge" label="Min edge" type="number" step="0.01" placeholder="0.02" />
            <Field form={form} name="min_prob" label="Min win prob" type="number" step="0.01" min="0" max="0.99" placeholder="0.55" />
            <Field form={form} name="min_book_prob" label="Min book prob" type="number" step="0.01" min="0" max="1" placeholder="0.50" />
            <Field form={form} name="model_weight" label="Model weight" type="number" step="0.05" min="0" max="1" />
            <Field form={form} name="form_games" label="Form games" type="number" min="1" max="30" />
            <Field form={form} name="max_matches" label="Max fixtures rated" type="number" min="0" />
            <Field form={form} name="outcome" label="Pick contains" placeholder="e.g. Over 1.5" />
          </div>
          <Check form={form} name="edge" label="Use the stats model (always on for football)" />
          <Check form={form} name="prefer_early" label="Prefer the earliest kick-offs" />
          <Check form={form} name="allow_unrated" label="Keep picks the model couldn't rate" />
          <Check form={form} name="no_calibration" label="Ignore saved calibration" />
          <Check form={form} name="include_srl" label="Include simulated (SRL) fixtures" />
        </details>
        <div className="actions">
          <button className="primary" type="submit" disabled={job.running}>{job.running ? <><Spinner />Building…</> : 'Build slip'}</button>
          <button type="button" onClick={form.reset}>Reset</button>
        </div>
        <p className="hint">Football runs the form + head-to-head model on every pick, which can take 20–60 seconds.</p>
      </form>
      <div className="results" ref={reveal}>
        {leagueError && <Msg tone="err">{leagueError}</Msg>}
        {leagues ? (
          leagues.length ? (
            <div className="panel tablewrap"><table>
              <thead><tr><th>Country</th><th>League</th><th className="num">Games</th><th /></tr></thead>
              <tbody>{leagues.map((l) => {
                const name = `${l.country} ${l.tournament}`
                return (
                  <tr key={name}><td>{l.country}</td><td>{l.tournament}</td><td className="num">{l.events}</td>
                    <td><button type="button" className="chip" onClick={() => {
                      form.set('league', addLeague(String(form.values.league), name))
                      setAdded((s) => new Set(s).add(name))
                    }}>{added.has(name) ? 'Added' : 'Add'}</button></td></tr>
                )
              })}</tbody>
            </table></div>
          ) : <Empty>No leagues have games in this window.</Empty>
        ) : job.state.status === 'idle' ? (
          <GettingStarted form={form} onBuild={() => formRef.current?.requestSubmit()} />
        ) : job.state.status === 'running' ? <Progress p={job.state.progress} />
          : job.state.status === 'error' ? <Msg tone="err">{job.state.error}</Msg>
          : <SlipView slip={job.state.data} onChange={job.set} kind="slip" />}
      </div>
    </section>
  )
}

const ODDS_CHOICES: [string, string][] = [['2', 'Safer'], ['3', 'Balanced'], ['5', 'Bolder'], ['10', 'Long shot']]
const LEAGUE_CHOICES: [string, string][] = [['', 'Top leagues'], ['epl', 'Premier League'], ['laliga', 'La Liga'], ['seriea', 'Serie A'], ['ucl', 'Champions League']]

/** First-run guide on the Build tab: three clickable steps that fill the form and run it. */
function GettingStarted({ form, onBuild }: { form: ReturnType<typeof useStoredForm>; onBuild: () => void }) {
  const odds = String(form.values.parlay || '3'), league = String(form.values.league ?? '')
  return (
    <div className="panel guide">
      <h2>Build your first slip in three taps</h2>
      <p className="sub">Booker scans SportyBet, rates every pick with its stats model and keeps the ones the bookmaker underprices. Nothing is booked until you press <b>Book</b>.</p>
      <ol className="steps">
        <li className="step rise" style={{ '--i': 0 } as React.CSSProperties}>
          <span className="step-n">1</span>
          <div><b>How big a win?</b><div className="sub">Total odds for the whole slip</div>
            <div className="choice-row">{ODDS_CHOICES.map(([v, l]) => (
              <button key={v} type="button" className={`choice${odds === v ? ' on' : ''}`} onClick={() => form.set('parlay', v)}>
                <b>{v}x</b><span>{l}</span></button>
            ))}</div>
          </div>
        </li>
        <li className="step rise" style={{ '--i': 1 } as React.CSSProperties}>
          <span className="step-n">2</span>
          <div><b>Which games?</b><div className="sub">Next 48 hours unless you change it on the left</div>
            <div className="choice-row">{LEAGUE_CHOICES.map(([v, l]) => (
              <button key={l} type="button" className={`choice${league === v ? ' on' : ''}`} onClick={() => form.set('league', v)}>{l}</button>
            ))}</div>
          </div>
        </li>
        <li className="step rise" style={{ '--i': 2 } as React.CSSProperties}>
          <span className="step-n">3</span>
          <div><b>Build it</b><div className="sub">Takes 20–60 seconds while every match is rated</div>
            <button type="button" className="primary big-cta" onClick={onBuild}>Build my {odds}x slip →</button>
          </div>
        </li>
      </ol>
    </div>
  )
}
