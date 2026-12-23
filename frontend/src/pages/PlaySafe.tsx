// 06 to 14: play safe. Limits that cap the stakes booker suggests and block booking codes once you reach
// them, a reality check, a break, a private self-check and where to find support. Lowering a limit works
// at once; raising one waits 24 hours, and the server enforces that, not this page. A break cannot be
// ended early. No date of birth is ever stored.
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { naira, useAccount, type Limits } from '../lib/account'
import { api, errorText } from '../lib/api'
import { useToast } from '../lib/toast'
import { Card, btn } from '../ui/parts'

const LABELS: Record<keyof Limits, string> = {
  daily_stake: 'Most to stake in a day (₦)',
  weekly_loss: 'Most to lose in a week (₦)',
  max_slip: 'Most on one ticket (₦)',
}
const SHORT: Record<keyof Limits, string> = {
  daily_stake: 'daily stake limit', weekly_loss: 'weekly loss limit', max_slip: 'limit on one ticket',
}

// A private self-check, in booker's own words, in the spirit of the standard gambling self-assessments.
const QUESTIONS = [
  'have you bet more than you could afford to lose?',
  'have you needed bigger stakes to get the same excitement?',
  'have you gone back another day to try to win back what you lost?',
  'have you borrowed money or sold something to bet?',
  'have you felt that betting might be a problem for you?',
  'has betting caused you stress, worry or trouble sleeping?',
  'have people around you criticised your betting, even if you thought they were wrong?',
  'has betting caused money problems for you or your household?',
  'have you felt guilty about how you bet or what happens when you do?',
]
const ANSWERS: [string, number][] = [['Never', 0], ['Sometimes', 1], ['Most of the time', 2], ['Almost always', 3]]

const field = 'h-[46px] w-full rounded-pill border border-line-strong bg-panel px-4 font-semibold'
const when = (ms: number) =>
  new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function Meter({ label, value, of, sub, tone }: {
  label: string; value: string; of?: string; sub?: string; tone: string
}) {
  const n = parseFloat(value.replace(/[^\d.]/g, '')) || 0
  const d = of ? parseFloat(of.replace(/[^\d.]/g, '')) || 0 : 0
  const pct = d ? Math.min(100, (n / d) * 100) : 0
  return (
    <div className="rounded-panel bg-panel px-5 py-[18px] shadow-panel bk-rise">
      <div className="font-bold text-ink-soft">{label}</div>
      <div className="mt-1 text-4xl font-black leading-10 tracking-[-0.04em] tabular-nums">
        {value}{of && <span className="text-xl font-bold text-ink-soft"> of {of}</span>}
      </div>
      {of ? (
        <span className="mt-3 block h-1.5 rounded-pill bg-panel-quieter">
          <span className="block h-1.5 rounded-pill" style={{ width: `${pct}%`, background: tone }} />
        </span>
      ) : <div className="mt-1 font-medium text-ink-soft">No limit set</div>}
      {sub && <div className="mt-1.5 text-[15px] font-medium text-ink-soft">{sub}</div>}
    </div>
  )
}

