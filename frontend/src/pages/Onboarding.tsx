// Onboarding (docs/design-features/Onboarding): age check, how to read a prediction, your leagues, bankroll and
// limits, alerts. Shown once, the first time booker opens.
import { useState } from 'react'
import { Logo, Seg } from '../components/bk'
import { useAccount, type Settings } from '../lib/account'
import { api, errorText } from '../lib/api'
import { LeaguePicker } from './Settings'

const STEPS = 6

function adult(d: string, m: string, y: string): boolean | null {
  const dd = +d, mm = +m, yy = +y
  if (!dd || !mm || !yy || yy < 1900 || mm > 12 || dd > 31) return null
  const now = new Date()
  let age = now.getFullYear() - yy
  if (now.getMonth() + 1 < mm || (now.getMonth() + 1 === mm && now.getDate() < dd)) age--
  return age >= 18
}

export default function Onboarding() {
  const { update, refresh } = useAccount()
  const [step, setStep] = useState(1)
  const [dob, setDob] = useState({ d: '', m: '', y: '' })
  const [ok, setOk] = useState(false)
  const [leagues, setLeagues] = useState<string[]>([])
  const [bankroll, setBankroll] = useState('50000')
  const [risk, setRisk] = useState<Settings['risk']>('balanced')
  const [limits, setLimits] = useState(true)
  const [notify, setNotify] = useState({ value: true, odds: true, results: true })
  const [push, setPush] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const isAdult = adult(dob.d, dob.m, dob.y)
  const canNext = step !== 1 || (ok && isAdult === true)

  async function finish() {
    setErr(null)
    try {
      if (push && 'Notification' in window && Notification.permission !== 'granted') await Notification.requestPermission()
      await update({ onboarded: true, adultConfirmedMs: Date.now(), leagues, bankroll: bankroll ? +bankroll : null, risk,
        notify: { value: notify.value, odds: notify.odds, results: notify.results, lineups: false, goals: false },
        push: push && 'Notification' in window && Notification.permission === 'granted' })
      if (limits) await api('/api/account/limits', { daily_stake: 5000, weekly_loss: 10000, max_slip: null }, 'PUT')
      await refresh()
      location.hash = '#/predictions'
    } catch (e) { setErr(errorText(e)) }
  }
  const next = () => (step === STEPS ? finish() : setStep(step + 1))

  return (
    <div className="onb" onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canNext) { e.preventDefault(); next() } }}>
      <div className="onb-top"><span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 18 }}><Logo />booker</span><span className="t3">Step {step} of {STEPS}</span></div>
      <div className="onb-prog">{Array.from({ length: STEPS }, (_, i) => <i key={i} className={i < step ? 'on' : ''} />)}</div>
      <section className="card onb-card">
        {step === 1 && <>
          <span className="eyebrow">Before we start</span>
          <h1>booker is for adults only</h1>
          <p className="t2">booker publishes football predictions from a statistical model. They’re estimates, not guarantees, and every one is graded in public. To continue, confirm you’re 18 or older.</p>
          <div className="fld"><span className="lab">Date of birth</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <input className="inp" style={{ width: 72 }} inputMode="numeric" placeholder="DD" maxLength={2} value={dob.d} onChange={(e) => setDob({ ...dob, d: e.target.value.replace(/\D/g, '') })} aria-label="Day" />
              <input className="inp" style={{ width: 72 }} inputMode="numeric" placeholder="MM" maxLength={2} value={dob.m} onChange={(e) => setDob({ ...dob, m: e.target.value.replace(/\D/g, '') })} aria-label="Month" />
              <input className="inp" style={{ width: 100 }} inputMode="numeric" placeholder="YYYY" maxLength={4} value={dob.y} onChange={(e) => setDob({ ...dob, y: e.target.value.replace(/\D/g, '') })} aria-label="Year" />
            </div>
            {isAdult === false && <span className="neg" style={{ fontWeight: 400 }}>booker is only for people aged 18 or over.</span>}
          </div>
          <label className="check-row"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I’m 18 or older and I understand predictions can lose.</label>
          <p className="t3" style={{ fontSize: 12, margin: 0 }}>Your date of birth isn’t stored; booker only records that you confirmed.</p>
        </>}
        {step === 2 && <>
          <span className="eyebrow">How to read a prediction</span>
          <h1>Two numbers, side by side</h1>
          <div className="card onb-demo">
            <span className="t2" style={{ fontSize: 13 }}>Brentford v Nottingham Forest · Under 2.5 @ 2.05</span>
            <div className="onb-nums">
              <div><span className="eyebrow">Model <i>1</i></span><b className="tnum">54%</b></div>
              <div><span className="eyebrow">Bookmaker <i>2</i></span><b className="tnum t2">49%</b></div>
              <div><span className="eyebrow">Edge <i>3</i></span><b className="tnum pos">+11%</b></div>
            </div>
          </div>
          <ol className="t2 onb-list">
            <li><b>Model:</b> how often booker thinks this happens.</li>
            <li><b>Bookmaker:</b> the chance the odds imply.</li>
            <li><b>Edge:</b> how much better the price is than it should be. An average over many bets, never a promise for one.</li>
          </ol>
        </>}
        {step === 3 && <>
          <span className="eyebrow">Your leagues</span>
          <h1>Which leagues do you follow?</h1>
          <p className="t2">You’ll still see every value pick; these drive your alerts. Pick none to hear about all of them.</p>
          <LeaguePicker value={leagues} onChange={setLeagues} />
        </>}
        {step === 4 && <>
          <span className="eyebrow">Bankroll and limits</span>
          <h1>Set your budget first</h1>
          <p className="t2">Your bankroll is money you can afford to lose. Suggested stakes are a small share of it.</p>
          <label className="fld"><span className="lab">Bankroll</span><span className="inp-pre"><span>₦</span><input className="inp tnum" type="number" min={0} step="any" value={bankroll} onChange={(e) => setBankroll(e.target.value)} /></span></label>
          <div className="fld"><span className="lab">Risk profile</span>
            <Seg<Settings['risk']> label="Risk" value={risk} onChange={setRisk} options={[['conservative', 'Conservative'], ['balanced', 'Balanced'], ['aggressive', 'Aggressive']]} /></div>
          <label className="check-row"><input type="checkbox" checked={limits} onChange={(e) => setLimits(e.target.checked)} />Also set a daily stake limit of <b>₦5,000</b> and a weekly loss limit of <b>₦10,000</b>. You can change these in Play safe.</label>
        </>}
        {step === 5 && <>
          <span className="eyebrow">Alerts</span>
          <h1>What should we tell you about?</h1>
          {([['value', 'Value found', 'New picks in your leagues'], ['odds', 'Odds moving', 'A price in your saved slip changes'], ['results', 'Results', 'Your slips settle']] as const).map(([k, t, d]) => (
            <label key={k} className="check-row"><input type="checkbox" checked={notify[k]} onChange={(e) => setNotify({ ...notify, [k]: e.target.checked })} /><b>{t}</b> <span className="t3">{d}</span></label>
          ))}
          <label className="check-row"><input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} />Also show them as browser notifications <span className="t3">(your browser asks first)</span></label>
        </>}
        {step === 6 && <>
          <span className="eyebrow">You’re set</span>
          <h1>Today’s predictions are ready</h1>
          <p className="t2">{leagues.length ? `Alerts for ${leagues.length} league${leagues.length === 1 ? '' : 's'}.` : 'Alerts for every league.'} {limits ? 'Daily limit ₦5,000.' : 'No limits set; you can add them in Play safe.'} Booking codes are only codes: you place any bet yourself on SportyBet.</p>
        </>}
        {err && <div className="note-box neg">{err}</div>}
        <div className="onb-acts">
          <button className="btn ghost" type="button" disabled={step === 1} onClick={() => setStep(step - 1)}>Back</button>
          <button className="btn pri" type="button" disabled={!canNext} onClick={next}>
            {step === 1 ? 'Confirm and continue' : step === STEPS ? 'See today’s predictions' : 'Continue'} <span className="kbd">⌘↵</span></button>
        </div>
      </section>
      <p className="legal" style={{ textAlign: 'center' }}>18+ · Predictions are not guarantees · Gamble responsibly</p>
    </div>
  )
}
