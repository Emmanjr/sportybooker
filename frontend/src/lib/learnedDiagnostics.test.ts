import { describe, expect, it } from 'vitest'
import { networkVerdict, networkWarnings, validationHours } from './learnedDiagnostics'

describe('learnedDiagnostics', () => {
  it('flags a network that beats rules only by losing less, with worse Brier and a 5.5h validation slice', () => {
    // Mirrors the real rl.json artifact produced on Dec 23, 2026
    const net = {
      helps: true,
      walk: { picks: 129, folds: 5, unitsNet: -0.030, unitsRules: -0.231, helps: true, profitable: false },
      report: {
        threshold: 0.913,
        brier: 0.2519,
        baseline_brier: 0.2182,
        model_brier: 0.2406,
        from_ms: 1798025400000,
        to_ms: 1798045200000,
      },
    }
    expect(validationHours(net.report)).toBeCloseTo(5.5, 1)
    expect(networkVerdict(net)).toEqual({ label: 'Cuts losses · not profitable', tone: 'amber' })
    const warnings = networkWarnings(net)
    expect(warnings.some((w) => w.includes('still losing money'))).toBe(true)
    expect(warnings.some((w) => w.includes('0.252'))).toBe(true)
    expect(warnings.some((w) => w.includes('91%'))).toBe(true)
    expect(warnings.some((w) => w.includes('5.5 hours'))).toBe(true)
  })

  it('gives an unqualified lime verdict only when walk-forward is profitable and beats bookmaker Brier', () => {
    const good = {
      helps: true,
      walk: { picks: 200, folds: 5, unitsNet: 0.04, unitsRules: -0.02, helps: true, profitable: true },
      report: {
        threshold: 0.58,
        brier: 0.205,
        baseline_brier: 0.218,
        from_ms: 0,
        to_ms: 14 * 86_400_000,
      },
    }
    expect(networkVerdict(good)).toEqual({ label: 'Helps', tone: 'lime' })
    expect(networkWarnings(good)).toEqual([])
  })

  it('gives coral verdict when walk-forward failed', () => {
    expect(networkVerdict({ helps: false })).toEqual({ label: 'Does not help', tone: 'coral' })
  })
})
