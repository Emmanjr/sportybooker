// 01 to 05 and 12 to 14: sign in, create an account, confirm your email, forgotten password and choose a
// new one. Google or email and password through Supabase Auth. booker never sees a password; this page
// hands it straight to Supabase.
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { afterSignIn, authError, useAuth } from '../lib/auth'
import { LoadingShape, btn } from '../ui/parts'

export type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset'

const field = 'h-[52px] w-full rounded-pill border-2 border-line-strong bg-panel px-5 font-semibold'

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  )
}

/** The deep green half with booker's one line on it, and the form on the other. */
function Split({ children }: { children: React.ReactNode }) {
  return (
    <div data-bk className="flex min-h-screen flex-wrap bg-page text-ink">
      <section className="box-border flex flex-col justify-between overflow-hidden bg-deep p-11 text-white"
        style={{ flex: '1 1 420px' }}>
        <Link to="/predictions" className="text-[38px] font-black tracking-[-0.05em] text-white no-underline">
          booker
        </Link>
        <div className="grid place-items-center py-5">
          <LoadingShape size={300} label="booker" fill="var(--color-lime)" />
        </div>
        <p className="max-w-[480px] text-[46px] font-black leading-[48px] tracking-[-0.05em]">
          One good pick beats ten hopeful ones.
        </p>
      </section>
      <section className="box-border grid place-items-center p-10" style={{ flex: '1 1 480px' }}>
        <div className="w-full max-w-[420px] bk-rise">{children}</div>
      </section>
    </div>
  )
}

