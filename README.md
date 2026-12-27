# booker

An autonomous sports prediction site: booker scans upcoming matches, prices every market with a
stats model, publishes the picks with clear value (and grades every one in public), and turns any
selection into a SportyBet **booking code** you can load on any device.

It uses SportyBet's public web endpoints (the same ones the site itself calls). No login, no
stake, no money moves: a booking code only reserves a betslip. Placing the bet is still a manual
step you do on SportyBet with the code.

## Install

```bash
python -m venv .venv
.venv\Scripts\activate          # Windows
source .venv/bin/activate       # macOS / Linux
pip install -r requirements.txt
```

Python 3.10+.

## Web UI

```bash
python -m booker web                    # opens http://127.0.0.1:8000
python -m booker web --host 0.0.0.0     # reachable from your phone on the same Wi-Fi (http://<your-computer-ip>:8000)
```

The UI is a React + TypeScript app in `frontend/`. Its built copy is committed in `booker/static/app/`,
so running it needs only Python. The original single-file page is still served at `/classic`.

To work on the UI (needs Node 20+):

```bash
cd frontend && npm install
python -m booker web --no-browser       # API on :8000 (in another terminal)
npm run dev                             # http://localhost:5173, live reload, /api proxied to :8000
npm run build                           # typecheck + rebuild booker/static/app (commit the result)
npm test                                # frontend unit tests (Vitest)
```

booker runs as an **autonomous prediction site**. While the server is up it scans every upcoming
top-league football match every 15 minutes (set `BOOKER_SCAN_MINUTES`, `0` turns it off), prices each
market with the model, and publishes only clear value. The design it follows is in `docs/design/` and `docs/design-features/`.

The sections (sidebar on desktop, bottom tabs on a phone, light and dark):

- **Predictions** (home): the published picks, best value per match, each with kick-off, form, the
  model's chance next to the bookmaker's, edge and a confidence level (Very low to Very high). Open a row
  for *why the model priced it here* (form, goals, head-to-head, team ratings, expected goals, the
  low-score correction, calibration), the caution check it passed, the AI news briefing, and Add to
  accumulator / Post on X. Below them, **Held back today**: value the caution rules refused, with the
  reason. Filter by day, league, market and confidence; rank by edge or confidence.
- **Match page** (click any fixture): booker's pick, every market with the model's verdict (Value ·
  published, Value, Held back, Too good to trust, Fair, No value), team ratings, most likely scores,
  last-10 goals, what's at stake in the table, head-to-head and the AI briefing.
- **Accumulators**: one ticket or several that share no match, cut from the scan's value picks at your
  target odds (1.5× to 10×), with Medium+ confidence / Today only / Top 5 leagues filters, a stake
  suggestion from your bankroll and risk setting, Get booking code, Image and Post on X. Picks you added
  yourself show as **Your picks**. The older fully custom builders are under **Custom slip** and
  **Custom tickets**.
- **Live**: published predictions in play (On track / Behind / Won / Not started) and your open tickets,
  with live scores, refreshing every 30 seconds.
- **Results & record**: every published prediction, settled from the official final score: hit rate
  vs expected, profit at 1 unit per pick, the worst stretch, held-back picks graded alongside, breakdowns
  by market, league and edge band, calibration, a full table with "Why?" and **Export CSV**. Your own
  tickets and their performance are on the other two tabs.
- **Check a code**, **Rollover**, **League tables**: as before.
- **Model lab**: calibration status, the built-in caution rules, the AI news-flag grading and the backtest.
- **My bets**: bets you placed on SportyBet (from a saved slip, or paste any code), settled automatically
  for booker slips or marked Won/Lost, with staked, net, how closely you followed suggested stakes, and
  your results next to booker's record.
- **Teams & leagues**: search any team, league or fixture (⌘K anywhere), team pages with attack and
  defence ratings and their 30-day trend, form, booker's record on the team and its next fixtures,
  a **watchlist** (follow a team to get an alert when it gets a value pick), and the league tables.
- **Price page** (click any odds): the price since booker published it, the fair price, and the same
  line at UK bookmakers via The Odds API when they offer it.
