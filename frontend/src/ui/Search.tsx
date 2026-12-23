// 16-search and 17-search-nothing-found: the ⌘K overlay. Teams, leagues and fixtures from the last scan,
// plus the one thing people type a code into. Results come from /api/search; nothing is suggested that
// the scan does not know about.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { kickTime, matchHref, splitTeams } from '../lib/feed'
import { ClubBadge } from './ClubBadge'
import { CrestPair } from './pages/Picks'
import { btn } from './parts'

interface Hit {
  type: 'team' | 'league' | 'fixture'
  id: string; name: string; league?: string; fixtures?: number; startMs?: number
}

const href = (h: Hit) =>
  h.type === 'team' ? `/team/${encodeURIComponent(h.id)}`
    : h.type === 'fixture' ? matchHref(h.id)
      : `/predictions/all?league=${encodeURIComponent(h.id)}`

export function SearchOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [sel, setSel] = useState(0)
  const [busy, setBusy] = useState(false)
  const nav = useNavigate()
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) { setQ(''); setHits([]); setSel(0); return }
    const id = window.setTimeout(() => ref.current?.focus(), 40)
    return () => window.clearTimeout(id)
  }, [open])

  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); setBusy(false); return }
    let on = true
    setBusy(true)
    const id = window.setTimeout(() => {
      api<Hit[]>(`/api/search?q=${encodeURIComponent(q)}`)
        .then((h) => { if (on) { setHits(h); setSel(0) } })
        .catch(() => { if (on) setHits([]) })
        .finally(() => { if (on) setBusy(false) })
    }, 150)
    return () => { on = false; window.clearTimeout(id) }
  }, [q])

  if (!open) return null

  const go = (h: Hit) => { nav(href(h)); onClose() }
  const typed = q.trim()
  const code = /^[A-Za-z0-9]{4,12}$/.test(typed) && typed === typed.toUpperCase() && /\d/.test(typed)

  return (
    <div data-bk role="dialog" aria-modal="true" aria-label="Search"
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[8vh]"
      onKeyDown={(e) => {
        if (e.key === 'Escape') { onClose(); return }
        if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)) }
        if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)) }
        if (e.key === 'Enter' && hits[sel]) { e.preventDefault(); go(hits[sel]) }
      }}>
      <button type="button" aria-label="Close search" onClick={onClose}
        className="absolute inset-0" style={{ backgroundColor: 'var(--color-scrim)' }} />

      <div className="relative w-full max-w-[640px] overflow-hidden rounded-feature bg-panel shadow-lift bk-pop">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <input ref={ref} value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Search teams, leagues or fixtures" aria-label="Search"
            className="min-w-0 flex-1 bg-transparent text-xl font-semibold outline-none placeholder:text-ink-soft" />
          <kbd className="grid h-7 place-items-center rounded-[9px] bg-panel-quieter px-2 text-xs font-bold text-ink-soft">esc</kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {typed.length < 2 ? (
            <p className="px-3 py-4 font-medium text-ink-soft">Type at least two letters.</p>
          ) : hits.length > 0 ? (
            <ul>
              {hits.map((h, i) => {
                const [home, away] = h.type === 'fixture' ? splitTeams(h.name) : ['', '']
                return (
                  <li key={`${h.type}${h.id}`} role="option" aria-selected={i === sel}>
                    <button type="button" onMouseDown={(e) => { e.preventDefault(); go(h) }}
                      onMouseEnter={() => setSel(i)}
                      className={`flex w-full items-center gap-3.5 rounded-[22px] px-3 py-2.5 text-left ${
                        i === sel ? 'bg-panel-quiet' : ''
                      }`}>
                      {h.type === 'fixture'
                        ? <CrestPair home={home} away={away} size={36} />
                        : <ClubBadge name={h.name} teamId={h.type === 'team' ? h.id : undefined} size={36} />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-extrabold">{h.name}</span>
                        <span className="block truncate font-medium text-ink-soft">
                          {h.type === 'league' ? `League, ${h.fixtures ?? 0} fixtures`
                            : h.type === 'team' ? `Team${h.league ? `, ${h.league}` : ''}`
                              : `Match${h.startMs ? `, ${new Date(h.startMs).toLocaleDateString([], { weekday: 'short' })} ${kickTime(h.startMs)}` : ''}`}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          ) : busy ? (
            <p className="px-3 py-4 font-medium text-ink-soft">Looking…</p>
          ) : (
            <div className="px-3 py-4">
              <p className="text-lg font-extrabold">No match for "{typed}"</p>
              <p className="mt-1 font-medium text-ink-soft">
                booker searches the teams, leagues and fixtures in the last scan. A club that is not playing
                soon will not be here.
              </p>
            </div>
          )}
        </div>

        <div className="border-t border-line px-5 py-4">
          <button type="button" onClick={() => { nav(code ? `/check?code=${encodeURIComponent(typed)}` : '/check'); onClose() }}
            className={btn('secondary', 'md')}>
            {code ? `Check the code ${typed}` : 'Check a SportyBet code'}
          </button>
        </div>
      </div>
    </div>
  )
}
