import { Link } from 'react-router-dom'
import { when } from '../lib/format'
import type { Booking } from '../lib/types'
import { CopyButton } from './ui'

export function BookingCode({ b, label = 'Booking code' }: { b: Booking; label?: string }) {
  return (
    <div className="panel code">
      <div><div className="sub">{label}</div><div className="big">{b.shareCode}</div></div>
      <CopyButton text={b.shareCode} label="Copy" />
      <div style={{ flex: 1, minWidth: 200 }}>
        <a href={b.shareUrl} target="_blank" rel="noopener">Open on SportyBet →</a>
        {b.deadline && <div className="sub">Valid until {when(b.deadline)}</div>}
        {!!b.unavailable && <div className="sub" style={{ color: 'var(--warn)' }}>{b.unavailable} selection(s) were rejected by SportyBet and left off.</div>}
        {b.historyId != null && <div className="sub">Saved to <Link to="/history">History</Link> as #{b.historyId}</div>}
      </div>
    </div>
  )
}