- **Results & record → Closing price**: whether booker published at better odds than the last price
  before kick-off, by market, with a histogram and "good bet, bad result" labels. Fills in as matches
  kick off.
- **Alerts**: value found in your leagues (one per scan), followed teams, price moves on saved slips and
  settled results. Optional browser notifications while booker is open, with quiet hours.
- **Play safe**: daily stake, weekly loss and per-slip limits (lowering applies at once, raising waits
  24 hours), a reality-check reminder, breaks of 1, 7 or 30 days that switch off accumulators, rollover
  and booking codes and can't be ended early, a short self-check, and a support-line slot to fill in
  before sharing booker. Limits are enforced by the server, not just the page.
- **Settings**: bankroll and risk, odds format (decimal, fractional, American), time zone, theme,
  leagues, notifications, sharing, data export and deletion.
- **Booking slip**: picks you add collect in a right-hand slip on wide screens (a sheet on phones).
  Before a code is made it re-checks every price, shows your limit, and suggests a stake.
- First visit shows a six-step **onboarding** (18+, how to read a prediction, leagues, bankroll and
  limits, alerts). `#/how` is a public "How booker works" page and `#/ops` an operations console
  (data-source health, scan log, pause publishing).

booker is single-user: settings, limits, bets and alerts live in `.booker/history.db` on this computer.
To compare prices with other bookmakers set `ODDS_API_KEY` in `.env` (the-odds-api.com). booker makes at
most 10 lookups a day, caches each league for 6 hours, and stops below 20 remaining credits.

The caution rules decide what gets published: edge of +5% or more (plus 3 points per point of odds
above 2.00), nothing *too good to trust* (edge over 20% or 25 points from the bookmaker), no
both-teams-to-score, extra edge on outer goal lines, and Medium confidence or better. Each publish
decision is written once to the `feed` table in `.booker/history.db` and never changed, so the record
can't be cherry-picked. The last scan is kept in `.booker/scan.json`.

While the server runs it also settles finished games every 5 minutes. Old addresses (`#/build`,
`#/tickets`, `#/history`...) redirect to their new places. API docs are at `/api/docs`.

### Code layout

The CLI and the UI share the same functions: `booker/service.py` (slip pipeline), `rollover.run`,
`backtest.run`, `booker/motivated/cli.load_tables` and `booker/history.py`. Motivation mode
(`booker/motivated/`) adds the league-table engine, its market rules and its model on top of the same
client, stats, selector and goal model. `booker/web.py` is a thin FastAPI
layer over them; `booker/scanner.py` (the autonomous scan), `booker/record.py` (the public record) and
`booker/match.py` (the match page) sit beside it, with `booker/account.py` (settings, limits, my bets, alerts, watchlist), `booker/prices.py` (price history, closing price, scan log), `booker/oddsapi.py` (other bookmakers), `booker/alerts.py` and `booker/team.py`. The front end is `frontend/` (React, TypeScript, Vite):
`src/pages/` has one file per section, `src/components/` the shared pieces, `src/lib/` the API client and helpers. It builds into
`booker/static/app/`; `booker/static/index.html` is the original page, kept at `/classic`.

## Usage

```bash
# Football, top leagues, stats model. Builds the ~3x slip most likely to land.
python -m booker

# Same idea, but you pick the per-leg price and the parlay total
python -m booker --leg 1.25 --parlay 3

# Create the booking code
python -m booker --leg 1.25 --parlay 3 --book

# Four basketball picks between 1.5 and 2.5, no total target
python -m booker --sport basketball --min-odds 1.5 --max-odds 2.5 --legs 4

# Only "Over 1.5" goals picks, 5 legs, machine-readable output
python -m booker -s football -m ou -o "Over 1.5" --min-odds 1.15 --max-odds 1.4 -l 5 --json

# What sports are available right now?
python -m booker --list-sports

# What football leagues have games today? Then build a slip from just LaLiga + EFL + Europa League
python -m booker -s football --today --list-leagues
python -m booker -s football --today --league "laliga,efl,europa" --min-odds 1.3 --max-odds 2 -t 12 -l 3-6 --edge

# Edge mode: rate every pick with team form + head-to-head, keep only picks the
# model thinks are underpriced (edge >= +2%), then build a ~8x slip from them
python -m booker -s football --min-odds 1.3 --max-odds 1.9 -t 8 -l 3-6 --edge --min-edge 0.02
```

