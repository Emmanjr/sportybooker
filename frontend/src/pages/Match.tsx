// One fixture in depth: booker's pick, every market with the model's verdict, ratings, likely scores, form,
// head-to-head, what's at stake in the table, and the AI news briefing.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'motion/react'
import { ConfBars, EmptyState, FormSquares, Q, initials, kickoff, pct0, signedPct } from '../components/bk'
import { EASE_OUT, MatchPitchBackdrop, ScoreFlip, TeamShield, useBookerReducedMotion } from '../components/motion'
import { PostToX } from '../components/PostToX'
import { ResearchPanel } from '../components/Research'
import { api, errorText } from '../lib/api'
import { fmtOdds } from '../lib/format'
import type { Pick } from '../lib/types'
import { AddButton, singleTicket, type FeedPick } from './Predictions'

interface MarketRow extends Pick { marketName: string; verdict: string; reason?: string | null; winProb: number }
interface TeamInfo { form: string; games: number; scored: number; conceded: number }
interface Stake { pos: number; teams: number; points: number; played: number; zone: string | null; score: number | null; label: string | null; detail: string | null }
interface MatchData {
  eventId: string; home: string; away: string; league: string; startTime: string | null; live: boolean; matchStatus: string
  score: string | null; playedSeconds: string | null; markets: MarketRow[]; published: FeedPick | null; held: FeedPick | null
  homeTeam: TeamInfo | null; awayTeam: TeamInfo | null
  ratings: { home: { attack: number; defence: number }; away: { attack: number; defence: number } } | null
  expectedGoals: [number, number] | null; scores: { score: string; p: number }[]; scoresCover: number
  h2h: { ms: number; home: string; away: string; score: string }[]; stake: Stake[]
}

const VERDICT: Record<string, string> = {
  'Value · published': 'b-pos', Value: 'b-pos', 'Held back': 'b-wrn', 'Too good to trust': 'b-wrn', Fair: 'b-neu', 'No value': 'b-neu', 'Not rated': 'b-neu',
}

function useCountdown(iso: string | null) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 30000); return () => window.clearInterval(id) }, [])
  if (!iso) return null
  const ms = Date.parse(iso) - now
  if (ms <= 0) return null
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000)
  return h >= 24 ? `in ${Math.floor(h / 24)} d ${h % 24} h` : `in ${h} h ${m} min`
}

function RatingBar({ label, v }: { label: string; v: number }) {
  const reduced = useBookerReducedMotion()
  // 1.00 = league average; the bar runs from 0.5 to 1.5 with average in the middle.
  const w = Math.max(0, Math.min(1, (v - 0.5) / 1.0)) * 100
  return (
    <div className="rbar">
      <span className="t2">{label}</span>
      <div className="trk">
        <motion.span
          className={v >= 1 ? 'fm' : 'fb'}
          style={{ width: `${w}%`, transformOrigin: 'left' }}
          initial={reduced ? false : { scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.5, ease: EASE_OUT }}
        />
        <span className="avg" />
      </div>
      <b className="tnum" style={{ textAlign: 'right' }}>{v.toFixed(2)}</b>
    </div>
  )
}

