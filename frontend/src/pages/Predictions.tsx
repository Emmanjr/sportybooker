// Home: the autonomous scan's published value predictions — Market Pulse ticker, dark stadium Matchday
// Spotlight hero, telemetry KPIs, and visual matchday cards (or compact table), plus held-back picks.
import { BacktestProof, useBacktest } from '../components/BacktestProof'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  ConfBars, EmptyState, FormSquares, Icon, ICONS, Legend, ModelBook, PageHead, Q, Seg, StatCard,
  ago, kickoff, pct0, signedPct, splitFixture, units,
} from '../components/bk'
import {
  EASE_OUT, HeroGauge, MarketTicker, MatchPitchBackdrop, MiniBars, MiniRatio, NumberRoll,
  SmoothCollapse, TeamShield, useBookerReducedMotion, type TickerItem,
} from '../components/motion'
import { PostToX } from '../components/PostToX'
import { ResearchPanel } from '../components/Research'
import { ScanPanel } from '../components/ScanPanel'
import { api, errorText } from '../lib/api'
import { useAuth } from '../lib/auth'
import { fmtOdds } from '../lib/format'
import { basket, useBasket } from '../lib/basket'
import { useStatus } from '../lib/status'
import { useToast } from '../lib/toast'
import type { Pick, Ticket } from '../lib/types'

export interface FeedPick extends Pick {
  winProb: number
  publishedOdds?: number
  fair?: number | null
  confidence: number
  confidenceLabel?: string
  factors?: { k: string; v: string }[]
  guard?: string
  reason?: string
  newsRisk?: number | null
}
interface Feed {
  finishedMs?: number; fixtures?: number; leagues?: string[]; prices?: number; rated?: number; hoursAhead?: number
  published?: FeedPick[]; held?: FeedPick[]; withdrawn?: Withdrawn[]; paused?: { reason: string } | null
  record?: { hitRate: number | null; expected: number | null; won: number; lost: number; settled: number; profit: number; worstWeek: number | null } | null
}
interface Withdrawn {
  eventId: string; fixture: string; league: string; pick: string; marketId: string; outcomeId: string
  specifier: string; publishedOdds: number; odds: number; fair: number; startMs: number; noLongerValue: boolean
}

export const priceHref = (p: { eventId: string; marketId: string; outcomeId: string; specifier?: string }) =>
  `/price/${encodeURIComponent(p.eventId)}/${p.marketId}/${p.outcomeId}/${encodeURIComponent(p.specifier || '-')}`

/** "@ 1.95" with how the price moved since booker published it. */
export function Price({ p }: { p: FeedPick }) {
  const from = p.publishedOdds
  const moved = from != null && Math.abs(from - p.odds) >= 0.005
  const down = moved && p.odds < (from as number)
  return (
    <Link to={priceHref(p)} className="price-cell" onClick={(e) => e.stopPropagation()} title="Price history and other bookmakers">
      <span className="mono">@ {fmtOdds(p.odds)}</span>
      {moved ? (
        <span className={`price-move ${down ? 'down' : 'up'}`}>
          {down ? '▼' : '▲'} {fmtOdds(from)}
        </span>
      ) : <span className="t3">steady</span>}
    </Link>
  )
}

