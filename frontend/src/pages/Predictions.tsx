// Home: the autonomous scan's published value predictions, each with its reasoning, plus what was held back.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ConfBars, EmptyState, FormSquares, Icon, ICONS, Legend, ModelBook, PageHead, Q, Seg, StatCard,
  ago, kickoff, pct0, signedPct, splitFixture, units,
} from '../components/bk'
import { PostToX } from '../components/PostToX'
import { ResearchPanel } from '../components/Research'
import { ScanPanel } from '../components/ScanPanel'
import { api, errorText } from '../lib/api'
import { basket, useBasket } from '../lib/basket'
import { useStatus } from '../lib/status'
import { useToast } from '../lib/toast'
import type { Pick, Ticket } from '../lib/types'

export interface FeedPick extends Pick {
  winProb: number
  confidence: number
  confidenceLabel?: string
  factors?: { k: string; v: string }[]
  guard?: string
  reason?: string
}
interface Feed {
  finishedMs?: number; fixtures?: number; leagues?: string[]; prices?: number; rated?: number; hoursAhead?: number
  published?: FeedPick[]; held?: FeedPick[]
  record?: { hitRate: number | null; expected: number | null; won: number; lost: number; settled: number; profit: number; worstWeek: number | null } | null
}

type Day = 'all' | 'today' | 'tomorrow' | 'weekend'
const MARKETS: [string, string][] = [['all', 'All markets'], ['1', 'Match result'], ['10', 'Double chance'], ['11', 'Draw no bet'], ['18', 'Goals']]

function dayOf(iso: string): Day[] {
  const d = new Date(iso), t = new Date(), m = new Date(); m.setDate(t.getDate() + 1)
  const out: Day[] = ['all']
  if (d.toDateString() === t.toDateString()) out.push('today')
  if (d.toDateString() === m.toDateString()) out.push('tomorrow')
  if (d.getDay() === 0 || d.getDay() === 6) out.push('weekend')
  return out
}

export const marketName = (m: string) => m.replace(/\s*\(.*\)$/, '').replace('1X2', 'Match result')

export const singleTicket = (p: Pick): Ticket => ({
  number: 1, label: 'Pick', legs: 1, totalOdds: p.odds, modelWinProb: p.winProb ?? null, bookWinProb: p.bookProb ?? null,
  avgEdge: p.edge, expectedReturn: p.winProb != null ? p.winProb * p.odds - 1 : null, selections: [p], booking: null,
})

function Row({ p, open, onToggle }: { p: FeedPick; open: boolean; onToggle: () => void }) {
  const [home, away] = splitFixture(p.fixture)
  const ko = kickoff(p.startTime)
  const inBasket = useBasket().some((x) => x.eventId === p.eventId)
  const toast = useToast()
  return (
    <div className={`pred-row${open ? ' open' : ''}`}>
      <div className="pred-grid" onClick={onToggle} role="button" tabIndex={0} aria-expanded={open}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle() } }}>
        <div className="ko"><b className="tnum">{ko.time}</b><span>{ko.day}</span></div>
        <Link className="fx-teams" to={`/match/${encodeURIComponent(p.eventId)}`} onClick={(e) => e.stopPropagation()}>
          <span><b>{home}</b><FormSquares form={p.formHome} /></span>
          <span><b>{away}</b><FormSquares form={p.formAway} /></span>
          <span className="t3" style={{ fontSize: 12 }}>{p.league}</span>
        </Link>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontWeight: 600 }}>{p.pick}</span>
          <span style={{ fontSize: 13 }}><span className="mono t2">@ {p.odds.toFixed(2)}</span> <span className="t3">· {marketName(p.market)}</span></span>
        </div>
        <ModelBook model={p.modelProb} book={p.bookProb} blended={p.winProb} />
        <span className="edge-big tnum pos">{signedPct(p.edge)}</span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <ConfBars level={p.confidence} /><span className="t2" style={{ fontSize: 12 }}>{p.confidenceLabel}</span>
        </div>
        <span className="btn ghost sm icon" aria-hidden><Icon d={ICONS.chevron} size={16} className="chev" /></span>
      </div>
      {open && <Why p={p} inBasket={inBasket} onAdd={() => { basket.add(p); toast('Added to your accumulator picks', 'ok') }} />}
    </div>
  )
}

function Why({ p, inBasket, onAdd }: { p: FeedPick; inBasket: boolean; onAdd: () => void }) {
  return (
    <div className="why">
      <div>
        <h4>Why the model priced it here</h4>
        <ul className="factors-l">
          {(p.factors ?? []).map((f) => <li key={f.k}><span className="k">{f.k}</span><span className="tnum">{f.v}</span></li>)}
        </ul>
        {p.guard && <p className="guard"><Icon d={ICONS.shield} size={15} style={{ color: 'var(--pos)', flex: 'none' }} />{p.guard}</p>}
        <div className="why-acts">
          <Link className="btn sm" to={`/match/${encodeURIComponent(p.eventId)}`}>Open match page</Link>
          <button className="btn sm" type="button" onClick={onAdd} disabled={inBasket}>
            <Icon d={inBasket ? ICONS.check2 : ICONS.plus} size={15} />{inBasket ? 'In your accumulator' : 'Add to accumulator'}
          </button>
          <PostToX t={singleTicket(p)} />
        </div>
      </div>
      <div>
        <h4>AI news briefing <Q>Team news found by web search and summarised by AI. Context only: it never changes the model’s numbers. Its risk flags are graded in Model lab.</Q></h4>
        <div className="brief"><ResearchPanel p={p} /></div>
      </div>
    </div>
  )
}

