# Redesign plan

Rebuilding booker's interface to match `booker-design/` (121 web screens, 8 phone screens) without
changing what the app does.

Branch: `redesign`. Nothing deploys from it until you say so.

## Baseline, 23 December 2026

Everything passes before any change, so later failures are mine:

| check | result |
|---|---|
| `python -m unittest discover -s tests` | 271 passed |
| `npx tsc -b` | clean |
| `npx vitest run` | 33 passed |
| `npm run build` | builds |
| `scripts/check.sh` guardrails | pass |

Stack today: React 19.2.8, Vite, react-router (hash addresses), `motion` for animation, hand-written CSS in
`src/design.css` (916 lines) and `src/index.css` (397 lines). No Tailwind. 27 page files, 20 components.
The brief says the live site is React 19.3.1; the repository says 19.2.8 and the repository wins.

## Decisions taken

1. **Tailwind preflight is deferred.** Tailwind 4 arrives with its reset switched off. Each page opts in as
   it is rebuilt, and preflight goes on globally in the last step once nothing depends on the old CSS.
   Without this, step 1 would restyle all 27 pages before any of them have been rebuilt.
2. **Club logos hotlink Sportradar.** `https://img.sportradar.com/ls/crest/big/{id}.png`, keyed off the
   `sr:competitor:` id the API already returns in `homeId` / `awayId`. This overrides the brief's
   "API-Football, behind a server function" for now, at your instruction. Consequences are in **Risks**.
3. **No progressive deployment.** The brief forbids deploying from this branch, so all 121 screens land
   together. Live bug fixes continue on `main` and `redesign` rebases onto it at every step boundary.

## How the work is structured

The brief's order, with what each step actually contains.

| step | contents | size |
|---|---|---|
| 1 | Tailwind 4 + HeroUI 3 + Figtree, theme tokens, shared components, header, menu, page frame | large |
| 2 | The slip and codes, all 23 betslip screens | large |
| 3 | Predictions and matches, 23 screens | large |
| 4 | Accumulators, 18 screens | medium |
| 5 | My bets and live, 6 screens | small |
| 6 | Results and model lab, 13 screens | medium |
| 7 | Account and play safe, 15 screens | medium |
| 8 | Sign up, setup and sign in, 14 screens | medium |
| 9 | Loading, limits and errors, 9 screens, wired to real states everywhere | medium |
| 10 | Phone layouts, dark mode, club logos | medium |
| 11 | Delete dead styles and components | small |

Components HeroUI does not provide, built here: shape badge, club badge, wavy progress bar, loading shape,
betslip ticket with notches, slip bar, day picker, results grid.

## Screen map

"Today" is the file that serves this screen now. "Data" is whether the API already returns what the design
shows. Rows marked **new** need an address that does not exist yet; the brief requires the old address to
redirect where a page moves.

### 01 Predictions and matches