Example output:

```
Scanning football (sr:sport:1) on sportybet.com/ng | markets 1,18,10,29,11 | odds 1.30-1.70 | target 10.00 +/-10%
236 events scanned, 161 outcomes in range across 33 matches
 #  Kick-off         Fixture                              Market            Pick       Odds
 1  Wed 16 Sep 20:00 Coventry City vs Aston Villa         Over/Under (4)    Under 4    1.30
 2  Wed 16 Sep 20:00 Olympiacos vs Jagiellonia Bialystok  1X2               Home       1.42
 ...
Legs: 6   Total odds: 10.02

Booking code: ABC123
Load it here:  https://www.sportybet.com/ng/?shareCode=ABC123
```

### `booker rollover` - daily 3-odds rollover (ladder)

```bash
python -m booker rollover                       # today's football, ~3.0 odds, 1-3 legs, dry run
python -m booker rollover --stake 5000 --days 7 # show the ladder projection from a 5,000 stake
python -m booker rollover -L "laliga,epl,ucl"   # restrict to leagues
python -m booker rollover --odds 2 --legs 1-2   # a 2-odds ladder instead
python -m booker rollover --book                # generate the booking code
```

A rollover lives or dies on survival, so this command differs from the main one:

- The edge model is always on, and **every leg** must pass three gates: edge >= `--min-edge` (+2%),
  blended win probability >= `--min-prob` (55%), and bookmaker probability >= `--min-book-prob` (50%).
  The last gate stops a model that's overconfident on thin data from dragging a 2.05 long shot into your ladder.
- Among slips inside the tolerance band (`--odds` +/- 7%) it picks the one with the **highest
  parlay win probability**, not the highest edge.
- It prints the model's and the bookmaker's win chance for the whole slip, the expected return,
  and (with `--stake`) a day-by-day ladder with the probability of surviving to each rung. Those
  survival numbers are the honest part: a 3-odds rollover at a 42% daily hit rate survives three
  days only 7% of the time.
- Defaults to today's kick-offs; `--tomorrow`, `--date YYYY-MM-DD`, `--time 12:00-23:59` or `--hours N` change the window.

Other flags mirror the main command (`--sport`, `--region`, `--markets`, `--outcome`, `--min-odds`,
`--max-odds`, `--legs`, `--model-weight`, `--force`, `--json`); `booker rollover --help` lists them.

### `booker backtest` - is the model honest?

```bash
python -m booker backtest                      # football, last 30 days, ~200 matches
python -m booker backtest --save               # ...and save a calibration the edge model applies automatically
python -m booker backtest --tier top --days 45 # major leagues only, longer window
python -m booker backtest -s basketball
```