export default function PlaySafe() {
  const { usage, settings, update, refresh } = useAccount()
  const toast = useToast()
  const [vals, setVals] = useState<Record<keyof Limits, string>>({ daily_stake: '', weekly_loss: '', max_slip: '' })
  const [check, setCheck] = useState(false)
  const [confirm, setConfirm] = useState<number | null>(null)

  useEffect(() => {
    if (!usage) return
    setVals({
      daily_stake: usage.limits.daily_stake?.toString() ?? '',
      weekly_loss: usage.limits.weekly_loss?.toString() ?? '',
      max_slip: usage.limits.max_slip?.toString() ?? '',
    })
  }, [usage?.limits.daily_stake, usage?.limits.weekly_loss, usage?.limits.max_slip]) // eslint-disable-line react-hooks/exhaustive-deps

  async function save(e: FormEvent) {
    e.preventDefault()
    const body = Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v.trim() ? +v : null]))
    try {
      const r = await api<{ pending: unknown[] }>('/api/account/limits', body, 'PUT')
      await refresh()
      toast(r.pending.length ? 'Saved. Lower limits apply now; higher ones in 24 hours.' : 'Limits saved', 'ok')
    } catch (x) { toast(errorText(x), 'err') }
  }
  async function cancelChange(id: number) {
    try { await api(`/api/account/limits/pending/${id}`, undefined, 'DELETE'); await refresh(); toast('Change cancelled', 'ok') }
    catch (x) { toast(errorText(x), 'err') }
  }
  async function takeBreak(days: number) {
    try {
      await api('/api/account/break', { days })
      await refresh()
      setConfirm(null)
      toast(`Break started: ${days === 1 ? '24 hours' : `${days} days`}`, 'ok')
    } catch (x) { toast(errorText(x), 'err') }
  }

  const L = usage?.limits
  const onBreak = !!usage?.breakUntil && usage.breakUntil > Date.now()
  const reminder = settings?.realityMinutes ?? 60

  return (
    <div data-bk className="flex flex-col gap-5">
      <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Play safe</h1>

      {onBreak && (
        <section className="rounded-feature-lg bg-deep px-9 py-9 text-white bk-rise">
          <h2 className="text-[38px] font-black leading-[42px] tracking-[-0.04em]">You're on a break</h2>
          <p className="mt-3 text-lg font-semibold">
            Codes and tickets come back on {when(usage!.breakUntil!)}. Predictions and results stay readable,
            and a break can be made longer but never shorter.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Link to="/record" className={btn('lime', 'lg')}>Look at results</Link>
          </div>
        </section>
      )}

      {!!usage?.pending.length && usage.pending.map((p) => (
        <p key={p.id} className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">
          <strong className="font-extrabold">Your new {SHORT[p.field]} starts later.</strong>{' '}
          {p.value == null ? 'It is removed' : `It goes up to ${naira(p.value)}`} on {when(p.effective_ms)}.{' '}
          <button type="button" onClick={() => cancelChange(p.id)} className="underline">Cancel it</button>
        </p>
      ))}

      <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))' }}>
        <Meter label="Staked today" value={naira(usage?.stakedToday)}
          of={L?.daily_stake ? naira(L.daily_stake) : undefined} tone="var(--color-green)" sub="Resets at midnight" />
        <Meter label="Lost this week" value={naira(usage?.lossWeek)}
          of={L?.weekly_loss ? naira(L.weekly_loss) : undefined} tone="var(--color-amber-ink)" sub="Monday to Sunday" />
        <Meter label="Time today" value={`${usage?.minutesToday ?? 0} min`}
          of={reminder ? `${reminder} min` : undefined} tone="var(--color-deep)"
          sub={reminder ? `reminder at ${reminder}` : 'no reminder'} />
      </div>

      <p className="font-medium text-ink-soft">
        Stakes and losses come from the bets you mark as placed in{' '}
        <Link to="/mybets" className="underline">My bets</Link>. booker cannot see your SportyBet account.
      </p>

      {L?.daily_stake != null && (usage?.stakedToday ?? 0) >= L.daily_stake && (
        <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">
          <strong className="font-extrabold">You've reached today's stake limit.</strong> Booking codes are
          paused until midnight. Predictions and results stay open.
        </p>
      )}
      {L?.weekly_loss != null && (usage?.lossWeek ?? 0) >= L.weekly_loss && (
        <p className="rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">
          <strong className="font-extrabold">You've reached this week's loss limit.</strong> Booking codes are
          paused until Monday. Predictions and results stay open.
        </p>
      )}

      <div className="flex flex-wrap items-start gap-4">
        <Card className="min-w-0 flex-1 basis-[360px]">
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Your limits</h2>
          <form onSubmit={save} className="mt-4 flex flex-col gap-4">
            {(Object.keys(LABELS) as (keyof Limits)[]).map((k) => (
              <label key={k} className="flex flex-col gap-1 font-bold">{LABELS[k]}
                <input className={field} type="number" min={0} step="any" placeholder="No limit"
                  value={vals[k]} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} />
              </label>
            ))}
            <p className="font-medium text-ink-soft">
              Lowering a limit works right away. Raising one takes 24 hours.
            </p>
            <button type="submit" className={`${btn('primary', 'lg')} self-start`}>Save limits</button>
          </form>
        </Card>

        <Card className="min-w-0 flex-1 basis-[360px]" delay={0.05}>
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">
            Remind me how long I've been here
          </h2>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {([['30', '30 min'], ['60', '60 min'], ['90', '90 min'], ['0', 'Never']] as const).map(([v, l]) => (
              <button key={v} type="button" aria-pressed={String(reminder) === v}
                onClick={() => update({ realityMinutes: +v })}
                className={`h-[42px] rounded-pill px-4 font-bold ${String(reminder) === v ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
                {l}
              </button>
            ))}
          </div>
          <div className="mt-4 rounded-[20px] bg-panel-quiet px-4 py-3.5">
            <b className="block">You've been on booker for {reminder || 60} min</b>
            <span className="font-medium text-ink-soft">
              Staked today {naira(usage?.stakedToday)} · {usage?.codesToday ?? 0} booking
              code{usage?.codesToday === 1 ? '' : 's'} · net this week{' '}
              {usage ? `${usage.netWeek >= 0 ? '+' : '−'}${naira(Math.abs(usage.netWeek))}` : '–'}
            </span>
          </div>
          <label className="mt-4 flex items-center gap-2.5 font-semibold">
            <input type="checkbox" checked={!!settings?.hideRisky}
              onChange={(e) => update({ hideRisky: e.target.checked })}
              className="h-5 w-5 accent-[var(--color-green)]" />
            Hide rollovers and tickets of 5× or more
          </label>
        </Card>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <Card className="min-w-0 flex-1 basis-[320px]">
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Take a break</h2>
          <p className="mt-2 font-medium text-ink-soft">
            Tickets, rollovers and codes switch off until it ends. You can still see picks and results.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {([[1, '24 hours'], [7, '7 days'], [30, '30 days']] as [number, string][]).map(([d, l]) => (
              <button key={d} type="button" onClick={() => setConfirm(d)} className={btn('secondary', 'md')}>{l}</button>
            ))}
          </div>
        </Card>

        <Card className="min-w-0 flex-1 basis-[320px]" delay={0.05}>
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Is it still fun?</h2>
          <p className="mt-2 font-medium text-ink-soft">Nine quick questions, just for you.</p>
          <button type="button" onClick={() => setCheck(true)} className={`${btn('primary', 'md')} mt-4`}>Start</button>
        </Card>

        <Card className="min-w-0 flex-1 basis-[320px]" delay={0.1}>
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Talk to someone</h2>
          <p className="mt-2 font-medium text-ink-soft">
            Free and private.{' '}
            <a href="https://gamblealert.org" target="_blank" rel="noopener noreferrer" className="underline">GambleAlert</a>{' '}
            runs a helpline in Nigeria.{' '}
            <a href="https://findahelpline.com/countries/ng/topics/gambling" target="_blank" rel="noopener noreferrer" className="underline">
              Find A Helpline
            </a>{' '}
            lists support in other countries.
          </p>
          <p className="pt-3 text-[15px] font-medium text-ink-soft">
            Blocking apps such as Gamban or BetBlocker can stop betting sites on your devices.
          </p>
        </Card>
      </div>

      {confirm != null && (
        <Dialog label="Take a break" onClose={() => setConfirm(null)}>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">
            Take {confirm === 1 ? '24 hours' : `${confirm} days`} off?
          </h2>
          <p className="mt-2 font-medium text-ink-soft">
            Accumulators, rollovers and codes stay off until it ends. You can make a break longer, but you
            can't end it early.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" onClick={() => takeBreak(confirm)} className={btn('primary', 'lg')}>Start my break</button>
            <button type="button" onClick={() => setConfirm(null)} className={btn('secondary', 'lg')}>Not now</button>
          </div>
        </Dialog>
      )}

      {check && <SelfCheck onClose={() => setCheck(false)} onBreak={() => { setCheck(false); setConfirm(7) }} />}

      <p className="pt-2 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
        <Link to="/how" className="underline">How booker works</Link>
      </p>
    </div>
  )
}

function Dialog({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div data-bk role="dialog" aria-modal="true" aria-label={label}
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[14vh]"
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0"
        style={{ backgroundColor: 'var(--color-scrim)' }} />
      <div className="relative w-full max-w-[520px] rounded-feature bg-panel p-7 shadow-lift bk-pop">{children}</div>
    </div>
  )
}

/** 08 to 12: the self-check. The answers never leave this browser tab. */
function SelfCheck({ onClose, onBreak }: { onClose: () => void; onBreak: () => void }) {
  const [a, setA] = useState<number[]>([])
  const done = a.length === QUESTIONS.length
  const score = a.reduce((x, y) => x + y, 0)
  const band = score === 0
    ? { title: 'No signs of harm', body: 'Keep it that way: set limits and treat any stake as the cost of a bit of fun.', hard: false }
    : score <= 2
      ? { title: 'Low risk', body: 'A few warning signs. Limits and a reminder help keep it fun.', hard: false }
      : score <= 7
        ? { title: "It's starting to cost you", body: 'Think about lower limits, a break, and talking to someone you trust.', hard: true }
        : { title: 'Please take a break now', body: 'Your answers suggest betting is hurting you. Free, private help is available any time.', hard: true }

  return (
    <Dialog label="Is it still fun?" onClose={onClose}>
      {!done ? (
        <>
          <p className="font-bold text-ink-soft">Question {a.length + 1} of {QUESTIONS.length}</p>
          <h2 className="mt-1 text-[26px] font-black leading-8 tracking-[-0.03em]">
            In the last 12 months, {QUESTIONS[a.length]}
          </h2>
          <div className="mt-5 grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))' }}>
            {ANSWERS.map(([l, v]) => (
              <button key={l} type="button" onClick={() => setA([...a, v])} className={btn('secondary', 'lg')}>{l}</button>
            ))}
          </div>
          {a.length > 0 && (
            <button type="button" onClick={() => setA(a.slice(0, -1))} className={`${btn('ghost', 'md')} mt-3 underline`}>
              Back
            </button>
          )}
        </>
      ) : (
        <>
          <h2 className="text-[28px] font-black tracking-[-0.03em]">{band.title}</h2>
          <p className="mt-2 font-medium text-ink-soft">{band.body}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            {band.hard && (
              <>
                <button type="button" onClick={onBreak} className={btn('primary', 'lg')}>Start a break</button>
                <a href="https://findahelpline.com/countries/ng/topics/gambling" target="_blank" rel="noopener noreferrer"
                  className={btn('secondary', 'lg')}>Find someone to talk to</a>
              </>
            )}
            <button type="button" onClick={onClose} className={btn(band.hard ? 'ghost' : 'primary', 'lg')}>
              {band.hard ? 'Close' : 'Done'}
            </button>
          </div>
          <p className="pt-4 text-[15px] font-medium text-ink-soft">
            Your answers stay in this browser tab and are not saved anywhere.
          </p>
        </>
      )}
    </Dialog>
  )
}
