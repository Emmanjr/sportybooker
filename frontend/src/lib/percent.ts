// A stored fraction (0.05) and the percentage people type (5), converted without drifting: the rounding
// is wide enough that typing 5, leaving the field and coming back still reads 5.
export const toPct = (s: string) => (s.trim() === '' || isNaN(+s) ? '' : String(+(+s * 100).toFixed(4)))
export const fromPct = (t: string) => (t.trim() === '' || isNaN(+t) ? '' : String(+(+t / 100).toFixed(6)))
