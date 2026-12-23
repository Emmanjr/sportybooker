// 04-settings and 05-delete-account. Everything saves as you change it. The design groups it the way
// people think about it: betting, your leagues, alerts, look, sharing, your data.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { RiskSummary, useRisk } from '../components/RiskPicker'
import { useAccount, type Settings as S } from '../lib/account'
import { api, download, errorText } from '../lib/api'
import { useAuth } from '../lib/auth'
import { fmtOdds } from '../lib/format'
import { useTheme, type Theme } from '../lib/theme'
import { useToast } from '../lib/toast'
import { OLD_FOOTER } from '../lib/social'
import { Card, btn } from '../ui/parts'

const ZONES = ['', 'Africa/Lagos', 'Africa/Accra', 'Africa/Nairobi', 'Africa/Dar_es_Salaam', 'Africa/Kampala', 'Africa/Lusaka', 'Europe/London', 'UTC']
const field = 'h-[46px] w-full rounded-pill border border-line-strong bg-panel px-4 font-semibold'

// League names gained their country ("Premier League" became "England Premier League"); a league saved
// under the old name still counts as chosen.
const sameLeague = (saved: string, label: string) =>
  saved === label || label.toLowerCase().endsWith(` ${saved.toLowerCase()}`)

function Switch({ on, onChange, label, disabled }: {
  on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean
}) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-8 w-[54px] flex-none rounded-pill transition-colors disabled:opacity-45 ${on ? 'bg-green' : 'bg-panel-quieter'}`}>
      <span aria-hidden="true"
        className="absolute top-1 block h-6 w-6 rounded-pill bg-white transition-[left] duration-300"
        style={{ left: on ? 26 : 4, transitionTimingFunction: 'var(--ease-spring)' }} />
    </button>
  )
}

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line py-3.5 last:border-0">
      <span className="min-w-0" style={{ flex: '1 1 260px' }}>
        <b className="block">{title}</b>
        {hint && <span className="block font-medium text-ink-soft">{hint}</span>}
      </span>
      {children}
    </div>
  )
}

export function LeaguePicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [all, setAll] = useState<string[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    api<{ leagues?: string[] }>('/api/predictions')
      .then((d) => setAll(d.leagues ?? []))
      .catch(() => setFailed(true))
  }, [])
  if (all == null) {
    return <p className="font-medium text-ink-soft">
      {failed ? "Couldn't load the league list. Try again in a moment." : 'Loading leagues…'}
    </p>
  }
  const orphans = value.filter((v) => !all.some((l) => sameLeague(v, l)))
  const list = [...new Set([...all, ...orphans])].sort()
  if (!list.length) {
    return <p className="font-medium text-ink-soft">
      No leagues in the latest scan yet. They appear once a scan finds fixtures.
    </p>
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {list.map((l) => {
        const on = value.some((v) => sameLeague(v, l))
        return (
          <button key={l} type="button" aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => !sameLeague(v, l)) : [...value, l])}
            className={`h-10 rounded-pill px-4 font-bold ${on ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
            {l}
          </button>
        )
      })}
    </div>
  )
}

