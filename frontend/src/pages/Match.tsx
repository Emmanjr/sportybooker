// One fixture in depth, in the new design: booker's pick (or the one it held back, or neither), the team
// news behind it, every market SportyBet offers, past meetings, the ratings, the likely scores, and what
// each side has to play for. All of it from /api/match and /api/ai/explain.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { PostToX } from '../components/PostToX'
import { api, errorText } from '../lib/api'
import { basket, useBasket } from '../lib/basket'
import type { FeedPick } from '../lib/feed'
import { useToast } from '../lib/toast'
import type { Pick } from '../lib/types'
import {
  AtStake, EveryMarket, LikelyScores, MatchHead, PastGames, PickPanel, Ratings, WhyPanel,
  type MarketRow, type MatchData,
} from '../ui/pages/MatchView'
import { TeamNews } from '../ui/pages/TeamNews'
import { Blocks, Card, btn } from '../ui/parts'
import { singleTicket } from './Predictions'

export default function Match({ eventId }: { eventId: string }) {
  const [d, setD] = useState<MatchData | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  // The news risk is only known once the news panel has an answer, so the panel reports it back up.
  const [risk, setRisk] = useState<number | null>(null)
  const inSlip = useBasket()
  const toast = useToast()

  useEffect(() => {
    let live = true
    setD(null); setErr(null)
    api<MatchData>(`/api/match/${encodeURIComponent(eventId)}`)
      .then((x) => live && setD(x))
      .catch((e) => live && setErr(errorText(e)))
    return () => { live = false }
  }, [eventId, tries])

  const has = (p: Pick) =>
    inSlip.some((x) => x.eventId === p.eventId && x.outcomeId === p.outcomeId && x.marketId === p.marketId)
  const add = (p: Pick) => {
    if (has(p)) { basket.remove(p.eventId); return }
    const replaced = basket.get().some((x) => x.eventId === p.eventId)
    basket.add(p)
    toast(replaced ? 'Replaced the other pick from this match' : 'Added to your slip', 'ok')
  }

  // The team news is searched against a real pick, so it needs one. The published pick first, then the
  // held-back one, then whatever market booker rated best.
  const lead = useMemo<FeedPick | MarketRow | null>(
    () => d?.published ?? d?.held ?? d?.markets?.[0] ?? null, [d])
  const ids = (d?.published ?? d?.held ?? d?.markets?.[0]) as FeedPick | undefined

  if (err) {
    return (
      <div data-bk className="flex flex-col gap-5">
        <Card>
          <h1 className="text-[28px] font-black tracking-[-0.03em]">Couldn't load this match</h1>
          <p className="mt-2 font-medium text-ink-soft">{err}</p>
          <button type="button" onClick={() => setTries((n) => n + 1)} className={`${btn('primary', 'md')} mt-4`}>Try again</button>
        </Card>
      </div>
    )
  }

  if (!d) {
    return <div data-bk className="flex flex-col gap-4"><Blocks rows={1} height={220} /><Blocks rows={2} height={200} /></div>
  }

  return (
    <>
      <MatchHead d={d} homeId={ids?.homeId} awayId={ids?.awayId} />

      <div data-bk className="flex flex-col gap-5 pt-6">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex min-w-0 flex-col gap-4" style={{ flex: '999 1 640px' }}>
            <PickPanel d={d} onAdd={add} inSlip={has} />

            {risk != null && risk >= 0.5 && (
              <div className="flex flex-wrap items-center gap-4 rounded-[26px] bg-amber px-5 py-4 text-amber-ink bk-rise">
                <p className="min-w-0 flex-1 font-semibold">
                  <strong className="font-extrabold">Team news could change this.</strong>{' '}
                  Read what the news says before you take the price.
                </p>
              </div>
            )}

            {lead && <TeamNews p={lead} onRisk={setRisk} />}

            <EveryMarket rows={d.markets} onAdd={add} inSlip={has} />
            <PastGames h2h={d.h2h} />
          </div>

          <div className="flex min-w-0 flex-col gap-4" style={{ flex: '1 1 360px' }}>
            <WhyPanel d={d} />
            <LikelyScores scores={d.scores} cover={d.scoresCover} />
            <Ratings d={d} />
            <AtStake d={d} homeId={ids?.homeId} awayId={ids?.awayId} />
            {d.published && (
              <Card>
                <h2 className="mb-3 text-[22px] font-extrabold leading-7 tracking-[-0.02em]">Share this pick</h2>
                <PostToX t={singleTicket(d.published)} />
              </Card>
            )}
          </div>
        </div>

        <p className="pt-2 text-[15px] font-medium text-ink-soft">
          18+. Predictions are not guarantees. A booking code only reserves a betslip, it never places a bet.{' '}
          <Link to="/how" className="underline">How booker works</Link>
        </p>
      </div>
    </>
  )
}
