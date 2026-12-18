// QR codes come from the server (/api/qr, Python `qrcode`) as a 0/1 matrix; cached per text.
import { api } from './api'

export interface QrMatrix {
  size: number
  rows: string[]
}

const cache = new Map<string, Promise<QrMatrix>>()

export function qrMatrix(text: string): Promise<QrMatrix> {
  let p = cache.get(text)
  if (!p) {
    p = api<QrMatrix>(`/api/qr?data=${encodeURIComponent(text)}`)
    cache.set(text, p)
    p.catch(() => cache.delete(text))
  }
  return p
}

/** SVG path drawing every dark module of the matrix. */
export function qrPath(m: QrMatrix): string {
  let d = ''
  m.rows.forEach((row, y) => [...row].forEach((v, x) => { if (v === '1') d += `M${x} ${y}h1v1h-1z` }))
  return d
}
