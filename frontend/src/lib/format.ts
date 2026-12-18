// Number and date formatting shared by every page (same output as the original UI).

export const pct = (x: number | null | undefined, d = 1): string => (x == null ? '–' : (x * 100).toFixed(d) + '%')

export const sgn = (x: number | null | undefined): string =>
  x == null ? '–' : (x >= 0 ? '+' : '') + (x * 100).toFixed(1) + '%'

export const money = (x: number | null | undefined): string => (x == null ? '–' : Math.round(x).toLocaleString())

export const signed = (x: number, digits = 2): string => (x >= 0 ? '+' : '') + x.toFixed(digits)

export const when = (v: string | number): string =>
  new Date(v).toLocaleString(undefined, { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

/** CSS class for a signed figure: green when >= 0, red when negative. */
export const tone = (x: number | null | undefined): string => (x == null ? '' : x >= 0 ? 'pos' : 'neg')

export const KIND: Record<string, string> = { slip: 'Slip', rollover: 'Rollover', ticket: 'Ticket', tracked: 'Tracked' }
