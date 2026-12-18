import { SlipView } from '../components/SlipView'
import { Check, Empty, Field, Presets, LeagueChips, Msg, Progress, RegionSelect, Select, SportSelect, Spinner, TierSelect } from '../components/ui'
import { useStoredForm } from '../lib/forms'
import type { Slip } from '../lib/types'
import { useJob } from '../lib/useJob'
import { useReveal } from '../lib/reveal'

const DEFAULTS = {
  odds: '3', legs: '1-3', stake: '', days: '7', day: 'today', time: '', region: 'ng', sport: 'football', league: '',
  min_edge: '0.02', min_prob: '0.55', min_book_prob: '0.50', tolerance: '0.07', min_odds: '1.25', max_odds: '2.10',
  tier: '', markets: '', prefer_early: false, no_calibration: false,
}

export default function Rollover() {
  const form = useStoredForm('f-rollover', DEFAULTS)
  const job = useJob<Slip>()
  const reveal = useReveal<HTMLDivElement>(job.state.status)
  return (
    <section className="split">
      <form className="panel" autoComplete="off" onSubmit={(e) => {
        e.preventDefault()
        form.save()
        job.run('/api/jobs/rollover', form.params(), 'Building rollover leg')
      }}>
        <fieldset>
          <legend>Ladder</legend>
          <div className="grid2">
            <Field form={form} name="odds" label="Daily odds" type="number" step="0.05" min="1.05" />
            <Field form={form} name="legs" label="Legs" />
            <Field form={form} name="stake" label="Starting stake" type="number" min="1" step="1" placeholder="e.g. 5000" />
            <Field form={form} name="days" label="Days to project" type="number" min="1" max="60" />
          </div>
          <div className="preset-row"><span className="sub">Daily odds</span><Presets form={form} name="odds" values={['1.5', '2', '3']} suffix="x" /></div>
        </fieldset>
        <fieldset>
          <legend>When &amp; where</legend>
          <div className="grid2">
            <Select form={form} name="day" label="Day" options={[['today', 'Today'], ['tomorrow', 'Tomorrow']]} />
            <Field form={form} name="time" label="Kick-off time" placeholder="whole day" />
            <RegionSelect form={form} />
            <SportSelect form={form} />
          </div>
          <Field form={form} name="league" label="League filter" placeholder="all" style={{ marginTop: 10 }} />
          <LeagueChips form={form} />
        </fieldset>
        <details>
          <summary>Gates every leg must pass</summary>
          <div className="grid2">
            <Field form={form} name="min_edge" label="Min edge" type="number" step="0.01" />
            <Field form={form} name="min_prob" label="Min win prob" type="number" step="0.01" min="0.01" max="0.99" />
            <Field form={form} name="min_book_prob" label="Min book prob" type="number" step="0.01" min="0" max="0.99" />
            <Field form={form} name="tolerance" label="Tolerance ±" type="number" step="0.01" min="0" max="1" />
            <Field form={form} name="min_odds" label="Min pick odds" type="number" step="0.01" />
            <Field form={form} name="max_odds" label="Max pick odds" type="number" step="0.01" />
            <TierSelect form={form} blank="none" />
            <Field form={form} name="markets" label="Markets" placeholder="default (no BTTS)" />
          </div>
          <Check form={form} name="prefer_early" label="Prefer the earliest kick-offs" />
          <Check form={form} name="no_calibration" label="Ignore saved calibration" />
        </details>
        <div className="actions">
          <button className="primary" type="submit" disabled={job.running}>{job.running ? <><Spinner />Building…</> : "Build today's leg"}</button>
          <button type="button" onClick={form.reset}>Reset</button>
        </div>
        <p className="hint">Picks the slip with the highest chance of landing near your daily odds. Rates every fixture in the day, so it can take a minute.</p>
      </form>
      <div className="results" ref={reveal}>
        {job.state.status === 'idle' ? (
          <Empty title="Daily rollover">
            A rollover reinvests each day's winnings. It only survives if <i>every</i> day lands, so the ladder shows how fast those odds shrink.
          </Empty>
        ) : job.state.status === 'running' ? <Progress p={job.state.progress} />
          : job.state.status === 'error' ? <Msg tone="err">{job.state.error}</Msg>
          : <SlipView slip={job.state.data} onChange={job.set} kind="rollover" />}
      </div>
    </section>
  )
}