export function AddButton({ p, size = 'sm', variant }: { p: Pick; size?: string; variant?: 'hero' }) {
  const inSlip = useBasket().some((x) => x.eventId === p.eventId && x.outcomeId === p.outcomeId && x.marketId === p.marketId)
  const toast = useToast()
  const cls = variant === 'hero'
    ? `btn ${size} ${inSlip ? 'hero-btn-ghost' : 'hero-btn-pri'}`
    : `btn ${size} ${inSlip ? 'inv' : ''}`
  return (
    <button type="button" className={cls} aria-pressed={inSlip}
      onClick={(e) => {
        e.stopPropagation()
        if (inSlip) { basket.remove(p.eventId); return }
        const replaced = basket.get().some((x) => x.eventId === p.eventId)
        basket.add(p)
        toast(replaced ? 'Replaced the other pick from this match' : 'Added to your booking slip', 'ok')
      }}>
      {inSlip ? <><Icon d={ICONS.check2} size={14} />In slip</> : <><Icon d={ICONS.plus} size={14} />Add to slip</>}
    </button>
  )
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

function MatchdayHero({ picks }: { picks: FeedPick[] }) {
  const reduced = useBookerReducedMotion()
  const [idx, setIdx] = useState(0)
  // The spotlight is for picks nothing argues against: a briefing that flagged news risk (50%+) keeps a pick
  // in the list but out of the hero.
  const top = picks.filter((p) => !(p.newsRisk != null && p.newsRisk >= 0.5)).slice(0, 3)
  useEffect(() => { if (idx >= top.length) setIdx(0) }, [idx, top.length])
  const p = top[idx]
  if (!p) return null
  const [home, away] = splitFixture(p.fixture)
  const ko = kickoff(p.startTime)
  const from = p.publishedOdds
  const moved = from != null && Math.abs(from - p.odds) >= 0.005

  return (
    <section className="hero-card" aria-label="Matchday spotlight">
      <MatchPitchBackdrop />
      <AnimatePresence mode="wait">
        <motion.div
          key={p.eventId}
          className="hero-inner"
          initial={reduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: 0.24, ease: EASE_OUT }}
        >
          <div>
            <div className="hero-top">
              <span className="hero-pill"><Icon d={ICONS.zap} size={12} />Spotlight · #{idx + 1} edge</span>
              <span className="hero-meta">{p.league} · {ko.day} {ko.time}</span>
              {top.length > 1 && (
                <span className="hero-nav">
                  <span className="hero-meta tnum">{idx + 1} / {top.length}</span>
                  <button type="button" aria-label="Previous spotlight" onClick={() => setIdx((i) => (i - 1 + top.length) % top.length)}>
                    <Icon d={ICONS.arrowLeft} size={14} />
                  </button>
                  <button type="button" aria-label="Next spotlight" onClick={() => setIdx((i) => (i + 1) % top.length)}>
                    <Icon d={ICONS.arrowRight} size={14} />
                  </button>
                </span>
              )}
            </div>

            <div className="hero-matchup">
              <div className="hero-vs">
                <TeamShield name={home} size={46} />
                <span>vs</span>
                <TeamShield name={away || home} size={46} />
              </div>
              <div className="hero-title">
                <Link to={`/match/${encodeURIComponent(p.eventId)}`}>{home} v {away}</Link>
                <div className="hero-forms">
                  <span>{p.confidenceLabel} confidence</span>
                  <span>·</span>
                  <span>Win chance {pct0(p.winProb)} · model {pct0(p.modelProb)}, bookmaker {pct0(p.bookProb)}</span>
                  {p.fair != null && <><span>·</span><span className="mono">Fair {fmtOdds(p.fair)}</span></>}
                </div>
              </div>
            </div>

            <div className="hero-pickbar">
              <div className="hero-pick-main">
                <b>{p.pick}</b>
                <span>{marketName(p.market)}{moved ? ` · moved from ${fmtOdds(from)}` : ''}</span>
              </div>
              <Link to={priceHref(p)} className="hero-odds" title="Price history and comparison">
                @ {fmtOdds(p.odds)}
              </Link>
              <div className="hero-acts">
                <AddButton p={p} size="sm" variant="hero" />
                <Link className="btn sm hero-btn-ghost" to={`/match/${encodeURIComponent(p.eventId)}`}>
                  Match analysis <Icon d={ICONS.arrowRight} size={14} />
                </Link>
              </div>
            </div>
          </div>

          <HeroGauge model={p.modelProb} book={p.bookProb} blended={p.winProb} edge={p.edge} />
        </motion.div>
      </AnimatePresence>
    </section>
  )
}

