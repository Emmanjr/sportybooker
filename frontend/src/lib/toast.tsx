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
      <div data-bk role="status" aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-5 z-[80] flex flex-col items-center gap-2 px-4">
        {toasts.map((t) => (
          <div key={t.id} className={`bk-rise max-w-full rounded-pill px-5 py-3 font-bold shadow-lift ${
            t.tone === 'err' ? 'bg-coral text-coral-ink' : t.tone === 'ok' ? 'bg-deep text-white' : 'bg-panel text-ink'
          }`}>
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

export const useToast = () => useContext(Ctx)
