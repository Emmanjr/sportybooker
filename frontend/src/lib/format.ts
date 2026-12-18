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

// Display preferences from Settings (odds format, time zone). Set once the account loads.
let oddsFormat: 'decimal' | 'fractional' | 'american' = 'decimal'
let timeZone: string | undefined
export function setDisplayPrefs(fmt: typeof oddsFormat, tz: string) {
  oddsFormat = fmt
  timeZone = tz || undefined
}
export const displayTimeZone = () => timeZone

function gcd(a: number, b: number): number { return b ? gcd(b, a % b) : a }

/** Odds in the format chosen in Settings: 2.05, 21/20 or +105. */
export function fmtOdds(o: number | null | undefined): string {
  if (o == null || !isFinite(o)) return '–'
  if (oddsFormat === 'fractional') {
    const num = Math.round((o - 1) * 100), den = 100, g = gcd(num, den) || 1
    return `${num / g}/${den / g}`
  }
  if (oddsFormat === 'american') {
    return o >= 2 ? `+${Math.round((o - 1) * 100)}` : `${Math.round(-100 / (o - 1))}`
  }
  return o.toFixed(2)
}

/** Total odds for a slip: "2.12×" in decimal, plain in fractional or American. */
export function fmtTotal(o: number | null | undefined): string {
  const t = fmtOdds(o)
  return /^\d+(\.\d+)?$/.test(t) ? `${t}×` : t
}
