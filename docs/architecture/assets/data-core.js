/* booker technical documentation: prose sections.
   [[path:line]] / [[path:a-b]] become GitHub links (repo Emmanjr/sportybooker, branch main).
   <div data-widget="…"> placeholders are filled by app.js. */
window.DOCS = window.DOCS || {};
DOCS.repo = 'Emmanjr/sportybooker';
DOCS.branch = 'main';
DOCS.commit = '99d6a14';
const U = '<span class="badge b-unv">Unverified</span>';

DOCS.sections = [
{ id: 'overview', group: 'Start', num: '', title: 'Overview', html: `
<p class="lead">booker reads SportyBet's football fixtures and odds every 15 minutes, rates every price with a small statistical model blended with the bookmaker's own view, and publishes the few prices that look like value after a set of caution rules. Every rated pick is logged once and graded publicly. Signed-in users can turn picks into a SportyBet <em>booking code</em> under limits they set themselves. booker never places a bet or handles money [[frontend/src/App.tsx:333]].</p>
<div class="grid">
  <div class="card"><h4>Stack</h4><p>React + Vite single-page app, FastAPI backend in one Vercel Python function (Frankfurt), Supabase Postgres and Auth, Supabase pg_cron as the scheduler [[vercel.json:1-8]] [[api/index.py:1-17]].</p></div>
  <div class="card"><h4>Two modes</h4><p><b>Hosted</b> (a database URL is set): Postgres, accounts, cron. <b>Local</b>: SQLite, plain files, one implicit admin, background threads [[booker/db.py:28-50]] [[booker/users.py:44-46]].</p></div>
  <div class="card"><h4>Scale of the code</h4><p>~11,300 lines of Python in <code>booker/</code> (30 files, including <code>__init__</code> and <code>__main__</code>, plus the <code>motivated/</code> package), ~4,800 lines of page components in <code>frontend/src/pages</code>. 67 HTTP routes (66 handlers plus the <code>/assets</code> static mount), 17 tables.</p></div>
  <div class="card"><h4>Snapshot</h4><p>Written from commit <code>99d6a14</code> on <code>main</code>. Links point at <code>main</code>, so line numbers drift as the code changes.</p></div>
</div>
<h3>How to read this site</h3>
<ul>
  <li>Every behavioural claim links to the code: <a class="cite" href="https://github.com/Emmanjr/sportybooker/blob/main/booker/scanner.py#L41" target="_blank" rel="noopener">booker/scanner.py:41</a>.</li>
  <li>${U} marks anything the code cannot confirm (dashboard settings, external contracts, things only the README states).</li>
  <li class="ionly">Keyboard: <kbd>/</kbd> search, <kbd>Esc</kbd> close a panel, arrow keys step a sequence diagram, <kbd>+</kbd> / <kbd>−</kbd> / <kbd>0</kbd> zoom the architecture diagram.</li>
  <li class="ionly">Every heading is linkable: the address bar keeps <code>#section</code>.</li>
</ul>
<h3>The system in one paragraph</h3>
<p>A tick from pg_cron hits <code>/api/cron/tick</code> [[booker/web.py:1250-1266]]. The scanner pulls up to 30 pages of SportyBet fixtures [[booker/scanner.py:422-433]], rates up to 250 matches with form, head-to-head and league ratings from Sportradar [[booker/edge.py:381-474]], applies the caution rules [[booker/scanner.py:467-500]], writes the public <code>feed</code> and the write-once <code>predictions</code> log [[booker/scanner.py:504-515]], saves a snapshot every page reads [[booker/scanner.py:517-535]], and alerts users [[booker/scanner.py:542]]. The same tick settles finished matches from Sportradar results [[booker/history.py:412-474]]. Pages read the snapshot and the record; personal routes are scoped by the Supabase user id [[booker/users.py:71-76]].</p>
` },

{ id: 'context', group: 'Architecture', num: '1', title: 'System context', html: `
<p class="lead">Who uses booker and every external system it depends on.<span class="ionly"> Click a box to open its card; click <b>booker</b> to drill into containers, then the FastAPI box to drill into components.</span><span class="ponly"> The three diagrams go from the whole system, to its containers, to the backend modules. The cards behind each box are in Appendix A and Section 3.</span></p>
<div data-widget="arch"></div>
<h3>Users</h3>
<div class="tablewrap"><table><thead><tr><th>Who</th><th>Can do</th><th>How identified</th></tr></thead><tbody>
<tr><td>Visitor</td><td>Read Predictions, Accumulators, Match, Price, Results &amp; record, Teams &amp; leagues, Model lab, How it works. Run the two public calculators.</td><td>No token. Every <code>GET /api/*</code> and <code>PUBLIC_WRITES</code> pass the gate [[booker/web.py:1273]] [[booker/web.py:1286-1287]].</td></tr>
<tr><td>Signed-in user</td><td>Everything personal: booking codes, saved slips, My bets, Play safe, alerts, watchlist, settings, export and delete.</td><td>Supabase JWT verified on every request [[booker/users.py:115-144]].</td></tr>
<tr><td>Admin</td><td>Also: start/cancel scans, run backtests, force settlement, Ops console, pause publishing.</td><td>JWT email in <code>BOOKER_ADMIN_EMAILS</code> [[booker/users.py:59-60]] [[booker/users.py:141-143]].</td></tr>
</tbody></table></div>
<h3>External systems</h3>
<div class="tablewrap"><table><thead><tr><th>System</th><th>What booker calls</th><th>How often</th><th>If it is down</th></tr></thead><tbody>
<tr><td><a href="#card:x-sportybet">SportyBet API</a></td><td>Upcoming fixtures with odds; event detail; load a booking code; create a booking code [[booker/client.py:94-158]]</td><td>Every scan (15 min hosted); on demand</td><td>No new feed (old snapshot stays); <code>/api/book</code> → 502 [[booker/web.py:493-496]]</td></tr>
<tr><td><a href="#card:x-sportradar">Sportradar stats</a></td><td>Team form, head-to-head, season results, tables [[booker/stats.py:173-302]]</td><td>Every scan (3 h cache); every settlement (uncached) [[booker/stats.py:127]] [[booker/history.py:414]]</td><td>Matches unrated, so nothing published; settlement stalls, legs go <code>unknown</code> after 7 days [[booker/history.py:23]]</td></tr>
<tr><td><a href="#card:x-oddsapi">The Odds API</a></td><td>Other bookmakers' odds for one league [[booker/oddsapi.py:116-151]]</td><td>Price page only; ≤ 10 calls/day, 6 h cache [[booker/oddsapi.py:27-29]]</td><td>No comparison on the Price page; nothing else</td></tr>
<tr><td><a href="#card:x-ai">Tavily, Hugging Face, Groq, Typesafe</a></td><td>News search, relevance, summary, risk flag [[booker/ai.py:38-58]]</td><td>When a user opens research; ≤ 30 uncached/day, 3 h cache</td><td>Research panel empty. Picks unaffected (informational only)</td></tr>
<tr><td><a href="#card:x-supapg">Supabase Postgres</a></td><td>All tables and cached files [[booker/db.py:201-224]]</td><td>Every data request</td><td>Hosted app effectively down</td></tr>
<tr><td><a href="#card:x-supaauth">Supabase Auth</a></td><td>Browser sign-in; server JWKS; admin delete user [[booker/users.py:106-163]]</td><td>Sign-in; JWKS cached 1 h</td><td>No sign-in; visitors can still read public pages</td></tr>
<tr><td><a href="#card:x-vercel">Vercel</a></td><td>Hosting, routing, region <code>fra1</code> [[vercel.json:3]]</td><td>Every request</td><td>Site down</td></tr>
<tr><td><a href="#card:x-pgcron">pg_cron</a></td><td><code>/api/cron/tick</code> with <code>CRON_SECRET</code> [[booker/web.py:1136]]</td><td>Every 15 min (per code comment; definition ${U})</td><td>No scans, settlement, alerts or pruning when hosted</td></tr>
</tbody></table></div>
` },

{ id: 'containers', group: 'Architecture', num: '2', title: 'Containers and deployment modes', html: `
<p class="lead">What runs where. The diagram's second level shows the same picture interactively.</p>
<p><button class="btn sm" type="button" data-arch-level="containers">Open the container diagram</button></p>
<div class="grid">
  <button class="card" type="button" data-card="c-spa"><h4>React SPA</h4><p>Built into <code>booker/static/app</code>, served by FastAPI at <code>/</code> [[booker/web.py:348-363]].</p></button>
  <button class="card" type="button" data-card="x-vercel"><h4>FastAPI on Vercel</h4><p>One Python function, <code>fra1</code>, 300 s limit, every path rewritten to it [[vercel.json:3-7]].</p></button>
  <button class="card" type="button" data-card="x-supapg"><h4>Supabase Postgres</h4><p>All hosted state, through a SQLite-dialect adapter [[booker/db.py:143-192]].</p></button>
  <button class="card" type="button" data-card="x-supaauth"><h4>Supabase Auth</h4><p>Sign-in in the browser, JWT checks on the server [[booker/users.py:115-144]].</p></button>
  <button class="card" type="button" data-card="x-pgcron"><h4>pg_cron tick</h4><p>Scan + settle + prune every 15 minutes [[booker/web.py:1250-1266]].</p></button>
  <button class="card" type="button" data-card="c-local"><h4>Local Mac mode</h4><p>SQLite, files, threads, no accounts [[booker/web.py:1359-1383]].</p></button>
</div>
<h3>How <code>db.hosted()</code> switches everything</h3>
<div class="tablewrap"><table><thead><tr><th>Concern</th><th>Hosted (<code>BOOKER_DATABASE_URL</code> or <code>POSTGRES_URL</code> set)</th><th>Local (neither set, or the value <code>sqlite</code>)</th></tr></thead><tbody>
<tr><td>Switch</td><td colspan="2"><code>database_url()</code> / <code>hosted()</code> [[booker/db.py:28-50]]</td></tr>
<tr><td>Database</td><td>Postgres via <code>PgConnection</code> [[booker/db.py:216-224]]</td><td>SQLite at <code>$BOOKER_HOME/history.db</code> (default <code>.booker</code>) [[booker/history.py:98-99]]</td></tr>
<tr><td>Small state files</td><td>Rows in <code>files</code> [[booker/store.py:59-70]]</td><td>Plain files, written atomically [[booker/store.py:59-65]]</td></tr>
<tr><td>Accounts</td><td>On if <code>SUPABASE_URL</code> is set, else the API answers 503 [[booker/users.py:44-46]] [[booker/web.py:1295-1299]]</td><td>Off: one <code>LOCAL</code> admin user, id '' [[booker/users.py:38]]</td></tr>
<tr><td>Scans</td><td>pg_cron → <code>/api/cron/tick</code>, synchronous [[booker/scanner.py:582-618]]</td><td>Scheduler thread every <code>BOOKER_SCAN_MINUTES</code> (default 15) [[booker/web.py:1342-1350]] [[booker/scanner.py:628-642]]</td></tr>
<tr><td>Settlement</td><td>Inside the tick</td><td>Thread every 300 s [[booker/web.py:596]] [[booker/web.py:620-633]]</td></tr>
<tr><td>Jobs</td><td>Run inside the request; result saved to <code>files</code> [[booker/web.py:223-258]]</td><td>Background thread, polled</td></tr>
<tr><td>Snapshot</td><td>Reloaded from <code>files</code> at most every 30 s per instance [[booker/scanner.py:313-330]]</td><td>In memory + <code>scan.json</code></td></tr>
<tr><td>Cache pruning</td><td>Tick deletes <code>.booker_cache/</code> rows &gt; 24 h [[booker/store.py:101-110]]</td><td>No-op</td></tr>
<tr><td>Day boundaries</td><td><code>BOOKER_TIME_ZONE</code> (default Africa/Lagos) until the browser reports one [[booker/account.py:305-311]]</td><td>The computer's clock</td></tr>
</tbody></table></div>
<p class="note">A deployment with no database URL behaves like <b>local</b> mode even on Vercel: SQLite in <code>/tmp/booker</code>, no auth gate, every visitor is the local admin. See the security section on previews.</p>
` },

{ id: 'components', group: 'Architecture', num: '3', title: 'Backend components', html: `
<p class="lead">One card per module in <code>booker/</code>.<span class="ionly"> Click a card for its key functions, what it reads and writes, and who calls it.</span><span class="ponly"> Each card lists its key functions, what it reads and writes, and who calls it.</span> The third level of the architecture diagram shows the same modules with their dependencies.</p>
<p><button class="btn sm" type="button" data-arch-level="components">Open the component diagram</button></p>
<div data-widget="modules"></div>
<p>Not shown as cards: <code>booker/__init__.py</code> and <code>booker/__main__.py</code> (entry shims), <code>booker/static/</code> (built assets and the classic page), and <code>booker/motivated/{cli,model,motivation,markets,rollover,backtest}.py</code> (grouped under the <b>motivated/</b> card). The top-level <code>motivated/</code> package is a legacy shim that forwards to <code>booker.motivated.cli</code> [[motivated/__init__.py]].</p>
` },

{ id: 'frontend', group: 'Architecture', num: '4', title: 'Frontend', html: `
<p class="lead">A React single-page app with a hash router (<code>#/section/sub</code>). The shell decides what to show from the first two path parts [[frontend/src/App.tsx:250-251]].</p>
<h3>Page map</h3>
<p>Every route the app handles in <code>App.tsx</code>, with the endpoints each page calls (found by searching each file for <code>api(</code>, <code>runJob</code> and <code>download</code>).</p>
<div data-widget="pages"></div>
<h3>Access rules in the shell</h3>
<ul>
  <li><b>PERSONAL</b> sections (My bets, Alerts, Play safe, Settings, Rollover, Check a code) show a <code>SignInWall</code> to visitors [[frontend/src/App.tsx:58-76]] [[frontend/src/App.tsx:317]].</li>
  <li><b>Admin-only</b> UI: the Scan button [[frontend/src/App.tsx:304-306]] and the Ops page (others are redirected) [[frontend/src/App.tsx:288]]. The server enforces the same rules independently [[booker/web.py:1274-1275]].</li>
  <li><b>Onboarding</b> replaces any non-standalone page until the user's settings say <code>onboarded</code> [[frontend/src/App.tsx:289]].</li>
  <li><b>Old addresses</b> redirect [[frontend/src/App.tsx:50-53]]; anything unknown goes to Predictions [[frontend/src/App.tsx:290-291]].</li>
</ul>
<h3>Shared components and libraries</h3>
<div class="tablewrap"><table><thead><tr><th>File</th><th>Role</th></tr></thead><tbody>
<tr><td><code>components/BookingSlip.tsx</code></td><td>The right-hand slip on Predictions, Match, Price, Team and Leagues pages [[frontend/src/App.tsx:55]] [[frontend/src/App.tsx:336]]. Checks prices and kick-offs every 60 s, checks Play safe as the stake changes, books the code, saves the slip and records "I placed this bet". Detailed in flow <a href="#flows">5c</a>.</td></tr>
<tr><td><code>components/SlipView.tsx</code></td><td>Renders a built slip (Build page), books or saves it [[frontend/src/components/SlipView.tsx:57-66]].</td></tr>
<tr><td><code>components/Research.tsx</code></td><td>AI briefing toggle/panel; calls <code>/api/ai/*</code> [[frontend/src/components/Research.tsx:22-93]].</td></tr>
<tr><td><code>components/BacktestProof.tsx</code></td><td>Shows the published backtest [[frontend/src/components/BacktestProof.tsx:18]].</td></tr>
<tr><td><code>components/bk.tsx</code>, <code>design.css</code></td><td>The design system: tokens for light and dark (warm neutral surfaces, emerald brand, Inter / Inter Tight / JetBrains Mono) [[frontend/src/design.css:5-50]]. This documentation uses the same tokens.</td></tr>
<tr><td><code>lib/api.ts</code></td><td>The only place that calls <code>fetch</code>: adds the Bearer token, raises a sign-in prompt on 401 for writes, polls jobs every 700 ms, downloads with the token [[frontend/src/lib/api.ts:10-90]]. Enforced by a guardrail in <code>scripts/check.sh</code>.</td></tr>
<tr><td><code>lib/auth.tsx</code></td><td>Sign-in state; see flow <a href="#flows">5d</a>.</td></tr>
<tr><td><code>lib/account.tsx</code></td><td>Settings, usage and alerts for the signed-in user, refreshed every 60 s; a 60 s activity heartbeat while the tab is visible [[frontend/src/lib/account.tsx:60-125]].</td></tr>
<tr><td><code>lib/status.tsx</code></td><td>Polls <code>/api/status</code> every 20 s (1.2 s while scanning) and <code>/api/live</code> every 60 s for the live badge [[frontend/src/lib/status.tsx:40-62]].</td></tr>
<tr><td><code>lib/basket.ts</code></td><td>The basket in <code>localStorage</code>, one pick per match [[frontend/src/lib/basket.ts:6]].</td></tr>
<tr><td><code>lib/staking.ts</code></td><td>Fractional-Kelly stake suggestions [[frontend/src/lib/staking.ts:6-24]].</td></tr>
</tbody></table></div>
<h3>Auth flow in <code>lib/auth.tsx</code></h3>
<ol>
  <li>Ask the server whether accounts are on: <code>GET /api/session</code> [[frontend/src/lib/auth.tsx:54]]. Nothing about the Supabase project is baked into the build [[frontend/src/lib/auth.tsx:1-5]].</li>
  <li>If on, import supabase-js lazily with PKCE and URL session detection [[frontend/src/lib/auth.tsx:58-60]], and hand <code>api.ts</code> a token source [[frontend/src/lib/auth.tsx:70]].</li>
  <li>Listen for auth events, including <code>PASSWORD_RECOVERY</code> [[frontend/src/lib/auth.tsx:72-73]]; after each change, re-read <code>/api/session</code> to learn the user and admin flag from the server [[frontend/src/lib/auth.tsx:84]].</li>
  <li>Expose sign-in (Google, email), sign-up, reset, resend and sign-out [[frontend/src/lib/auth.tsx:98-131]].</li>
</ol>
<p>Provider order in <code>main.tsx</code>: Options → Toast → Status → Auth → Account [[frontend/src/main.tsx]].</p>
` },

{ id: 'flows', group: 'Behaviour', num: '5', title: 'Data flows (steppable)', html: `
<p class="lead"><span class="ionly">Each diagram steps one message at a time. Use the buttons, click a message, or focus the diagram and press <kbd>←</kbd> / <kbd>→</kbd>. The text under each diagram explains the current step with its code.</span><span class="ponly">Each flow is a sequence diagram followed by its steps, numbered to match, each with the code that does it.</span></p>
<div data-widget="seq" data-id="scan"></div>
<div data-widget="seq" data-id="settle"></div>
<div data-widget="seq" data-id="slip"></div>
<div data-widget="seq" data-id="auth"></div>
<div data-widget="seq" data-id="backtest"></div>
` },

{ id: 'model', group: 'Behaviour', num: '6', title: 'The prediction model', html: `
<p class="lead">Plain English first, then the maths, then every caution rule with its constant.</p>
<h3>In plain English</h3>
<ol>
  <li><b>Guess the goals.</b> For each match booker estimates how many goals each side will score from the last 10 games of each team (recent games count more), a 10 % home advantage, head-to-head when there are at least 3 meetings, and, inside one league season, ratings that account for who each team played.</li>
  <li><b>Turn goals into chances.</b> Those two numbers give a probability for every scoreline. Adding up scorelines gives home/draw/away, double chance, draw no bet, over/under and both-teams-to-score.</li>
  <li><b>Correct known bias.</b> A calibration fitted on past matches nudges over-confident probabilities back.</li>
  <li><b>Listen to the bookmaker.</b> The model's chance is mixed with the bookmaker's: at most 40 % model and 60 % bookmaker, less model when a team has played fewer than 10 recent games.</li>
  <li><b>Is the price good?</b> Edge = (mixed chance × odds) − 1. Edges of 5 % or more are value.</li>
  <li><b>Be careful.</b> Value picks that look too good, sit at long odds without enough extra edge, come from weak markets, or have low confidence are held back and still graded. Of what is left, only the best pick per match is published.</li>
</ol>
<h3>The maths</h3>
<h4>Recent form</h4>
<div class="formula">w<sub>k</sub> = 0.85<sup>k</sup> (k = 0 newest)  →  GF = Σ w<sub>k</sub>·goals<sub>k</sub> / Σ w<sub>k</sub></div>
<p>Decay 0.85, last 10 games, at least 4 games per team or the match is unrated [[booker/edge.py:34-40]] [[booker/edge.py:158-165]] [[booker/edge.py:280-281]].</p>
<h4>Expected goals</h4>
<div class="formula">λ<sub>h</sub> = ((GF<sub>h</sub> + GA<sub>a</sub>) / 2) × 1.10<br>λ<sub>a</sub> = ((GF<sub>a</sub> + GA<sub>h</sub>) / 2) ÷ 1.10<br>if ≥ 3 head-to-heads: λ ← 0.8·λ + 0.2·λ<sub>h2h</sub><br>with league ratings: λ ← exp(0.3·ln λ + 0.7·ln λ<sub>ratings</sub>)<br>clamp λ to [0.15, 5.0]</div>
<p>[[booker/edge.py:289-310]]. The ratings weight 0.7 was chosen from a December 2026 backtest recorded in the code comment [[booker/edge.py:45-50]].</p>
<h4>League ratings</h4>
<p>Per league season, each team gets an attack and a defence strength: log-rate = base + attack<sub>home</sub> − defence<sub>away</sub> (+ home advantage). Fitted by 60 ridge-regularised Newton steps (regularisation 3.0) with results weighted by a 180-day half-life [[booker/ratings.py:33-37]] [[booker/ratings.py:72-121]]. A team needs ≥ 6 weighted matches and a season ≥ 30 matches to count [[booker/ratings.py:36-37]]. Ratings are fitted once per season per UTC day using only earlier results [[booker/ratings.py:136-180]].</p>
<h4>Scorelines: Poisson with Dixon-Coles</h4>
<div class="formula">P(i, j) = Pois(i; λ<sub>h</sub>) · Pois(j; λ<sub>a</sub>) · τ(i, j),  i, j ≤ 10<br>τ(0,0) = 1 − λ<sub>h</sub>λ<sub>a</sub>ρ   τ(0,1) = 1 + λ<sub>h</sub>ρ   τ(1,0) = 1 + λ<sub>a</sub>ρ   τ(1,1) = 1 − ρ   ρ = −0.10</div>
<p>[[booker/edge.py:178-197]] [[booker/edge.py:41-44]]. Outcomes are normalised over the truncated grid; whole-number totals exclude the push [[booker/edge.py:198-227]].</p>
<h4>Market probability, calibration, blend, edge</h4>
<div class="formula">p<sub>mkt</sub> = SportyBet probability if 0 &lt; p &lt; 1 and p·odds ≤ 1.05, else 1/odds<br>p<sub>model</sub>' = σ(a · logit(p<sub>model</sub>) + b)          (Platt; identity if not fitted)<br>w = 0.40 × clamp(min(n<sub>home</sub>, n<sub>away</sub>) / 10, 0, 1)<br>p<sub>blend</sub> = w · p<sub>model</sub>' + (1 − w) · p<sub>mkt</sub><br>edge = p<sub>blend</sub> × odds − 1</div>
<p>[[booker/edge.py:373-378]] [[booker/edge.py:63-69]] [[booker/edge.py:434-469]]. "Win probability" shown to users is <code>p<sub>blend</sub></code> [[booker/selector.py:96-103]].</p>

<h3>Caution rules and thresholds</h3>
<div class="tablewrap"><table><thead><tr><th>Constant</th><th>Value</th><th>Effect</th><th>Code</th></tr></thead><tbody>
<tr><td><code>MIN_ODDS</code>, <code>MAX_ODDS</code></td><td>1.15, 5.0</td><td>Prices outside are not scanned</td><td>[[booker/scanner.py:38]]</td></tr>
<tr><td><code>MAX_MATCHES</code> / <code>MAX_PAGES</code></td><td>250 / 30</td><td>Fixtures rated / fixture pages read per scan</td><td>[[booker/scanner.py:44-45]]</td></tr>
<tr><td><code>MIN_EDGE</code></td><td>0.05</td><td>Value threshold for the feed</td><td>[[booker/scanner.py:39-41]]</td></tr>
<tr><td><code>MAX_CREDIBLE_EDGE</code></td><td>0.20</td><td>Anomaly if edge &gt; 20 %</td><td>[[booker/edge.py:112]] [[booker/edge.py:120-121]]</td></tr>
<tr><td><code>MAX_MODEL_GAP</code></td><td>0.25</td><td>Anomaly if |model − market| &gt; 25 points</td><td>[[booker/edge.py:113]] [[booker/edge.py:122-124]]</td></tr>
<tr><td><code>MATCH_DISTRUST_SHARE</code> / <code>_MIN_MARKETS</code></td><td>0.5 / 3</td><td>Hold the whole match when ≥ half of ≥ 3 rated markets are anomalies</td><td>[[booker/scanner.py:119-137]]</td></tr>
<tr><td><code>LONG_ODDS_EDGE_PER_POINT</code> (<code>EDGE_PER_ODDS_POINT</code>)</td><td>0.03</td><td>Needed edge = 5 % + 3 % × (odds − 2) above 2.00</td><td>[[booker/scanner.py:42]] [[booker/scanner.py:145-146]] [[booker/edge.py:139-143]]</td></tr>
<tr><td><code>WEAK_MARKETS</code></td><td>{"29": BTTS}</td><td>Always held</td><td>[[booker/scanner.py:47]]</td></tr>
<tr><td><code>OUTER_TOTALS_EXTRA_EDGE</code></td><td>0.03</td><td>Over ≤ 2 or Under ≥ 3.5 need 3 more points</td><td>[[booker/service.py:93-110]]</td></tr>
<tr><td><code>MIN_CONFIDENCE</code></td><td>3</td><td>Confidence 1–2 is held</td><td>[[booker/scanner.py:43]]</td></tr>
<tr><td><code>ACCA_MIN_EDGE</code></td><td>0.02</td><td>Accumulator pool: odds-scaled, plus outer-totals extra; no anomalies or weak markets</td><td>[[booker/scanner.py:345-356]]</td></tr>
<tr><td><code>CALIBRATION_STALE_DAYS</code></td><td>30</td><td>Ops flags an old calibration</td><td>[[booker/edge.py:88-104]]</td></tr>
</tbody></table></div>
<h4>Required edge by odds (long-odds rule)</h4>
<div class="tablewrap"><table><thead><tr><th>Odds</th><th>1.50</th><th>2.00</th><th>2.50</th><th>3.00</th><th>4.00</th><th>5.00</th></tr></thead><tbody>
<tr><td>Edge needed to publish</td><td>5.0 %</td><td>5.0 %</td><td>6.5 %</td><td>8.0 %</td><td>11.0 %</td><td>14.0 %</td></tr>
<tr><td>… if an outer total</td><td>8.0 %</td><td>8.0 %</td><td>9.5 %</td><td>11.0 %</td><td>14.0 %</td><td>17.0 %</td></tr>
</tbody></table></div>
<h4>Confidence score (1–5)</h4>
<p>Start from win probability: &lt; 0.40 → 1, &lt; 0.55 → 2, &lt; 0.70 → 3, &lt; 0.82 → 4, else 5. Subtract 1 each for: data strength &lt; 0.8 (fewer than 8 of the last 10 games) or no info; no league ratings; model and bookmaker more than 15 points apart; an outer total or weak market. Clamp to 1–5 [[booker/scanner.py:82-98]].</p>
<h4>Order of the hold reasons</h4>
<p>A match-level distrust reason wins; otherwise, per pick: anomaly → long odds → weak market → outer totals → confidence [[booker/scanner.py:101-116]] [[booker/scanner.py:473-474]]. Then the highest-edge clean pick per match is published [[booker/scanner.py:484-488]].</p>
<h3>Calibration</h3>
<p>The backtest replays recent finished matches with form rebuilt from games before each kick-off, then fits Platt parameters (a, b) by gradient descent (400 iterations, learning rate 0.05) [[booker/backtest.py:223-237]]. It reports the calibration out of sample (fit on the older half, score on the newer half) [[booker/backtest.py:304-311]]. Saving writes <code>calibration.json</code> [[booker/backtest.py:341-352]], which every scan loads [[booker/scanner.py:446-448]]. Separately, the public record shows a live calibration table in bins 0–50 %, 50–60 % … 90–100 % [[booker/record.py:22]].</p>
<h3>Other sports</h3>
<p>Non-football sports use a two-way form rate instead of the goal model [[booker/edge.py:348-362]] [[booker/edge.py:434-435]]. The scanner only scans football (<code>sr:sport:1</code>) [[booker/scanner.py:36]].</p>
` },

{ id: 'data', group: 'Reference', num: '7', title: 'Data model', html: `
<p class="lead">17 tables. The same DDL runs on SQLite and Postgres (translated by <code>db.schema_to_pg</code> [[booker/db.py:75-83]]).<span class="ionly"> Click a table for its columns, scope and rules.</span><span class="ponly"> Every table's columns, scope and rules follow the diagram.</span> Lines are logical links unless marked as a declared foreign key.</p>
<div data-widget="erd"></div>
<h3>Rules that matter</h3>
<ul>
  <li><b>Write-once</b>: <code>predictions</code> (except result and score) and <code>feed</code> are inserted with <code>ON CONFLICT DO NOTHING</code>, so the public record cannot be rewritten after the fact [[booker/history.py:58-61]] [[booker/history.py:74-76]] [[booker/history.py:175-210]].</li>
  <li><b>Per-user</b> tables carry <code>user_id</code>; every query filters by <code>users.uid()</code>. Local data uses user_id '' and is handed to the first admin once [[booker/account.py:657-670]].</li>
  <li><b>Site-wide settings</b> live in <code>settings</code> under user_id <code>*</code> [[booker/users.py:39]].</li>
  <li><b>Deletion</b> removes settings, limits, limit_changes, bets, alerts, watchlist, activity and slips for the user, keeps the public record, then puts Play safe protections back [[booker/account.py:617-631]]. Legs go with their slips through the cascade [[booker/history.py:49]].</li>
  <li><b>Migrations</b> are additive and run on connect: <code>slips.user_id</code> [[booker/history.py:126-136]], account tables re-keyed by user and new bet columns [[booker/account.py:60-105]].</li>
  <li><b>Postgres ids</b>: tables with an <code>id</code> primary key become <code>BIGSERIAL</code> and inserts get <code>RETURNING id</code> [[booker/db.py:55-83]].</li>
</ul>
` },

{ id: 'api', group: 'Reference', num: '8', title: 'API reference', html: `
<p class="lead">Every route registered on the FastAPI app (listed from <code>app.routes</code> at this commit).<span class="ionly"> Filter by auth level or by page, or type to search.</span> The line link opens the handler.</p>
<div data-widget="api"></div>
<h3>Auth levels</h3>
<div data-widget="authlegend"></div>
` },

{ id: 'states', group: 'Behaviour', num: '9', title: 'State machines', html: `
<p class="lead">How predictions, slips, legs, bets and Play safe change state, and what triggers each change.</p>
<div data-widget="sm" data-id="prediction"></div>
<div data-widget="sm" data-id="slip"></div>
<div data-widget="sm" data-id="bet"></div>
<div data-widget="sm" data-id="playsafe"></div>
` },

{ id: 'security', group: 'Operations', num: '10', title: 'Security model', html: `
<p class="lead">One middleware decides who may call what; handlers add a second line by scoping every personal query to the caller.</p>
<h3>The gate lists</h3>
<div class="tablewrap"><table><thead><tr><th>List</th><th>Paths</th><th>Meaning</th></tr></thead><tbody>
<tr><td><code>OPEN_PATHS</code></td><td><code>/api/cron/</code>, <code>/api/session</code></td><td>Always pass the gate (cron checks its own secret) [[booker/web.py:1276]]</td></tr>
<tr><td><code>ADMIN_ONLY</code></td><td><code>/api/ops</code>, <code>/api/jobs/backtest</code>, <code>/api/history/settle</code></td><td>Any method, prefix match [[booker/web.py:1274]]</td></tr>
<tr><td><code>ADMIN_ONLY_WRITES</code></td><td><code>/api/scan</code></td><td>Non-GET only, prefix match (covers <code>/api/scan/cancel</code>) [[booker/web.py:1275]]</td></tr>
<tr><td><code>PUBLIC_WRITES</code></td><td><code>/api/accumulators</code>, <code>/api/slip/check</code></td><td>Writes that are read-only calculators [[booker/web.py:1273]]</td></tr>
<tr><td>(rule)</td><td>Every other GET/HEAD/OPTIONS</td><td>Public at the gate [[booker/web.py:1286-1287]]</td></tr>
<tr><td>(rule)</td><td>Every other non-GET under <code>/api/</code></td><td>Signed-in user [[booker/web.py:1288]]</td></tr>
<tr><td>(rule)</td><td>Anything outside <code>/api/</code></td><td>Not gated (page, assets, <code>/redoc</code>) [[booker/web.py:1281-1282]]</td></tr>
</tbody></table></div>
<h3>The middleware, step by step [[booker/web.py:1291-1316]]</h3>
<ol>
  <li>Accounts off and hosted → 503 for <code>/api/*</code> except open paths ("fail closed"). Accounts off and local → let everything through.</li>
  <li>Read <code>Authorization: Bearer</code>, verify with <code>users.verify</code>; anything invalid is treated as signed out.</li>
  <li>Need ≠ none and no user → 401. Need = admin and not admin → 403.</li>
  <li>Bind the user to the request (a <code>ContextVar</code>) [[booker/users.py:84-90]] and record the visit (<code>touch</code>).</li>
  <li>Inside handlers, <code>users.uid()</code> raises <code>PermissionError</code> for a visitor → 401 (or 403 if signed in) [[booker/web.py:1319-1324]].</li>
</ol>
<h3>Cron secret</h3>
<p><code>CRON_SECRET</code> must be set (an empty value refuses every call), must arrive in the <code>Authorization</code> header (never the URL, to keep it out of access logs) and is compared with <code>hmac.compare_digest</code> [[booker/web.py:1238-1247]].</p>
<h3>Admin emails</h3>
<p><code>BOOKER_ADMIN_EMAILS</code> is a comma-separated, case-insensitive list [[booker/users.py:59-60]], matched against the email claim of a verified token [[booker/users.py:141-143]]. The browser learns its admin flag from the server [[frontend/src/lib/auth.tsx:84]]; hiding admin buttons is cosmetic and the gate enforces it.</p>
<h3>JWT verification</h3>
<p>Accepted algorithms: HS256 (needs <code>SUPABASE_JWT_SECRET</code>), ES256, RS256 (JWKS, cached 1 h). Audience must be <code>authenticated</code>, issuer <code>{SUPABASE_URL}/auth/v1</code>, and role <code>authenticated</code>. Any other algorithm or error means signed out [[booker/users.py:106-144]].</p>
<h3>Secrets and keys</h3>
<ul>
  <li>The browser receives only the Supabase URL and the publishable/anon key, from <code>/api/session</code> [[booker/users.py:53-56]] [[booker/web.py:1335]].</li>
  <li>The service-role key is used server-side only, to delete logins [[booker/users.py:147-156]].</li>
  <li>Third-party API keys are read from the environment (and, locally, a <code>.env</code> file) [[booker/ai.py:63-84]] [[booker/oddsapi.py:65-74]]; <code>.env</code> is excluded from deploys [[.vercelignore:4-5]].</li>
  <li>Play safe safeguards store a salted SHA-256 of a normalised email, never the email [[booker/account.py:576-582]].</li>
</ul>
<h3>What previews can and cannot do</h3>
<div class="tablewrap"><table><thead><tr><th>Preview environment has…</th><th>Result</th></tr></thead><tbody>
<tr><td>No database URL</td><td>Runs in local mode: SQLite in <code>/tmp/booker</code> (lost on cold start), no auth gate, every visitor is the <code>LOCAL</code> admin and can start scans or backtests against the live SportyBet and Sportradar APIs [[booker/db.py:48-50]] [[booker/web.py:1295-1299]] [[booker/users.py:63-68]].</td></tr>
<tr><td>Database URL but no <code>SUPABASE_URL</code></td><td>API refuses with 503 (fail closed) [[booker/web.py:1295-1299]].</td></tr>
<tr><td>Database URL + Supabase</td><td>Same rules as production, against whatever database the URL points to: the production database if the variables are shared.</td></tr>
<tr><td>No <code>CRON_SECRET</code></td><td>Tick refuses every call [[booker/web.py:1243-1244]].</td></tr>
</tbody></table></div>
<p class="unv">${U} Which variables Vercel exposes to Preview deployments and whether Deployment Protection is on are dashboard settings, not in the repo. The README lists variables for "Vercel, Production" only.</p>
` },

{ id: 'ops', group: 'Operations', num: '11', title: 'Deployment and operations', html: `
<h3>Deploy</h3>
<ol>
  <li>Build the frontend into <code>booker/static/app</code> and commit it: <code>frontend/</code> itself is not deployed [[.vercelignore:9]].</li>
  <li>Push. Per the README, pushing to <code>main</code> deploys production and other branches get preview links. ${U} (Vercel Git integration is a dashboard setting.)</li>
  <li>Vercel builds the Python function from <code>requirements.txt</code> and serves everything through <code>api/index.py</code> [[vercel.json:4-7]].</li>
</ol>
<h3>Environment variables (names only)</h3>
<div class="tablewrap"><table><thead><tr><th>Name</th><th>Used for</th><th>Read at</th></tr></thead><tbody>
<tr><td><code>BOOKER_DATABASE_URL</code> / <code>POSTGRES_URL</code></td><td>Postgres connection; turns on hosted mode</td><td>[[booker/db.py:28-35]]</td></tr>
<tr><td><code>SUPABASE_URL</code> / <code>NEXT_PUBLIC_SUPABASE_URL</code></td><td>Auth issuer and JWKS; turns on accounts</td><td>[[booker/users.py:49-50]]</td></tr>
<tr><td><code>SUPABASE_PUBLISHABLE_KEY</code>, <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>, <code>SUPABASE_ANON_KEY</code>, <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code></td><td>Browser-safe key handed to the page</td><td>[[booker/users.py:53-56]]</td></tr>
<tr><td><code>SUPABASE_JWT_SECRET</code></td><td>HS256 tokens (older projects)</td><td>[[booker/users.py:127-130]]</td></tr>
<tr><td><code>SUPABASE_SERVICE_ROLE_KEY</code> / <code>SUPABASE_SECRET_KEY</code></td><td>Deleting a login</td><td>[[booker/users.py:151]]</td></tr>
<tr><td><code>BOOKER_ADMIN_EMAILS</code></td><td>Admins</td><td>[[booker/users.py:59-60]]</td></tr>
<tr><td><code>CRON_SECRET</code></td><td>Tick authentication</td><td>[[booker/web.py:1242]]</td></tr>
<tr><td><code>BOOKER_SCAN_MINUTES</code></td><td>Local scan interval (hosted uses cron)</td><td>[[booker/web.py:1342-1350]]</td></tr>
<tr><td><code>BOOKER_TIME_ZONE</code></td><td>Hosted day/week boundaries</td><td>[[booker/account.py:305-311]]</td></tr>
<tr><td><code>BOOKER_HOME</code>, <code>BOOKER_CACHE</code></td><td>Local data folder; AI cache folder</td><td>[[booker/history.py:99]] [[booker/ai.py:101]]</td></tr>
<tr><td><code>ODDS_API_KEY</code></td><td>The Odds API</td><td>[[booker/oddsapi.py:65-74]]</td></tr>
<tr><td><code>TAVILY_API_KEY</code>, <code>GROQ_API_KEY</code>, <code>GROQ_MODEL</code>, <code>HUGGINGFACE_API_KEY</code>, <code>TYPESAFE_API_KEY</code></td><td>AI briefing</td><td>[[booker/ai.py:38-42]]</td></tr>
</tbody></table></div>
<h3>Run the checks</h3>
<pre><code>scripts/check.sh</code></pre>
<p>Runs the Python tests, the frontend typecheck, vitest and build, then guardrails: no raw <code>fetch</code> outside <code>lib/api.ts</code>, no plain <code>/api</code> links except the record CSV, auth wiring present, sign-in wall present, Play safe support links and the 18+ footer present, the Scan button admin-only, and a reduced-motion warning [[scripts/check.sh:10-42]]. While writing these docs the Python suite was run: 213 tests, all passing.</p>
<h3>Refresh the backtest and calibration</h3>
<ul>
  <li>Web: Model lab → Backtest (admin), tick <b>Save</b> to refit calibration [[frontend/src/pages/Backtest.tsx:70]] [[booker/web.py:150-169]].</li>
  <li>CLI: <code>python -m booker backtest --save</code>; <code>--no-publish</code> keeps the public proof unchanged [[booker/backtest.py:65-90]].</li>
  <li>Ops shows calibration as stale after 30 days [[booker/web.py:1205-1206]].</li>
  <li>Hosted: the published backtest file is pruned by the tick after about 24 h (see <a href="#risks">risks</a>).</li>
</ul>
<h3>Pause publishing</h3>
<p>Ops → pause (admin) stores <code>publishingPaused</code> and a reason under the site settings [[booker/web.py:1215-1224]]. Scans keep running and holding/grading; published picks are omitted from the feed and the Predictions list [[booker/scanner.py:506-512]] [[booker/web.py:686-688]].</p>
<h3>Move local data up</h3>
<p><code>scripts/copy_to_postgres.py</code> copies SQLite tables (skipping rows that exist) and the calibration, AI quota, Odds API budget and scan snapshot files [[scripts/copy_to_postgres.py]].</p>
<h3>Rollback</h3>
<p>${U} The repo has no rollback script. On Vercel the usual path is promoting an earlier deployment in the dashboard, or reverting the commit on <code>main</code> and pushing. Database changes are additive <code>CREATE … IF NOT EXISTS</code> plus small migrations [[booker/history.py:126-136]] [[booker/account.py:77-105]], so older code generally still runs against a newer schema; there is no down-migration.</p>
<h3>Known operating limits</h3>
<ul>
  <li>Region: <code>fra1</code> is pinned [[vercel.json:3]]. ${U} The README reports that SportyBet rate-limited every other data-centre region tried in a December 2026 test and Frankfurt passed.</li>
  <li>Every hosted job, scan and backtest must finish within 300 s [[vercel.json:5]]; the scan reads up to 30 pages and rates up to 250 matches.</li>
  <li>The Odds API: 10 lookups a day; AI: 30 research runs a day [[booker/oddsapi.py:28]] [[booker/ai.py:55]].</li>
  <li>Settlement handles at most 150 prediction events per pass [[booker/history.py:95]].</li>
</ul>
` },

{ id: 'risks', group: 'Operations', num: '12', title: 'Known risks and technical debt', html: `
<p class="lead">Found while reading the code for these docs. Severity is a judgement; each item links to the code it concerns. None was changed.</p>
<div class="risk"><h4><span class="badge sev-high">High · check</span> Tables may be reachable through Supabase's Data API ${U}</h4>
<p>Tables are created by plain <code>CREATE TABLE</code> with no schema name and no Row Level Security [[booker/db.py:227-239]] [[booker/history.py:30-93]]. The browser is given the project URL and publishable key [[booker/web.py:1335]]. If the project exposes this schema through its Data API and grants the default roles access, anyone could read or write tables such as <code>bets</code> or <code>profiles</code> directly, bypassing FastAPI. The repo cannot show the project's schema, grants or RLS. Check in Supabase.</p></div>
<div class="risk"><h4><span class="badge sev-high">High</span> Published backtest disappears ~24 h after it is run (hosted)</h4>
<p>The tick deletes <code>.booker_cache/</code> rows older than 24 h except <code>KEEP_FILES</code> [[booker/web.py:1234-1235]] [[booker/web.py:1260-1263]]. The public proof is written to <code>.booker_cache/backtest_published.json</code> [[booker/backtest.py:43-55]], which is not in that list, so <code>/api/backtest</code> returns null a day later. Found by reading the code; not exercised against Postgres.</p></div>
<div class="risk"><h4><span class="badge sev-high">High</span> Preview deployments without a database URL are open admin consoles</h4>
<p>Without <code>BOOKER_DATABASE_URL</code>/<code>POSTGRES_URL</code>, the app is in local mode: no gate, every visitor is the local admin [[booker/web.py:1295-1299]] [[booker/users.py:63-68]]. With the variables, a preview uses that database (possibly production). Depends on Vercel settings ${U}.</p></div>
<div class="risk"><h4><span class="badge sev-med">Medium</span> Admin is granted by email claim alone</h4>
<p>Admin = verified token's email ∈ <code>BOOKER_ADMIN_EMAILS</code> [[booker/users.py:141-143]]; there is no check of an email-confirmed claim. Safe if Supabase requires email confirmation and the admin email is already registered; otherwise someone who registers that address first could become admin. ${U} (project setting).</p></div>
<div class="risk"><h4><span class="badge sev-med">Medium</span> Public GET routes that 401 for visitors</h4>
<p>The gate lets every GET through, but these handlers call <code>users.uid()</code>: <code>/api/live</code>, <code>/api/history</code>, <code>/api/account</code>, <code>/api/account/check</code>, <code>/api/account/export.csv</code>, <code>/api/bets</code>, <code>/api/alerts</code>, <code>/api/watchlist</code>, <code>/api/performance</code>, <code>/api/team/{id}</code> (confirmed with a test client). The Live page and team pages are shown to visitors [[frontend/src/App.tsx:316]] [[frontend/src/App.tsx:328]] and will show an error; the comment at [[booker/web.py:1269-1272]] says team pages are open. The team page fails because <code>team.detail</code> reads the watchlist [[booker/team.py:102]].</p></div>
<div class="risk"><h4><span class="badge sev-med">Medium</span> Pausing publishing hides picks in one place only</h4>
<p>Pause empties <code>/api/predictions</code> and skips published feed rows [[booker/web.py:686-688]] [[booker/scanner.py:506-512]], but the snapshot still holds published picks [[booker/scanner.py:527]], so value and team alerts still fire [[booker/alerts.py:47-72]] and the Match, Team and Price pages and accumulators still use them.</p></div>
<div class="risk"><h4><span class="badge sev-med">Medium</span> Long work inside one 300-second request</h4>
<p>Hosted scans, jobs and backtests run synchronously [[booker/web.py:223-258]] [[booker/scanner.py:582-618]] under <code>maxDuration</code> 300 [[vercel.json:5]]. A slow SportyBet or Sportradar day, or a large backtest (up to 600 teams and 3000 samples [[booker/web.py:155-157]]), can time out. ${U} whether real runs fit.</p></div>
<div class="risk"><h4><span class="badge sev-med">Medium</span> Scan lock is per instance</h4>
<p>The lock that prevents overlapping scans is in memory [[booker/scanner.py:582-590]]. Two instances (cron tick + admin button) can scan at once; write-once tables make this mostly harmless, but alerts and snapshots can race.</p></div>
<div class="risk"><h4><span class="badge sev-med">Medium</span> Booking is not re-checked on the server</h4>
<p><code>/api/book</code> enforces Play safe but not started legs or moved prices; only the browser does, using the last scan's prices [[booker/web.py:485-505]] [[booker/web.py:1099-1114]]. SportyBet itself may reject started events (README).</p></div>
<div class="risk"><h4><span class="badge sev-med">Medium</span> Daily stake limit counts recorded bets, not codes</h4>
<p><code>stakedToday</code> sums My bets entries [[booker/account.py:337-341]]. Booking codes without pressing "I placed this bet" do not count, so the daily limit relies on users recording bets.</p></div>
<div class="risk"><h4><span class="badge sev-low">Low</span> Admin-only actions shown to everyone</h4>
<p>The Backtest form in Model lab [[frontend/src/pages/Lab.tsx:67]] and the "Check results" button in Record › Tickets [[frontend/src/pages/History.tsx:57]] call admin-only routes; non-admins get 403.</p></div>
<div class="risk"><h4><span class="badge sev-low">Low</span> Web backtests always republish</h4>
<p><code>BacktestParams</code> has no publish flag [[booker/web.py:150-169]] and <code>run</code> publishes by default [[booker/backtest.py:339-340]], so a narrow experimental run from the web replaces the public proof.</p></div>
<div class="risk"><h4><span class="badge sev-low">Low</span> Accumulator pool ignores match-level distrust</h4>
<p><code>acca_ok</code> checks per-pick anomalies but not <code>distrusted_matches</code> [[booker/scanner.py:348-356]] [[booker/scanner.py:469]], so a distrusted match can still appear on a model accumulator.</p></div>
<div class="risk"><h4><span class="badge sev-low">Low</span> Feed decisions are frozen at first sight</h4>
<p>A pick first held stays "held" even if a later scan would publish it (and vice versa) [[booker/history.py:198-210]]. Intentional (no cherry-picking), but the record measures first decisions, not what users saw later. Held rows are recorded only for matches with no published pick [[booker/scanner.py:491-493]].</p></div>
<div class="risk"><h4><span class="badge sev-low">Low</span> A half-lost leg can make a "won" slip that returns less than the stake</h4>
<p>Status is "won" whenever the product of factors is above zero [[booker/history.py:469]]; with a half-lost leg (0.5) the slip may pay back less than staked.</p></div>
<div class="risk"><h4><span class="badge sev-low">Low</span> Hard-coded Nigeria assumptions</h4>
<p>Booking region <code>ng</code> in the slip [[frontend/src/components/BookingSlip.tsx:216]], the scanner and accumulators [[booker/scanner.py:417]]; Play safe messages use ₦ [[booker/account.py:378-380]]; default time zone Africa/Lagos [[booker/account.py:310]].</p></div>
<div class="risk"><h4><span class="badge sev-low">Low</span> Undocumented upstream APIs</h4>
<p>SportyBet and Sportradar endpoints have no contract [[booker/client.py:63-158]] [[booker/stats.py:21]]; a change breaks scanning and settlement together.</p></div>
<div class="risk"><h4><span class="badge sev-low">Low</span> Small public surfaces</h4>
<p><code>/api/jobs/{id}</code> is public (unguessable 12-hex id, results kept ≈ 24 h) [[booker/web.py:223-275]]; OpenAPI and Swagger are public at <code>/api/docs</code> [[booker/web.py:35]]; <code>_sync_bet_results</code> updates bets for all users at once rather than the caller's [[booker/account.py:418-431]]; <code>claim_legacy</code> runs a lookup on every admin request (guarded by a flag) [[booker/users.py:197-198]] [[booker/account.py:657-670]].</p></div>
<div class="risk"><h4><span class="badge sev-low">Low</span> Scheduler not in the repo</h4>
<p>The pg_cron job that drives everything hosted is not versioned; only a comment records it [[booker/web.py:1136]]. ${U}</p></div>
` },

{ id: 'glossary', group: 'Reference', num: '13', title: 'Glossary', html: `<div data-widget="glossary"></div>` },

{ id: 'xcheck', group: 'Verification', num: '', title: 'Cross-check', html: `<div data-widget="xcheck"></div>` },

{ id: 'verified', group: 'Verification', num: '', title: 'How this was verified', html: `
<h3>What was read</h3>
<ul>
  <li>All of <code>booker/</code>: web, scanner, edge, ratings, selector, service, history, record, prices, performance, account, users, alerts, ai, oddsapi, backtest, client, stats, store, db, match, live, checker, team, tickets, rollover, sports, cli, and the <code>motivated/</code> package overview.</li>
  <li>Deployment: <code>vercel.json</code>, <code>api/index.py</code>, <code>.vercelignore</code>, <code>requirements.txt</code>, <code>.env.example</code> (variable names only), <code>scripts/check.sh</code>, <code>scripts/copy_to_postgres.py</code>, and the README for context.</li>
  <li>Frontend: <code>App.tsx</code>, <code>main.tsx</code>, <code>design.css</code>, every file under <code>lib/</code>, <code>BookingSlip.tsx</code>, and every page and component that calls the API (located by searching for <code>api(</code>, <code>runJob</code> and <code>download</code>).</li>
</ul>
<h3>What was run</h3>
<ul>
  <li>The Python test suite in a scratch virtualenv: 213 tests, OK.</li>
  <li>The route list was printed from <code>booker.web.app.routes</code> with each handler's source line, and the auth level was worked out from <code>_needs</code> for every route.</li>
  <li>A FastAPI test client with accounts switched on confirmed which public GET routes return 401 to visitors.</li>
  <li>A probe with a stubbed stats client confirmed <code>/api/team/{id}</code> raises for visitors and that <code>run_scan</code> keeps published picks in the snapshot while paused.</li>
  <li>The cross-check above was computed by script against the code, and every citation in this site was checked to point at an existing file and line range.</li>
  <li><code>HEAD</code> and <code>origin/main</code> were the same commit (<code>99d6a14</code>), so links to <code>main</code> matched the code read.</li>
</ul>
<h3>Marked Unverified</h3>
<ul>
  <li>The pg_cron schedule and HTTP call (only a code comment records them).</li>
  <li>Vercel settings: Git integration, preview environment variables, Deployment Protection, rollback.</li>
  <li>Supabase settings: email confirmation, Data API exposure, grants and Row Level Security.</li>
  <li>The README's statement that SportyBet blocks most cloud regions and Frankfurt works.</li>
  <li>Whether hosted scans and large backtests fit within 300 seconds.</li>
  <li>External API contracts (SportyBet, Sportradar).</li>
</ul>
<p>No application code was changed. Only files under <code>docs/architecture/</code> were created.</p>
` },
];
