// Pure helpers for Results / Record views so metric logic is unit-tested and immune to shape drift.

export interface ClosingPoint {
  ms: number
  expected: number
  actual: number
}

export interface PerfGroupLike {
  key: string
  n: number
  won: number
  hitRate: number | null
  expected: number | null
  diff: number | null
}

/** Whether actual cumulative units trail the closing-price cumulative series.
 *
 *  Each point in `series` is already cumulative from booker/prices.py, so compare the final points
 *  directly rather than summing `expected` a second time. */
export function isBehindClosing(series: ClosingPoint[] | null | undefined): boolean {
  if (!series?.length) return false
  const last = series[series.length - 1]
  return last.actual < last.expected
}

/** The "set aside as too good to trust" summary from /api/performance (`model.setAside`). */
export function extractSetAside<T>(model?: { setAside?: T | null; held?: T | null } | null): T | null {
  if (!model) return null
  return model.setAside ?? model.held ?? null
}

/** Split `/api/performance`'s `model.newsRisk` (a list of flagged / unflagged rows) cleanly. */
export function parseNewsRisk<T extends PerfGroupLike>(
  newsRisk?: T | T[] | null,
): { flagged: T | null; unflagged: T | null } {
  if (!newsRisk) return { flagged: null, unflagged: null }
  if (!Array.isArray(newsRisk)) {
    return { flagged: newsRisk.n > 0 ? newsRisk : null, unflagged: null }
  }
  const flagged = newsRisk.find((r) => r.n > 0 && /^flagged/i.test(r.key)) ?? null
  const unflagged = newsRisk.find((r) => r.n > 0 && /^not flagged/i.test(r.key)) ?? null
  return { flagged, unflagged }
}