export default function Match({ eventId }: { eventId: string }) {
  const [d, setD] = useState<MatchData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [key, setKey] = useState(0)
  const reduced = useBookerReducedMotion()
  useEffect(() => {
    let live = true
    setD(null); setErr(null)
    api<MatchData>(`/api/match/${encodeURIComponent(eventId)}`).then((x) => live && setD(x)).catch((e) => live && setErr(errorText(e)))
    return () => { live = false }
  }, [eventId, key])
  const countdown = useCountdown(d?.startTime ?? null)

  const crumb = <><Link to="/predictions">Predictions</Link><span>/</span><span>{d ? `${d.home} vs ${d.away}` : 'Match'}</span></>
  if (err) return (
    <>
      <nav className="crumb">{crumb}</nav>
      <section className="card"><EmptyState title="Couldn’t load this match"><p>{err}</p>
        <button className="btn" type="button" onClick={() => setKey((k) => k + 1)}>Try again</button></EmptyState></section>
    </>
  )
  if (!d) return (
    <>
      <nav className="crumb">{crumb}</nav>
      <div className="sk" style={{ height: 140, borderRadius: 12 }} />
      <div className="sk" style={{ height: 64, borderRadius: 12 }} />
      <div className="sk" style={{ height: 360, borderRadius: 12 }} />
    </>
  )

  const ko = kickoff(d.startTime)
  const pick = d.published
  const pickRow = pick ? d.markets.find((m) => m.verdict === 'Value · published') : null
  const asPick: Pick = pick ?? (d.markets[0] as Pick)

  return (
    <>
      <nav className="crumb" aria-label="Breadcrumb">{crumb}</nav>
      <section className="card mh mh-pitch">
        <MatchPitchBackdrop />
        <div className="team">
          <TeamShield name={d.home} size={52} /><b>{d.home}</b>
          {d.homeTeam && <FormSquares form={d.homeTeam.form} />}
        </div>
        <div className="mid">
          <span className="eyebrow">{d.league}</span>
          {d.live && d.score ? (
            <>
              <ScoreFlip score={d.score.replace(':', '–')} className="score tnum" />
              <span className="badge b-solid-neg"><span className="live-dot" style={{ background: 'currentColor' }} />{d.matchStatus || 'Live'}{d.playedSeconds ? ` · ${d.playedSeconds.split(':')[0]}'` : ''}</span>
            </>
          ) : (
            <>
              <span className="score tnum" style={{ fontSize: 28 }}>{ko.time}</span>
              <span className="t2">{ko.day}{countdown ? ` · ${countdown}` : ''}</span>
            </>
          )}
          {d.expectedGoals && <span className="t3" style={{ fontSize: 12 }}>Expected goals <b className="tnum" style={{ color: '#FFFFFF' }}>{d.expectedGoals[0].toFixed(1)} – {d.expectedGoals[1].toFixed(1)}</b></span>}
        </div>
        <div className="team away">
          <TeamShield name={d.away} size={52} /><b>{d.away}</b>
          {d.awayTeam && <FormSquares form={d.awayTeam.form} />}
        </div>
      </section>

      {pick ? (
        <section className="bpick spotlight-card" aria-label="booker's pick">
          <div><div className="k">booker’s pick</div><div className="v">{pick.pick} <span className="mono t2" style={{ fontSize: 15 }}>@ {fmtOdds(pick.odds)}</span></div><div className="t3" style={{ fontSize: 12 }}>{pick.market}</div></div>
          <div><div className="k">Win chance</div><div className="v tnum">{pct0(pick.winProb)}</div><div className="t3" style={{ fontSize: 11.5 }}>model + bookmaker</div></div>
          <div><div className="k">Model alone</div><div className="v tnum t2">{pct0(pick.modelProb)}</div></div>
          <div><div className="k">Bookmaker</div><div className="v tnum t2">{pct0(pick.bookProb)}</div></div>
          <div><div className="k">Edge</div><span className="badge b-pos tnum" style={{ fontSize: 14, height: 26 }}>{signedPct(pick.edge)}</span></div>
          <div><div className="k">Confidence</div><span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><ConfBars level={pick.confidence} />{pick.confidenceLabel}</span></div>
          <span style={{ flex: 1 }} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <AddButton p={pick} />
            <PostToX t={singleTicket(pick)} />
          </div>
        </section>
      ) : d.held ? (
        <div className="note-box wrn"><b>No published pick.</b> The model found value on {d.held.pick} @ {fmtOdds(d.held.odds)}, but held it back: {d.held.reason}</div>
      ) : (
        <div className="note-box">No published pick for this match: the model doesn’t see clear value in any market{d.live ? ', and it has started' : ''}.</div>
      )}

      <div className="m-cols">
        <div>
          <section className="card" aria-label="Every market">
            <div style={{ padding: '14px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: 17 }}>Every market</h2>
              <span className="t3" style={{ fontSize: 12 }}>Model first, then the bookmaker. Goals: main lines plus any line with value.</span>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Market</th><th>Selection</th><th className="r">Model</th><th className="r">Bookmaker</th><th className="r">Odds</th><th className="r">Edge</th><th>Verdict</th><th className="r">Slip</th></tr></thead>
                <tbody>
                  {d.markets.map((m) => (
                    <tr key={`${m.marketId}-${m.specifier}-${m.outcomeId}`} className={m === pickRow ? 'hl' : ''}>
                      <td className="t2">{m.marketName}</td>
                      <td style={{ fontWeight: 600 }}>{m.pick}</td>
                      <td className="r tnum" style={{ fontWeight: 700 }}>{pct0(m.modelProb)}</td>
                      <td className="r tnum t2">{pct0(m.bookProb)}</td>
                      <td className="r mono">{fmtOdds(m.odds)}</td>
                      <td className={`r tnum ${m.edge != null && m.edge > 0 ? 'pos' : 't3'}`}>{signedPct(m.edge)}</td>
                      <td><span className={`badge ${VERDICT[m.verdict] ?? 'b-neu'}`} title={m.reason ?? undefined}>{m.verdict}</span></td>
                      <td className="r">{!d.live && <AddButton p={m} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20 }}>
            <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3 style={{ fontSize: 15, display: 'flex', gap: 6, alignItems: 'center' }}>Team ratings <Q>Fitted to the whole league season, counting each goal against how strong the opponent was. 1.00 is league average; recent games count more.</Q></h3>
              {d.ratings ? (
                <>
                  <RatingBar label={`${initials(d.home)} attack`} v={d.ratings.home.attack} />
                  <RatingBar label={`${initials(d.home)} defence`} v={d.ratings.home.defence} />
                  <RatingBar label={`${initials(d.away)} attack`} v={d.ratings.away.attack} />
                  <RatingBar label={`${initials(d.away)} defence`} v={d.ratings.away.defence} />
                  <span className="t3" style={{ fontSize: 12 }}>1.00 = league average. Higher defence = fewer goals conceded.</span>
                </>
              ) : <span className="t3" style={{ fontSize: 13 }}>Not enough league games this season to rate both teams.</span>}
            </section>
            <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h3 style={{ fontSize: 15 }}>Most likely scores</h3>
              {d.scores.length ? (
                <>
                  <div className="scores">{d.scores.map((s) => <div key={s.score}><b className="tnum">{s.score}</b><span className="t3 tnum" style={{ fontSize: 12 }}>{pct0(s.p)}</span></div>)}</div>
                  <span className="t3" style={{ fontSize: 12 }}>These six cover {pct0(d.scoresCover)} of outcomes.</span>
                </>
              ) : <span className="t3" style={{ fontSize: 13 }}>No score model for this match.</span>}
            </section>
          </div>

          {(d.homeTeam || d.awayTeam) && (
            <section className="card" style={{ padding: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
              {([[d.home, d.homeTeam], [d.away, d.awayTeam]] as [string, TeamInfo | null][]).map(([name, t]) => t && (
                <div key={name} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span className="eyebrow">{name} · last {t.games}</span>
                  <span className="big-num tnum" style={{ fontSize: 22 }}>{t.scored}–{t.conceded} <small>scored–conceded</small></span>
                  <FormSquares form={t.form} />
                </div>
              ))}
            </section>
          )}
        </div>

        <div>
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: 15 }}>AI news briefing</h3>
            </div>
            <div className="brief">{d.markets.length ? <ResearchPanel p={asPick} /> : <span className="t3">No markets to research.</span>}</div>
          </section>
          <section className="card" style={{ padding: 16 }}>
            <h3 style={{ fontSize: 15, marginBottom: 6 }}>What’s at stake</h3>
            {d.stake.length ? d.stake.map((s, i) => (
              <div key={i} className="stake-row">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <b>{i === 0 ? d.home : d.away}</b><span className="t2 tnum">#{s.pos} of {s.teams} · {s.points} pts</span>
                </div>
                {s.zone && <span className={`badge ${s.zone === 'relegation' ? 'b-neg' : s.zone === 'title' || s.zone === 'europe' || s.zone === 'promotion' ? 'b-pos' : 'b-neu'}`} style={{ alignSelf: 'flex-start' }}>{s.label}</span>}
                {s.score != null && (
                  <div className="stake-meter">
                    <motion.span
                      style={{ width: `${s.score * 100}%`, transformOrigin: 'left' }}
                      initial={reduced ? false : { scaleX: 0 }}
                      animate={{ scaleX: 1 }}
                      transition={{ duration: 0.5, ease: EASE_OUT }}
                    />
                  </div>
                )}
                {s.detail && <span className="t3" style={{ fontSize: 12 }}>{s.detail}</span>}
              </div>
            )) : <p className="t3" style={{ fontSize: 13 }}>No league table for this competition.</p>}
          </section>
          <section className="card" style={{ padding: 16 }}>
            <h3 style={{ fontSize: 15, marginBottom: 6 }}>Head-to-head</h3>
            {d.h2h.length ? (
              <table className="tbl" style={{ fontSize: 13 }}>
                <tbody>{d.h2h.map((m, i) => (
                  <tr key={i}><td className="t3">{new Date(m.ms).toLocaleDateString([], { month: 'short', year: 'numeric' })}</td>
                    <td className="wrap">{m.home} <b className="tnum">{m.score}</b> {m.away}</td></tr>
                ))}</tbody>
              </table>
            ) : <p className="t3" style={{ fontSize: 13 }}>No recent meetings.</p>}
          </section>
        </div>
      </div>
    </>
  )
}
