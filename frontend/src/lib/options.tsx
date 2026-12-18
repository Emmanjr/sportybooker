// /api/options (sports, regions, tiers, league aliases) is loaded once and shared by every form.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, errorText } from './api'
import type { Options } from './types'

interface OptionsState {
  options: Options | null
  error: string | null
}

const Ctx = createContext<OptionsState>({ options: null, error: null })

export function OptionsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<OptionsState>({ options: null, error: null })
  useEffect(() => {
    api<Options>('/api/options')
      .then((options) => setState({ options, error: null }))
      .catch((e) => setState({ options: null, error: errorText(e) }))
  }, [])
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>
}

export const useOptions = () => useContext(Ctx)

export const POPULAR_LEAGUES = ['epl', 'laliga', 'seriea', 'bundesliga', 'ligue1', 'ucl', 'uel', 'efl']
