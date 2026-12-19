#!/usr/bin/env bash
# One command that says whether booker still works: Python tests, frontend types, tests and build, plus the
# rules UI changes must keep (see GEMINI.md). Exit code 0 means safe to commit.
set -u
cd "$(dirname "$0")/.."
fail=0
step() { printf '\n== %s\n' "$1"; }
bad() { echo "FAIL: $1"; fail=1; }

step "Python tests"
python3 -m unittest discover -s tests 2>&1 | tail -3 | grep -q "^OK" || { python3 -m unittest discover -s tests 2>&1 | tail -20; bad "python tests"; }

step "Frontend typecheck, tests, build"
(cd frontend && npx tsc -b) || bad "typecheck"
(cd frontend && npx vitest run 2>&1 | tail -4) || bad "vitest"
(cd frontend && npm run build >/dev/null 2>&1) || bad "build"

step "Guardrails"
src=frontend/src
# API calls must go through api()/download() so the sign-in token is sent.
grep -rnE "fetch\(" $src --include='*.ts' --include='*.tsx' | grep -v "src/lib/api.ts" && bad "raw fetch() outside lib/api.ts (use api() or download())"
grep -rnE "href=[\"'{\`]+/api/" $src | grep -v "/api/record.csv" && bad "plain link to /api (it can't send the sign-in token; use download())"
# Sign-in plumbing must stay wired.
grep -q "AuthProvider" $src/main.tsx || bad "AuthProvider removed from main.tsx"
grep -q "setTokenSource" $src/lib/auth.tsx || bad "auth.tsx no longer feeds the token to api()"
grep -q "auth/signin\|askToSignIn" $src/App.tsx || bad "sign-in routes/prompts gone from App.tsx"
grep -q "SignInWall" $src/App.tsx || bad "visitors no longer get the sign-in wall on personal pages"
# Play safe and legal text.
grep -q "gamblealert.org" $src/pages/PlaySafe.tsx || bad "support links removed from Play safe"
grep -rq "Gamble responsibly" $src/App.tsx || bad "18+ / gamble responsibly footer removed"
grep -rn "\[Support line\|placeholder-box\">\[" $src && bad "placeholder text in the UI"
# Admin-only controls stay admin-only.
grep -q "admin && <button" $src/App.tsx || bad "Scan button no longer limited to admins"
# Reduced motion: anything using the motion library must respect the user's setting.
for f in $(grep -rlE "from 'motion/react'" $src); do
  case "$f" in *components/motion.tsx) continue ;; esac
  grep -qE "useBookerReducedMotion|MotionProvider|MotionConfig" "$f" || echo "WARN: $f animates without checking reduced motion"
done

echo
if [ $fail -eq 0 ]; then echo "ALL CHECKS PASSED"; else echo "CHECKS FAILED"; fi
exit $fail
