// Accounts. Hosted, people sign in with Supabase Auth (Google, or email + password); the server says which
// Supabase project to use through /api/session, so nothing is baked into the build. Every API call then
// carries the access token (see api.ts). On your own machine /api/session says accounts are off and you're
// the single local user, so none of the sign-in screens ever show.
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, setTokenSource } from './api'

export interface Me { id: string; email: string | null; name: string | null; avatar: string | null; admin: boolean; local: boolean }
interface SessionInfo { auth: { url: string; key: string } | null; user: Me | null }

interface Ctx {
  ready: boolean
  accounts: boolean            // false on your own machine
  user: Me | null              // null: a signed-out visitor
  recovering: boolean          // arrived from a password-reset email; show "choose a new password"
  signInWithGoogle: () => Promise<void>
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string, name: string) => Promise<'signed-in' | 'confirm-email'>
  sendReset: (email: string) => Promise<void>
  setPassword: (password: string) => Promise<void>
  resendConfirmation: (email: string) => Promise<void>
  signOut: () => Promise<void>
}

const AuthCtx = createContext<Ctx | null>(null)

// Where Supabase sends people back to after Google or an email link: the page itself, before the hash, so the
// sign-in code arrives as ?code=... and the hash route stays free.
const RETURN_URL = () => `${location.origin}/`

// Supabase's messages, in booker's voice.
export function authError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/invalid login credentials/i.test(m)) return 'That email and password don’t match an account.'
  if (/email not confirmed/i.test(m)) return 'Confirm your email first: open the link we sent you.'
  if (/already registered|already exists/i.test(m)) return 'There’s already an account with that email. Sign in instead.'
  if (/password should be at least/i.test(m)) return 'Use a password of at least 8 characters.'
  if (/rate limit|too many/i.test(m)) return 'Too many attempts. Wait a minute and try again.'
  if (/unable to validate email|invalid email/i.test(m)) return 'That doesn’t look like an email address.'
  return m
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<SessionInfo | null>(null)
  const [client, setClient] = useState<SupabaseClient | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<Me | null>(null)
  const [ready, setReady] = useState(false)
  const [recovering, setRecovering] = useState(false)

  // 1. Ask the server whether accounts are on, and with which Supabase project.
  useEffect(() => {
    api<SessionInfo>('/api/session')
      .then(async (s) => {
        setInfo(s)
        if (!s.auth) { setUser(s.user); setReady(true); return }
        const { createClient } = await import('@supabase/supabase-js')
        const c = createClient(s.auth.url, s.auth.key, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
        })
        setClient(c)
      })
      .catch(() => setReady(true))
  }, [])

  // 2. Follow the Supabase session; the token feeds every API call.
  useEffect(() => {
    if (!client) return
    setTokenSource(async () => (await client.auth.getSession()).data.session?.access_token ?? null)
    client.auth.getSession().then(({ data }) => { setSession(data.session); if (!data.session) setReady(true) })
    const { data: sub } = client.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true)
      setSession(s)
    })
    return () => sub.subscription.unsubscribe()
  }, [client])

  // 3. Who the server says we are (admin flag included), whenever the signed-in account changes.
  const sessionUser = session?.user.id ?? null
  useEffect(() => {
    if (!client) return
    if (!sessionUser) { setUser(null); return }
    api<SessionInfo>('/api/session').then((s) => setUser(s.user)).catch(() => setUser(null)).finally(() => setReady(true))
    // Clean the one-time ?code= from the address bar after an OAuth or email-link return.
    if (location.search.includes('code=')) history.replaceState(null, '', `${location.pathname}${location.hash}`)
  }, [client, sessionUser])

  const need = useCallback(() => {
    if (!client) throw new Error('Accounts aren’t available right now.')
    return client
  }, [client])

  const value = useMemo<Ctx>(() => ({
    ready,
    accounts: !!info?.auth,
    user,
    recovering,
    signInWithGoogle: async () => {
      const { error } = await need().auth.signInWithOAuth({ provider: 'google', options: { redirectTo: RETURN_URL() } })
      if (error) throw error
    },
    signIn: async (email, password) => {
      const { error } = await need().auth.signInWithPassword({ email, password })
      if (error) throw error
    },
    signUp: async (email, password, name) => {
      const { data, error } = await need().auth.signUp({
        email, password, options: { emailRedirectTo: RETURN_URL(), data: name ? { full_name: name } : undefined },
      })
      if (error) throw error
      // Supabase hides whether an email is taken: a repeat sign-up comes back with no identities.
      if (data.user && data.user.identities?.length === 0) throw new Error('already registered')
      return data.session ? 'signed-in' : 'confirm-email'
    },
    sendReset: async (email) => {
      const { error } = await need().auth.resetPasswordForEmail(email, { redirectTo: RETURN_URL() })
      if (error) throw error
    },
    setPassword: async (password) => {
      const { error } = await need().auth.updateUser({ password })
      if (error) throw error
      setRecovering(false)
    },
    resendConfirmation: async (email) => {
      const { error } = await need().auth.resend({ type: 'signup', email, options: { emailRedirectTo: RETURN_URL() } })
      if (error) throw error
    },
    signOut: async () => {
      await need().auth.signOut()
      setUser(null)
      window.dispatchEvent(new CustomEvent('booker:signed-out'))
      location.hash = '#/predictions'
    },
  }), [ready, info, user, recovering, need])

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export function useAuth(): Ctx {
  const c = useContext(AuthCtx)
  if (!c) throw new Error('useAuth outside AuthProvider')
  return c
}

/** Send a visitor to sign up, remembering where they were so they come back after. */
export function askToSignIn(mode: 'signin' | 'signup' = 'signup') {
  sessionStorage.setItem('booker.after', location.hash || '#/predictions')
  location.hash = `#/auth/${mode}`
}

export function afterSignIn(): string {
  const to = sessionStorage.getItem('booker.after')
  sessionStorage.removeItem('booker.after')
  return to && !to.startsWith('#/auth') ? to : '#/predictions'
}
