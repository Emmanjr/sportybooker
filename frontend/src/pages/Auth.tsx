// Sign in, create an account, forgotten password, choose a new password. Google or email + password through
// Supabase Auth (lib/auth.tsx). After signing up, new accounts go on to the onboarding steps.
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Logo } from '../components/bk'
import { afterSignIn, authError, useAuth } from '../lib/auth'

export type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset'

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="onb auth">
      <div className="onb-top">
        <a href="#/predictions" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 18, color: 'inherit', textDecoration: 'none' }}><Logo />booker</a>
        <a className="t3" href="#/predictions">Browse predictions</a>
      </div>
      <section className="card onb-card auth-card">{children}</section>
      <p className="legal" style={{ textAlign: 'center' }}>18+ · Predictions are not guarantees · Gamble responsibly</p>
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

  // Signed in (including straight back from Google or an email link): carry on where they were going.
  useEffect(() => {
    if (auth.user && mode !== 'reset' && !auth.recovering) location.hash = afterSignIn()
  }, [auth.user, auth.recovering, mode])
  useEffect(() => { setErr(null); setSent(null) }, [mode])

  async function run(fn: () => Promise<void>) {
    setBusy(true); setErr(null)
    try { await fn() } catch (e) { setErr(authError(e)) } finally { setBusy(false) }
  }

  const google = () => run(auth.signInWithGoogle)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (mode === 'signin') return run(() => auth.signIn(email.trim(), password))
    if (mode === 'signup') {
      if (password.length < 8) { setErr('Use a password of at least 8 characters.'); return }
      return run(async () => { if ((await auth.signUp(email.trim(), password, name.trim())) === 'confirm-email') setSent('confirm') })
    }
    if (mode === 'forgot') return run(async () => { await auth.sendReset(email.trim()); setSent('reset') })
    if (mode === 'reset') {
      if (password.length < 8) { setErr('Use a password of at least 8 characters.'); return }
      return run(async () => { await auth.setPassword(password); location.hash = afterSignIn() })
    }
  }

  if (!auth.accounts && auth.ready) {
    return <Shell><h1>No sign-in needed</h1><p className="t2">booker is running on your own computer, so there are no accounts.</p>
      <Link className="btn pri" to="/predictions">Go to predictions</Link></Shell>
  }

  if (sent) {
    return (
      <Shell>
        <span className="eyebrow">Check your email</span>
        <h1>{sent === 'confirm' ? 'Confirm your email' : 'Reset link sent'}</h1>
        <p className="t2">We sent a link to <b>{email}</b>. {sent === 'confirm'
          ? 'Open it on this device to finish creating your account; you’ll come straight back here.'
          : 'Open it to choose a new password. If there’s no account with that email, nothing arrives.'}</p>
        <p className="t3" style={{ fontSize: 13 }}>Nothing after a few minutes? Check spam or promotions.</p>
        {sent === 'confirm' && (
          <button className="btn" type="button" disabled={busy || resent}
            onClick={() => run(async () => { await auth.resendConfirmation(email.trim()); setResent(true) })}>
            {resent ? 'Sent again' : 'Send the link again'}</button>
        )}
        {err && <div className="note-box neg">{err}</div>}
        <Link to="/auth/signin" className="t2">Back to sign in</Link>
      </Shell>
    )
  }

  const title = { signin: 'Welcome back', signup: 'Create your account', forgot: 'Forgot your password?', reset: 'Choose a new password' }[mode]
  const sub = {
    signin: 'Sign in to save slips, track your bets and get alerts.',
    signup: 'Free. Save slips, track your bets, set limits and get alerts for your leagues.',
    forgot: 'Enter your email and we’ll send you a link to reset it.',
    reset: 'You followed a reset link. Pick a new password for your account.',
  }[mode]

  return (
    <Shell>
      <span className="eyebrow">{mode === 'signup' ? 'Join booker' : 'Your account'}</span>
      <h1>{title}</h1>
      <p className="t2">{sub}</p>
      {(mode === 'signin' || mode === 'signup') && <>
        <button className="btn google" type="button" disabled={busy} onClick={google}><GoogleMark />Continue with Google</button>
        <div className="auth-or"><span>or with email</span></div>
      </>}
      <form className="auth-form" onSubmit={submit}>
        {mode === 'signup' && (
          <label className="fld"><span className="lab">Name <span className="t3">(optional)</span></span>
            <input className="inp" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></label>
        )}
        {mode !== 'reset' && (
          <label className="fld"><span className="lab">Email</span>
            <input className="inp" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        )}
        {mode !== 'forgot' && (
          <label className="fld">
            <span className="lab" style={{ display: 'flex', justifyContent: 'space-between' }}>
              {mode === 'reset' ? 'New password' : 'Password'}
              {mode === 'signin' && <Link to="/auth/forgot" className="t3" style={{ fontWeight: 400 }}>Forgot password?</Link>}
            </span>
            <input className="inp" type="password" required minLength={mode === 'signin' ? undefined : 8}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
            {mode !== 'signin' && <span className="t3" style={{ fontSize: 12, fontWeight: 400 }}>At least 8 characters.</span>}
          </label>
        )}
        {mode === 'signup' && <p className="t3" style={{ fontSize: 12 }}>booker is for people aged 18 or over. You’ll confirm your age on the next step.</p>}
        {err && <div className="note-box neg">{err}</div>}
        <button className="btn pri" type="submit" disabled={busy}>
          {busy ? 'One moment…' : { signin: 'Sign in', signup: 'Create account', forgot: 'Send reset link', reset: 'Save new password' }[mode]}</button>
      </form>
      <p className="t2 auth-switch">
        {mode === 'signin' && <>New to booker? <Link to="/auth/signup">Create an account</Link></>}
        {mode === 'signup' && <>Already have an account? <Link to="/auth/signin">Sign in</Link></>}
        {mode === 'forgot' && <>Remembered it? <Link to="/auth/signin">Sign in</Link></>}
      </p>
    </Shell>
  )
}
