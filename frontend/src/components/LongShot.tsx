// A plain warning on long-odds slips. The published picks need more edge the longer the odds; a slip stacks
// many of them, so past ~20x the honest headline is how rarely it lands, not the payout.
import { Icon, ICONS } from './bk'

export const LONG_SHOT_ODDS = 20

export function LongShot({ odds, win, legs }: { odds: number | null | undefined; win: number | null | undefined; legs: number }) {
  if (!odds || odds < LONG_SHOT_ODDS) return null
  const p = win && win > 0 ? win : 1 / odds
  const n = Math.max(2, Math.round(1 / p))
  return (
    <div className="note-box wrn" role="note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', margin: 0 }}>
      <Icon d={ICONS.shield} size={15} style={{ flex: 'none', marginTop: 2 }} />
      <span><b>Long shot: about 1 in {n.toLocaleString()} slips like this wins.</b> {legs} legs at {odds >= 100 ? Math.round(odds).toLocaleString() : odds.toFixed(1)}× odds.
        booker only publishes long odds when the edge is much bigger; most slips like this lose. Stake only what you’d spend for fun.</span>
    </div>
  )
}
