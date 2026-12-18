// Alert centre (docs/design-features/Alerts): value found, prices moving in your slips, followed teams, results.
import { Link } from 'react-router-dom'
import { EmptyState, ICONS, Icon, PageHead, ago } from '../components/bk'
import { useAccount } from '../lib/account'

const KIND: Record<string, { label: string; cls: string; icon: string }> = {
  value: { label: 'Value found', cls: 'b-pos', icon: ICONS.predictions },
  odds: { label: 'Odds moved', cls: 'b-wrn', icon: ICONS.trendDown },
  team: { label: 'Followed team', cls: 'b-inf', icon: ICONS.star },
  result: { label: 'Result', cls: 'b-neu', icon: ICONS.check2 },
}

export default function Alerts() {
  const { alerts, unread, markRead, settings } = useAccount()
  return (
    <>
      <PageHead eyebrow={`${unread} unread`} title="Alerts">
        <button className="btn" type="button" disabled={!unread} onClick={() => markRead()}>Mark all read</button>
        <Link className="btn" to="/settings">Alert settings</Link>
      </PageHead>
      <div className="rec-cols">
        <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
          {!alerts.length ? (
            <EmptyState title="No alerts yet" icon={ICONS.bell}>
              <p>booker writes an alert when a scan finds new value in your leagues, when a price moves on a slip you saved, when a team you follow gets a value pick, and when your slips settle.</p>
            </EmptyState>
          ) : (
            <ul className="alert-list">
              {alerts.map((a) => {
                const k = KIND[a.kind] ?? KIND.result
                return (
                  <li key={a.id} className={a.read ? '' : 'unread'}>
                    <span className={`alert-ic ${k.cls}`}><Icon d={k.icon} size={16} /></span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                        <b>{a.title}</b><span className={`badge ${k.cls}`}>{k.label}</span><span className="t3" style={{ fontSize: 12 }}>{ago(a.at_ms)}</span>
                      </div>
                      <p className="t2" style={{ margin: '4px 0 0', fontSize: 13.5 }}>{a.body}</p>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flex: 'none' }}>
                      {a.link && <Link className="btn sm" to={a.link.replace(/^#/, '')} onClick={() => !a.read && markRead([a.id])}>Open</Link>}
                      {!a.read && <button className="btn ghost sm" type="button" onClick={() => markRead([a.id])}>Mark read</button>}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
        <aside style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h3 style={{ margin: 0 }}>Browser notifications</h3>
            <p className="t2" style={{ fontSize: 13, margin: 0 }}>{settings?.push ? 'On: new alerts also pop up as notifications while booker is open in a tab.' : 'Off. Turn them on in Settings to get a notification for each new alert while booker is open.'}</p>
            <Link className="btn sm" to="/settings/notifications">{settings?.push ? 'Change' : 'Turn on'}</Link>
          </section>
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <h3 style={{ margin: 0 }}>How alerts stay useful</h3>
            <ul className="t2" style={{ fontSize: 13, margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <li>At most one “value found” per scan, bundled by league.</li>
              <li>Odds alerts only for picks in your saved slips.</li>
              <li>Quiet hours {settings?.quiet.on ? `${settings.quiet.start}–${settings.quiet.end}` : 'off'}: no notifications pop up, alerts still collect here.</li>
            </ul>
          </section>
        </aside>
      </div>
    </>
  )
}
