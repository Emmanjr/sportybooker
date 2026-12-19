// Posting a ticket to X. No API keys: we open X's own compose page with the text filled in, and the user
// reviews it and presses Post there. The ticket image goes on the clipboard so it can be pasted in.
import type { Ticket } from './types'

export const X_LIMIT = 280
export const DEFAULT_FOOTER = '18+ · Gamble responsibly · Odds can change'
/** The old default; a remembered copy of it is treated as unset. */
export const OLD_FOOTER = '#SportyBet #BettingTips · 18+'
const URL_RE = /https?:\/\/\S+/g
const URL_WEIGHT = 23 // X counts every link as 23 characters, whatever its length

/** X's weighted length: links count 23, most Latin text 1 per character, emoji and CJK 2. */
export function xLength(text: string): number {
  let n = 0
  const rest = text.replace(URL_RE, () => { n += URL_WEIGHT; return '' })
  for (const ch of rest) {
    const c = ch.codePointAt(0)!
    const light = c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037)
    n += light ? 1 : 2
  }
  return n
}

/** The post for one ticket, trimmed to fit: legs that don't fit become "+N more". */
export function ticketPost(t: Ticket, footer = DEFAULT_FOOTER): string {
  const b = t.booking?.shareCode ? t.booking : null
  const head = `🎟️ ${t.totalOdds.toFixed(2)} odds · ${t.legs} pick${t.legs === 1 ? '' : 's'}`
  const legs = t.selections.map((p) => `⚽ ${p.fixture.replace(/ vs\.? /i, ' v ')}: ${p.pick} @ ${p.odds.toFixed(2)}`)
  const tail = [b ? `Booking code: ${b.shareCode}` : '', b?.shareUrl ?? '', footer.trim()].filter(Boolean)
  const compose = (shown: string[], hidden: number) =>
    [head, '', ...shown, ...(hidden ? [`+${hidden} more`] : []), '', ...tail].join('\n')
  for (let k = legs.length; k >= 1; k--) {
    const text = compose(legs.slice(0, k), legs.length - k)
    if (xLength(text) <= X_LIMIT) return text
  }
  return compose([], legs.length)
}

export const xIntentUrl = (text: string) => `https://x.com/intent/post?text=${encodeURIComponent(text)}`

export const canCopyImage = () =>
  typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write &&
  (typeof ClipboardItem.supports !== 'function' || ClipboardItem.supports('image/png'))

/** Put a PNG on the clipboard. Takes a promise so the browser still counts it as part of the click. */
export async function copyImage(png: Promise<Blob>): Promise<void> {
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}
