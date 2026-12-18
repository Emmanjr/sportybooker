// A small multi-series line chart over time (hand-drawn SVG, like the others): price history, skill vs luck,
// you vs booker. Series can be stepped (prices hold until they change) and dashed; reference lines and point
// markers are optional.
import { useEffect, useRef, useState, type ReactNode } from 'react'

export interface Series { name: string; color: string; points: { x: number; y: number }[]; step?: boolean; dashed?: boolean; width?: number }
export interface RefLine { y: number; label: string; color: string; dashed?: boolean; shadeAbove?: boolean }
export interface Marker { x: number; y: number; label: string; color: string }
export interface VLine { x: number; label: string; color: string }

export function useWidth<T extends HTMLElement>(initial = 760) {
  const ref = useRef<T>(null)
  const [w, setW] = useState(initial)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

export function LineChart({ series, refs = [], markers = [], vlines = [], height = 240, fmtY, fmtX, empty, zero = false }: {
  series: Series[]; refs?: RefLine[]; markers?: Marker[]; vlines?: VLine[]; height?: number
  fmtY: (v: number) => string; fmtX: (v: number) => string; empty?: ReactNode; zero?: boolean
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const pts = series.flatMap((s) => s.points)
  if (pts.length < 2) return <div ref={ref} className="t3" style={{ padding: '24px 0', fontSize: 13 }}>{empty ?? 'Not enough data yet.'}</div>
  const W = Math.max(300, width), H = height, L = 48, R = 14, T = 14, B = 26
  const xs = pts.map((p) => p.x), ys = [...pts.map((p) => p.y), ...refs.map((r) => r.y), ...(zero ? [0] : [])]
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 1)
  const lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo || Math.abs(hi) || 1) * 0.12
  const y0 = lo - pad, y1 = hi + pad
  const X = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R)
  const Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B)
  const ticks = [0, 1, 2, 3, 4].map((k) => y0 + (k * (y1 - y0)) / 4)
  const path = (s: Series) => s.points.map((p, i) => {
    if (!i) return `M${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`
    return s.step ? `H${X(p.x).toFixed(1)}V${Y(p.y).toFixed(1)}` : `L${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`
  }).join('') + (s.step ? `H${X(x1).toFixed(1)}` : '')
  const xt = [x0, x0 + (x1 - x0) / 3, x0 + (2 * (x1 - x0)) / 3, x1]
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={series.map((s) => s.name).join(', ')} className="lchart">
        {refs.filter((r) => r.shadeAbove).map((r) => (
          <rect key={`sh${r.label}`} x={L} y={T} width={W - L - R} height={Math.max(0, Y(r.y) - T)} fill={r.color} opacity={0.07} />
        ))}
        {ticks.map((t, k) => (
          <g key={k}>
            <line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} stroke="var(--line)" />
            <text x={L - 8} y={Y(t) + 4} textAnchor="end">{fmtY(t)}</text>
          </g>
        ))}
        {xt.map((t, k) => <text key={k} x={X(t)} y={H - 6} textAnchor={k === 0 ? 'start' : k === 3 ? 'end' : 'middle'}>{fmtX(t)}</text>)}
        {zero && <line x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} stroke="var(--tx3)" strokeDasharray="3 3" />}
        {refs.map((r) => (
          <g key={r.label}>
            <line x1={L} x2={W - R} y1={Y(r.y)} y2={Y(r.y)} stroke={r.color} strokeWidth={1.5} strokeDasharray={r.dashed ? '5 4' : undefined} />
            <text x={L + 6} y={Y(r.y) - 5} style={{ fill: r.color }}>{r.label}</text>
          </g>
        ))}
        {vlines.map((v) => (
          <g key={v.label}>
            <line x1={X(v.x)} x2={X(v.x)} y1={T} y2={H - B} stroke={v.color} strokeDasharray="3 3" />
            <text x={X(v.x) + 6} y={T + 12} style={{ fill: v.color }}>{v.label}</text>
          </g>
        ))}
        {series.map((s) => (
          <path key={s.name} d={path(s)} fill="none" stroke={s.color} strokeWidth={s.width ?? 2} strokeDasharray={s.dashed ? '5 4' : undefined} strokeLinejoin="round" />
        ))}
        {markers.map((m) => (
          <g key={m.label}>
            <circle cx={X(m.x)} cy={Y(m.y)} r={4.5} fill={m.color} stroke="var(--sf)" strokeWidth={2} />
            <text x={X(m.x) + 8} y={Y(m.y) - 8} style={{ fill: m.color, fontWeight: 600 }}>{m.label}</text>
          </g>
        ))}
      </svg>
      <div className="lchart-legend">
        {series.map((s) => <span key={s.name}><i style={{ background: s.color, opacity: s.dashed ? 0.6 : 1 }} />{s.name}</span>)}
        {refs.map((r) => <span key={r.label}><i style={{ background: r.color, height: 2 }} />{r.label}</span>)}
      </div>
    </div>
  )
}