It rebuilds each team's history *as it stood before kick-off* for every finished match in the window,
runs the same model the live picker uses, and reports per market: hit rate vs model average, Brier
score vs the "always predict the base rate" baseline, and a calibration table ("when the model says
70-80%, how often does it actually happen?"). It then fits a Platt-scaling correction
`p' = sigmoid(a*logit(p) + b)`; `--save` writes it to `.booker_cache/calibration.json`, and `--edge`
and `rollover` apply it automatically (`--no-calibration` to ignore). Once the saved fit is more than 30
days old, slips and rollover print a reminder to re-run `backtest --save`.

Historical bookmaker odds aren't available from the feed, so this measures whether the model's
probabilities are truthful, not whether they beat closing prices.

First results (football, 209 matches, Aug-Sep 2026): the model beats the base rate on 1X2, Double
Chance and Over/Under, is roughly calibrated (about 3 points overconfident in the 70-90% band, Platt
a=0.92), and is *worse* than the base rate on BTTS, so `rollover` skips GG/NG by default.

### Options (main command)

| Flag | Meaning | Default |
| --- | --- | --- |
| `--sport, -s` | Sport name or id: `football`, `basketball`, `tennis`, `ice hockey`, `5`, `sr:sport:5`... | `football` |
| `--region, -r` | SportyBet country site: `ng gh ke tz ug zm` | `ng` |
| `--leg` | Odds you want **per pick**, e.g. `1.20`. Uses that price up to +20% | none |
| `--parlay` / `--total-odds, -t` | Target **combined** odds for the slip, e.g. `3`. Also fills `--legs` if you omit it | `3` on football; none otherwise |
| `--min-odds` / `--max-odds` | Override the per-pick range | `1.20` / `2.00`, or the `--leg` band |
| `--tolerance` | Acceptable +/- fraction around the target | `0.10` (10%) |
| `--legs, -l` | Exact (`5`) or range (`3-8`) number of picks | derived from `--parlay` + `--leg`, else `1-8` |
| `--markets, -m` | Comma list: `1x2 ou dc gg dnb handicap winner` or numeric ids | sensible per-sport set |
| `--league, -L` | Comma list of leagues: aliases (`laliga epl efl ucl uel seriea bundesliga ligue1 mls ...`) or any text matched against `<country> <tournament>` (`"england premier"`, `"norway"`) | all |
| `--tier` | League bundle(s): `top`, `big5`, `europe` (comma list, combines with `--league`) | `top` on football; none otherwise |
| `--exclude, -X` | Reject fixtures whose competition or team names contain this text; `default` = reserves, youth (u17-u23), women, amateur, serie d, MLS Next Pro | `default` on football; none otherwise (`default` in `rollover`) |
| `--min-book-prob` | Drop outcomes the bookmaker rates below this probability, e.g. `0.5` | `0.50` on football; none otherwise |
| `--min-prob` | Drop picks whose blended win probability is below this | `0.55` on football; none otherwise |
| `--list-leagues` | Print leagues with events in the selected time window and exit | off |
| `--include-srl` | Include Simulated Reality League (computer-simulated) fixtures, skipped by default | off |
| `--outcome, -o` | Keep only picks whose label contains this text (`Home`, `Over 2.5`, `Yes`) | none |
| `--hours` | Only events starting within N hours (0 = no limit) | `48` |
| `--today` / `--tomorrow` | Only events kicking off today / tomorrow, local time (overrides `--hours`) | off |
| `--date` | Only events kicking off on a given local day, `YYYY-MM-DD` (overrides `--hours`) | none |
| `--time` | Kick-off time range, local: `12:00-23:59`, `18:00` for "from 18:00 on", or `23:00-02:00` to run past midnight into the next day | whole day |
| `--prefer-early` | Fill the slip from the earliest kick-offs in the window (instead of the highest-edge combo later in the day) | off |
| `--strategy` | `safest` (highest bookmaker probability first), `edge` (best model edge first), `rollover` (highest blended win probability) or `random` | `rollover` on football; `safest` otherwise |
| `--seed` | Seed for `--strategy random` | none |
| `--book` | Create the booking code (otherwise dry run) | off |
| `--force` | Book even if total odds missed `--total-odds` by more than `--tolerance` | off |
| `--json` | JSON output | off |

Edge model flags:

| Flag | Meaning | Default |
| --- | --- | --- |
| `--edge` | Rate picks with the stats model and show Form / Book% / Model% / Edge columns | on for football; off otherwise |
| `--min-edge` | Drop picks below this edge, e.g. `0.02` for +2% (implies `--edge`) | `0.02` on football; none otherwise |
| `--model-weight` | Share of the stats model vs the bookmaker's probability in the blend | `0.40` |
| `--form-games` | Recent matches per team fed to the model | `10` |
| `--max-matches` | Max fixtures to pull stats for (soonest kick-offs first); `0` = all | `120` |
| `--allow-unrated` | Keep picks the model couldn't rate in the pool | off |
| `--no-cache` | Don't cache stats in `.booker_cache/` (3h TTL) | off |
| `--no-calibration` | Ignore the correction saved by `booker backtest --save` | off |

Exit codes: `0` slip built, `2` nothing matched, `3` refused to book because total odds missed the target, `1` error.

### Reaching big totals (e.g. 100x)

Legs needed is roughly `log(target) / log(average pick odds)`: ~12 legs at 1.48 average, ~7 at 2.0,
~5 at 2.5. The tool prints this estimate along with how many matches survived your filters. If the
pool is smaller than your minimum legs, or the picks can't multiply up to the target, it prints a
warning and (with `--book`) refuses to book unless you pass `--force`. To grow the pool: widen
`--min-odds/--max-odds`, lower `--min-edge`, use `--max-matches 0`, or add `--hours 72`.

## How it picks

1. Fetches upcoming events for the sport and the requested markets.
2. Keeps every active outcome whose odds fall inside `--min-odds..--max-odds` (and matches `--outcome`, if set).
3. Football (unless you pass `--strategy safest` / `random`) always runs the stats model. It skips
   BTTS by default (the backtest prices GG/NG worse than the base rate), drops youth/reserves/women,
   and keeps only picks that clear `--min-edge`, `--min-prob` and `--min-book-prob`. Outer-line totals
   (Over 1.5/2, Under 3.5 and up), where the backtest finds the model no better than the base rate,
   must clear `--min-edge` by 3 more points; pass `--markets` yourself to turn that off. Other sports
   still need `--edge` / `--min-edge` to rate picks.
4. Collapses to one pick per match (a slip can't hold two picks on the same game), preferring the
   most probable outcome (`safest`), the highest edge (`edge`), or a random one (`random`).
5. If `--parlay` / `--total-odds` is given, a bounded depth-first search over log-odds explores combinations of
   `--legs` picks. Anything inside the tolerance band beats anything outside it; inside the band the
   highest total edge wins, outside it the closest product wins. Without a target it takes the first `--legs` picks.
6. With `--book`, posts the selections to SportyBet and prints the share code and URL.

To get the old football behaviour (bookmaker-probability ranking, no model gates):
`--strategy safest --exclude "" --min-book-prob 0`.

## The edge model

SportyBet's own "Statistics" tab is a Sportradar widget, and SportyBet's event and competitor ids
*are* Sportradar ids. So for every fixture we can pull the exact same data the site shows, with no
team-name matching: each side's last N results (`stats_team_lastx`) and the head-to-head record
(`stats_team_versusrecent`).

- **Football (and eSoccer/futsal):** recency-weighted goals for/against per team give expected
  goals for each side (`(home attack + away defence) / 2`, times a home-advantage factor), nudged
  toward head-to-head scoring if there are 3+ meetings. When both teams play in the same league,
  that form estimate is blended (70%, in log space) with **opponent-adjusted league ratings**
  (`booker/ratings.py`, ported from E Correct): an attack and defence rating for every team, fitted to
  the whole league season so each result counts for who it came against, with older games fading
  (half-life 180 days) and thin records pulled toward average. Cup ties between leagues keep the form
  estimate. A Poisson score grid with the Dixon-Coles low-score correction then prices
  1X2, Double Chance, Draw No Bet, Over/Under (whole-number lines exclude the push) and BTTS.

  On the December 2026 backtest (524 matches over 45 days), adding the ratings lowered the Brier
  score from 0.2146 to 0.2049 (lower is better), with gains in every market tested. Try other weights
  with `booker backtest --ratings-weight 0.5`; `0` turns the ratings off.
- **Everything else:** a recency-weighted W/D/L form rate for each side plus a small home edge and
  head-to-head nudge gives P(home win), which prices two-way Winner markets.
- **Blend:** `p = w * model + (1 - w) * bookmaker`, where the bookmaker probability is SportyBet's
  own de-vigged `probability` field. `w` is `--model-weight` scaled down when a team has fewer than
  `--form-games` results. **Edge = p x odds - 1.**

Teams with fewer than 4 recent results, and markets the model doesn't price (correct score,
handicaps, ...), are left unrated and excluded unless `--allow-unrated` is passed.

This is a deliberately simple, transparent model. It has no injuries or lineups, ratings don't
compare teams across leagues, and a 10-game Poisson fit is noisy, so treat Model% as a second opinion
rather than truth. `--model-weight` is the dial: `0` ranks purely by bookmaker probability, `1`
trusts the stats alone. Football's default blend is still 40% model / 60% book, but a pick only
lands on the slip if the model rated it and the price still looks short.

## Hosting (Vercel + Supabase)

The same app runs hosted with no code paths of its own beyond a few switches:

- **Where:** one Vercel Python function (`api/index.py`, every path rewritten to it by `vercel.json`), pinned to
  Frankfurt (`fra1`). Region matters: SportyBet rate-limits most data-centre regions (US, London, Paris, Cape
  Town, Mumbai, Singapore all failed a 30-call test in Dec 2026); Frankfurt passed every call.
- **Database:** Supabase Postgres in Frankfurt. `booker/db.py` switches from SQLite to Postgres whenever
  `BOOKER_DATABASE_URL` or `POSTGRES_URL` is set (the Supabase integration sets the latter), and
  `booker/store.py` keeps the small state files (calibration, last scan, small caches, API budgets) in a `files`
  table. Sportradar's responses are not stored there: reading them back on every scan is what used up the free
  plan's bandwidth in Dec 2026. They are fetched when needed and kept only on the function's own `/tmp`.
  A slip check asks SportyBet for today's prices of just those matches (`booker/quotes.py`). Locally, with neither variable set, everything stays SQLite and plain files.
- **Schedule:** there are no background threads when hosted. Supabase's `pg_cron` calls `/api/cron/tick` at
  8am, 12pm and 6pm Lagos time (`0 7,11,17 * * *` in UTC; keep it in step with `HOSTED_SCAN_HOURS` in `booker/scanner.py`) with the `CRON_SECRET` (as an `Authorization: Bearer` header only); that one request scans, settles finished games and prunes old cache rows.
  `/api/cron/settle` (same secret) settles finished games without scanning. If Sportradar refuses more than a quarter of a
  scan's requests, the scan is dropped, tried once more, and the previous predictions stay up.
  Jobs (build slip, rollover, backtest, check) run inside their request.
- **Accounts:** Supabase Auth (Google, or email + password with email confirmation and password reset). The
  frontend gets the project URL and publishable key from `/api/session`; the server checks each request's access
  token against the project's signing keys (`booker/users.py`). Anyone can browse Predictions, Record and How it
  works; everything personal (slips, My bets, Play safe, alerts, settings) is per user. Emails listed in
  `BOOKER_ADMIN_EMAILS` get Ops, manual scans, backtests and the publishing switch; the first admin to sign in
  takes over the data from before accounts. A hosted copy without Supabase Auth configured refuses the API (503).
- **Play safe across deletions:** deleting your data keeps a running break, limits, cool-offs and this week's
  totals; hosted, they're also kept for 30 days (or the rest of the break) against a hash of the email and come
  back if it signs up again. "Today" and "this week" follow the user's time zone (`BOOKER_TIME_ZONE`, default
  Africa/Lagos, until the browser reports one).
- **Environment variables (Vercel, Production):** the Supabase ones (added by the integration, including
  `SUPABASE_SERVICE_ROLE_KEY` so "Delete my account" can remove the login), `CRON_SECRET`, `BOOKER_ADMIN_EMAILS`,
  `BOOKER_SCAN_MINUTES`, and the optional API keys from `.env.example`.
- **Moving local data up:** `BOOKER_DATABASE_URL=... python scripts/copy_to_postgres.py` (safe to re-run).
- **Deploy:** pushing to `main` deploys production (other branches get preview links; `.vercelignore` leaves out the frontend source, tests,
  docs and local data; the built page in `booker/static/app` is what ships).

## Tests

```bash
python -m unittest discover -s tests
cd frontend && npm test
```

## Caveats

- These are undocumented endpoints (SportyBet and Sportradar); either can change or block them without notice.
- Booking codes expire when the earliest selected event kicks off.
- SportyBet may reject individual selections at booking time (suspended markets); the tool reports
  how many were dropped.
- This tool does not place bets or handle money. Gamble responsibly.