function Why({ p }: { p: FeedPick }) {
  return (
    <div className="why">
      <div>
        <h4>Why the model priced it here</h4>
        <ul className="factors-l">
          {(p.factors ?? []).map((f) => <li key={f.k}><span className="k">{f.k}</span><span className="tnum">{f.v}</span></li>)}
          {p.fair != null && <li><span className="k">Fair price</span><span className="tnum">{fmtOdds(p.fair)} · below this there’s no value</span></li>}
        </ul>
        {p.guard && <p className="guard"><Icon d={ICONS.shield} size={15} style={{ color: 'var(--pos)', flex: 'none' }} />{p.guard}</p>}
        <div className="why-acts">
          <Link className="btn sm" to={`/match/${encodeURIComponent(p.eventId)}`}>Open match page</Link>
          <Link className="btn sm" to={priceHref(p)}>Price history</Link>
          <AddButton p={p} />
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

function MatchCard({ p, open, topPick, onToggle }: { p: FeedPick; open: boolean; topPick?: boolean; onToggle: () => void }) {
  const [home, away] = splitFixture(p.fixture)
  const ko = kickoff(p.startTime)
  return (
    <article className={`card mcard${topPick ? ' top-pick' : ''}`}>
      <div className="mcard-head">
        <span className="mcard-league">{p.league}</span>
        <span className="mcard-ko tnum">{ko.day} · {ko.time}</span>
        <span className="mcard-edge tnum">{signedPct(p.edge)} edge</span>
      </div>

      <Link className="mcard-teams" to={`/match/${encodeURIComponent(p.eventId)}`}>
        <div className="mcard-team">
          <TeamShield name={home} size={28} />
          <b>{home}</b>
          <FormSquares form={p.formHome} />
        </div>
        <div className="mcard-team">
          <TeamShield name={away || home} size={28} />
          <b>{away}</b>
          <FormSquares form={p.formAway} />
        </div>
      </Link>

      <div className="mcard-pick">
        <div className="mcard-pick-l">
          <b>{p.pick}</b>
          <span>{marketName(p.market)}</span>
        </div>
        <div className="mcard-pick-r">
          <Price p={p} />
          <AddButton p={p} />
        </div>
      </div>

      <div className="mcard-metrics">
        <ModelBook model={p.modelProb} book={p.bookProb} blended={p.winProb} />
        <div className="mcard-conf">
          <ConfBars level={p.confidence} />
          <span>{p.confidenceLabel}</span>
        </div>
      </div>

      <div className="mcard-foot">
        <button className="btn ghost sm" type="button" onClick={onToggle} aria-expanded={open} style={{ padding: '0 8px' }}>
          <Icon d={ICONS.chevron} size={15} className={`chev${open ? ' open' : ''}`} style={{ transform: open ? 'rotate(180deg)' : undefined }} />
          {open ? 'Hide reasoning' : 'Why this pick?'}
        </button>
        <Link className="btn ghost sm" to={`/match/${encodeURIComponent(p.eventId)}`} style={{ padding: '0 8px' }}>
          Match <Icon d={ICONS.arrowRight} size={14} />
        </Link>
      </div>
      <SmoothCollapse open={open}><Why p={p} /></SmoothCollapse>
    </article>
  )
}

function Row({ p, open, topPick, onToggle }: { p: FeedPick; open: boolean; topPick?: boolean; onToggle: () => void }) {
  const ko = kickoff(p.startTime)
  const [home, away] = splitFixture(p.fixture)
  return (
    <div className={`pred-row${open ? ' open' : ''}${topPick ? ' top-pick' : ''}`}>
      <div className="pred-grid" onClick={onToggle}>
        <div className="ko"><b className="tnum">{ko.time}</b><span>{ko.day}</span><span className="lg">{p.league}</span></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
          <Link className="fx-name ptable-team" to={`/match/${encodeURIComponent(p.eventId)}`} onClick={(e) => e.stopPropagation()}>
            <TeamShield name={home} size={22} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{home} v {away}</span>
          </Link>
          <span className="t2" style={{ fontSize: 13 }}>
            {p.pick} <span className="t3">· {marketName(p.market)}</span>
            {topPick && <span className="badge b-pos" style={{ marginLeft: 6, height: 18, fontSize: 11 }}>Top edge</span>}
          </span>
        </div>
        <Price p={p} />
        <ModelBook model={p.modelProb} book={p.bookProb} blended={p.winProb} />
        <span className="edge-big tnum pos">{signedPct(p.edge)}</span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <ConfBars level={p.confidence} /><span className="t2" style={{ fontSize: 12 }}>{p.confidenceLabel}</span>
        </div>
        <AddButton p={p} />
        <button type="button" className="btn ghost sm icon" aria-expanded={open} aria-label={open ? 'Hide reasoning' : 'Why this pick?'}
          onClick={(e) => { e.stopPropagation(); onToggle() }}>
          <Icon d={ICONS.chevron} size={16} className="chev" />
        </button>
      </div>
      <SmoothCollapse open={open}><Why p={p} /></SmoothCollapse>
    </div>
  )
}

export default function Predictions() {
  const { scanVersion, startScan, status } = useStatus()
  const admin = !!useAuth().user?.admin
  const nav = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [feed, setFeed] = useState<Feed | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [day, setDay] = useState<Day>('all')
  const [league, setLeague] = useState(() => searchParams.get('league') || 'all')
  const [market, setMarket] = useState('all')
  const [minConf, setMinConf] = useState(1)
  const [rank, setRank] = useState<'edge' | 'conf'>('edge')
  const [view, setView] = useState<'cards' | 'table'>(() => (localStorage.getItem('booker.predView') === 'table' ? 'table' : 'cards'))
  const [openId, setOpenId] = useState<string | null>(null)
  const toast = useToast()

  useEffect(() => {
    const q = searchParams.get('league')
    if (q) setLeague(q)
  }, [searchParams])

  const pickLeague = (next: string) => {
    setLeague(next)
    if (next === 'all') {
      if (searchParams.has('league')) { const p = new URLSearchParams(searchParams); p.delete('league'); setSearchParams(p, { replace: true }) }
    } else {
      setSearchParams({ league: next }, { replace: true })
    }
  }
  const changeView = (v: 'cards' | 'table') => {
    setView(v)
    try { localStorage.setItem('booker.predView', v) } catch { /* private mode */ }
  }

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
  const edgeBars = useMemo(() => rows.slice(0, 7).map((p) => (p.edge ?? 0) * 100), [rows])
  const tickerItems = useMemo<TickerItem[]>(() => {
    const items: TickerItem[] = []
    pub.slice(0, 10).forEach((p) => {
      const moved = p.publishedOdds != null && Math.abs(p.publishedOdds - p.odds) >= 0.005
      const down = moved && p.odds < (p.publishedOdds as number)
      const [h, a] = splitFixture(p.fixture)
      items.push({
        id: p.eventId,
        label: `${h.split(' ')[0]} v ${a.split(' ')[0]}`,
        detail: `${p.pick} @ ${fmtOdds(p.odds)}`,
        badge: moved ? `${down ? '▼' : '▲'} ${fmtOdds(p.publishedOdds)}` : signedPct(p.edge),
        tone: moved ? (down ? 'wrn' : 'pos') : 'pos',
        href: moved ? priceHref(p) : `/match/${encodeURIComponent(p.eventId)}`,
      })
    })
    return items
  }, [pub])

  const rec = feed?.record
  const bt = useBacktest()
  const running = !!status?.scan.running
  const today = new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <>
      <MarketTicker items={tickerItems} onSelect={(href) => nav(href)} />

      <PageHead
        eyebrow={<>{today}{feed?.fixtures != null && <> · {feed.fixtures} fixtures scanned</>}</>}
        title="Value predictions"
        sub="Every pick comes from the model, and every pick is graded in public, including the ones it held back.">
        <span className="t3" style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className="ok-dot" style={{ width: 6, height: 6 }} />Updated {ago(feed?.finishedMs)}
        </span>
        <button className="btn" type="button" disabled={!rows.length} onClick={async () => {
          const text = `booker value predictions, ${today}\n` + rows.slice(0, 5).map((p) => `${p.fixture}: ${p.pick} @ ${fmtOdds(p.odds)} (edge ${signedPct(p.edge)})`).join('\n')
          try { await navigator.clipboard.writeText(text); toast('Top predictions copied to share', 'ok') } catch { toast('Couldn’t copy', 'err') }
        }}><Icon d={ICONS.share} size={16} />Share</button>
        {admin && (
          <button className="btn pri" type="button" disabled={running} onClick={() => startScan()}>
            {running ? 'Scanning…' : <>Run a scan <span className="kbd">⌘↵</span></>}
          </button>
        )}
      </PageHead>

      {err && <div className="note-box neg">{err}</div>}
      {feed?.paused && <div className="note-box"><b>Publishing is paused.</b> {feed.paused.reason || 'New picks are hidden while the team checks something.'} Settled records stay public.</div>}
      <ScanPanel />
      {status?.scan.error && !running && <div className="note-box neg">The last scan failed: {status.scan.error}. The previous predictions are still shown.</div>}

      {rows.length > 0 && <MatchdayHero picks={rows} />}

      <section className="grid-stats four stagger" aria-label="Summary">
        <StatCard
          k="Published"
          icon={ICONS.zap}
          v={<><NumberRoll value={rows.length} format={(n) => String(Math.round(n))} ms={380} /> <small>of {feed?.fixtures ?? 0} scanned</small></>}
          spark={feed?.fixtures ? <MiniRatio a={rows.length / Math.max(1, rows.length + held.length)} /> : undefined}
          s={`${held.length} held back by the caution rules`}
        />
        <StatCard
          k="Average edge"
          icon={ICONS.trendUp}
          tone="pos"
          v={avgEdge == null ? '–' : <NumberRoll value={avgEdge} format={(n) => signedPct(n)} ms={420} />}
          spark={edgeBars.length > 1 ? <MiniBars values={edgeBars} /> : undefined}
          s="Model price vs bookmaker price"
          help="Edge = the model’s win chance × the odds − 1. +6% means that, if the model is right, every ₦100 staked returns ₦106 on average."
        />
        <StatCard
          k="Hit rate · last 30 days"
          icon={ICONS.target}
          v={rec?.hitRate == null ? '–' : <><NumberRoll value={rec.hitRate} format={pct0} ms={480} /> <small>vs {pct0(rec.expected)} expected</small></>}
          spark={rec?.hitRate != null ? <MiniRatio a={rec.hitRate} b={rec.expected ?? undefined} /> : undefined}
          s={rec?.settled ? `${rec.won} won · ${rec.lost} lost in the last 30 days` : 'No predictions settled in the last 30 days'}
        />
        <StatCard
          k="Profit · last 30 days"
          icon={ICONS.record}
          tone={rec && rec.profit < 0 ? 'neg' : rec?.settled ? 'pos' : ''}
          v={rec?.settled ? <><NumberRoll value={rec.profit} format={(n) => units(n)} ms={480} /> <small>units</small></> : '–'}
          s={rec?.worstWeek != null ? `1 unit per pick · worst week ${units(rec.worstWeek)}` : '1 unit staked on every published pick'}
          help="Profit if you’d staked 1 unit on every published prediction at the odds shown when it was published. Losses count in full."
        />
      </section>

      {/* Until the live record has enough settled picks to mean much, show the replay test instead. */}
      {bt && (rec?.settled ?? 0) < 50 && <BacktestProof bt={bt} title={rec?.settled ? `Only ${rec.settled} live picks settled so far · tested on past matches` : 'No live picks settled yet · tested on past matches'} />}

      <section className="filters" aria-label="Filters">
        <Seg<Day> label="Day" value={day} onChange={setDay} options={[['all', 'All'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['weekend', 'Weekend']]} />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`chip${league === 'all' ? ' on' : ''}`} onClick={() => pickLeague('all')}>All leagues</button>
          {leagues.map((l) => <button key={l} type="button" className={`chip${league === l ? ' on' : ''}`} onClick={() => pickLeague(l)}>{l}</button>)}
          {league !== 'all' && !leagues.includes(league) && (
            <button type="button" className="chip on" onClick={() => pickLeague('all')}>{league} ×</button>
          )}
        </div>
        <select className="pick-sel" value={market} onChange={(e) => setMarket(e.target.value)} aria-label="Market">
          {MARKETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className="pick-sel" value={minConf} onChange={(e) => setMinConf(+e.target.value)} aria-label="Confidence">
          <option value={1}>Any confidence</option><option value={3}>Medium+</option><option value={4}>High+</option>
        </select>
        <span className="grow" />
        <Seg label="Rank by" value={rank} onChange={setRank} options={[['edge', 'Edge'], ['conf', 'Confidence']]} />
        {/* Phones always get cards, so the switch would only mislead there. */}
        <span className="layout-toggle">
          <Seg<'cards' | 'table'> label="Layout" value={view} onChange={changeView} options={[
            ['cards', <span key="c" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Icon d={ICONS.grid} size={13} />Cards</span>],
            ['table', <span key="t" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Icon d={ICONS.list} size={13} />Table</span>],
          ]} />
        </span>
      </section>

      {!feed && !err ? (
        <section className="mfeed-grid">
          {[0, 1, 2, 3].map((i) => <div key={i} className="sk" style={{ height: 220, borderRadius: 14 }} />)}
        </section>
      ) : !pub.length ? (
        <section className="card">
          <EmptyState scene="radar" title={running ? 'The first scan is running' : 'No predictions yet'}>
            <p>{running ? 'Predictions appear here as soon as it finishes, usually within a minute.'
              : 'booker scans every upcoming top-league match, prices it, and publishes only the picks with clear value. Run a scan to see today’s.'}</p>
            {!running && admin && <button className="btn pri" type="button" onClick={() => startScan()}>Run a scan</button>}
          </EmptyState>
        </section>
      ) : !rows.length ? (
        <section className="card">
          <EmptyState title="Nothing matches these filters">
            <p>{pub.length} prediction{pub.length === 1 ? '' : 's'} published in this scan. Try another day, league or market.</p>
            <button className="btn" type="button" onClick={() => { setDay('all'); pickLeague('all'); setMarket('all'); setMinConf(1) }}>Clear filters</button>
          </EmptyState>
        </section>
      ) : view === 'cards' ? (
        <section className="mfeed-grid stagger" aria-label="Predictions">
          {rows.map((p, idx) => (
            <MatchCard
              key={p.eventId}
              p={p}
              topPick={rank === 'edge' && idx === 0 && (p.edge ?? 0) >= 0.08}
              open={openId === p.eventId}
              onToggle={() => setOpenId((o) => (o === p.eventId ? null : p.eventId))}
            />
          ))}
        </section>
      ) : (
        <>
          <section className="card ptable" aria-label="Predictions" style={{ overflowX: 'auto' }}>
            <div style={{ minWidth: 860 }}>
              <div className="pred-grid pred-head eyebrow">
                <span>Kick-off</span><span>Fixture · pick</span><span>Odds</span><Legend short />
                <span>Edge</span><span>Confidence</span><span /><span />
              </div>
              <div className="stagger">
                {rows.map((p, idx) => (
                  <Row key={p.eventId} p={p} topPick={rank === 'edge' && idx === 0 && (p.edge ?? 0) >= 0.08}
                    open={openId === p.eventId} onToggle={() => setOpenId((o) => (o === p.eventId ? null : p.eventId))} />
                ))}
              </div>
            </div>
          </section>
          <section className="pcards stagger">
            {rows.map((p, idx) => (
              <MatchCard
                key={p.eventId}
                p={p}
                topPick={rank === 'edge' && idx === 0 && (p.edge ?? 0) >= 0.08}
                open={openId === p.eventId}
                onToggle={() => setOpenId((o) => (o === p.eventId ? null : p.eventId))}
              />
            ))}
          </section>
        </>
      )}

      {(feed?.withdrawn ?? []).filter((w) => w.noLongerValue).length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="sec-h">
            <h2>No longer value</h2>
            <span className="t3" style={{ fontSize: 13 }}>Published earlier, but the price has fallen below fair, so booker withdrew them. They still count in the record from the moment they were published.</span>
          </div>
          <div className="held-grid stagger">
            {(feed?.withdrawn ?? []).filter((w) => w.noLongerValue).map((w) => (
              <Link key={`${w.eventId}${w.outcomeId}`} className="held" to={priceHref(w)} style={{ textDecoration: 'none', color: 'var(--tx)' }}>
                <span className="t3" style={{ fontSize: 12 }}>{kickoff(w.startMs).day} · {kickoff(w.startMs).time} · {w.league}</span>
                <b>{w.fixture.replace(' vs ', ' v ')}</b>
                <span className="t2" style={{ fontSize: 13 }}>{w.pick} · <span className="mono">{fmtOdds(w.publishedOdds)} → {fmtOdds(w.odds)}</span> · fair {fmtOdds(w.fair)}</span>
                <span className="why-l">Withdrawn: the price is now worse than fair.</span>
              </Link>
            ))}
          </div>
        </section>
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
                <span className="t2" style={{ fontSize: 13 }}>{p.pick} @ <span className="mono">{fmtOdds(p.odds)}</span> · win chance {pct0(p.winProb)} (model {pct0(p.modelProb)}, book {pct0(p.bookProb)})</span>
                <span className="why-l">{p.reason}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </>
  )
}
