// The stake box beside every "Get SportyBet code" button outside the main booking slip. It starts empty on
// purpose: booker never decides how much you bet by pre-filling a number. A stake is optional — a code
// isn't a bet — but anything you enter is checked against your Play safe limits and counts toward them.
import { naira, useAccount } from '../lib/account'

export function StakeField({ value, onChange, suggestion }: {
  value: string; onChange: (v: string) => void; suggestion?: number
}) {
  const { usage } = useAccount()
  const stake = Number(value) || 0
  const daily = usage?.limits.daily_stake
  const after = (usage?.stakedToday ?? 0) + stake
  const needed = !!(usage?.limits.daily_stake || usage?.limits.max_slip)
  return (
    <div className="stake-field">
      <span className="inp-pre">
        <span>₦</span>
        <input
          className="inp tnum" type="number" min={0} step="any" inputMode="decimal"
          placeholder={needed ? 'Your stake (optional)' : 'Your stake'}
          value={value} onChange={(e) => onChange(e.target.value)} aria-label="Your stake"
        />
      </span>
      {!value && !!suggestion && suggestion > 0 && (
        <button type="button" className="link-btn" style={{ fontSize: 12, textAlign: 'left' }}
          onClick={() => onChange(String(suggestion))}>
          Use booker's suggestion ({naira(suggestion)})
        </button>
      )}
      {daily != null && (
        <span className={`t3${after > daily ? ' neg' : ''}`} style={{ fontSize: 12 }}>
          Today’s limit: {naira(after)} of {naira(daily)} after this
        </span>
      )}
    </div>
  )
}