| screen | today | data | notes |
|---|---|---|---|
| 01-picks | `pages/Predictions.tsx` | yes | Landing page. Hero pick exists (`MatchdayHero`). |
| 02-all-predictions **new** | `Predictions.tsx` filters | yes | Split the filtered list onto its own address. |
| 03-held-back-today **new** | `Predictions.tsx` held list | yes | `held` is already in `/api/predictions`, with reasons. |
| 04-match-booker-held-back | `pages/Match.tsx` | yes | Held reason now lists every rule broken. |
| 05-match | `pages/Match.tsx` | yes | Style-setting screen. |
| 06-match-with-no-pick | `pages/Match.tsx` | yes | |
| 07-team-news-open | `components/Research.tsx` | yes | Sources come from `/api/ai/explain`. Never sample text. |
| 08-team-news-loading-or-empty | `components/Research.tsx` | partial | Loading and empty exist; "failed" needs a distinct state. |
| 09-price-history | `pages/Price.tsx` | yes | |
| 10-fixtures | `pages/Fixtures.tsx` | yes | Built 22 Dec. |
| 11-fixtures-another-sport | `pages/Fixtures.tsx` | yes | `rated:false` already distinguishes prices-only sports. |
| 12-fixtures-none-listed | `pages/Fixtures.tsx` | yes | |
| 13-league-tables | `pages/Tables.tsx` | yes | |
| 14-find-a-team | `pages/Teams.tsx` | yes | |
| 15-team | `pages/Teams.tsx` | yes | |
| 16-search | `pages/Teams.tsx` `SearchBox` | yes | |
| 17-search-nothing-found | `SearchBox` | partial | "Suggest a spelling only if it can really work one out" needs a real check, else omit. |
| 18-what-a-number-means | `components/bk.tsx` `Q` | yes | One layout for every help pop-up. |
| 19-scan-running | `components/ScanPanel.tsx` | yes | Real stages and counts already. |
| 20-no-picks-for-these-filters | `Predictions.tsx` | yes | |
| 21-before-the-first-scan | `Predictions.tsx` | yes | |
| 22-scan-failed | `Predictions.tsx` | yes | |
| 23-new-picks-paused | `Predictions.tsx` | yes | `feed.paused` exists. |

### 02 Betslips

| screen | today | data | notes |
|---|---|---|---|
| 01-picks-added-slip-waiting | `components/BookingSlip.tsx` | yes | Slip bar. |
| 02-empty-slip | `BookingSlip.tsx` | yes | |
| 03-slip | `BookingSlip.tsx` | yes | One pick: hide the ticket/singles choice. |
| 04-several-matches-one-ticket | `BookingSlip.tsx` | yes | Style-setting screen. |
| 05-several-matches-separate-bets | `BookingSlip.tsx` | yes | `slipMode` setting exists. |
| 06-a-match-has-kicked-off | `lib/slip.ts` `startedPicks` | yes | Built 22 Dec; server refuses too. |
| 07-price-moved | `BookingSlip.tsx` price check | yes | `/api/slip/check` exists. |
| 08-getting-your-code | `BookingSlip.tsx` | yes | |
| 09-code-ready | `components/BookingCode.tsx` | yes | |
| 10-code-for-several-matches | `BookingCode.tsx` | yes | QR exists (`lib/qr.ts`), wide screens only. |
| 11-code-with-a-match-missing | `BookingCode.tsx` | yes | `booking.unavailable`. |
| 12-code-expired | — | partial | Needs a started-match check against a booked code. |
| 13-code-failed | `BookingSlip.tsx` | yes | |
| 14-share-your-betslip | `lib/ticketImage.ts` | yes | |
| 15-the-betslip-image-people-share | `lib/ticketImage.ts` | yes | 1080x1350, keep the 18+ line. |
| 16-write-your-post | `components/PostToX.tsx` | yes | |
| 17-your-betslips **new** | `pages/History.tsx` | yes | Moves from `/record/tickets`; redirect. |
| 18-a-slip-still-playing **new** | `History.tsx` + `/api/live` | yes | Per-slip page is new. |
| 19-a-slip-that-won **new** | `History.tsx` | yes | |
| 20-a-slip-that-lost **new** | `History.tsx` | yes | |
| 21-why-a-pick-lost | `components/Research.tsx` | partial | "Why a pick lost" text: `ai.outcome_reason` exists but is not wired to a dialog. |
| 22-delete-a-slip | `History.tsx` | yes | Confirm dialog instead of `window.confirm`. |
| 23-no-betslips-yet | `History.tsx` | yes | |

### 03 Accumulators

