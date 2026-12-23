// 07-team-news-open and 08-team-news-loading-or-empty. The news is searched and summarised by the AI
// chain behind /api/ai/explain. It is context only: it never changes booker's numbers, and the panel
// says so. When the chain is off or unreachable, the panel says that too rather than showing nothing.
import { useEffect, useState } from 'react'
import { api, errorText } from '../../lib/api'
import type { Pick } from '../../lib/types'
import { Card, Chip, LoadingShape, btn } from '../parts'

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

export function TeamNews({ p, sport = 'football', onRisk }: {
  p: Pick; sport?: string; onRisk?: (risk: number | null) => void
}) {
  const [r, setR] = useState<Research | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    let live = true
    setR(null)
    setErr(null)
    api<Research>('/api/ai/explain', {
      fixture: p.fixture, kickoff: p.startTime, sport, market: p.market, selection: p.pick,
      eventId: p.eventId, marketId: p.marketId, outcomeId: p.outcomeId, specifier: p.specifier ?? '',
    }).then((x) => {
      if (!live) return
      setR(x)
      onRisk?.(x.newsRiskFlag?.flagged ? x.newsRiskFlag.probability : null)
    }).catch((e) => live && setErr(errorText(e)))
    return () => { live = false }
    // onRisk is a setState function, stable for the life of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, sport, tries])

  if (err) {
    return (
      <Card>
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Team news</h2>
        <p className="mt-2 font-medium text-ink-soft">We couldn't reach the news just now. The pick doesn't depend on it.</p>
        <button type="button" onClick={() => setTries((n) => n + 1)} className={`${btn('secondary', 'md')} mt-4`}>Try again</button>
      </Card>
    )
  }

  if (!r) {
    return (
      <Card>
        <div className="flex items-center gap-4">
          <LoadingShape size={54} label="Reading the news" />
          <div>
            <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Reading the news</h2>
            <p className="font-medium text-ink-soft">Looking for injuries and line-ups. About 10 seconds.</p>
          </div>
        </div>
      </Card>
    )
  }

  if (!r.configured) {
    return (
      <Card>
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Team news is off</h2>
        <p className="mt-2 font-medium text-ink-soft">
          The news search needs its API keys set in booker's own .env file. booker's picks do not depend on it.
        </p>
      </Card>
    )
  }

  const flag = r.newsRiskFlag
  const risky = !!flag?.flagged

  return (
    <Card>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Team news</h2>
        {flag ? <Chip tone={risky ? 'amber' : 'lime'}>{risky ? 'High risk' : 'All clear'}</Chip>
          : !r.foundRecentNews && <Chip>Nothing specific found</Chip>}
      </div>

      <p className="text-[17px] font-medium">
        {r.foundRecentNews ? r.summary : 'We found nothing unusual for either team.'}
      </p>

      {!!r.factors.length && (
        <dl className="mt-4 flex flex-col">
          {r.factors.map((f) => (
            <div key={f.label} className="border-b border-line py-3 last:border-0">
              <dt className="font-semibold text-ink-soft">{f.label}</dt>
              <dd className="mt-0.5 font-semibold">{f.detail}</dd>
            </div>
          ))}
        </dl>
      )}

      {flag && (
        <div className="mt-3 flex justify-between gap-4 border-b border-line py-3 font-semibold">
          <span className="text-ink-soft">How sure the flag is</span>
          <span className="font-extrabold tabular-nums">{Math.round(flag.probability * 100)}%</span>
        </div>
      )}

      {!!r.sources.length && (
        <>
          <h3 className="mt-5 font-bold">Where it came from</h3>
          <ol className="mt-1.5 flex flex-col gap-1.5">
            {r.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
                  {s.title || s.url}
                </a>
              </li>
            ))}
          </ol>
        </>
      )}

      <p className="pt-4 text-[15px] font-medium text-ink-soft">
        Found on the web and summed up by AI. It never changes booker's numbers{r.cached ? ', and this answer was cached' : ''}.
      </p>
      {r.note && <p className="pt-1 text-[15px] font-medium text-ink-soft">{r.note}</p>}
    </Card>
  )
}