export default function Auth({ mode }: { mode: AuthMode }) {
  const auth = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [sent, setSent] = useState<null | 'confirm' | 'reset'>(null)
  const [resent, setResent] = useState(false)

  // Signed in, including straight back from Google or an email link: carry on where they were going.
  useEffect(() => {
    if (auth.user && mode !== 'reset' && !auth.recovering) location.hash = afterSignIn()
  }, [auth.user, auth.recovering, mode])
  useEffect(() => { setErr(null); setSent(null) }, [mode])

  async function run(fn: () => Promise<void>) {
    setBusy(true); setErr(null)
    try { await fn() } catch (e) { setErr(authError(e)) } finally { setBusy(false) }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (mode === 'signin') return run(() => auth.signIn(email.trim(), password))
    if (mode === 'signup') {
      if (password.length < 8) { setErr('Use a password of at least 8 characters.'); return }
      return run(async () => {
        if ((await auth.signUp(email.trim(), password, name.trim())) === 'confirm-email') setSent('confirm')
      })
    }
    if (mode === 'forgot') return run(async () => { await auth.sendReset(email.trim()); setSent('reset') })
    if (mode === 'reset') {
      if (password.length < 8) { setErr('Use a password of at least 8 characters.'); return }
      return run(async () => { await auth.setPassword(password); location.hash = afterSignIn() })
    }
  }

  if (!auth.accounts && auth.ready) {
    return (
      <Split>
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">No sign-in needed</h1>
        <p className="mb-6 mt-1.5 text-lg font-medium text-ink-soft">
          booker is running on your own computer, so there are no accounts.
        </p>
        <Link to="/predictions" className={`${btn('primary', 'lg')} w-full`}>Go to predictions</Link>
      </Split>
    )
  }

  // 05 and 13: we sent you a link.
  if (sent) {
    return (
      <Split>
        <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">
          {sent === 'confirm' ? 'Confirm your email' : 'Check your email'}
        </h1>
        <p className="mb-6 mt-1.5 text-lg font-medium text-ink-soft">
          We sent a link to <b className="text-ink">{email}</b>.{' '}
          {sent === 'confirm'
            ? 'Open it on this device to finish.'
            : "Open it to choose a new password. If there's no account with that email, nothing arrives."}
          {' '}If it isn't there in a few minutes, look in spam.
        </p>
        {err && <p className="mb-4 rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">{err}</p>}
        <div className="flex flex-col gap-2">
          {sent === 'confirm' && (
            <button type="button" disabled={busy || resent} className={`${btn('secondary', 'lg')} w-full`}
              onClick={() => run(async () => { await auth.resendConfirmation(email.trim()); setResent(true) })}>
              {resent ? 'Sent again' : 'Send it again'}
            </button>
          )}
          <Link to="/auth/signin" className={`${btn('ghost', 'lg')} w-full underline`}>
            {sent === 'confirm' ? 'Use a different email' : 'Back to sign in'}
          </Link>
        </div>
      </Split>
    )
  }

  const title = {
    signin: 'Welcome back', signup: 'Join booker',
    forgot: 'Forgot your password?', reset: 'Choose a new password',
  }[mode]
  const sub = {
    signin: 'Save slips, track your bets and get alerts.',
    signup: "It's free. You need to be 18 or older.",
    forgot: "We'll email you a link to set a new one.",
    reset: 'You followed the link from your email.',
  }[mode]
  const cta = {
    signin: 'Sign in', signup: 'Create account', forgot: 'Send the link', reset: 'Save password',
  }[mode]

  return (
    <Split>
      <h1 className="text-[46px] font-black leading-[50px] tracking-[-0.045em]">{title}</h1>
      <p className="mb-6 mt-1.5 text-lg font-medium text-ink-soft">{sub}</p>

      {err && (
        <p className="mb-5 rounded-panel bg-coral px-5 py-4 font-semibold text-coral-ink">
          {mode === 'signin'
            ? <><strong className="font-extrabold">That email and password don't match.</strong> Try again, or reset your password.</>
            : err}
        </p>
      )}

      {(mode === 'signin' || mode === 'signup') && (
        <>
          <button type="button" disabled={busy} onClick={() => run(auth.signInWithGoogle)}
            className={`${btn('secondary', 'lg')} w-full border-2 border-line-strong bg-panel`}>
            <GoogleMark />Continue with Google
          </button>
          <p className="my-4 text-center font-semibold text-ink-soft">or use your email</p>
        </>
      )}

      <form onSubmit={submit} className="grid gap-3.5">
        {mode === 'signup' && (
          <label className="font-bold">Your name
            <input className={`${field} mt-1.5`} autoComplete="name" maxLength={80}
              value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        {mode !== 'reset' && (
          <label className="font-bold">Email
            <input className={`${field} mt-1.5`} type="email" autoComplete="email" required
              placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
        )}
        {mode !== 'forgot' && (
          <label className="font-bold">
            <span className="flex items-baseline justify-between gap-3">
              {mode === 'reset' ? 'New password' : 'Password'}
              {mode === 'signin' && <Link to="/auth/forgot" className="font-semibold underline">Forgot it?</Link>}
            </span>
            <input className={`${field} mt-1.5`} type="password" required
              minLength={mode === 'signin' ? undefined : 8}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              value={password} onChange={(e) => setPassword(e.target.value)} />
            {mode !== 'signin' && <span className="mt-1 block font-medium text-ink-soft">At least 8 characters</span>}
          </label>
        )}
        <button type="submit" disabled={busy} className={`${btn('primary', 'lg')} mt-2 w-full`}>
          {busy ? 'One moment…' : cta}
        </button>
      </form>

      <p className="mt-5 font-semibold text-ink-soft">
        {mode === 'signin' && <>New here? <Link to="/auth/signup" className="text-ink underline">Create an account</Link></>}
        {mode === 'signup' && <>Already have one? <Link to="/auth/signin" className="text-ink underline">Sign in</Link></>}
        {mode === 'forgot' && <Link to="/auth/signin" className="text-ink underline">Back to sign in</Link>}
      </p>

      <p className="pt-8 text-[15px] font-medium text-ink-soft">
        18+. Predictions are not guarantees. Gamble responsibly.
      </p>
    </Split>
  )
}
