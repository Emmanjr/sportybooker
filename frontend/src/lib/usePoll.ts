// Repeats a request while the tab is on screen. A hidden tab stops asking, and asks once as soon as it is back,
// so tabs left open don't use up the server's free allowance.
import { useEffect } from 'react'

export function usePoll(fn: () => void, everyMs: number, whileHidden = false) {
  useEffect(() => {
    const run = () => { if (whileHidden || !document.hidden) fn() }
    const back = () => { if (!document.hidden) fn() }
    const id = window.setInterval(run, everyMs)
    document.addEventListener('visibilitychange', back)
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', back) }
  }, [fn, everyMs, whileHidden])
}
