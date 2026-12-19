// The stake box beside every "Get SportyBet code" button outside the main booking slip (Check a code,
// Rollover). It starts empty on purpose: booker never suggests how much to bet by pre-filling a number.
// Play safe checks every booking against the stake, so when a daily limit is set we show where it lands.
import { naira, useAccount } from '../lib/account'

export function StakeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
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
          placeholder={needed ? 'Your stake (required)' : 'Your stake'}
          value={value} onChange={(e) => onChange(e.target.value)} aria-label="Your stake"
        />
      </span>
      {daily != null && (
        <span className={`t3${after > daily ? ' neg' : ''}`} style={{ fontSize: 12 }}>
          Today’s limit: {naira(after)} of {naira(daily)} after this
        </span>
      )}
    </div>
  )
}
