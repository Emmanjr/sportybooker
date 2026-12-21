// Form state that survives reloads (same localStorage keys as the original UI, so saved settings carry over).
import { useCallback, useState } from 'react'

export type FormValues = Record<string, string | boolean>

// Fields sent to the API as numbers; everything else is sent as text. Blank fields are left out so the
// server applies its own default, exactly as the CLI does.
const NUMERIC = new Set([
  'parlay', 'leg', 'min_odds', 'max_odds', 'tolerance', 'hours', 'min_edge', 'min_prob', 'min_book_prob',
  'model_weight', 'form_games', 'max_matches', 'count', 'max_uses', 'odds', 'stake', 'days', 'teams', 'samples',
])

export function toParams(v: FormValues): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'boolean') {
      if (val) out[k] = true
      continue
    }
    const t = val.trim()
    if (t === '') continue
    out[k] = NUMERIC.has(k) ? Number(t) : t
  }
  return out
}

const key = (id: string) => `booker.${id}.v1`

function load(id: string, defaults: FormValues): FormValues {
  try {
    const saved = JSON.parse(localStorage.getItem(key(id)) ?? 'null') as Record<string, unknown> | null
    if (!saved) return defaults
    const out = { ...defaults }
    for (const k of Object.keys(defaults)) {
      if (!(k in saved)) continue
      out[k] = typeof defaults[k] === 'boolean' ? !!saved[k] : String(saved[k] ?? '')
    }
    return out
  } catch {
    return defaults
  }
}

export interface StoredForm {
  values: FormValues
  set: (name: string, value: string | boolean) => void
  /** Set from the latest value rather than the rendered one: two quick clicks can't both read the old list. */
  update: (name: string, fn: (current: string) => string | boolean) => void
  save: () => void
  reset: () => void
  params: () => Record<string, string | number | boolean>
}

/** `id` matches the old form ids (f-build, f-tickets, ...). */
export function useStoredForm(id: string, defaults: FormValues): StoredForm {
  const [values, setValues] = useState<FormValues>(() => load(id, defaults))
  const set = useCallback((name: string, value: string | boolean) => setValues((v) => ({ ...v, [name]: value })), [])
  const update = useCallback(
    (name: string, fn: (current: string) => string | boolean) =>
      setValues((v) => ({ ...v, [name]: fn(String(v[name] ?? '')) })),
    [],
  )
  const save = useCallback(() => {
    try {
      localStorage.setItem(key(id), JSON.stringify(values))
    } catch {
      /* private mode: settings just aren't remembered */
    }
  }, [id, values])
  const reset = useCallback(() => {
    try {
      localStorage.removeItem(key(id))
    } catch {
      /* ignore */
    }
    setValues(defaults)
  }, [id, defaults])
  return { values, set, update, save, reset, params: () => toParams(values) }
}
