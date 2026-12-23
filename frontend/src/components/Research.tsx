// Why a settled pick went the way it did: match reports searched and summarised, then graded against what
// the model said. Context only, never a change to a number.
import { useState } from 'react'
import { api, errorText } from '../lib/api'
import { LoadingShape } from '../ui/parts'

interface Outcome { reason: string | null; confidence: number | null; sources: { title: string; url: string }[]; note?: string }

const REASON: Record<string, string> = { expected: 'As expected', disrupted: 'Disrupted', unclear: 'Unclear' }

export function OutcomeWhy({ leg }: { leg: { fixture: string; start_ms?: number; market: string; pick: string; result: string; model_prob?: number | null; score?: string } }) {
  const [state, setState] = useState<'idle' | 'loading' | Outcome | string>('idle')
  if (state === 'idle')
    return <button type="button" title="Search match reports for what explains this result" onClick={async () => {
      setState('loading')
      try {
        setState(await api<Outcome>('/api/ai/outcome', {
          fixture: leg.fixture, kickoff: leg.start_ms ? new Date(leg.start_ms).toISOString() : null, market: leg.market,
          selection: leg.pick, result: leg.result, modelProb: leg.model_prob ?? null, score: leg.score ?? null,
        }))
      } catch (e) { setState(errorText(e)) }
    }} className="h-9 rounded-pill bg-panel-quieter px-3.5 text-sm font-bold">Why?</button>
  if (state === 'loading') {
    return <span className="flex items-center gap-2 font-medium text-ink-soft">
      <LoadingShape size={16} label="Reading" />Reading match reports…
    </span>
  }
  if (typeof state === 'string') return <span className="font-medium text-delete">{state}</span>
  if (!state.reason) {
    return <span className="font-medium text-ink-soft">{state.note ?? 'No clear explanation found.'}</span>
  }
  return (
    <span className="flex flex-wrap items-center gap-2" title={state.sources.map((x) => x.title).join('\n')}>
      <span className={`self-center rounded-[14px] px-2.5 py-0.5 text-sm font-bold ${
        state.reason === 'disrupted' ? 'bg-amber text-amber-ink' : 'bg-panel-quieter text-ink'
      }`}>{REASON[state.reason]}</span>
      {state.confidence != null && (
        <span className="font-medium text-ink-soft">{Math.round(state.confidence * 100)}%</span>
      )}
      {state.sources[0] && (
        <a href={state.sources[0].url} target="_blank" rel="noopener noreferrer"
          className="font-medium text-ink-soft underline">source</a>
      )}
    </span>
  )
}
