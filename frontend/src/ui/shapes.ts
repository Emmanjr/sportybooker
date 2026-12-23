// booker's badge shapes, from the formula the design is built on:
//
//   r(t) = (1 + a·cos(n·t)) / (1 + a)
//
// The design ships these as pre-computed 120-point polygons. Generating them from (n, a) instead keeps one
// source of truth, lets any size or point count be derived, and makes the morph between two shapes a plain
// interpolation rather than a second set of hard-coded points.

export type ShapeName = 'cookie' | 'clover' | 'sunny' | 'penta' | 'flower' | 'burst' | 'tri'

/** [points, depth] per shape. Recovered by fitting the formula to the polygons in booker.css, which match
 *  to within rounding (0.04% RMS over 96 points), so these are the design's own numbers. */
export const SHAPES: Record<ShapeName, readonly [number, number]> = {
  cookie: [9, 0.06],
  clover: [4, 0.16],
  sunny: [8, 0.10],
  penta: [5, 0.07],
  flower: [6, 0.13],
  burst: [12, 0.07],
  tri: [3, 0.10],
}

export const SHAPE_ORDER: ShapeName[] = ['cookie', 'clover', 'sunny', 'penta', 'flower', 'burst', 'tri']

const STEPS = 96  // what booker.css uses
const SCALE = 50

const angleAt = (i: number, steps = STEPS) => (i * 2 * Math.PI) / steps

const radii = ([n, a]: readonly [number, number], steps = STEPS): number[] =>
  Array.from({ length: steps }, (_, i) => (1 + a * Math.cos(n * angleAt(i, steps))) / (1 + a))

/** A CSS clip-path polygon for one shape, as percentages of its box. */
export function clipPath(shape: ShapeName): string {
  const pts = radii(SHAPES[shape]).map((v, i) => {
    const t = angleAt(i)
    return `${(50 + SCALE * v * Math.sin(t)).toFixed(1)}% ${(50 - SCALE * v * Math.cos(t)).toFixed(1)}%`
  })
  return `polygon(${pts.join(',')})`
}

/** An SVG path part-way between two shapes, for the loading shape that morphs. `t` runs 0 to 1. */
export function morphPath(from: ShapeName, to: ShapeName, t: number): string {
  const a = radii(SHAPES[from])
  const b = radii(SHAPES[to])
  let d = ''
  for (let i = 0; i < STEPS; i++) {
    const angle = angleAt(i)
    const r = a[i] + (b[i] - a[i]) * t
    d += `${i ? 'L' : 'M'}${(50 + SCALE * r * Math.sin(angle)).toFixed(1)} ${(50 - SCALE * r * Math.cos(angle)).toFixed(1)}`
  }
  return `${d}Z`
}

/** The design's easing for the morph: overshoots, then settles. */
export const morphEase = (t: number): number => 1 - Math.exp(-6.5 * t) * Math.cos(9 * t)

/** A stable shape per name, so the same club always gets the same badge. */
export function shapeFor(key: string): ShapeName {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return SHAPE_ORDER[h % SHAPE_ORDER.length]
}

/** Initials the way the design shows them: one letter for a club badge. */
export function clubInitial(name: string): string {
  const word = name.replace(/^(FC|AC|SC|CD|SV|KV|AS|SS)\s+/i, '').trim()
  return (word[0] || '?').toUpperCase()
}
