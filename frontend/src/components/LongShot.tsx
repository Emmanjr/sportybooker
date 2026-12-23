// A plain warning on a long-odds ticket. booker needs a much bigger edge the longer the odds, and a
// ticket stacks several of them, so past about 20x the honest headline is how rarely it lands, never the
// payout.
export const LONG_SHOT_ODDS = 20

export function LongShot({ odds, win, legs }: {
  odds: number | null | undefined; win: number | null | undefined; legs: number
}) {
  if (!odds || odds < LONG_SHOT_ODDS) return null
  const p = win && win > 0 ? win : 1 / odds
  const n = Math.max(2, Math.round(1 / p))
  return (
    <p data-bk role="note" className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">
      <strong className="font-extrabold">
        Long shot: about 1 in {n.toLocaleString()} tickets like this wins.
      </strong>{' '}
      {legs} matches at {odds >= 100 ? Math.round(odds).toLocaleString() : odds.toFixed(1)}×. Most tickets
      like this lose. Stake only what you'd spend for fun.
    </p>
  )
}
