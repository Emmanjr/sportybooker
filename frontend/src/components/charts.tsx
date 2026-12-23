// Hand-drawn SVG charts (no chart library): cumulative profit, and model calibration.
import { useState } from 'react'
import { pct } from '../lib/format'

export interface Point { t: number | null; units: number }

export function ProfitChart({ points, width }: { points: Point[]; width: number }) {
  const [hover, setHover] = useState<{ i: number; left: number; top: number } | null>(null)
  if (points.length < 2) return <div className="font-medium text-ink-soft" style={{ padding: 16 }}>The profit chart appears once two or more picks have settled.</div>
  const W = Math.max(300, Math.round(width || 760)), H = 240, L = 52, R = 16, T = 14, B = 30
  const ys = points.map((p) => p.units), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), pad = (hi - lo || 1) * 0.1
  const y0 = lo - pad, y1 = hi + pad, n = points.length
  const x = (i: number) => L + (i / (n - 1)) * (W - L - R)
  const y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B)
  const ticks = [0, 1, 2, 3, 4].map((k) => y0 + (k * (y1 - y0)) / 4)
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.units).toFixed(1)}`).join('')
  const last = points[n - 1], col = last.units >= 0 ? 'var(--pos)' : 'var(--neg)'
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Cumulative profit per pick, in units">
        {ticks.map((t, k) => (
          <g key={k}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end">{(t >= 0 ? '+' : '') + t.toFixed(1)}</text>
          </g>
        ))}
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="var(--muted)" strokeWidth={1.5} />
        <path d={path} fill="none" stroke={col} strokeWidth={2} strokeLinejoin="round" />
        <circle cx={x(n - 1)} cy={y(last.units)} r={4} fill={col} stroke="var(--panel)" strokeWidth={2} />
        <text x={L} y={H - 8}>first pick</text>
        <text x={W - R} y={H - 8} textAnchor="end">latest ({n} picks)</text>
        {hover && <line x1={x(hover.i)} x2={x(hover.i)} y1={T} y2={H - B} stroke="var(--muted)" strokeDasharray="3 3" />}
        <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="transparent"
          onMouseLeave={() => setHover(null)}
          onMouseMove={(ev) => {
            const svg = ev.currentTarget.ownerSVGElement as SVGSVGElement, b = svg.getBoundingClientRect()
            const sx = ((ev.clientX - b.left) * W) / b.width
            const i = Math.max(0, Math.min(n - 1, Math.round(((sx - L) / (W - L - R)) * (n - 1))))
            setHover({ i, left: 16 + (x(i) * b.width) / W, top: 16 + (ev.clientY - b.top) })
          }} />
      </svg>
      {hover && (
        <div className="font-medium text-ink-soft" style={{ display: 'block', left: hover.left, top: hover.top }}>
          Pick {hover.i + 1}{points[hover.i].t ? ' · ' + new Date(points[hover.i].t as number).toLocaleDateString() : ''}<br />
          <b>{(points[hover.i].units >= 0 ? '+' : '') + points[hover.i].units.toFixed(2)} units</b>
        </div>
      )}
    </>
  )
}

export interface CalibRow { band: string; n: number; predicted: number; actual: number }

export function CalibChart({ rows, after }: { rows: CalibRow[]; after: CalibRow[] }) {
  const W = 380, H = 260, P = 36, L = 60
  const x = (v: number) => L + v * (W - L - P), y = (v: number) => H - P - v * (H - 2 * P)
  const dots = (rs: CalibRow[], fill: string, key: string) => rs.filter((r) => r.n).map((r) => (
    <circle key={key + r.band} cx={x(r.predicted)} cy={y(r.actual)} r={Math.max(3, Math.min(10, Math.sqrt(r.n) / 2))} fill={fill} opacity={0.85}>
      <title>{`${r.band}: said ${pct(r.predicted)}, happened ${pct(r.actual)} (${r.n})`}</title>
    </circle>
  ))
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxWidth: W }} role="img" aria-label="Calibration chart">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}>
          <line x1={x(0)} x2={x(1)} y1={y(t)} y2={y(t)} stroke="var(--line)" />
          <text x={L - 6} y={y(t) + 4} textAnchor="end">{t * 100}%</text>
          <text x={x(t)} y={H - P + 16} textAnchor="middle">{t * 100}%</text>
        </g>
      ))}
      <line x1={x(0)} y1={y(0)} x2={x(1)} y2={y(1)} stroke="var(--muted)" strokeDasharray="4 4" />
      {dots(rows, 'var(--neg)', 'raw')}{dots(after, 'var(--accent)', 'cal')}
      <text x={(L + W - P) / 2} y={H - 4} textAnchor="middle">model said</text>
      <text x={12} y={H / 2} textAnchor="middle" transform={`rotate(-90 12 ${H / 2})`}>actually happened</text>
    </svg>
  )
}