function PCard({ p }: { p: FeedPick }) {
  const [open, setOpen] = useState(false)
  const [home, away] = splitFixture(p.fixture)
  const ko = kickoff(p.startTime)
  const inBasket = useBasket().some((x) => x.eventId === p.eventId)
  const toast = useToast()
  return (
    <div className="card pcard">
      <div className="top"><span>{ko.day} · {ko.time} · {p.league}</span><span className="pos tnum" style={{ fontWeight: 700 }}>{signedPct(p.edge)}</span></div>
      <Link className="teams" to={`/match/${encodeURIComponent(p.eventId)}`}>
        <span style={{ display: 'flex', justifyContent: 'space-between' }}>{home}<FormSquares form={p.formHome} /></span>
        <span style={{ display: 'flex', justifyContent: 'space-between' }}>{away}<FormSquares form={p.formAway} /></span>
      </Link>
      <div className="pk"><span><b>{p.pick}</b> <span className="mono t2">@ {p.odds.toFixed(2)}</span></span><span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12 }}><ConfBars level={p.confidence} />{p.confidenceLabel}</span></div>
      <ModelBook model={p.modelProb} book={p.bookProb} blended={p.winProb} />
      <button className="btn sm ghost" type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? 'Hide reasoning' : 'Why this pick?'}
      </button>
      {open && <Why p={p} inBasket={inBasket} onAdd={() => { basket.add(p); toast('Added to your accumulator picks', 'ok') }} />}
    </div>
  )
}