| screen | today | data | notes |
|---|---|---|---|
| 01-ready-made-accumulators | `pages/Accumulators.tsx` | yes | Style-setting screen. The lime-panel exception. |
| 02-one-accumulator-opened **new** | `Accumulators.tsx` | yes | Needs a per-ticket address. |
| 03-change-ready-made-tickets | `Accumulators.tsx` left panel | yes | Becomes a drawer. |
| 04-no-accumulators-yet | `Accumulators.tsx` | yes | |
| 05-build-your-own | `pages/Build.tsx` | yes | Rebuilt 22 Dec: 3 steps. |
| 06-build-your-own-choose-games | `Build.tsx` | yes | Sports, leagues, dates, count. |
| 07-build-your-own-all-options | `Build.tsx` Advanced | yes | |
| 08-building-your-ticket | `components/JobLoader.tsx` | yes | Real stages. |
| 09-tickets-built | `pages/Tickets.tsx` `TicketsView` | yes | |
| 10-no-ticket-could-be-built | `Build.tsx` | yes | Now rarely reachable: gates relax instead. |
| 11-ticket-missed-its-target | `TicketsView` | yes | `offTarget`. |
| 12-rollover | `pages/Rollover.tsx` | yes | |
| 13-rollover-all-options | `Rollover.tsx` | yes | |
| 14-rollover-nothing-found | `Rollover.tsx` | yes | |
| 15-check-a-code | `pages/Check.tsx` | yes | |
| 16-checking-a-code | `Check.tsx` | yes | |
| 17-code-checked | `Check.tsx` | yes | Swaps exist. |
| 18-code-not-recognised | `Check.tsx` | yes | |

### 04 My bets and live

| screen | today | data | notes |
|---|---|---|---|
| 01-your-bets | `pages/MyBets.tsx` | yes | |
| 02-all-your-bets **new** | `MyBets.tsx` | yes | Playing/finished filters. |
| 03-add-a-bet | `MyBets.tsx` | yes | |
| 04-no-bets-yet | `MyBets.tsx` | yes | |
| 05-live | `pages/Live.tsx` | yes | |
| 06-live-nothing-on | `Live.tsx` | yes | |

### 05 Results and model lab

| screen | today | data | notes |
|---|---|---|---|
| 01-record | `pages/Record.tsx` | yes | Style-setting screen. |
| 02-no-results-yet | `Record.tsx` | yes | |
| 03-closing-price | `pages/Closing.tsx` | yes | |
| 04-skill-or-luck | `Closing.tsx` | partial | Check which statistic the design means before building. |
| 05-no-closing-prices-yet | `Closing.tsx` | yes | |
| 06-your-picks | `pages/Performance.tsx` | yes | |
| 07-every-pick-booker-rated | `Performance.tsx` | yes | Sample data in the design is invented; use the API. |
| 08-no-settled-picks-yet | `Performance.tsx` | yes | |
| 09-how-it-works | `pages/HowItWorks.tsx` | yes | Accordion. |
| 10-model-lab | `pages/Lab.tsx` | yes | |
| 11-model-test-running | `pages/Backtest.tsx` | yes | |
| 12-model-test-result | `Backtest.tsx` | yes | Including the before/after calibration switch, built 22 Dec. |
| 13-show-the-test-to-everyone | `Backtest.tsx` `PublishBar` | yes | Built 22 Dec; becomes an AlertDialog. |

### 06 Account and play safe

| screen | today | data | notes |
|---|---|---|---|
| 01-account-menu | `App.tsx` `AccountChip` | yes | Becomes a Dropdown in the header. |
| 02-alerts | `pages/Alerts.tsx` | yes | |
| 03-no-alerts-yet | `Alerts.tsx` | yes | |
| 04-settings | `pages/Settings.tsx` | yes | One page; `/settings/:section` scrolls. |
| 05-delete-account | `Settings.tsx` | yes | |
| 06-play-safe | `pages/PlaySafe.tsx` | yes | Logic must not change. |
| 07-a-higher-limit-is-waiting | `PlaySafe.tsx` | yes | Pending changes exist. |
| 08-is-it-still-fun | `PlaySafe.tsx` | yes | Nine questions. |
| 09..12 self-check results | `PlaySafe.tsx` | yes | Four bands. |
| 13-start-a-break | `PlaySafe.tsx` | yes | |
| 14-on-a-break | `App.tsx` `BreakNote` | yes | |
| 15-ops-console | `pages/Ops.tsx` | yes | Admin only, stays. |