export default function Settings({ section }: { section?: string }) {
  const { settings: s, update } = useAccount()
  const { level, choices, key: riskKey, set: setRisk } = useRisk()
  const [theme, , setTheme] = useTheme()
  const toast = useToast()
  const [footer, setFooter] = useState('')
  const [bank, setBank] = useState('')
  const [wipe, setWipe] = useState(false)
  const [typed, setTyped] = useState('')
  const { accounts, user, signOut } = useAuth()

  useEffect(() => {
    if (!s) return
    const saved = localStorage.getItem('booker.x.footer')
    setFooter(saved == null || saved === OLD_FOOTER ? s.xFooter : saved)
    setBank(s.bankroll?.toString() ?? '')
  }, [s])
  useEffect(() => {
    if (section) document.getElementById(`set-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [section])

  if (!s) return <div data-bk><h1 className="text-[46px] font-black tracking-[-0.045em]">Settings</h1></div>

  const set = async (patch: Partial<S>) => {
    try { await update(patch) } catch (e) { toast(errorText(e), 'err') }
  }

  async function push(on: boolean) {
    if (!on) { set({ push: false }); return }
    if (!('Notification' in window)) { toast("This browser can't show notifications", 'err'); return }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
    if (perm === 'granted') set({ push: true })
    else toast('Notifications are blocked for this site in your browser settings', 'err')
  }

  async function wipeData() {
    try {
      await api('/api/account', undefined, 'DELETE')
      localStorage.removeItem('booker.basket')
      if (accounts) await signOut().catch(() => {})
      location.hash = '#/predictions'
      location.reload()
    } catch (e) { toast(errorText(e), 'err') }
  }

  return (
    <div data-bk className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">Settings</h1>
        <span className="font-semibold text-ink-soft">
          {accounts ? (user?.email ?? 'Your account') : 'This computer'} · everything saves as you change it
        </span>
      </div>

      <Card><div id="set-defaults">
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Betting</h2>
        <div className="mt-4 grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))' }}>
          <label className="flex flex-col gap-1 font-bold">Your bankroll (₦)
            <input className={field} type="number" min={0} step="any" value={bank}
              placeholder="Money you can afford to lose"
              onChange={(e) => setBank(e.target.value)}
              onBlur={() => set({ bankroll: bank.trim() ? +bank : null })} />
            <span className="font-medium text-ink-soft">Suggested stakes are a small share of this.</span>
          </label>
          <div className="flex flex-col gap-1 font-bold">Prices from
            <span className="font-medium text-ink-soft">
              SportyBet, plus UK bookmakers where available. Comparisons are limited each day, so some
              matches show SportyBet only.
            </span>
          </div>
        </div>

        <h3 className="mt-5 font-bold">How much risk?</h3>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {choices.map((l) => (
            <button key={l.key} type="button" aria-pressed={riskKey === l.key} onClick={() => setRisk(l.key)}
              className={`h-[42px] rounded-pill px-4 font-bold ${riskKey === l.key ? 'bg-deep text-white' : 'bg-panel-quieter text-ink'}`}>
              {l.label}
            </button>
          ))}
        </div>
        <div className="mt-3 rounded-[20px] bg-panel-quiet px-4 py-3.5"><RiskSummary level={level} /></div>

        <div className="mt-5">
          <h3 className="font-bold">New slips start as</h3>
          <div className="mt-2 flex gap-1 self-start rounded-pill bg-panel-quieter p-1" style={{ width: 'fit-content' }}>
            {([['acca', 'One ticket'], ['singles', 'Separate bets']] as const).map(([v, l]) => (
              <button key={v} type="button" aria-pressed={s.slipMode === v} onClick={() => set({ slipMode: v })}
                className={`h-[38px] rounded-pill px-4 font-bold ${s.slipMode === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                {l}
              </button>
            ))}
          </div>
        </div>

        <label className="mt-5 flex items-center gap-2.5 font-semibold">
          <input type="checkbox" checked={s.warnPriceMoved}
            onChange={(e) => set({ warnPriceMoved: e.target.checked })}
            className="h-5 w-5 accent-[var(--color-green)]" />
          Warn me if a price moved before I book
        </label>
      </div></Card>

      <Card>
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Your leagues</h2>
        <p className="mt-1 font-medium text-ink-soft">Alerts come only from these. Pick none to get all.</p>
        <div className="mt-3"><LeaguePicker value={s.leagues} onChange={(v) => set({ leagues: v })} /></div>
      </Card>

      <Card><div id="set-notifications">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Alerts</h2>
          <Link to="/alerts" className={btn('secondary', 'md')}>Open alerts</Link>
        </div>
        <div className="mt-2">
          {([['value', 'New picks', 'In the leagues you chose'],
             ['odds', 'Prices that move on my tickets', 'A pick in a slip you saved gained or lost value'],
             ['results', 'Results', 'When your slips and accumulators finish']] as const).map(([k, t, d]) => (
            <Row key={k} title={t} hint={d}>
              <Switch on={s.notify[k]} label={t} onChange={(v) => set({ notify: { ...s.notify, [k]: v } })} />
            </Row>
          ))}
          <Row title="Teams I follow" hint="Always on while you follow a team">
            <Switch on label="Teams I follow" disabled onChange={() => {}} />
          </Row>
          <Row title="Pop up in my browser" hint="Each new alert pops up while booker is open in a tab. Your browser asks first.">
            <Switch on={s.push} label="Browser notifications" onChange={push} />
          </Row>
          <Row title="Quiet hours" hint="Nothing pops up in this window; alerts still collect in the list.">
            <span className="flex flex-wrap items-center gap-2">
              <input type="time" aria-label="Quiet from" value={s.quiet.start}
                onChange={(e) => set({ quiet: { ...s.quiet, start: e.target.value } })}
                className="h-[46px] w-32 rounded-pill border border-line-strong bg-panel px-4 font-semibold" />
              <span className="font-bold text-ink-soft">until</span>
              <input type="time" aria-label="Quiet until" value={s.quiet.end}
                onChange={(e) => set({ quiet: { ...s.quiet, end: e.target.value } })}
                className="h-[46px] w-32 rounded-pill border border-line-strong bg-panel px-4 font-semibold" />
              <Switch on={s.quiet.on} label="Quiet hours" onChange={(v) => set({ quiet: { ...s.quiet, on: v } })} />
            </span>
          </Row>
        </div>
      </div></Card>

      <Card><div id="set-display">
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Look</h2>
        <div className="mt-4 grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))' }}>
          <div>
            <h3 className="font-bold">Theme</h3>
            <div className="mt-2 flex gap-1 rounded-pill bg-panel-quieter p-1" style={{ width: 'fit-content' }}>
              {([['light', 'Light'], ['dark', 'Dark'], ['system', 'Auto']] as [Theme, string][]).map(([v, l]) => (
                <button key={v} type="button" aria-pressed={theme === v} onClick={() => setTheme(v)}
                  className={`h-[38px] rounded-pill px-4 font-bold ${theme === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <div>
            <h3 className="font-bold">Odds</h3>
            <div className="mt-2 flex flex-wrap gap-1 rounded-pill bg-panel-quieter p-1" style={{ width: 'fit-content' }}>
              {([['decimal', `Decimal, ${fmtOdds(2.05)}`], ['fractional', 'Fractional'], ['american', 'American']] as [S['oddsFormat'], string][]).map(([v, l]) => (
                <button key={v} type="button" aria-pressed={s.oddsFormat === v} onClick={() => set({ oddsFormat: v })}
                  className={`h-[38px] rounded-pill px-4 font-bold ${s.oddsFormat === v ? 'bg-deep text-white' : 'text-ink-soft'}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-1 font-bold">Time zone
            <select className={field} value={s.timeZone} onChange={(e) => set({ timeZone: e.target.value })}>
              {ZONES.map((z) => (
                <option key={z} value={z}>
                  {z || `This device, ${Intl.DateTimeFormat().resolvedOptions().timeZone.split('/').pop()}`}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-col gap-1 font-bold">Currency
            <span className="font-medium text-ink-soft">Nigerian naira ₦</span>
          </div>
        </div>
        <label className="mt-5 flex items-center gap-2.5 font-semibold">
          <input type="checkbox" checked={s.reduceMotion} onChange={(e) => set({ reduceMotion: e.target.checked })}
            className="h-5 w-5 accent-[var(--color-green)]" />
          Less movement, which also follows your device setting
        </label>
      </div></Card>

      <Card><div id="set-sharing">
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Sharing</h2>
        <label className="mt-4 flex max-w-xl flex-col gap-1 font-bold">Sign-off for posts on X
          <input className={field} value={footer} maxLength={80} onChange={(e) => setFooter(e.target.value)}
            onBlur={() => { localStorage.setItem('booker.x.footer', footer); set({ xFooter: footer }) }} />
        </label>
        <p className="pt-3 text-[15px] font-medium text-ink-soft">
          Post on X opens X with the post written for you. booker never posts on its own, so no X account
          is connected.
        </p>
      </div></Card>

      <Card><div id="set-safe">
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Play safe</h2>
        <p className="mt-2 font-medium text-ink-soft">
          Your limits, the reminder and breaks live on their own page, because they are the ones that matter.
        </p>
        <Link to="/safe" className={`${btn('primary', 'md')} mt-4`}>Open Play safe</Link>
      </div></Card>

      <Card><div id="set-data">
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Your data</h2>
        <p className="mt-2 font-medium text-ink-soft">
          booker's public record stays, even if you leave.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={btn('secondary', 'md')}
            onClick={() => download('/api/account/export.csv', 'booker-my-data.csv').catch((e) => toast(errorText(e), 'err'))}>
            Download my data
          </button>
          <button type="button" onClick={() => { setWipe(true); setTyped('') }} className={btn('ghost', 'md', 'text-delete underline')}>
            {accounts ? 'Delete my account' : 'Delete my data'}
          </button>
        </div>
      </div></Card>

      {wipe && (
        <div data-bk role="dialog" aria-modal="true" aria-label="Delete your account"
          className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[14vh]"
          onKeyDown={(e) => { if (e.key === 'Escape') setWipe(false) }}>
          <button type="button" aria-label="Keep it" onClick={() => setWipe(false)} className="absolute inset-0"
            style={{ backgroundColor: 'var(--color-scrim)' }} />
          <div className="relative w-full max-w-[520px] rounded-feature bg-panel p-7 shadow-lift bk-pop">
            <h2 className="text-[28px] font-black tracking-[-0.03em]">
              {accounts ? 'Delete your account?' : 'Delete your data?'}
            </h2>
            <p className="mt-2 font-medium text-ink-soft">
              Your slips, bets, limits and settings go for good. This can't be undone. Play safe stays in
              force: a running break, your limits and this week's totals are kept
              {accounts ? ', and come back if this email signs up again' : ''}.
            </p>
            <label className="mt-4 flex flex-col gap-1 font-bold">Type DELETE to confirm
              <input className={field} value={typed} onChange={(e) => setTyped(e.target.value.toUpperCase())}
                placeholder="DELETE" autoComplete="off" />
            </label>
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" onClick={() => setWipe(false)} className={btn('primary', 'lg')}>Keep it</button>
              <button type="button" disabled={typed !== 'DELETE'} onClick={wipeData} className={btn('danger', 'lg')}>
                Delete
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
