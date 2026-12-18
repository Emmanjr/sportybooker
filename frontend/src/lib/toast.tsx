// Small, non-blocking confirmations ("Copied", "Saved to History") in the corner of the screen.
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'

type Tone = 'ok' | 'err' | 'note'
interface Toast { id: number; tone: Tone; text: ReactNode }

const Ctx = createContext<(text: ReactNode, tone?: Tone) => void>(() => {})

let next = 1

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((text: ReactNode, tone: Tone = 'ok') => {
    const id = next++
    setToasts((ts) => [...ts.slice(-2), { id, tone, text }])
    setTimeout(() => setToasts((ts) => ts.filter((t) => t.id !== id)), tone === 'err' ? 6000 : 2600)
  }, [])
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.tone}`}>{t.text}</div>)}
      </div>
    </Ctx.Provider>
  )
}

export const useToast = () => useContext(Ctx)
