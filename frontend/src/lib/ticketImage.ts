// Ticket images are drawn on a canvas rather than screenshotting the DOM: a share image wants its own layout,
// and it works the same in light and dark mode.
import { pct, sgn, when } from './format'
import { qrMatrix } from './qr'
import type { Ticket } from './types'

function fitText(g: CanvasRenderingContext2D, text: unknown, maxW: number): string {
  let t = String(text ?? '')
  if (g.measureText(t).width <= maxW) return t
  while (t.length > 1 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1)
  return t + '…'
}

export async function ticketCanvas(t: Ticket): Promise<HTMLCanvasElement> {
  const W = 640, pad = 28, legH = 78, S = 2
  const b = t.booking && t.booking.shareCode ? t.booking : null
  const H = 96 + t.selections.length * legH + 58 + (b ? 210 : 70) + 44
  const c = document.createElement('canvas')
  c.width = W * S
  c.height = H * S
  const g = c.getContext('2d') as CanvasRenderingContext2D
  g.scale(S, S)
  const F = (w: number, px: number, mono = false) =>
    `${w} ${px}px ${mono ? 'ui-monospace, Menlo, monospace' : 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif'}`
  const green = t.offTarget ? '#9a5b00' : '#0f7b4f', ink = '#16191d', muted = '#5d6670', line = '#d5d9de'
  g.fillStyle = '#fff'
  g.fillRect(0, 0, W, H)
  // header
  g.fillStyle = green
  g.fillRect(0, 0, W, 96)
  g.fillStyle = '#fff'
  g.textBaseline = 'alphabetic'
  g.font = F(700, 28)
  g.fillText(t.label ?? `Ticket ${t.number}`, pad, 44)
  g.font = F(500, 14)
  g.fillText(`${t.legs} picks · ${new Date().toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}`, pad, 70)
  g.textAlign = 'right'
  g.font = F(800, 38)
  g.fillText(t.totalOdds.toFixed(2), W - pad, 52)
  g.font = F(600, 11)
  g.fillText('TOTAL ODDS', W - pad, 74)
  g.textAlign = 'left'
  // legs
  let y = 96
  t.selections.forEach((p, i) => {
    g.font = F(700, 20)
    g.textAlign = 'right'
    g.fillStyle = ink
    g.fillText(p.odds.toFixed(2), W - pad, y + 44)
    g.textAlign = 'left'
    const tw = W - 2 * pad - 80
    g.fillStyle = ink
    g.font = F(700, 17)
    g.fillText(fitText(g, p.fixture, tw), pad, y + 28)
    g.font = F(500, 15)
    g.fillText(fitText(g, `${p.pick}  ·  ${p.market}`, tw), pad, y + 50)
    g.fillStyle = muted
    g.font = F(400, 12)
    g.fillText(fitText(g, `${p.league} · ${when(p.startTime)}`, tw), pad, y + 68)
    y += legH
    if (i < t.selections.length - 1) {
      g.strokeStyle = line
      g.setLineDash([4, 4])
      g.beginPath()
      g.moveTo(pad, y)
      g.lineTo(W - pad, y)
      g.stroke()
      g.setLineDash([])
    }
  })
  // summary
  g.fillStyle = '#f2f4f6'
  g.fillRect(0, y, W, 58)
  g.fillStyle = muted
  g.font = F(500, 13)
  g.fillText(`Win chance ${pct(t.modelWinProb)} (bookmaker ${pct(t.bookWinProb)})${t.avgEdge != null ? `  ·  avg edge ${sgn(t.avgEdge)}` : ''}`, pad, y + 34)
  y += 58
  // perforation
  g.strokeStyle = '#aab1b9'
  g.lineWidth = 2
  g.setLineDash([8, 6])
  g.beginPath()
  g.moveTo(10, y + 1)
  g.lineTo(W - 10, y + 1)
  g.stroke()
  g.setLineDash([])
  g.lineWidth = 1
  if (b) {
    const qs = 170, qx = W - pad - qs, qy = y + 20
    try {
      const m = await qrMatrix(b.shareUrl || b.shareCode), cell = qs / m.size
      g.fillStyle = '#000'
      m.rows.forEach((row, ry) => [...row].forEach((v, rx) => {
        if (v === '1') g.fillRect(qx + rx * cell, qy + ry * cell, Math.ceil(cell), Math.ceil(cell))
      }))
    } catch { /* the code is still readable without the QR */ }
    g.fillStyle = muted
    g.font = F(600, 12)
    g.fillText('BOOKING CODE', pad, y + 46)
    g.fillStyle = ink
    g.font = F(700, 44, true)
    g.fillText(fitText(g, b.shareCode, qx - pad - 16), pad, y + 98)
    g.fillStyle = muted
    g.font = F(400, 12)
    g.fillText('Scan the QR code or enter the code on SportyBet', pad, y + 130)
    g.fillText(fitText(g, (b.shareUrl || '').replace(/^https?:\/\//, ''), qx - pad - 16), pad, y + 150)
  } else {
    g.fillStyle = muted
    g.font = F(500, 15)
    g.fillText('Not booked yet: no booking code.', pad, y + 42)
  }
  g.fillStyle = '#8a939c'
  g.font = F(400, 11)
  g.fillText('A booking code reserves a betslip; it is not a placed bet. 18+ · Gamble responsibly.', pad, H - 18)
  return c
}

export async function allTicketsCanvas(ts: Ticket[]): Promise<HTMLCanvasElement> {
  const parts: HTMLCanvasElement[] = []
  for (const t of ts) parts.push(await ticketCanvas(t))
  const gap = 32, W = parts[0].width + 2 * gap, H = parts.reduce((a, c) => a + c.height + gap, gap)
  const k = Math.min(1, Math.sqrt(16e6 / (W * H))) // stay under mobile canvas size limits
  const c = document.createElement('canvas')
  c.width = Math.floor(W * k)
  c.height = Math.floor(H * k)
  const g = c.getContext('2d') as CanvasRenderingContext2D
  g.scale(k, k)
  g.fillStyle = '#e9ecef'
  g.fillRect(0, 0, W, H)
  let y = gap
  for (const p of parts) {
    g.drawImage(p, gap, y)
    y += p.height + gap
  }
  return c
}

export const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((r) => c.toBlob((b) => r(b as Blob), 'image/png'))

export async function saveImage(canvas: HTMLCanvasElement, name: string): Promise<void> {
  const url = URL.createObjectURL(await toBlob(canvas))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export const ticketFile = (t: Ticket) => `${t.label ? t.label.toLowerCase() : `ticket-${t.number}`}-${t.booking?.shareCode || 'unbooked'}.png`
