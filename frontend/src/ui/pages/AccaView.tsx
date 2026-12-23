// 01-ready-made-accumulators and 02-one-accumulator-opened. A ticket is a coloured card with its total
// odds in a turning shape, its legs, and one button. Everything on it is from /api/accumulators: booker
// never shows a chance, an edge or a stake it did not compute.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { pickWin } from '../../lib/slip'
import { fmtOdds, fmtTotal } from '../../lib/format'
import { kickTime, matchHref, splitTeams } from '../../lib/feed'
import type { Pick, Ticket } from '../../lib/types'
import { Card, Chip, ProbBar, btn } from '../parts'
import { clipPath, type ShapeName } from '../shapes'

const ROUND: ShapeName[] = ['cookie', 'sunny', 'burst', 'penta']
import { CrestPair } from './Picks'
import { TeamNews } from './TeamNews'

export type AccaTicket = Ticket & { selections: (Pick & { confidence?: number })[]; offTarget?: boolean }

/** Double, Treble, Four-fold... the names people actually use. */
export function foldName(legs: number): string {
  const names = ['', 'Single', 'Double', 'Treble', 'Four-fold', 'Five-fold', 'Six-fold', 'Seven-fold', 'Eight-fold']
  return names[legs] ?? `${legs}-fold`
}

const TONES = [
  { bg: 'bg-lime', fg: 'text-ink', ring: 'var(--color-deep)', ringFg: '#FFFFFF' },
  { bg: 'bg-mint', fg: 'text-ink', ring: 'var(--color-deep)', ringFg: '#FFFFFF' },
  { bg: 'bg-amber', fg: 'text-amber-ink', ring: 'var(--color-deep)', ringFg: '#FFFFFF' },
  { bg: 'bg-deep', fg: 'text-white', ring: 'var(--color-lime)', ringFg: 'var(--color-deep)' },
]

/** The total odds inside one of booker's shapes, turning slowly. */
export function OddsBadge({ odds, size = 112, background, color }: {
  odds: number; size?: number; background: string; color: string
}) {
  // Only the rounder shapes, because the total has to sit inside one and still be read at a glance.
  const shape = ROUND[Math.round(odds * 100) % ROUND.length]
  const text = fmtTotal(odds)
  const fontSize = Math.round(Math.min(size * 0.26, (size * 0.58) / Math.max(3, text.length) * 1.6))
  return (
    <div className="relative flex-none bk-pop" style={{ width: size, height: size }}>
      <div aria-hidden="true" className="absolute inset-0 bk-spin" style={{ clipPath: clipPath(shape), background }} />
      <div className="absolute inset-0 flex items-center justify-center font-black leading-none tracking-[-0.03em] tabular-nums"
        style={{ color, fontSize }}>
        {text}
      </div>
    </div>
  )
}

