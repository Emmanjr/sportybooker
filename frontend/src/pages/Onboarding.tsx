// 06 to 11: the first visit. The age check, the three numbers on every pick, your leagues, your budget,
// your alerts, and the one line that says what is now set. Shown once. The date of birth is used to work
// out an age and then thrown away: only the fact that you confirmed is stored.
import { useState } from 'react'
import { useAccount, type Settings } from '../lib/account'
import { api, errorText } from '../lib/api'
import { btn } from '../ui/parts'
import { clipPath } from '../ui/shapes'
import { LeaguePicker } from './Settings'

const STEPS = 6
const field = 'h-[52px] rounded-pill border-2 border-line-strong bg-panel px-5 font-semibold'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const YEARS = Array.from({ length: 70 }, (_, i) => new Date().getFullYear() - 17 - i)

function adult(d: string, m: string, y: string): boolean | null {
  const dd = +d, mm = +m, yy = +y
  if (!dd || !mm || !yy) return null
  const check = new Date(yy, mm - 1, dd)
  if (check.getFullYear() !== yy || check.getMonth() !== mm - 1 || check.getDate() !== dd) return null
  const now = new Date()
  let age = now.getFullYear() - yy
  if (now.getMonth() + 1 < mm || (now.getMonth() + 1 === mm && now.getDate() < dd)) age--
  return age >= 18
}

