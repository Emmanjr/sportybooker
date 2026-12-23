// The stake box beside every "Get code" button. It starts empty on purpose: booker never decides how much
// you bet by filling a number in for you. A stake is optional, because a code is not a bet, but anything
// you enter is checked against your Play safe limits and counts towards them.
import { naira, useAccount } from '../lib/account'

export function StakeField({ value, onChange, suggestion }: {
  value: string; onChange: (v: string) => void; suggestion?: number
}) {
  const { usage } = useAccount()
  const stake = Number(value) || 0
  const daily = usage?.limits.daily_stake
  const after = (usage?.stakedToday ?? 0) + stake
  const over = daily != null && after > daily
  const chips = [500, 1000, ...(suggestion && suggestion > 0 ? [Math.round(suggestion)] : [])]
    .filter((n, i, a) => a.indexOf(n) === i)

  return (
    <div data-bk className="flex min-w-[220px] flex-col gap-2">
      <label className="font-bold">
        Stake
        <span className="mt-1.5 flex h-[52px] items-center gap-1.5 rounded-pill border-2 border-line-strong bg-panel px-4">
          <span aria-hidden="true" className="font-bold text-ink-soft">₦</span>
          <input type="number" min={0} step="any" inputMode="decimal" aria-label="Your stake"
            placeholder="Optional" value={value} onChange={(e) => onChange(e.target.value)}
            className="min-w-0 flex-1 bg-transparent font-bold tabular-nums outline-none" />
        </span>
      </label>
      <div className="flex flex-wrap gap-1.5">
        {chips.map((n) => (
          <button key={n} type="button" onClick={() => onChange(String(n))}
            className={`h-9 rounded-pill px-3.5 text-sm font-bold ${
              Number(value) === n ? 'bg-green text-white' : 'bg-panel-quieter text-ink'
            }`}>
            {naira(n)}
          </button>
        ))}
      </div>
      {suggestion && suggestion > 0 ? (
        <span className="text-[15px] font-medium text-ink-soft">{naira(suggestion)} is booker's suggestion.</span>
      ) : null}
      {daily != null && (
        <span className={`text-[15px] font-medium ${over ? 'text-delete' : 'text-ink-soft'}`}>
          {over
            ? `That would take you past today's ${naira(daily)} limit.`
            : `${naira(daily - after)} of today's limit left after this`}
        </span>
      )}
    </div>
  )
}
