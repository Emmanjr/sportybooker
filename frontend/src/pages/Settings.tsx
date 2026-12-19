// Settings (docs/design-features/Settings). booker runs on this computer for one person, so there's no account
// or sign-in: everything here is stored locally and saves as you change it.
import { OLD_FOOTER } from '../lib/social'
import { useEffect, useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { PageHead, Seg } from '../components/bk'
import { useAccount, type Settings as S } from '../lib/account'
import { api, download, errorText } from '../lib/api'
import { useAuth } from '../lib/auth'
import { fmtOdds } from '../lib/format'
import { useTheme, type Theme } from '../lib/theme'
import { useToast } from '../lib/toast'

const SECTIONS: [string, string][] = [['defaults', 'Betting defaults'], ['display', 'Display'], ['notifications', 'Notifications'], ['sharing', 'Sharing'], ['safe', 'Play safe'], ['data', 'Your data']]
const ZONES = ['', 'Africa/Lagos', 'Africa/Accra', 'Africa/Nairobi', 'Africa/Dar_es_Salaam', 'Africa/Kampala', 'Africa/Lusaka', 'Europe/London', 'UTC']

function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch${on ? ' on' : ''}`} disabled={disabled} onClick={() => onChange(!on)}><i /></button>
}

// League names gained their country ("Premier League" -> "England Premier League"); a league saved under the
// old name still counts as chosen.
const sameLeague = (saved: string, label: string) => saved === label || label.toLowerCase().endsWith(' ' + saved.toLowerCase())

export function LeaguePicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [all, setAll] = useState<string[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => { api<{ leagues?: string[] }>('/api/predictions').then((d) => setAll(d.leagues ?? [])).catch(() => setFailed(true)) }, [])
  if (all == null) return <span className="t3" style={{ fontSize: 13 }}>{failed ? 'Couldn’t load the league list. Try again in a moment.' : 'Loading leagues…'}</span>
  const orphans = value.filter((v) => !all.some((l) => sameLeague(v, l)))
  const list = [...new Set([...all, ...orphans])].sort()
  if (!list.length) return <span className="t3" style={{ fontSize: 13 }}>No leagues in the latest scan yet. They appear once a scan finds fixtures.</span>
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {list.map((l) => {
        const on = value.some((v) => sameLeague(v, l))
        return <button key={l} type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on}
          onClick={() => onChange(on ? value.filter((v) => !sameLeague(v, l)) : [...value, l])}>{l}</button>
      })}
    </div>
  )
}

export default function Settings({ section }: { section?: string }) {
  const { settings: s, update } = useAccount()
  const [theme, , setTheme] = useTheme()
  const toast = useToast()
  const [footer, setFooter] = useState('')
  const [bank, setBank] = useState('')
  const [wipe, setWipe] = useState(false)
  const { accounts, user, signOut } = useAuth()
  useEffect(() => { if (s) { setFooter(((f) => (f == null || f === OLD_FOOTER ? s.xFooter : f))(localStorage.getItem('booker.x.footer'))); setBank(s.bankroll?.toString() ?? '') } }, [s])
  useEffect(() => { if (section) document.getElementById(`set-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [section])
  if (!s) return <PageHead title="Settings" />
  const set = async (patch: Partial<S>) => { try { await update(patch) } catch (e) { toast(errorText(e), 'err') } }

  async function push(on: boolean) {
    if (!on) { set({ push: false }); return }
    if (!('Notification' in window)) { toast('This browser can’t show notifications', 'err'); return }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
    if (perm === 'granted') set({ push: true })
    else toast('Notifications are blocked for this site in your browser settings', 'err')
  }
  async function wipeData() {
    try {
      await api('/api/account', undefined, 'DELETE'); localStorage.removeItem('booker.basket')
      if (accounts) await signOut().catch(() => {})
      location.hash = '#/predictions'; location.reload()
    } catch (e) { toast(errorText(e), 'err') }
  }

  return (
    <>
      <PageHead eyebrow={accounts ? (user?.email ?? 'Your account') : 'This computer'} title="Settings"><span className="t3" style={{ fontSize: 12 }}>Changes save automatically</span></PageHead>
      <div className="set-cols">
        <nav className="set-nav" aria-label="Settings sections">
          {SECTIONS.map(([id, l]) => <NavLink key={id} to={`/settings/${id}`} className={section === id ? 'on' : ''}>{l}</NavLink>)}
        </nav>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <section className="card set-card" id="set-defaults">
            <h2>Betting defaults</h2>
            <div className="set-grid">
              <label className="fld"><span className="lab">Bankroll</span>
                <span className="inp-pre"><span>₦</span><input className="inp tnum" type="number" min={0} step="any" value={bank} placeholder="Money you can afford to lose"
                  onChange={(e) => setBank(e.target.value)} onBlur={() => set({ bankroll: bank.trim() ? +bank : null })} /></span>
                <span className="t3" style={{ fontWeight: 400 }}>Suggested stakes are a small share of it.</span></label>
              <div className="fld"><span className="lab">Risk profile</span>
                <Seg<S['risk']> label="Risk" value={s.risk} onChange={(v) => set({ risk: v })} options={[['conservative', 'Conservative'], ['balanced', 'Balanced'], ['aggressive', 'Aggressive']]} /></div>
              <div className="fld"><span className="lab">New slips start as</span>
                <Seg<S['slipMode']> label="Slip type" value={s.slipMode} onChange={(v) => set({ slipMode: v })} options={[['acca', 'Accumulator'], ['singles', 'Singles']]} /></div>
              <div className="fld"><span className="lab">Compare prices from</span>
                <span style={{ fontSize: 13.5 }}>SportyBet, plus UK bookmakers where available</span>
                <span className="t3" style={{ fontWeight: 400 }}>Comparisons are limited each day, so some matches show SportyBet only.</span></div>
            </div>
            <label className="check-row"><input type="checkbox" checked={s.warnPriceMoved} onChange={(e) => set({ warnPriceMoved: e.target.checked })} />Warn me before booking if any price moved since I added it</label>
            <div className="fld"><span className="lab">Your leagues <span className="t3" style={{ fontWeight: 400 }}>(alerts only for these; none = all)</span></span>
              <LeaguePicker value={s.leagues} onChange={(v) => set({ leagues: v })} /></div>
          </section>

          <section className="card set-card" id="set-display">
            <h2>Display</h2>
            <div className="set-grid">
              <div className="fld"><span className="lab">Theme</span>
                <Seg<Theme> label="Theme" value={theme} onChange={setTheme} options={[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']]} /></div>
              <div className="fld"><span className="lab">Odds format</span>
                <Seg<S['oddsFormat']> label="Odds format" value={s.oddsFormat} onChange={(v) => set({ oddsFormat: v })}
                  options={[['decimal', 'Decimal'], ['fractional', 'Fractional'], ['american', 'American']]} /></div>
              <label className="fld"><span className="lab">Time zone</span>
                <select className="inp" value={s.timeZone} onChange={(e) => set({ timeZone: e.target.value })}>
                  {ZONES.map((z) => <option key={z} value={z}>{z || `This device (${Intl.DateTimeFormat().resolvedOptions().timeZone})`}</option>)}
                </select></label>
              <div className="fld"><span className="lab">Currency</span><span className="inp" style={{ display: 'flex', alignItems: 'center' }}>Nigerian naira ₦</span></div>
            </div>
            <label className="check-row"><input type="checkbox" checked={s.reduceMotion} onChange={(e) => set({ reduceMotion: e.target.checked })} />Reduce motion <span className="t3">(also follows your device setting)</span></label>
            <span className="t3" style={{ fontSize: 12 }}>Example: odds of 2.05 show as {fmtOdds(2.05)}.</span>
          </section>

          <section className="card set-card" id="set-notifications">
            <div className="sec-h"><h2>Notifications</h2><Link className="btn sm" to="/alerts">Open alert centre</Link></div>
            <div className="notif-row head"><span>Event</span><span>Alert centre</span></div>
            {([['value', 'Value found', 'New picks in your leagues'], ['odds', 'Odds moved', 'A pick in your saved slips lost or gained edge'], ['results', 'Results settled', 'Slips and accumulators finished']] as const).map(([k, t, d]) => (
              <div key={k} className="notif-row"><span><b>{t}</b><span className="t3">{d}</span></span>
                <Toggle on={s.notify[k]} label={t} onChange={(v) => set({ notify: { ...s.notify, [k]: v } })} /></div>
            ))}
            <div className="notif-row"><span><b>Followed teams</b><span className="t3">A team on your watchlist gets a value pick (always on while you follow a team)</span></span><Toggle on label="Followed teams" disabled onChange={() => {}} /></div>
            <div className="notif-row" style={{ borderTop: '1px solid var(--bd)', paddingTop: 12 }}>
              <span><b>Browser notifications</b><span className="t3">Pop up each new alert while booker is open in a tab. Your browser will ask first.</span></span>
              <Toggle on={s.push} label="Browser notifications" onChange={push} /></div>
            <div className="notif-row"><span><b>Quiet hours</b><span className="t3">No pop-ups in this window; alerts still collect in the alert centre.</span></span>
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <input className="inp" type="time" style={{ width: 110 }} value={s.quiet.start} onChange={(e) => set({ quiet: { ...s.quiet, start: e.target.value } })} aria-label="Quiet from" />
                <span className="t3">–</span>
                <input className="inp" type="time" style={{ width: 110 }} value={s.quiet.end} onChange={(e) => set({ quiet: { ...s.quiet, end: e.target.value } })} aria-label="Quiet until" />
                <Toggle on={s.quiet.on} label="Quiet hours" onChange={(v) => set({ quiet: { ...s.quiet, on: v } })} />
              </span></div>
          </section>

          <section className="card set-card" id="set-sharing">
            <h2>Sharing</h2>
            <label className="fld"><span className="lab">Sign-off added to posts on X</span>
              <input className="inp" value={footer} maxLength={80} onChange={(e) => setFooter(e.target.value)}
                onBlur={() => { localStorage.setItem('booker.x.footer', footer); set({ xFooter: footer }) }} /></label>
            <p className="t3" style={{ fontSize: 12, margin: 0 }}>Post on X opens X with the post written for you; booker never posts on its own, so no X account is connected.</p>
          </section>

          <section className="card set-card" id="set-safe">
            <h2>Play safe</h2>
            <p className="t2" style={{ margin: 0, fontSize: 13.5 }}>Daily stake, weekly loss and per-slip limits, the reality-check reminder and breaks.</p>
            <Link className="btn sm" to="/safe">Open Play safe</Link>
          </section>

          <section className="card set-card" id="set-data">
            <h2>Your data</h2>
            <p className="t2" style={{ margin: 0, fontSize: 13.5 }}>{accounts
              ? 'Download your slips, bets and settings, or delete your account and everything in it. The public record (booker’s predictions and results) stays.'
              : 'Download your slips, bets and settings, or delete your personal data from this computer. The public record (booker’s predictions and results) stays.'}</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn sm" type="button" onClick={() => download('/api/account/export.csv', 'booker-my-data.csv').catch((e) => toast(errorText(e), 'err'))}>Download CSV</button>
              {!wipe ? <button className="btn sm danger" type="button" onClick={() => setWipe(true)}>{accounts ? 'Delete my account' : 'Delete my data'}</button> : (
                <span className="note-box neg" style={{ margin: 0 }}>{accounts ? 'This deletes your account, slips, settings, bets, alerts and watchlist.' : 'This deletes your slips, settings, bets, alerts and watchlist.'} It can’t be undone. Play safe stays in force: a running break, your limits and this week’s totals are kept{accounts ? ', and come back if this email signs up again' : ''}.
                  <span style={{ display: 'flex', gap: 8, marginTop: 8 }}><button className="btn sm danger" type="button" onClick={wipeData}>Delete permanently</button><button className="btn sm" type="button" onClick={() => setWipe(false)}>Cancel</button></span></span>
              )}
            </div>
          </section>
        </div>
      </div>
    </>
  )
}