export function AccaCard({ t, i = 0, onOpen, onCode, busy, children }: {
  t: AccaTicket; i?: number; onOpen?: () => void; onCode?: () => void; busy?: boolean; children?: React.ReactNode
}) {
  const tone = TONES[i % TONES.length]
  return (
    <section className={`flex flex-col rounded-feature p-6 bk-rise ${tone.bg} ${tone.fg}`}
      style={{ animationDelay: `${Math.min(i, 6) * 0.06}s` }}>
      <div className="mb-3.5 flex items-center" style={{ gap: 18 }}>
        <OddsBadge odds={t.totalOdds} size={96} background={tone.ring} color={tone.ringFg} />
        <div className="min-w-0">
          <h2 className="text-[30px] font-black leading-[34px] tracking-[-0.04em]">
            {onOpen
              ? <button type="button" onClick={onOpen} className="text-left">{t.label ?? foldName(t.legs)}</button>
              : (t.label ?? foldName(t.legs))}
          </h2>
          <div className="text-[17px] font-semibold">
            {t.legs} match{t.legs === 1 ? '' : 'es'}
            {t.modelWinProb != null && `, ${Math.round(t.modelWinProb * 100)}% chance`}
          </div>
          {t.offTarget && <Chip tone="amber">Off target</Chip>}
        </div>
      </div>

      <ul className="flex flex-col">
        {t.selections.map((p) => {
          const [home, away] = splitTeams(p.fixture)
          return (
            <li key={`${p.eventId}-${p.outcomeId}`} className="flex items-center gap-3 py-[7px]">
              <CrestPair home={home} away={away} homeId={p.homeId as string} awayId={p.awayId as string} size={36} />
              <div className="min-w-0 flex-1 leading-[1.3]">
                <div className="truncate font-extrabold">{p.pick}</div>
                <Link to={matchHref(p.eventId)} className="block truncate text-[15px] font-medium no-underline">
                  {home} v {away}
                </Link>
              </div>
              <strong className="flex-none text-lg font-black tabular-nums">{fmtOdds(p.odds)}</strong>
            </li>
          )
        })}
      </ul>

      <div className="min-h-3.5 flex-1" />

      {children ?? (
        <div className="flex gap-2">
          <button type="button" onClick={onCode} disabled={busy}
            className={`${btn('primary', 'lg')} flex-1 ${tone.bg === 'bg-deep' ? 'bg-lime text-deep' : ''}`}>
            {busy ? 'Getting your code…' : 'Get code'}
          </button>
          {onOpen && (
            <button type="button" onClick={onOpen}
              className={btn('secondary', 'lg', tone.bg === 'bg-deep' ? 'bg-deep-light text-white' : 'bg-panel')}>
              Open
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** 02: one accumulator with every leg's numbers, the summary, and the stake. */
export function AccaDetail({ t, onBack, children }: {
  t: AccaTicket; onBack: () => void; children?: React.ReactNode
}) {
  const [news, setNews] = useState(false)
  const outside = t.selections.filter((p) => p.rulesNote || ((p.confidence as number | undefined) ?? 3) < 3)
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em] bk-rise">
          {t.legs} match accumulator
        </h1>
        <button type="button" onClick={onBack} className={btn('secondary', 'md')}>All accumulators</button>
      </div>

      <div className="flex flex-col gap-4">
        {t.selections.map((p) => {
          const [home, away] = splitTeams(p.fixture)
          return (
            <Card key={`${p.eventId}-${p.outcomeId}`}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <CrestPair home={home} away={away} homeId={p.homeId as string} awayId={p.awayId as string} size={42} />
                <div className="min-w-0" style={{ flex: '1 1 260px' }}>
                  <div className="text-[21px] font-extrabold tracking-[-0.02em]">{p.pick}</div>
                  <Link to={matchHref(p.eventId)} className="font-medium text-ink-soft no-underline">
                    {home} v {away}, {new Date(p.startTime).toLocaleDateString([], { weekday: 'short' })} {kickTime(p.startTime)}
                  </Link>
                </div>
                {p.edge != null && (
                  <Chip tone={p.edge >= 0.05 ? 'lime' : 'quiet'}>
                    {p.edge >= 0 ? '+' : ''}{Math.round(p.edge * 100)}%
                  </Chip>
                )}
                <strong className="text-2xl font-black tabular-nums">{fmtOdds(p.odds)}</strong>
              </div>
              {p.rulesNote && <p className="mt-2 font-semibold text-ink-soft">{p.rulesNote}</p>}
              <div className="mt-3 grid gap-2">
                <ProbBar label="booker" value={pickWin(p)} />
                <ProbBar label="Stats only" value={p.modelProb} tone="var(--color-deep)" />
                <ProbBar label="SportyBet" value={p.bookProb} tone="#8AA394" />
              </div>
            </Card>
          )
        })}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          <OddsBadge odds={t.totalOdds} size={124} background="var(--color-deep)" color="var(--color-lime)" />
          <div style={{ flex: '1 1 220px' }}>
            <div className="text-2xl font-black tracking-[-0.03em]">
              {t.modelWinProb == null ? '–' : `${Math.round(t.modelWinProb * 100)}% chance`}
            </div>
            <div className="font-semibold text-ink-soft">
              {t.bookWinProb == null ? 'SportyBet has no price for the whole ticket'
                : `SportyBet's price says ${Math.round(t.bookWinProb * 100)}%`}
            </div>
          </div>
          <dl className="flex flex-wrap gap-x-10 gap-y-3">
            <div>
              <dt className="font-semibold text-ink-soft">Matches</dt>
              <dd className="text-xl font-black tabular-nums">{t.legs}</dd>
            </div>
            <div>
              <dt className="font-semibold text-ink-soft">Average edge</dt>
              <dd className="text-xl font-black tabular-nums">
                {t.avgEdge == null ? '–' : `${t.avgEdge >= 0 ? '+' : ''}${(t.avgEdge * 100).toFixed(1)}%`}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-ink-soft">Return per ₦100</dt>
              <dd className="text-xl font-black tabular-nums">
                {t.expectedReturn == null ? '–' : `₦${Math.round(100 * (1 + t.expectedReturn))}`}
              </dd>
            </div>
          </dl>
        </div>
      </Card>

      {children}

      {outside.length > 0 && (
        <p className="rounded-panel bg-amber px-5 py-4 font-semibold text-amber-ink">
          <strong className="font-extrabold">
            {outside.length} of {t.selections.length} {outside.length === 1 ? 'is' : 'are'} outside booker's own rules.
          </strong>{' '}
          A longer ticket allows smaller edges. Each one is marked above.
        </p>
      )}

      {!news && (
        <button type="button" onClick={() => setNews(true)} className={`${btn('secondary', 'md')} self-start`}>
          Read the news on all {t.legs}
        </button>
      )}
      {news && (
        <div className="flex flex-col gap-4">
          {t.selections.map((p) => <TeamNews key={`${p.eventId}-${p.outcomeId}`} p={p} />)}
        </div>
      )}
    </div>
  )
}
