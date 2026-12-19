// "The model is working": the autonomous scan's live checklist, timer, log and a few tips while you wait.
import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useStatus } from '../lib/status'
import { Icon, ICONS } from './bk'
import { EASE_OUT, PitchRadarSVG, SmoothCollapse, useBookerReducedMotion } from './motion'

const TIPS = [
  ['Model before bookmaker', 'Every pick shows the model’s chance first, then what the bookmaker’s odds imply. The gap between them is the edge.'],
  ['Held back is still graded', 'Picks that fail a caution rule aren’t published, but they’re logged and settled too, so the record can’t be cherry-picked.'],
  ['Too good to trust', 'An edge above 20%, or a 25-point gap from the bookmaker, usually means the model is missing something. Those are held back.'],
  ['Long odds need more edge', 'Above 2.00, every extra point of odds needs 3 more points of edge before a pick is published.'],
  ['Confidence isn’t edge', 'Confidence drops for thin recent data, no league ratings, or a big disagreement with the bookmaker.'],
]
const TYPICAL_S = 45

export function ScanPanel({ compact = false }: { compact?: boolean }) {
  const { status, cancelScan } = useStatus()
  const [now, setNow] = useState(Date.now())
  const [tip, setTip] = useState(0)
  const [details, setDetails] = useState(false)
  useEffect(() => {
    const a = window.setInterval(() => setNow(Date.now()), 1000)
    const b = window.setInterval(() => setTip((t) => (t + 1) % TIPS.length), 7000)
    return () => { window.clearInterval(a); window.clearInterval(b) }
  }, [])
  const reduced = useBookerReducedMotion()
  const scan = status?.scan
  if (!scan?.running) return null
  const secs = scan.startedMs ? Math.max(0, Math.round((now - scan.startedMs) / 1000)) : 0
  const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  const prog = scan.progress

  return (
    <motion.section
      className="card scan-card spotlight-card"
      aria-live="polite"
      aria-label="Scan in progress"
      initial={reduced ? false : { opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, ease: EASE_OUT }}
    >
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 20, display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            <span className="ok-dot scan-pulse" />The model is working
          </h2>
          <span className="mono t2" style={{ fontSize: 13 }}>{mmss(secs)} <span className="t3">of about 0:{TYPICAL_S}</span></span>
        </div>
        <ol className="scan-steps">
          {scan.stages.map((st, i) => {
            const state = i < scan.stage ? 'done' : i === scan.stage ? 'now' : 'todo'
            return (
              <li key={st.label} className={state}>
                <span className="ic">{state === 'done' && <Icon d={ICONS.check2} size={13} />}</span>
                <div>
                  <div className="lbl">{st.label}</div>
                  {st.detail && <div className="det tnum">{st.detail}</div>}
                  {i === 2 && state === 'now' && prog && prog[1] > 0 && (
                    <div className="trk" style={{ marginTop: 6, maxWidth: 360 }}><span className="fm" style={{ width: `${(prog[0] / prog[1]) * 100}%` }} /></div>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
        <div style={{ display: 'flex', gap: 8, marginTop: 18, flexWrap: 'wrap' }}>
          <button className="btn sm" type="button" onClick={() => setDetails((d) => !d)}>{details ? 'Hide details' : 'Show details'}</button>
          <button className="btn sm ghost danger" type="button" onClick={() => cancelScan()}>Cancel scan</button>
        </div>
        <SmoothCollapse open={details}>
          <pre className="scan-log" style={{ marginTop: 12 }}>{scan.log.join('\n') || 'Starting…'}</pre>
        </SmoothCollapse>
      </div>
      {!compact && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="scan-radar-wrap">
            <PitchRadarSVG active size={200} />
          </div>
          <span className="eyebrow">While you wait</span>
          <AnimatePresence mode="wait">
            <motion.div
              className="scan-tip"
              key={tip}
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: EASE_OUT }}
            >
              <b>{TIPS[tip][0]}</b>
              <span className="t2" style={{ fontSize: 13 }}>{TIPS[tip][1]}</span>
            </motion.div>
          </AnimatePresence>
          <span className="t3" style={{ fontSize: 12 }}>
            {status?.scan.intervalMin ? `Scans also run every ${status.scan.intervalMin} minutes on their own. ` : ''}
            The previous predictions stay up until this one finishes.
          </span>
        </div>
      )}
    </motion.section>
  )
}
