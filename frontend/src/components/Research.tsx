// AI research on a pick (Tavily search -> Hugging Face filter -> Groq summary, plus Jev's risk flag), and the
// retrospective "why did it win/lose?" for settled picks. Context only: none of it changes a pick.
import { useEffect, useState } from 'react'
import { api, errorText } from '../lib/api'
import type { Pick } from '../lib/types'
import { LoadingShape } from '../ui/parts'

interface Research {
  foundRecentNews: boolean
  summary: string
  factors: { label: string; detail: string }[]
  sources: { title: string; url: string }[]
  newsRiskFlag: { flagged: boolean; probability: number } | null
  note: string | null
  configured: boolean
  cached: boolean
}

interface AiStatus { research: boolean; summary: boolean; relevance: boolean; riskFlag: boolean; missing: string[]; usedToday: number; dailyLimit: number }

let statusPromise: Promise<AiStatus> | null = null
export const aiStatus = () => (statusPromise ??= api<AiStatus>('/api/ai/status').catch((e) => { statusPromise = null; throw e }))

function Sources({ list }: { list: { title: string; url: string }[] }) {
  if (!list.length) return null
  return (
    <ol className="sources">{list.map((s) => (
      <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title || s.url}</a></li>
    ))}</ol>
  )
}

export function ResearchPanel({ p, sport = 'football' }: { p: Pick; sport?: string }) {
  const [r, setR] = useState<Research | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api<Research>('/api/ai/explain', {
      fixture: p.fixture, kickoff: p.startTime, sport, market: p.market, selection: p.pick,
      eventId: p.eventId, marketId: p.marketId, outcomeId: p.outcomeId, specifier: p.specifier ?? '',
    }).then((x) => live && setR(x)).catch((e) => live && setErr(errorText(e)))
    return () => { live = false }
  }, [p, sport])
  if (err) return <div className="research"><span className="neg">{err}</span></div>
  if (!r) return <div className="research sub"><LoadingShape size={18} label="Searching" />Searching team news and summarising… (5–10s)</div>
  if (!r.configured)
    return (
      <div className="research">
        <b>AI research is off.</b> <span className="sub">Add your free API keys to a <code>.env</code> file in the booker folder
          (see <code>.env.example</code>): Tavily for search, plus Groq, Hugging Face and TypeSafe (Jev) for the summary, filtering and risk flag.
          Then restart booker.</span>
      </div>
    )
  const flag = r.newsRiskFlag
  return (
    <div className="research">
      <div className="research-h">
        <b>AI research</b>
        {flag && <span className={`badge ${flag.flagged ? 'weak' : 'value'}`} title="TypeSafe Jev: does the news name a specific disruption?">
          {flag.flagged ? 'News risk' : 'No news risk'} {Math.round(flag.probability * 100)}%</span>}
        {!r.foundRecentNews && <span className="badge">No specific news</span>}
        {r.cached && <span className="sub">cached</span>}
      </div>
      <p>{r.summary}</p>
      {!!r.factors.length && <ul className="factors">{r.factors.map((f, i) => <li key={i}><b>{f.label}:</b> {f.detail}</li>)}</ul>}
      <Sources list={r.sources} />
      <p className="sub">Context only: this doesn't change the model's numbers. Risk flags are logged and graded on the Performance tab.</p>
    </div>
  )
}

/** Toggle button + panel, for places that render a pick as a card rather than a table row. */
export function ResearchToggle({ p, sport }: { p: Pick; sport?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="chip" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? 'Hide research' : 'Research'}</button>
      {open && <div style={{ flexBasis: '100%' }}><ResearchPanel p={p} sport={sport} /></div>}
    </>
  )
}

const REASON: Record<string, string> = { expected: 'As expected', disrupted: 'Disrupted', unclear: 'Unclear' }

interface Outcome { reason: string | null; confidence: number | null; sources: { title: string; url: string }[]; note?: string }

export function OutcomeWhy({ leg }: { leg: { fixture: string; start_ms?: number; market: string; pick: string; result: string; model_prob?: number | null; score?: string } }) {
  const [state, setState] = useState<'idle' | 'loading' | Outcome | string>('idle')
  if (state === 'idle')
    return <button type="button" className="chip" title="Search match reports for what explains this result" onClick={async () => {
      setState('loading')
      try {
        setState(await api<Outcome>('/api/ai/outcome', {
          fixture: leg.fixture, kickoff: leg.start_ms ? new Date(leg.start_ms).toISOString() : null, market: leg.market,
          selection: leg.pick, result: leg.result, modelProb: leg.model_prob ?? null, score: leg.score ?? null,
        }))
      } catch (e) { setState(errorText(e)) }
    }}>Why?</button>
  if (state === 'loading') return <span className="sub"><LoadingShape size={16} label="Reading" />Reading match reports…</span>
  if (typeof state === 'string') return <span className="neg sub">{state}</span>
  if (!state.reason) return <span className="sub">{state.note ?? 'No clear explanation found.'}</span>
  return (
    <span className="outcome-why" title={state.sources.map((s) => s.title).join('\n')}>
      <span className={`badge ${state.reason === 'disrupted' ? 'weak' : state.reason === 'expected' ? 'value' : ''}`}>{REASON[state.reason]}</span>
      {state.confidence != null && <span className="sub"> {Math.round(state.confidence * 100)}%</span>}
      {state.sources[0] && <> <a className="sub" href={state.sources[0].url} target="_blank" rel="noopener noreferrer">source</a></>}
    </span>
  )
}