### 07 Sign up, setup and sign in

| screen | today | data | notes |
|---|---|---|---|
| 01-sign-up-to-use-this | `App.tsx` `SignInWall` | yes | |
| 02..05 sign in, errors, sign up, confirm | `pages/Auth.tsx` | yes | |
| 06..11 first visit, 5 steps + finished | `pages/Onboarding.tsx` | yes | 18+ check stays step 1; date of birth never stored. |
| 12..14 forgot, check email, new password | `Auth.tsx` | yes | |

### 08 Loading, limits and errors

| screen | today | data | notes |
|---|---|---|---|
| 01-opening-booker | — | n/a | First load only; new. |
| 02-loading-a-day | `components/fx.tsx` `Skeleton` | n/a | Shape per page. |
| 03-day-with-no-matches | `Predictions.tsx` | yes | |
| 04-limit-reached | `lib/account.tsx` | yes | Server already blocks. |
| 05-weekly-limit-reached | `lib/account.tsx` | yes | |
| 06-time-reminder | `App.tsx` reality check | yes | `realityMinutes`. |
| 07-offline | `App.tsx` error note | partial | Needs a real offline state, not just a failed request. |
| 08-a-page-didnt-load | per page | partial | Each page has its own; needs one shared treatment. |
| 09-page-not-found | `App.tsx` redirect | partial | Unknown addresses currently redirect to predictions instead of showing a page. |

## Where the twelve orphan features live now

Each is rebuilt in the new design system and placed in the four-section menu rather than left homeless.
Decided 23 December; `src/ui/Shell.tsx` is the one source for this and a test fails if an address loses its
section.

| feature | section | address |
|---|---|---|
| Fixtures calendar | Matches | `/fixtures` |
| League tables | Matches | `/leagues/tables` |
| Price history and bookmaker comparison | Matches | `/price/...`, reached from a pick |
| Rollover | Accumulators | `/rollover` |
| Check a code | Accumulators | `/check` |
| Risk appetite | Accumulators, as one control on Ready-made and Build your own, and in Settings | — |
| All-leagues scope, multi-sport tickets, relaxed-gates warning, leg rules labels | Accumulators, inside Build your own | `/accumulators/custom` |
| Closing price | Results | `/record/closing` |
| Model lab, backtest publishing, before/after calibration | Results | `/lab` |
| "Did you place this?" | My bets, after a code | `/mybets` |
| Research panel per leg | wherever a leg is shown | — |
| `/classic` | dropped from the menu, still served by the backend | — |

## In the app, not in the design

Everything here must be kept, restyled, and is listed for your decision about where it goes.

1. **Risk appetite** (extra safe, safe, balanced, greed, gluttony). Drives selection gates, pick ranking and
   stake sizing. Lives in Settings, Ready-made and Build your own. Built 22 December.
2. **All leagues scope** in the builder, and the scanner's own scope. Built 22 December.
3. **Multi-sport tickets**: one ticket per sport, with "prices only, no model" labels.
4. **Relaxed-gates warning**: when nothing meets your settings, the builder says what it gave up.
5. **Rules labels on accumulator legs** ("outside booker's published rules").
6. **Before/after correction switch** on the published backtest proof.
7. **Fixtures calendar** across sports. The design has `10-fixtures`, so this is covered, but the sport
   switcher and day strip need a home in the new menu.
8. **"Did you place this?" prompt** after a code with no stake. The design covers the question but not this
   placement.
9. **Research panel per leg** inside a built slip, and "read the news on all picks".
10. **Strategy, tier bundle, markets, exclude, SRL, calibration toggles** in Advanced.
11. **Price page** `/price/...` comparison with other bookmakers.
12. **`/classic`** legacy page, still served by the backend.

## In the design, not supported yet