export default function Predictions() {
  const { scanVersion, startScan, status } = useStatus()
  const [feed, setFeed] = useState<Feed | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [day, setDay] = useState<Day>('all')
  const [league, setLeague] = useState('all')
  const [market, setMarket] = useState('all')
  const [minConf, setMinConf] = useState(1)
  const [rank, setRank] = useState<'edge' | 'conf'>('edge')
  const [openId, setOpenId] = useState<string | null>(null)
  const toast = useToast()

  const load = useCallback(async () => {
    try { setFeed(await api<Feed>('/api/predictions')); setErr(null) } catch (e) { setErr(errorText(e)) }
  }, [])
  useEffect(() => { if (scanVersion !== null) load() }, [scanVersion, load])

  const pub = feed?.published ?? []
  const leagues = useMemo(() => {
    const n = new Map<string, number>()
    pub.forEach((p) => n.set(p.league, (n.get(p.league) ?? 0) + 1))
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([l]) => l)
  }, [pub])
  const rows = useMemo(() => pub
    .filter((p) => dayOf(p.startTime).includes(day) && (league === 'all' || p.league === league)
      && (market === 'all' || p.marketId === market) && p.confidence >= minConf)
    .sort((a, b) => rank === 'edge' ? (b.edge ?? 0) - (a.edge ?? 0) : b.confidence - a.confidence || (b.winProb - a.winProb)),
  [pub, day, league, market, minConf, rank])
  const held = (feed?.held ?? []).filter((p) => dayOf(p.startTime).includes(day))
  const avgEdge = rows.length ? rows.reduce((a, p) => a + (p.edge ?? 0), 0) / rows.length : null
  const rec = feed?.record
  const running = !!status?.scan.running
  const today = new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <>
      <PageHead
        eyebrow={<>{today}{feed?.fixtures != null && <> · {feed.fixtures} fixtures scanned</>}</>}
        title="Value predictions"
        sub="Every pick comes from the model, and every pick is graded in public, including the ones it held back.">
        <span className="t3" style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className="ok-dot" style={{ width: 6, height: 6 }} />Updated {ago(feed?.finishedMs)}
        </span>
        <button className="btn" type="button" disabled={!rows.length} onClick={async () => {
          const text = `booker value predictions, ${today}\n` + rows.slice(0, 5).map((p) => `${p.fixture}: ${p.pick} @ ${p.odds.toFixed(2)} (edge ${signedPct(p.edge)})`).join('\n')
          try { await navigator.clipboard.writeText(text); toast('Top predictions copied to share', 'ok') } catch { toast('Couldn’t copy', 'err') }
        }}><Icon d={ICONS.share} size={16} />Share</button>
        <button className="btn pri" type="button" disabled={running} onClick={() => startScan()}>
          {running ? 'Scanning…' : <>Run a scan <span className="kbd">⌘↵</span></>}
        </button>
      </PageHead>

      {err && <div className="note-box neg">{err}</div>}
      <ScanPanel />
      {status?.scan.error && !running && <div className="note-box neg">The last scan failed: {status.scan.error}. The previous predictions are still shown.</div>}

      <section className="grid-stats stagger" aria-label="Summary">
        <StatCard k="Published" v={<>{rows.length} <small>of {feed?.fixtures ?? 0} scanned</small></>}
          s={`${held.length} held back by the caution rules`} />
        <StatCard k="Average edge" tone="pos" v={avgEdge == null ? '–' : signedPct(avgEdge)} s="Model price vs bookmaker price"
          help="Edge = the model’s win chance × the odds − 1. +6% means that, if the model is right, every ₦100 staked returns ₦106 on average." />
        <StatCard k="Hit rate · last 30 days" v={rec?.hitRate == null ? '–' : <>{pct0(rec.hitRate)} <small>vs {pct0(rec.expected)} expected</small></>}
          s={rec?.settled ? `${rec.won} won · ${rec.lost} lost · all settled picks` : 'No settled predictions yet'} />
        <StatCard k="Profit · last 30 days" tone={rec && rec.profit < 0 ? 'neg' : rec?.settled ? 'pos' : ''}
          v={rec?.settled ? <>{units(rec.profit)} <small>units</small></> : '–'}
          s={rec?.worstWeek != null ? `1 unit per pick · worst week ${units(rec.worstWeek)}` : '1 unit staked on every published pick'}
          help="Profit if you’d staked 1 unit on every published prediction at the odds shown when it was published. Losses count in full." />
      </section>

      <section className="filters" aria-label="Filters">
        <Seg<Day> label="Day" value={day} onChange={setDay} options={[['all', 'All'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['weekend', 'Weekend']]} />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`chip${league === 'all' ? ' on' : ''}`} onClick={() => setLeague('all')}>All leagues</button>
          {leagues.map((l) => <button key={l} type="button" className={`chip${league === l ? ' on' : ''}`} onClick={() => setLeague(l)}>{l}</button>)}
        </div>
        <select className="pick-sel" value={market} onChange={(e) => setMarket(e.target.value)} aria-label="Market">
          {MARKETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className="pick-sel" value={minConf} onChange={(e) => setMinConf(+e.target.value)} aria-label="Confidence">
          <option value={1}>Any confidence</option><option value={3}>Medium+</option><option value={4}>High+</option>
        </select>
        <span className="grow" />
        <span className="t3" style={{ fontSize: 12 }}>Rank by</span>
        <Seg label="Rank by" value={rank} onChange={setRank} options={[['edge', 'Edge'], ['conf', 'Confidence']]} />
      </section>

      {!feed && !err ? (
        <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[0, 1, 2, 3].map((i) => <div key={i} className="sk" style={{ height: 44 }} />)}
        </section>
      ) : !pub.length ? (
        <section className="card">
          <EmptyState title={running ? 'The first scan is running' : 'No predictions yet'}>
            <p>{running ? 'Predictions appear here as soon as it finishes, usually within a minute.'
              : 'booker scans every upcoming top-league match, prices it, and publishes only the picks with clear value. Run a scan to see today’s.'}</p>
            {!running && <button className="btn pri" type="button" onClick={() => startScan()}>Run a scan</button>}
          </EmptyState>
        </section>
      ) : !rows.length ? (
        <section className="card">
          <EmptyState title="Nothing matches these filters">
            <p>{pub.length} prediction{pub.length === 1 ? '' : 's'} published in this scan. Try another day, league or market.</p>
            <button className="btn" type="button" onClick={() => { setDay('all'); setLeague('all'); setMarket('all'); setMinConf(1) }}>Clear filters</button>
          </EmptyState>
        </section>
      ) : (
        <>
          <section className="card ptable" aria-label="Predictions" style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 980 }}>
              <div className="pred-grid pred-head eyebrow">
                <span>Kick-off</span><span>Fixture · form (last 5)</span><span>Pick · odds</span><Legend />
                <span>Edge</span><span>Confidence</span><span />
              </div>
              <div className="stagger">
                {rows.map((p) => (
                  <Row key={p.eventId} p={p} open={openId === p.eventId} onToggle={() => setOpenId((o) => (o === p.eventId ? null : p.eventId))} />
                ))}
              </div>
            </div>
          </section>
          <section className="pcards stagger">{rows.map((p) => <PCard key={p.eventId} p={p} />)}</section>
        </>
      )}

      {held.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="sec-h">
            <h2>Held back today</h2>
            <span className="t3" style={{ fontSize: 13 }}>Value the caution rules wouldn’t publish. Still logged and graded in Results.</span>
          </div>
          <div className="held-grid stagger">
            {held.slice(0, 12).map((p) => (
              <Link key={p.eventId} className="held" to={`/match/${encodeURIComponent(p.eventId)}`} style={{ textDecoration: 'none', color: 'var(--tx)' }}>
                <span className="t3" style={{ fontSize: 12 }}>{kickoff(p.startTime).day} · {kickoff(p.startTime).time} · {p.league}</span>
                <b>{p.fixture}</b>
                <span className="t2" style={{ fontSize: 13 }}>{p.pick} @ <span className="mono">{p.odds.toFixed(2)}</span> · model {pct0(p.modelProb)} vs book {pct0(p.bookProb)}</span>
                <span className="why-l">{p.reason}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </>
  )
}
