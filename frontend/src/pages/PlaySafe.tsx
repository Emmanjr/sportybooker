// Play safe (docs/design-features/PlaySafe): limits that cap suggested stakes and block booking codes, a
// reality-check reminder, breaks, a private self-check and where to find support. Lowering a limit works at
// once; raising or removing one waits 24 hours (enforced by the server, booker/account.py).
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { PageHead, Seg } from '../components/bk'
import { EmptySceneSVG } from '../components/motion'
import { naira, useAccount, type Limits } from '../lib/account'
import { api, errorText } from '../lib/api'
import { useToast } from '../lib/toast'

const LABELS: Record<keyof Limits, string> = { daily_stake: 'Daily stake limit', weekly_loss: 'Weekly loss limit', max_slip: 'Largest stake on one slip' }

function Meter({ k, v, of, s, color }: { k: string; v: string; of?: string; s?: string; color: string }) {
  const pct = of ? Math.min(100, (parseFloat(v.replace(/[^\d.]/g, '')) / parseFloat(of.replace(/[^\d.]/g, ''))) * 100 || 0) : 0
  return (
    <div className="card statc">
      <span className="eyebrow">{k}</span>
      <span className="big-num tnum">{v}{of && <small> of {of}</small>}</span>
      {of ? <span className="trk" style={{ height: 6 }}><span style={{ width: `${pct}%`, background: color, display: 'block', height: '100%', borderRadius: 3 }} /></span> : <span className="t3" style={{ fontSize: 12 }}>No limit set</span>}
      {s && <span className="s">{s}</span>}
    </div>
  )
}

// A private self-check, written in booker's own words (in the spirit of standard gambling self-assessments).
const QUESTIONS = [
  'Have you bet more than you could really afford to lose?',
  'Have you needed bigger stakes to get the same excitement?',
  'Have you gone back another day to try to win back what you lost?',
  'Have you borrowed money or sold something to bet?',
  'Have you felt that betting might be a problem for you?',
  'Has betting caused you stress, worry or trouble sleeping?',
  'Have people around you criticised your betting, even if you thought they were wrong?',
  'Has betting caused money problems for you or your household?',
  'Have you felt guilty about how you bet or what happens when you do?',
]
const ANSWERS: [string, number][] = [['Never', 0], ['Sometimes', 1], ['Most of the time', 2], ['Almost always', 3]]