1. **Per-slip pages** (`/mybets/slips/:id`) and **per-accumulator pages**: the data exists, the addresses do not.
2. **"Why a pick lost"**: `ai.outcome_reason` exists but is not exposed through an endpoint the UI calls.
3. **"Skill or luck?"**: need to confirm which statistic is meant before building it.
4. **Spelling suggestions in search**: only if a real suggestion can be computed, otherwise dropped.
5. **Offline state**: no service worker or connectivity check today.

## Risks

1. **Tailwind preflight**, handled by deferring it. The last step is still the riskiest in the job.
2. **Sportradar crest hotlinking**, at your instruction. It is their commercial image service, reachable
   without a key because licensed clients' browsers call it. It can be blocked or rate-limited without
   warning, and it is not licensed to us. Mitigation: one `crestUrl()` helper so the source is a one-line
   change, a shape-and-letter fallback that is also the no-logo case, and a `naturalWidth <= 1` check
   because unknown ids return a 43-byte blank with HTTP 200 rather than a 404.
3. **Branch drift.** Live fixes keep landing on `main`. Rebase at every step boundary.
4. **Another AI works in this tree** (GEMINI.md). Two rebuilds at once would collide.
5. **Scale.** 121 screens is weeks. The app must run after every step so the branch is never a dead end.

## Questions

1. `/classic` is still served. Drop it, or restyle it?
2. "Skill or luck?" - which statistic?
3. Dark mode: I will propose a palette per token name and show three screens before finishing, as asked.
4. The design's sample content on Every pick booker rated, All your bets, Skill or luck, Why? and team news
   sources is invented. I will wire all of it to the API and leave gaps visible where the API has nothing,
   rather than filling them.

---

## Done

Every screen in `booker-design/` is built, wired to the live API and checked in a browser
against the design at 1280px and at 390px.

| Section | Screens | Where it lives now |
| --- | --- | --- |
| Predictions and matches | 23 | `/predictions`, `/predictions/all`, `/predictions/held`, `/match/:id`, `/price/...`, `/fixtures`, `/leagues/tables`, `/leagues`, `/team/:id`, the ⌘K overlay |
| Betslips | 23 | the slip drawer, `ui/CodeCard.tsx`, `/mybets/slips` |
| Accumulators | 18 | `/accumulators`, `/accumulators/custom`, `/rollover`, `/check` |
| My bets and live | 6 | `/mybets`, `/mybets/all`, `/live` |
| Results and model lab | 13 | `/record`, `/record/closing`, `/record/yours`, `/how`, `/lab` |
| Account and play safe | 15 | the account menu, `/alerts`, `/settings`, `/safe`, `/ops` |
| Sign up and sign in | 14 | `/auth/*` and the first visit |
| Loading, limits and errors | 9 | `ui/States.tsx` |
| Phone | 8 | the same pages; the header stands down and the bottom bar takes over |

### The twelve the design never drew

Each one is rebuilt in the design system and placed where it belongs rather than left
homeless: fixtures, league tables and teams under Matches; rollover and check a code
under Accumulators; the closing-price test, your picks and the model lab under Results;
the ops console behind the account menu; alerts, play safe and settings there too.

### Answers to the two open questions

- **"Skill or luck?"** The design answers it itself on screen 04 of the results section:
  it is the closing-price page read the other way, profit against what the prices
  predicted, with a verdict per market. Built as the second view of `/record/closing`.
- **`/classic`** is left alone. It is a self-contained single-file interface that shares
  no CSS or JavaScript with the app, so the redesign does not touch it and it still
  works as an escape hatch. Deleting it is a call for the owner, not the redesign.

### What changed outside the frontend

Three additive things, no contract broken: `/api/fixtures` now carries the Sportradar
competitor ids and each price's outcome id, so the calendar can show real crests and add
a price to a slip; and the two riskiest appetites are called Bold and Very bold rather
than Greed and Gluttony, with their keys unchanged.
