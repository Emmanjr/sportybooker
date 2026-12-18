// The "please wait" screen for server jobs: a short checklist that ticks off as the server reports progress,
// an animated ball, a timer and rotating tips. The raw server log is kept behind "Show details".
import { useEffect, useState } from 'react'
import type { JobProgress } from '../lib/api'
import { Skeleton } from './fx'

interface Stage { label: string; starts?: RegExp; detail?: (log: string[]) => string | null }

// Latest matching line wins, so running counts show their newest value.
const find = (log: string[], re: RegExp) => { for (let i = log.length - 1; i >= 0; i--) { const m = log[i].match(re); if (m) return m } return null }

const SCAN: Stage[] = [
  { label: 'Finding matches on SportyBet',
    detail: (log) => {
      const done = find(log, /(\d+) events scanned.* across (\d+) matches/)
      if (done) return `Read ${done[1]} matches; ${done[2]} have odds in your range`
      const sofar = find(log, /^Read (\d+) matches so far/)
      return sofar ? `Read ${sofar[1]} matches so far…` : 'Reading the match list…'
    } },
  { label: 'Rating every match', starts: /Pulling form|Model rated/,
    detail: (log) => { const m = find(log, /Model rated (\d+)/); return m ? `Rated ${m[1]} matches on form, head-to-head and league strength` : 'Reading form and head-to-head for each team…' } },
  { label: 'Choosing your picks', starts: /Model rated|Generated|Dropped|Set aside|Logged/,
    detail: () => 'Keeping the picks the bookmaker underprices' },
]
const STAGES: [RegExp, Stage[]][] = [
  [/slip|rollover|ticket/i, SCAN],
  [/backtest/i, [
    { label: 'Finding teams', detail: (log) => { const m = find(log, /^(\d+) teams/); return m ? `${m[1]} teams` : null } },
    { label: 'Reading past results', starts: /pulling last|finished matches/i,
      detail: (log) => { const m = find(log, /(\d+) finished matches/); return m ? `${m[1]} finished matches to replay` : null } },
    { label: 'Replaying matches through the model', starts: /head-to-head|Fitting/i },
  ]],
  [/check/i, [
    { label: 'Loading the booking code' },
    { label: 'Fetching every market', starts: /fetching every market/i,
      detail: (log) => { const m = find(log, /^(\d+) picks/); return m ? `${m[1]} picks on the ticket` : null } },
    { label: 'Rating each pick', starts: /Rating picks/i },
  ]],
]

const TIPS = [
  'Tip: a pick has an edge when the model rates it more likely than the bookmaker’s price implies.',
  'Tip: fewer legs means a bigger chance the whole slip lands.',
  'Tip: 🔎 on any pick reads the latest team news for that match.',
  'Tip: the faint ring on the win-chance gauge is the bookmaker’s view; the green ring is the model’s.',
  'Tip: Check code rates any SportyBet booking code, even a friend’s.',
  'Tip: History settles finished games on its own while booker is running.',
  'Tip: ⌘/Ctrl + Enter runs the form on any tab.',
]

export function JobLoader({ p }: { p: JobProgress }) {
  const stages = (STAGES.find(([re]) => re.test(p.title))?.[1]) ?? SCAN
  const reached = stages.reduce((n, s, i) => (i === 0 || (s.starts && p.log.some((l) => s.starts!.test(l))) ? i : n), 0)
  const [extra, setExtra] = useState(0)
  const [tip, setTip] = useState(() => Math.floor(Math.random() * TIPS.length))
  const [open, setOpen] = useState(false)
  useEffect(() => { setExtra(0); const t = setInterval(() => setExtra((x) => x + 1), 1000); return () => clearInterval(t) }, [p.elapsed])
  useEffect(() => { const t = setInterval(() => setTip((i) => (i + 1) % TIPS.length), 6000); return () => clearInterval(t) }, [])
  const secs = Math.round(p.elapsed + extra)
  return (
    <>
      <div className="panel loader" role="status" aria-live="polite">
        <div className="loader-top">
          <div className="ball-stage" aria-hidden><span className="ball">⚽</span><span className="ball-shadow" /></div>
          <div className="loader-head">
            <b>{p.title}…</b>
            <span className="sub">{secs}s · usually 20–60s</span>
          </div>
        </div>
        <ol className="stages">
          {stages.map((s, i) => {
            const state = i < reached ? 'done' : i === reached ? 'now' : 'todo'
            const detail = state !== 'todo' ? s.detail?.(p.log) : null
            return (
              <li key={s.label} className={`stage ${state}`}>
                <span className="dot">{state === 'done' ? '✓' : i + 1}</span>
                <div><div className="stage-label">{s.label}</div>{detail && <div className="sub">{detail}</div>}</div>
              </li>
            )
          })}
        </ol>
        <p key={tip} className="tip-line sub">{TIPS[tip]}</p>
        <div className="loader-foot">
          <span className="sub">This keeps running if you switch tabs.</span>
          <button type="button" className="link-btn sub" onClick={() => setOpen((o) => !o)}>{open ? 'Hide details' : 'Show details'}</button>
        </div>
        {open && <ol className="raw-log">{p.log.map((l, i) => <li key={i}>{l}</li>)}</ol>}
      </div>
      <Skeleton />
    </>
  )
}

const MARKET_NAMES: Record<string, string> = { '1': '1X2', '10': 'Double chance', '11': 'Draw no bet', '18': 'Over/Under', '29': 'Both teams to score', '36': 'Over/Under & BTTS' }

/** The server's one-line scan summary, as readable settings. */
export function humanizeScan(scan: string): string[] {
  return scan.split(' | ').map((part) => {
    let t = part.trim()
      .replace(/\s*\(sr:sport:\d+\)/, '')
      .replace(/^Scanning (\w+) on (\S+)/, (_, sport, site) => `${sport[0].toUpperCase()}${sport.slice(1)} on ${site}`)
      .replace(/^markets ([\d,]+)/, (_, ids: string) => `Markets: ${ids.split(',').map((id) => MARKET_NAMES[id] ?? `#${id}`).join(', ')}`)
      .replace(/^odds /, 'Pick odds ')
      .replace(/^target ([\d.]+) \+\/-(\d+)%/, 'Target $1x (±$2%)')
      .replace(/^leagues:\s*(.*?)\s*tier=(\w+)$/, (_, l: string, tier: string) => `Leagues: ${l ? `${l}, ` : ''}${tier} tier`)
      .replace(/^leagues:\s*/, 'Leagues: ')
      .replace(/^exclude: default/, 'Excluding: reserve, youth, women’s and amateur (default)')
      .replace(/^exclude: /, 'Excluding: ')
      .replace(/^book prob >= /, 'Bookmaker chance at least ')
      .replace(/^min edge /, 'Minimum edge ')
      .replace(/^min model prob /, 'Model chance at least ')
    return t.charAt(0).toUpperCase() + t.slice(1)
  }).filter(Boolean)
}

export function ScanDetails({ scan }: { scan?: string }) {
  if (!scan) return null
  return (
    <details className="scan-details">
      <summary>How this slip was built</summary>
      <ul>{humanizeScan(scan).map((s) => <li key={s}>{s}</li>)}</ul>
    </details>
  )
}
