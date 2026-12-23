// Plain-English diagnostics for Model Lab's learned-layer panel, derived from /api/learned.

export interface NetReport {
  threshold?: number
  taken?: number
  validated?: number
  brier?: number
  baseline_brier?: number
  model_brier?: number
  blend_brier?: number
  beats_market?: boolean
  beats_model?: boolean
  profitable?: boolean
  from_ms?: number | null
  to_ms?: number | null
}

export interface NetWalk {
  folds?: number
  picks?: number
  unitsNet?: number
  unitsRules?: number
  worstNet?: number
  worstRules?: number
  gain?: number
  helps?: boolean
  profitable?: boolean
  note?: string
}

export interface LearnedNet {
  report?: NetReport | null
  walk?: NetWalk
  helps?: boolean
}

export interface GoalsWalk {
  folds?: number
  matches?: number
  windowsWon?: number
  deviance?: number
  devianceForm?: number
  gain?: number
  helps?: boolean
  note?: string
}

export interface LearnedGoals {
  matches?: number
  helps?: boolean
  walk?: GoalsWalk
  report?: {
    deviance?: number
    deviance_form?: number
    validated?: number
  } | null
}

/** Span of the holdout validation window in hours, or null when timestamps are missing. */
export function validationHours(report?: Pick<NetReport, 'from_ms' | 'to_ms'> | null): number | null {
  if (report?.from_ms == null || report?.to_ms == null) return null
  if (report.to_ms < report.from_ms) return null
  return (report.to_ms - report.from_ms) / 3_600_000
}

/** Chip label and tone for the pick-level network: never call a still-losing walk-forward an unqualified win. */
export function networkVerdict(net?: LearnedNet | null): { label: string; tone: 'lime' | 'amber' | 'coral' } {
  if (!net?.helps) return { label: 'Does not help', tone: 'coral' }
  const walkProfitable = net.walk?.profitable ?? ((net.walk?.unitsNet ?? -1) > 0)
  const worseThanMarket =
    net.report?.brier != null && net.report?.baseline_brier != null && net.report.brier > net.report.baseline_brier
  if (walkProfitable && !worseThanMarket) return { label: 'Helps', tone: 'lime' }
  return { label: 'Cuts losses · not profitable', tone: 'amber' }
}

/** Concrete red flags already visible in /api/learned's own numbers. */
export function networkWarnings(net?: LearnedNet | null): string[] {
  const out: string[] = []
  const w = net?.walk
  const r = net?.report
  if (net?.helps && (w?.profitable === false || (w?.unitsNet != null && w.unitsNet <= 0))) {
    out.push('Walk-forward is still losing money per pick; it only lost less than the unfiltered edge rule.')
  }
  if (r?.brier != null && r?.baseline_brier != null && r.brier > r.baseline_brier) {
    out.push(
      `Probability accuracy (Brier ${r.brier.toFixed(3)}) is worse than the bookmaker's price (${r.baseline_brier.toFixed(3)}).`,
    )
  }
  if (r?.threshold != null && r.threshold >= 0.85) {
    out.push(
      `Publish cutoff is ${Math.round(r.threshold * 100)}%, which would hold back almost every pick if switched on.`,
    )
  }
  const hrs = validationHours(r)
  if (hrs != null && hrs < 48) {
    out.push(
      `Validation slice spans only ${hrs < 1 ? 'under an hour' : `${hrs.toFixed(1)} hours`} of kick-offs, too short to judge reliably.`,
    )
  }
  return out
}