export default function Onboarding() {
  const { update, refresh } = useAccount()
  const [step, setStep] = useState(1)
  const [busy, setBusy] = useState(false)
  const [dob, setDob] = useState({ d: '', m: '', y: '' })
  const [ok, setOk] = useState(false)
  const [leagues, setLeagues] = useState<string[]>([])
  const [bankroll, setBankroll] = useState('50000')
  const [daily, setDaily] = useState('5000')
  const [weekly, setWeekly] = useState('10000')
  const [risk, setRisk] = useState<Settings['risk']>('balanced')
  const [notify, setNotify] = useState({ value: true, odds: true, results: true })
  const [push, setPush] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const isAdult = adult(dob.d, dob.m, dob.y)
  const canNext = !busy && (step !== 1 || (ok && isAdult === true))

  async function finish() {
    if (busy) return
    setBusy(true); setErr(null)
    try {
      if (push && 'Notification' in window && Notification.permission !== 'granted') {
        await Notification.requestPermission()
      }
      await update({
        onboarded: true, adultConfirmedMs: Date.now(), leagues,
        bankroll: bankroll ? +bankroll : null, risk,
        notify: { value: notify.value, odds: notify.odds, results: notify.results, lineups: false, goals: false },
        push: push && 'Notification' in window && Notification.permission === 'granted',
      })
      const limits = {
        daily_stake: daily.trim() ? +daily : null,
        weekly_loss: weekly.trim() ? +weekly : null,
        max_slip: null,
      }
      if (limits.daily_stake || limits.weekly_loss) await api('/api/account/limits', limits, 'PUT')
      await refresh()
      setStep(STEPS)
      setBusy(false)
    } catch (e) { setErr(errorText(e)); setBusy(false) }
  }

  const next = () => (step === STEPS - 1 ? finish() : setStep(step + 1))

  return (
    <div data-bk className="flex min-h-screen flex-col bg-page text-ink">
      <header className="flex items-center justify-between gap-4 px-8 py-5">
        <span className="text-[30px] font-black tracking-[-0.05em]">booker</span>
        {step > 1 && step < STEPS && (
          <button type="button" onClick={finish} className={btn('ghost', 'md', 'underline')}>Skip</button>
        )}
      </header>

      <div className="mx-auto flex w-full max-w-[640px] flex-1 flex-col justify-center px-6 pb-12">
        {step < STEPS && (
          <div className="mb-8 flex gap-1.5" aria-label={`Step ${step} of ${STEPS - 1}`}>
            {Array.from({ length: STEPS - 1 }, (_, i) => (
              <span key={i} className={`h-1.5 flex-1 rounded-pill ${i < step ? 'bg-green' : 'bg-panel-quieter'}`} />
            ))}
          </div>
        )}

        <div key={step} className="flex flex-col gap-5 bk-rise">
          {step === 1 && (
            <>
              <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">Are you 18 or older?</h1>
              <p className="text-lg font-medium text-ink-soft">booker is for adults only.</p>
              <div className="flex flex-wrap gap-3">
                <label className="flex flex-col gap-1 font-bold">Day
                  <select className={field} value={dob.d} onChange={(e) => setDob({ ...dob, d: e.target.value })}>
                    <option value="">Day</option>
                    {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 font-bold">Month
                  <select className={field} value={dob.m} onChange={(e) => setDob({ ...dob, m: e.target.value })}>
                    <option value="">Month</option>
                    {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 font-bold">Year
                  <select className={field} value={dob.y} onChange={(e) => setDob({ ...dob, y: e.target.value })}>
                    <option value="">Year</option>
                    {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
                  </select>
                </label>
              </div>
              {isAdult === false && (
                <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">
                  booker is only for people aged 18 or over.
                </p>
              )}
              <label className="flex items-center gap-2.5 text-lg font-semibold">
                <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)}
                  className="h-5 w-5 accent-[var(--color-green)]" />
                I'm 18 or older, and I know predictions can lose.
              </label>
              <p className="font-medium text-ink-soft">We don't keep your date of birth.</p>
            </>
          )}

          {step === 2 && (
            <>
              <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">Three numbers to know</h1>
              <p className="text-lg font-medium text-ink-soft">Every pick has them.</p>
              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' }}>
                {([['64%', "booker's chance", 'How often we think it happens', 'lime'],
                   ['59%', "The price's chance", "What SportyBet's odds are saying", 'mint'],
                   ['+5%', 'The edge', 'How much better the price is than it should be', 'panel']] as const).map(
                  ([v, t, d, tone], i) => (
                    <div key={t} className={`rounded-panel px-5 py-[18px] bk-rise ${
                      tone === 'lime' ? 'bg-lime' : tone === 'mint' ? 'bg-mint' : 'bg-panel shadow-panel'
                    }`} style={{ animationDelay: `${i * 0.06}s` }}>
                      <div className="text-4xl font-black leading-10 tracking-[-0.04em] tabular-nums">{v}</div>
                      <div className="mt-1 font-bold">{t}</div>
                      <div className="text-[15px] font-medium text-ink-soft">{d}</div>
                    </div>
                  ))}
              </div>
              <p className="font-medium text-ink-soft">
                The edge is an average over many bets, never a promise for one.
              </p>
            </>
          )}

          {step === 3 && (
            <>
              <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">Which leagues do you follow?</h1>
              <p className="text-lg font-medium text-ink-soft">
                We'll alert you about these. You still see every pick.
              </p>
              <LeaguePicker value={leagues} onChange={setLeagues} />
              <button type="button" onClick={() => setLeagues([])}
                className={`${btn('secondary', 'md')} self-start`}>All of them</button>
            </>
          )}

          {step === 4 && (
            <>
              <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">Set your budget first</h1>
              <p className="text-lg font-medium text-ink-soft">Only what you'd be fine losing.</p>
              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))' }}>
                <label className="flex flex-col gap-1 font-bold">Your bankroll (₦)
                  <input className={field} type="number" min={0} step="any" value={bankroll}
                    onChange={(e) => setBankroll(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 font-bold">Most to stake in a day (₦)
                  <input className={field} type="number" min={0} step="any" value={daily}
                    onChange={(e) => setDaily(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 font-bold">Most to lose in a week (₦)
                  <input className={field} type="number" min={0} step="any" value={weekly}
                    onChange={(e) => setWeekly(e.target.value)} />
                </label>
              </div>
              <h2 className="mt-2 font-bold">How much risk?</h2>
              <div className="flex flex-wrap gap-1.5">
                {([['extra_safe', 'Extra safe'], ['safe', 'Safe'], ['balanced', 'Balanced'],
                   ['greed', 'Bold'], ['gluttony', 'Very bold']] as [Settings['risk'], string][]).map(([v, l]) => (
                  <button key={v} type="button" aria-pressed={risk === v} onClick={() => setRisk(v)}
                    className={`h-[46px] rounded-pill px-5 font-bold ${risk === v ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                    {l}
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 5 && (
            <>
              <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">What should we tell you?</h1>
              <p className="text-lg font-medium text-ink-soft">Never more than one new pick alert per check.</p>
              <div className="flex flex-col gap-3">
                {([['value', 'New picks in my leagues'], ['odds', 'A price in my slip moves'],
                   ['results', 'My slips finish']] as const).map(([k, t]) => (
                  <label key={k} className="flex items-center gap-2.5 text-lg font-semibold">
                    <input type="checkbox" checked={notify[k]}
                      onChange={(e) => setNotify({ ...notify, [k]: e.target.checked })}
                      className="h-5 w-5 accent-[var(--color-green)]" />
                    {t}
                  </label>
                ))}
                <label className="flex items-center gap-2.5 text-lg font-semibold">
                  <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)}
                    className="h-5 w-5 accent-[var(--color-green)]" />
                  Pop up in my browser too
                  <span className="font-medium text-ink-soft">Your browser will ask you first</span>
                </label>
              </div>
            </>
          )}

          {step === STEPS && (
            <div className="grid place-items-center gap-5 text-center">
              <span aria-hidden="true" className="grid h-28 w-28 place-items-center text-5xl font-black text-deep"
                style={{ clipPath: clipPath('sunny'), background: 'var(--color-lime)' }}>✓</span>
              <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">You're in</h1>
              <p className="max-w-md text-lg font-medium text-ink-soft">
                {leagues.length
                  ? `Alerts are on for ${leagues.length} league${leagues.length === 1 ? '' : 's'}.`
                  : 'Alerts are on for every league.'}
                {daily.trim() ? ` Your daily limit is ₦${Number(daily).toLocaleString()}.` : ' No limits set yet.'}
              </p>
              <a href="#/predictions" onClick={() => { location.hash = '#/predictions' }}
                className={btn('primary', 'lg')}>Show me today's pick</a>
            </div>
          )}
        </div>

        {err && <p className="mt-5 rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>}

        {step < STEPS && (
          <div className="mt-8 flex flex-wrap gap-2">
            <button type="button" disabled={step === 1 || busy} onClick={() => setStep(step - 1)}
              className={btn('secondary', 'lg')}>Back</button>
            <button type="button" disabled={!canNext} onClick={next} className={btn('primary', 'lg')}>
              {busy ? 'Saving…' : step === 2 ? 'Got it' : step === STEPS - 1 ? 'Finish' : 'Continue'}
            </button>
          </div>
        )}
      </div>

      <p className="px-8 pb-8 text-center text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. Gamble responsibly.
      </p>
    </div>
  )
}
