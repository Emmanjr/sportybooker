# Working on booker's UI (for Gemini)

You're improving booker's UI and UX. Claude Code reviews every change before it ships and owns the backend.
These rules keep the site working while the look changes.

## How to work

- **Branch:** work on a branch named `ui/<topic>` made from `accounts` (or `main` once accounts is merged). Never
  commit to `main`: every push to `main` deploys the live site.
- **Small commits, one topic each** (e.g. "Retire index.css from Check"), so a broken one can be reverted alone.
- **Before every commit run `scripts/check.sh`** and only commit when it prints `ALL CHECKS PASSED`.
- **Ship the build:** Vercel serves the committed build in `booker/static/app`; it does not build the frontend.
  Run `cd frontend && npm run build` and commit the result with your change.
- **Don't edit:** anything under `booker/` except `booker/static/app` (the build), `api/`, `vercel.json`,
  `tests/` (Python), `scripts/`, `requirements.txt`. If the UI needs an API change, write it down for Claude.
- New npm dependencies: say why in the commit message. Keep the bundle lean.

## Things that must keep working

1. **Accounts.** `src/lib/auth.tsx` (AuthProvider, inside `main.tsx`) and `src/pages/Auth.tsx`: sign in, create
   account, Google, forgot/reset password, and the "check your email" state. Routes `#/auth/signin|signup|forgot|reset`.
   Supabase sends people back to `/` with `?code=`; don't change routing so that's lost.
2. **Every API call goes through `api()` or `download()` in `src/lib/api.ts`.** They attach the sign-in token.
   No raw `fetch('/api/...')`, no `<a href="/api/...">` (a link can't send the token).
3. **Visitors vs signed-in users.** Visitors (accounts on, no user) can browse Predictions, Record, Live, Match,
   Leagues and How it works; personal sections show `SignInWall`. `AccountProvider` loads nothing personal
   for visitors. A 401 on a change fires `booker:signin-needed`, which opens sign-up.
4. **Admin-only UI** (Run a scan, Scan button, Ops, backtests) shows only when `useAuth().user?.admin`.
5. **Local mode.** On a computer with no Supabase, `/api/session` returns `auth: null` and the user is local
   (admin). No sign-in screens may appear there.
6. **Play safe is a safety feature, not decoration.** Keep: limits, cool-off wording ("lowering works now,
   raising waits 24 hours"), breaks that can't be shortened, the support links, the 18+ / "Gamble responsibly"
   footer, and booking blocked messages from the server shown as-is. Never show a "limit reached" state that
   isn't true.
7. **Onboarding** (`src/pages/Onboarding.tsx`) runs for new accounts until `settings.onboarded`; keep the 18+
   check as step 1.
8. **Reduced motion.** Respect both the OS setting and Settings → Reduce motion (`<html data-reduce-motion>`).
   Use `useBookerReducedMotion()` from `components/motion.tsx` for anything animated.
9. **Booking codes** come only from the server (`POST /api/book`); the UI never fakes or caches one as new.
10. **Copy:** plain English, no hype ("sure win", "guaranteed"). Odds and stakes use `fmtOdds()` / `naira()`.

## When you're done with a chunk

Leave the branch pushed (not merged) and tell the user. Claude will review the diff, run the checks and the
app, and merge or send back notes.