function SelfCheck({ onClose }: { onClose: () => void }) {
  const [a, setA] = useState<number[]>([])
  const done = a.length === QUESTIONS.length
  const score = a.reduce((x, y) => x + y, 0)
  const band = score === 0 ? ['No signs of harm', 'Keep it that way: set limits and treat any stake as the cost of entertainment.']
    : score <= 2 ? ['Low risk', 'A few warning signs. Limits and a reality-check reminder help keep it fun.']
      : score <= 7 ? ['Some harm', 'Several signs that betting is costing you. Consider lower limits, a break, and talking to someone.']
        : ['Serious harm', 'Your answers suggest betting is causing real harm. Please take a break now and talk to a support service; it’s free and confidential.']
  return (
    <div className="modal-wrap" role="dialog" aria-modal="true" aria-label="Self-check">
      <div className="scrim" onClick={onClose} aria-hidden />
      <div className="card modal" style={{ maxWidth: 560 }}>
        <div className="sec-h"><h2>Is it still fun?</h2><span className="t3">{done ? 'Done' : `Question ${a.length + 1} of ${QUESTIONS.length}`}</span></div>
        {!done ? (
          <>
            <p style={{ fontSize: 16, margin: 0 }}>In the last 12 months: {QUESTIONS[a.length].charAt(0).toLowerCase() + QUESTIONS[a.length].slice(1)}</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {ANSWERS.map(([l, v]) => <button key={l} className="btn" type="button" onClick={() => setA([...a, v])}>{l}</button>)}
            </div>
            {a.length > 0 && <button className="btn ghost sm" type="button" onClick={() => setA(a.slice(0, -1))}>Back</button>}
          </>
        ) : (
          <>
            <h3 style={{ margin: 0 }}>{band[0]}</h3>
            <p className="t2" style={{ margin: 0 }}>{band[1]}</p>
            <p className="t3" style={{ fontSize: 12, margin: 0 }}>Your answers stay in this browser tab and aren’t saved anywhere.</p>
            <button className="btn pri" type="button" onClick={onClose}>Close</button>
          </>
        )}
      </div>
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
    setVals({ daily_stake: usage.limits.daily_stake?.toString() ?? '', weekly_loss: usage.limits.weekly_loss?.toString() ?? '', max_slip: usage.limits.max_slip?.toString() ?? '' })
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
    try { await api(`/api/account/limits/pending/${id}`, undefined, 'DELETE'); await refresh(); toast('Change cancelled', 'ok') } catch (x) { toast(errorText(x), 'err') }
  }
  async function takeBreak(days: number) {
    try { await api('/api/account/break', { days }); await refresh(); setConfirm(null); toast(`Break started: ${days === 1 ? '24 hours' : `${days} days`}`, 'ok') } catch (x) { toast(errorText(x), 'err') }
  }
  const L = usage?.limits
  const onBreak = usage?.breakUntil && usage.breakUntil > Date.now()
  return (
    <>
      <PageHead eyebrow="Your controls" title="Play safe"
        sub="Limits you set here cap the stakes booker suggests and block booking codes once you reach them. Lowering a limit works straight away; raising one waits 24 hours." />
      <section className="grid-stats three stagger">
        <Meter k="Staked today" v={naira(usage?.stakedToday)} of={L?.daily_stake ? naira(L.daily_stake) : undefined} color="var(--br)" s="Resets at midnight" />
        <Meter k="Net loss this week" v={naira(usage?.lossWeek)} of={L?.weekly_loss ? naira(L.weekly_loss) : undefined} color="var(--wrn)" s="Monday to Sunday" />
        <div className="card statc">
          <span className="eyebrow">Time on booker today</span>
          <span className="big-num tnum">{usage?.minutesToday ?? 0} min <small>{settings?.realityMinutes ? `reminder at ${settings.realityMinutes}` : 'no reminder'}</small></span>
          <span className="trk" style={{ height: 6 }}><span style={{ width: `${Math.min(100, ((usage?.minutesToday ?? 0) / (settings?.realityMinutes || 60)) * 100)}%`, background: 'var(--inf)', display: 'block', height: '100%', borderRadius: 3 }} /></span>
        </div>
      </section>
      <p className="t3" style={{ fontSize: 12.5, margin: '-6px 0 0' }}>Stakes and losses come from bets you mark as placed in <Link to="/mybets">My bets</Link>. booker can’t see your SportyBet account.</p>

      {onBreak && (
        <div className="card break-banner spotlight-card">
          <EmptySceneSVG kind="breathe" />
          <div>
            <b>You’re on a break</b> until {new Date(usage!.breakUntil!).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.
            <p className="t2" style={{ fontSize: 13.5, margin: '4px 0 0' }}>Accumulators, rollover and booking codes are off; predictions and results stay readable. A break can be extended, not shortened.</p>
          </div>
        </div>
      )}

      <div className="safe-cols">
        <form className="card safe-card" onSubmit={save}>
          <h2>Limits</h2>
          {(Object.keys(LABELS) as (keyof Limits)[]).map((k) => (
            <label key={k} className="fld"><span className="lab">{LABELS[k]}</span>
              <span className="inp-pre"><span>₦</span><input className="inp tnum" type="number" min={0} step="any" placeholder="No limit" value={vals[k]} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} /></span>
            </label>
          ))}
          {usage?.pending.map((p) => (
            <div key={p.id} className="note-box info" style={{ margin: 0 }}>
              Pending: {LABELS[p.field].toLowerCase()} {p.value == null ? 'removed' : `up to ${naira(p.value)}`}, active from {new Date(p.effective_ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.{' '}
              <button className="link-btn" type="button" onClick={() => cancelChange(p.id)}>Cancel</button>
            </div>
          ))}
          <button className="btn pri" type="submit">Save limits</button>
        </form>

        <section className="card safe-card">
          <h2>Reality check</h2>
          <span className="lab t2" style={{ fontSize: 12, fontWeight: 600 }}>Remind me of my time and stakes every</span>
          <Seg<string> label="Reminder" value={String(settings?.realityMinutes ?? 60)} onChange={(v) => update({ realityMinutes: +v })}
            options={[['30', '30 min'], ['60', '60 min'], ['90', '90 min'], ['0', 'Off']]} />
          <div className="card" style={{ padding: 14, background: 'var(--sf2)' }}>
            <span className="eyebrow">Preview</span>
            <b style={{ display: 'block', margin: '6px 0 4px' }}>You’ve been on booker for {settings?.realityMinutes || 60} min</b>
            <span className="t2" style={{ fontSize: 13 }}>Staked today {naira(usage?.stakedToday)} · {usage?.codesToday ?? 0} booking code{usage?.codesToday === 1 ? '' : 's'} · net this week {usage ? `${usage.netWeek >= 0 ? '+' : '−'}${naira(Math.abs(usage.netWeek))}` : '–'}</span>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }} aria-hidden="true"><span className="badge b-neu" style={{ height: 28, padding: '0 10px' }}>Keep going</span><span className="badge" style={{ height: 28, padding: '0 10px', background: 'var(--ink)', color: 'var(--oninv)' }}>Take a break</span></div>
          </div>
          <label className="check-row"><input type="checkbox" checked={!!settings?.hideRisky} onChange={(e) => update({ hideRisky: e.target.checked })} />Hide rollover challenges and 5× + accumulators</label>
        </section>
      </div>

      <div className="safe-cols">
        <section className="card safe-card">
          <h2>Take a break</h2>
          <p className="t2" style={{ fontSize: 13.5, margin: 0 }}>Predictions and the track record stay readable. Accumulators, rollover and booking codes switch off until the break ends.</p>
          {confirm == null ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[[1, '24 hours'], [7, '7 days'], [30, '30 days']].map(([d, l]) => <button key={d} className="btn" type="button" onClick={() => setConfirm(d as number)}>{l}</button>)}
            </div>
          ) : (
            <div className="note-box" style={{ margin: 0 }}>
              Start a {confirm === 1 ? '24-hour' : `${confirm}-day`} break now? It can’t be ended early.
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}><button className="btn pri sm" type="button" onClick={() => takeBreak(confirm)}>Start the break</button><button className="btn sm" type="button" onClick={() => setConfirm(null)}>Not now</button></div>
            </div>
          )}
        </section>
        <section className="card safe-card">
          <h2>Is it still fun?</h2>
          <p className="t2" style={{ fontSize: 13.5, margin: 0 }}>Nine quick questions, two minutes, private to you. We’ll suggest a next step based on your answers.</p>
          <button className="btn" type="button" onClick={() => setCheck(true)}>Start the self-check</button>
        </section>
        <section className="card safe-card">
          <h2>Talk to someone</h2>
          <p className="t2" style={{ fontSize: 13.5, margin: 0 }}>Free, confidential support, any time.</p>
          <ul className="t2 support-list">
            <li><a href="https://gamblealert.org" target="_blank" rel="noopener noreferrer"><b>GambleAlert</b></a> · Nigerian non-profit: counselling, peer support and a helpline</li>
            <li><a href="https://findahelpline.com/countries/ng/topics/gambling" target="_blank" rel="noopener noreferrer"><b>Find A Helpline</b></a> · free, confidential gambling support lines in Nigeria and other countries</li>
          </ul>
          <p className="t3" style={{ fontSize: 12.5, margin: 0 }}>Blocking apps such as Gamban or BetBlocker can stop betting sites on your devices.</p>
        </section>
      </div>

      {L?.daily_stake != null && (usage?.stakedToday ?? 0) >= L.daily_stake && (
        <section className="card safe-card" style={{ maxWidth: 520 }}>
          <span className="eyebrow">Limit reached</span>
          <h3 style={{ margin: 0 }}>You’ve reached today’s stake limit</h3>
          <p className="t2" style={{ fontSize: 13.5, margin: 0 }}>Booking codes are paused until midnight. You can still read predictions and results.</p>
        </section>
      )}
      {L?.weekly_loss != null && (usage?.lossWeek ?? 0) >= L.weekly_loss && (
        <section className="card safe-card" style={{ maxWidth: 520 }}>
          <span className="eyebrow">Limit reached</span>
          <h3 style={{ margin: 0 }}>You’ve reached this week’s loss limit</h3>
          <p className="t2" style={{ fontSize: 13.5, margin: 0 }}>Booking codes are paused until Monday. You can still read predictions and results.</p>
        </section>
      )}
      {check && <SelfCheck onClose={() => setCheck(false)} />}
    </>
  )
}
