/* Steppable sequence diagrams (section 5) and state machines (section 9). */
window.DOCS = window.DOCS || {};

DOCS.sequences = {
  scan: {
    title: 'a. Scheduled scan: pg_cron → tick → scan → model → caution rules → publish/hold → feed',
    actors: [['cron', 'pg_cron'], ['api', 'web.py'], ['scan', 'scanner'], ['sb', 'SportyBet'], ['model', 'edge + ratings'], ['sr', 'Sportradar'], ['db', 'Postgres'], ['br', 'Browser']],
    steps: [
      { f: 'cron', t: 'api', m: 'POST /api/cron/tick (Bearer CRON_SECRET)', d: 'The gate lets <code>/api/cron/</code> through (<code>OPEN_PATHS</code>) [[booker/web.py:1276]]; the handler checks the header secret in constant time and answers 401 if it is wrong or unset [[booker/web.py:1238-1256]].' },
      { f: 'api', t: 'scan', m: 'scanner.start(wait=True)', d: 'When hosted the scan runs synchronously inside this request [[booker/scanner.py:582-618]]. A per-instance lock stops two scans on one instance; it does not coordinate across instances.' },
      { f: 'scan', t: 'sb', m: 'pcUpcomingEvents, pages of 100 (≤ 30)', d: 'Markets 1X2, Over/Under, Double chance, Draw no bet, BTTS [[booker/scanner.py:37]]; up to <code>MAX_PAGES</code> = 30 [[booker/scanner.py:45]] [[booker/scanner.py:427-432]] [[booker/client.py:98-136]].' },
      { f: 'scan', t: 'scan', m: 'extract_candidates', d: 'Keep odds 1.15–5.00 [[booker/scanner.py:38]], kick-off within the window (to Sunday 23:59, clamped to 48–144 h) [[booker/scanner.py:69-76]], top-tier leagues with the default exclusions [[booker/scanner.py:424-425]] [[booker/selector.py:225-303]].' },
      { f: 'scan', t: 'model', m: 'rate_candidates(≤ 250 matches, calibration)', d: 'Loads the saved Platt calibration for football [[booker/scanner.py:446-448]] and rates the first <code>MAX_MATCHES</code> = 250 fixtures by kick-off [[booker/scanner.py:44]] [[booker/edge.py:399-401]].' },
      { f: 'model', t: 'sr', m: 'recent form, h2h, season results', d: 'Last 10 games and head-to-head per fixture, plus season results for the league ratings [[booker/edge.py:409-416]]. Responses are cached 3 h [[booker/stats.py:124-135]].' },
      { f: 'model', t: 'scan', m: 'market p, model p, edge per price', d: 'Calibrated model probability blended 40/60 with the bookmaker (less model weight with thin data); <code>edge = blended × odds − 1</code> [[booker/edge.py:436-469]]. See <a href="#model">The prediction model</a>.' },
      { f: 'scan', t: 'db', m: 'log_rated → predictions (write-once)', d: 'Every rated price is logged once, first rating wins (<code>ON CONFLICT DO NOTHING</code>) [[booker/scanner.py:463-464]] [[booker/service.py:113-123]] [[booker/history.py:175-195]]. This unbiased log is what the model is graded on.' },
      { f: 'scan', t: 'scan', m: 'caution rules', d: 'Value = edge ≥ 5 % with a model probability. A match is distrusted if half or more of its markets are anomalies; otherwise each pick gets <code>held_reason</code> (anomaly → long odds → weak market → outer totals → confidence) [[booker/scanner.py:467-482]] [[booker/scanner.py:101-137]].' },
      { f: 'scan', t: 'scan', m: 'choose: best clean pick per match', d: 'Published = the highest-edge clean pick per match. Held = for each match with no published pick, its highest-edge held pick and the reason [[booker/scanner.py:484-500]].' },
      { f: 'scan', t: 'db', m: 'record_feed + record_prices', d: 'Writes published (omitted while publishing is paused) and held rows to <code>feed</code>, first decision wins [[booker/scanner.py:504-515]] [[booker/history.py:198-210]]; stores prices that changed [[booker/prices.py:52-77]].' },
      { f: 'scan', t: 'db', m: 'save snapshot (.booker/scan.json)', d: 'The snapshot holds published, held, the accumulator pool, price map and fixture list [[booker/scanner.py:517-535]]. Hosted, it is a row in <code>files</code> [[booker/scanner.py:335-342]].' },
      { f: 'scan', t: 'db', m: 'log_scan; alerts.after_scan for every user', d: 'Scan log row [[booker/prices.py:124-131]], then value, followed-team and price-move alerts [[booker/scanner.py:536-544]] [[booker/alerts.py:40-95]].' },
      { f: 'api', t: 'api', m: '_settle_once (flow b)', d: 'Same request: settle results and send result alerts [[booker/web.py:1259]] [[booker/web.py:602-617]].' },
      { f: 'api', t: 'db', m: 'prune .booker_cache/ rows > 24 h', d: 'Except <code>KEEP_FILES</code> [[booker/web.py:1234-1235]] [[booker/web.py:1260-1263]] [[booker/store.py:101-110]].' },
      { f: 'api', t: 'cron', m: '{scanned, scan, settle, pruned, seconds}', d: 'The tick\'s JSON summary [[booker/web.py:1257-1266]].', back: true },
      { f: 'br', t: 'api', m: 'GET /api/predictions (every visitor)', d: 'Served from the latest snapshot, reloaded at most every 30 s per instance [[booker/scanner.py:313-330]]; empty while paused; adds first-published price, fair price and withdrawn picks [[booker/web.py:679-731]].' },
    ],
  },
  settle: {
    title: 'b. Settlement and grading (published and held picks) and closing-price capture',
    actors: [['tick', 'cron tick / settler thread'], ['hist', 'history'], ['sr', 'Sportradar'], ['db', 'Postgres'], ['al', 'alerts'], ['acct', 'account'], ['br', 'Browser']],
    steps: [
      { f: 'tick', t: 'hist', m: 'history.settle()', d: 'Hosted: once per cron tick. Local: a thread every <code>SETTLE_EVERY_S</code> = 300 s [[booker/web.py:596]] [[booker/web.py:620-633]]. Admins can also trigger <code>POST /api/history/settle</code> [[booker/web.py:657-659]].' },
      { f: 'hist', t: 'db', m: 'pending legs that kicked off ≥ 150 min ago', d: '<code>SETTLE_AFTER_MS</code> [[booker/history.py:22]] [[booker/history.py:419-421]].' },
      { f: 'hist', t: 'sr', m: 'last 10 results of the home team (no cache)', d: 'The settler never uses the cache [[booker/history.py:414]]; it matches the fixture by both team ids and a 12-hour window around kick-off [[booker/history.py:25]] [[booker/history.py:396-409]].' },
      { f: 'hist', t: 'db', m: 'legs.result = won / lost / void / half-won / half-lost', d: 'Per-market rules for 1X2, Double chance, Draw no bet, Over/Under (quarter lines), BTTS, Asian handicap [[booker/history.py:345-381]]. No score after 7 days, or a market it cannot settle → <code>unknown</code> [[booker/history.py:422-432]].' },
      { f: 'hist', t: 'db', m: 'predictions.result (≤ 150 events per pass)', d: 'Every pending prediction of a finished event is settled the same way [[booker/history.py:95]] [[booker/history.py:434-454]]. Because <code>feed</code> rows are read joined to <code>predictions</code> [[booker/history.py:213-220]], this grades published and held picks alike.' },
      { f: 'hist', t: 'db', m: 'roll up slips', d: 'Lost if any leg lost; wait while any is pending; unknown if any unknown; else multiply leg factors (void 1, half-won (odds+1)/2, half-lost 0.5): all void → void, factor > 0 → won, else lost [[booker/history.py:456-472]] [[booker/history.py:384-393]].' },
      { f: 'tick', t: 'al', m: 'after_settle for every user', d: 'One "Slip … won/lost/was voided" alert per slip settled in the last day [[booker/web.py:607-609]] [[booker/alerts.py:98-112]].' },
      { f: 'acct', t: 'db', m: 'bets follow their slip', d: 'Whenever bets or usage are read, open bets linked to a settled slip take its result, return and worst loss [[booker/account.py:418-431]].' },
      { f: 'tick', t: 'db', m: 'closing prices (recorded during scans)', d: 'Each scan stores a price row only when a feed pick\'s odds changed and it has not started [[booker/prices.py:52-77]]. The closing price is the last one before kick-off; CLV gain = taken odds ÷ closing odds − 1 [[booker/prices.py:100-121]].' },
      { f: 'br', t: 'db', m: 'GET /api/record, /api/record/closing', d: 'The public record: hit rate, units, by market, edge band and calibration bin [[booker/web.py:810-814]] [[booker/record.py:104-153]]; and the closing-line report [[booker/web.py:1117-1121]] [[booker/prices.py:139-183]].' },
    ],
  },
  slip: {
    title: 'c. Building a slip and getting a SportyBet booking code (with every Play safe check)',
    actors: [['u', 'User'], ['bs', 'BookingSlip'], ['api', 'web.py'], ['acct', 'account'], ['sb', 'SportyBet'], ['db', 'Postgres']],
    steps: [
      { f: 'u', t: 'bs', m: 'add picks to the basket', d: 'The basket is in <code>localStorage</code> (<code>booker.basket</code>) and keeps one pick per match [[frontend/src/lib/basket.ts:6]].' },
      { f: 'bs', t: 'api', m: 'POST /api/slip/check (public, every 60 s)', d: 'For each leg: current odds from the latest scan\'s price map, <code>moved</code> if it differs by ≥ 0.005, <code>started</code> if kick-off has passed [[frontend/src/components/BookingSlip.tsx:160-171]] [[booker/web.py:1099-1114]]. Note: "current" means as of the last scan, not a live SportyBet read.' },
      { f: 'bs', t: 'api', m: 'GET /api/account/check?stake=…', d: 'Debounced 250 ms after the stake changes; returns the Play safe <code>block</code> message (or null) and usage [[frontend/src/components/BookingSlip.tsx:194-198]] [[booker/web.py:906-911]].' },
      { f: 'bs', t: 'bs', m: 'enable "Get booking code"?', d: 'Disabled while busy, when blocked, when a price moved and "warn on price moves" is on, when any leg has started, or with no stake [[frontend/src/components/BookingSlip.tsx:210]] [[frontend/src/components/BookingSlip.tsx:335]]. On a break the booking UI is replaced [[frontend/src/components/BookingSlip.tsx:268]].' },
      { f: 'bs', t: 'api', m: 'POST /api/book {region "ng", selections, stake, save}', d: 'Region is fixed to <code>ng</code> in the slip [[frontend/src/components/BookingSlip.tsx:212-220]].' },
      { f: 'api', t: 'api', m: 'auth gate: signed in?', d: 'A non-GET outside <code>PUBLIC_WRITES</code> needs a verified user: 401 "Sign in to use this" otherwise [[booker/web.py:1286-1303]].' },
      { f: 'api', t: 'acct', m: 'booking_block(stake)', d: 'Checked in order: on a break → weekly loss limit reached → today\'s stake limit reached → stake missing while a daily or per-slip limit is set → stake would pass the daily limit → stake above the per-slip limit [[booker/account.py:358-381]]. Any message → 403 [[booker/web.py:489-491]].' },
      { f: 'api', t: 'sb', m: 'service.book → POST orders/share', d: '[[booker/web.py:492-496]] [[booker/service.py:552-554]] [[booker/client.py:149-158]]. A SportyBet error becomes 502. The server does not re-check started legs or moved prices.' },
      { f: 'api', t: 'db', m: 'history.record(slip, legs)', d: 'If <code>save</code> and a share code came back: one <code>slips</code> row and its <code>legs</code>, owned by the user [[booker/web.py:497-503]] [[booker/history.py:150-172]].' },
      { f: 'api', t: 'bs', m: '{shareCode, shareUrl, historyId}', d: 'The code reserves a betslip on SportyBet; booker never places a bet [[frontend/src/App.tsx:333]].', back: true },
      { f: 'u', t: 'api', m: 'POST /api/bets ("I placed this bet")', d: 'Recording the stake in My bets is what counts toward the daily limit (<code>stakedToday</code> sums bets, deleted ones included) [[frontend/src/components/BookingSlip.tsx:72]] [[booker/web.py:958-965]] [[booker/account.py:337-341]].' },
    ],
  },
  auth: {
    title: 'd. Sign-up, email confirmation, sign-in, JWT verification, admin detection',
    actors: [['spa', 'SPA (lib/auth.tsx)'], ['sa', 'Supabase Auth'], ['mail', 'Inbox'], ['api', 'web.py'], ['users', 'users.py'], ['db', 'Postgres']],
    steps: [
      { f: 'spa', t: 'api', m: 'GET /api/session', d: 'Returns <code>auth: {url, key}</code> (the browser-safe key) when accounts are on, else null, plus the current user [[frontend/src/lib/auth.tsx:54]] [[booker/web.py:1327-1339]].' },
      { f: 'spa', t: 'spa', m: 'import supabase-js (PKCE)', d: 'Loaded on demand with <code>persistSession</code>, <code>autoRefreshToken</code>, <code>detectSessionInUrl</code>, <code>flowType: "pkce"</code> [[frontend/src/lib/auth.tsx:58-60]].' },
      { f: 'spa', t: 'sa', m: 'signUp(email, password, name)', d: 'Redirect back to the site root [[frontend/src/lib/auth.tsx:30]] [[frontend/src/lib/auth.tsx:107-115]]. Supabase hides taken emails; an empty <code>identities</code> list is read as "already registered" [[frontend/src/lib/auth.tsx:112-113]].' },
      { f: 'sa', t: 'mail', m: 'confirmation email', d: '<span class="badge b-unv">Unverified</span> Whether confirmation is required, and the email template, are Supabase project settings. The client supports "confirm-email" as an outcome and can resend [[frontend/src/lib/auth.tsx:19]] [[frontend/src/lib/auth.tsx:125-127]].' },
      { f: 'mail', t: 'spa', m: 'link → site root', d: 'supabase-js picks the session out of the URL (PKCE code exchange) [[frontend/src/lib/auth.tsx:60]].' },
      { f: 'spa', t: 'sa', m: 'signInWithPassword / Google OAuth', d: '[[frontend/src/lib/auth.tsx:98-105]]' },
      { f: 'spa', t: 'spa', m: 'setTokenSource(access_token)', d: 'Every later API call carries <code>Authorization: Bearer</code> [[frontend/src/lib/auth.tsx:70]] [[frontend/src/lib/api.ts:10-15]].' },
      { f: 'spa', t: 'api', m: 'any /api/* call with Bearer', d: 'The middleware verifies before routing [[booker/web.py:1300-1301]].' },
      { f: 'api', t: 'users', m: 'verify(token)', d: 'HS256 with <code>SUPABASE_JWT_SECRET</code>, or ES256/RS256 against the project JWKS; audience <code>authenticated</code>, issuer <code>{SUPABASE_URL}/auth/v1</code>, role <code>authenticated</code>. Any failure = signed out [[booker/users.py:115-138]].' },
      { f: 'users', t: 'api', m: 'User(admin = email ∈ BOOKER_ADMIN_EMAILS)', d: '[[booker/users.py:139-144]] [[booker/users.py:59-60]]. The email comes from the verified token; there is no separate check of an email-confirmed claim.', back: true },
      { f: 'api', t: 'api', m: 'gate: none / user / admin', d: '401 "Sign in to use this" or 403 "Only the admin can do this" [[booker/web.py:1301-1305]].' },
      { f: 'api', t: 'db', m: 'users.touch → profiles', d: 'At most once a minute per instance. First sign-in ever: insert profile and restore Play safe protections kept for that email; admins: claim pre-accounts data once [[booker/users.py:176-199]].' },
      { f: 'spa', t: 'api', m: 'GET /api/session again', d: 'The page learns <code>user.admin</code> from the server, not from the token [[frontend/src/lib/auth.tsx:84]].' },
      { f: 'sa', t: 'spa', m: 'PASSWORD_RECOVERY event', d: 'A reset link switches the app to the reset screen [[frontend/src/lib/auth.tsx:72-73]] [[frontend/src/App.tsx:282]].' },
    ],
  },
  backtest: {
    title: 'e. Backtest run and publication of calibration',
    actors: [['ad', 'Admin (Model lab)'], ['api', 'web.py'], ['bt', 'backtest'], ['sb', 'SportyBet'], ['sr', 'Sportradar'], ['st', 'store (files)'], ['scan', 'next scan'], ['v', 'Visitors']],
    steps: [
      { f: 'ad', t: 'api', m: 'POST /api/jobs/backtest {days, teams, samples, save…}', d: 'Admin only at the gate [[booker/web.py:1274]]. Parameters: days 3–120, teams 10–600, samples 20–3000, <code>save</code> [[booker/web.py:150-169]] [[booker/web.py:469-472]]. There is no "publish" switch in the web parameters.' },
      { f: 'api', t: 'bt', m: '_start_job("backtest")', d: 'Hosted: runs inside this request, within the function\'s 300 s limit [[booker/web.py:223-258]] [[vercel.json:5]].' },
      { f: 'bt', t: 'sb', m: 'discover teams from upcoming fixtures', d: '[[booker/backtest.py:269-270]] [[booker/backtest.py:93-112]]' },
      { f: 'bt', t: 'sr', m: 'last 30 results per team; h2h; season ratings', d: '[[booker/backtest.py:271-298]]' },
      { f: 'bt', t: 'bt', m: 'replay each finished match', d: 'Team form is rebuilt only from matches before each kick-off (<code>prior</code>), then the same goal model rates it [[booker/backtest.py:129-131]] [[booker/backtest.py:300-302]].' },
      { f: 'bt', t: 'bt', m: 'score: Brier, log loss vs baseline', d: 'Overall and per market, with a verdict [[booker/backtest.py:191-206]] [[booker/backtest.py:326-331]] [[booker/backtest.py:356-361]].' },
      { f: 'bt', t: 'bt', m: 'fit Platt (a, b); judge out of sample', d: 'Gradient descent, 400 iterations, learning rate 0.05 [[booker/backtest.py:223-237]]. Fit on the older half, scored on the newer half [[booker/backtest.py:304-311]].' },
      { f: 'bt', t: 'st', m: 'publish → backtest_published.json', d: 'For football, whenever <code>publish</code> is not turned off; the web never turns it off [[booker/backtest.py:339-340]] [[booker/backtest.py:46-55]].' },
      { f: 'bt', t: 'st', m: 'save → calibration.json[group] = {a, b, matches, fitted}', d: 'Only when <code>save</code> is ticked [[booker/backtest.py:341-352]].' },
      { f: 'ad', t: 'api', m: 'poll /api/jobs/{id} every 700 ms', d: '[[frontend/src/lib/api.ts:50-66]] [[booker/web.py:265-275]]' },
      { f: 'scan', t: 'st', m: 'load_calibration → p\' = σ(a·logit p + b)', d: 'The next scan applies it to every model probability [[booker/scanner.py:446-448]] [[booker/edge.py:63-69]] [[booker/edge.py:75-85]]. After 30 days ops flags it stale [[booker/edge.py:88-104]] [[booker/web.py:1205-1206]].' },
      { f: 'v', t: 'api', m: 'GET /api/backtest', d: 'Public proof shown on How it works, Predictions and Record until the live record builds up [[booker/web.py:463-466]].' },
      { f: 'api', t: 'st', m: 'cron prune (24 h later)', d: 'Hosted, the tick deletes <code>.booker_cache/</code> rows older than 24 h except <code>KEEP_FILES</code>; <code>backtest_published.json</code> is not in that list [[booker/web.py:1234-1235]] [[booker/web.py:1262]]. See <a href="#risks">Known risks</a>.' },
    ],
  },
};

/* State machines. Each: states [id, label, x, y, cls], transitions [from, to, label, bend], notes with citations. */
DOCS.machines = {
  prediction: {
    title: 'Prediction (one priced outcome)', w: 980, h: 380,
    states: [
      ['cand', 'candidate', 20, 160, 'start'], ['rated', 'rated · pending', 190, 160], ['logged', 'logged only', 400, 40],
      ['pub', 'published', 400, 160], ['held', 'held back', 400, 280], ['wd', 'withdrawn (display)', 620, 100],
      ['settled', 'won / lost / void / half', 800, 160, 'end'], ['unk', 'unknown', 800, 290, 'bad'],
    ],
    tr: [
      ['cand', 'rated', 'model rates it'], ['rated', 'logged', 'edge < 5% or not chosen'], ['rated', 'pub', 'value, no rule, best per match'],
      ['rated', 'held', 'caution rule'], ['pub', 'wd', 'gone from next scan'], ['pub', 'settled', 'result found'], ['held', 'settled', 'result found', 30],
      ['logged', 'settled', 'result found', -30], ['wd', 'settled', ''], ['rated', 'unk', '7 days, no result', 40],
    ],
    notes: `<ul>
      <li><b>rated · pending</b>: written once to <code>predictions</code> on first rating [[booker/history.py:62-76]] [[booker/history.py:175-195]].</li>
      <li><b>published / held</b>: written once to <code>feed</code>; the first decision stands [[booker/history.py:74-83]] [[booker/history.py:198-210]]. While publishing is paused, published rows are not written, held ones are [[booker/scanner.py:506-512]].</li>
      <li><b>withdrawn</b> is not stored: a pick published in the last 3 days, missing from the current scan and not started is listed as withdrawn, with <code>noLongerValue</code> when its odds fell below fair [[booker/web.py:703-731]].</li>
      <li><b>settled</b>: <code>predictions.result</code> is the only field ever updated [[booker/history.py:434-454]]. <b>unknown</b> after 7 days without a score [[booker/history.py:440-443]].</li></ul>` },
  slip: {
    title: 'Slip and leg status', w: 980, h: 360,
    states: [
      ['lp', 'leg: pending', 20, 60, 'start'], ['lr', 'leg: won · lost · void · half-won · half-lost', 260, 60], ['lu', 'leg: unknown', 260, 150, 'bad'],
      ['sp', 'slip: pending', 20, 250, 'start'], ['sl', 'slip: lost', 300, 210], ['sw', 'slip: won', 520, 250, 'end'], ['sv', 'slip: void', 520, 320], ['su', 'slip: unknown', 300, 310, 'bad'],
    ],
    tr: [
      ['lp', 'lr', 'score ≥150 min after KO'], ['lp', 'lu', '7 days / unsettleable'], ['sp', 'sl', 'any leg lost'], ['sp', 'su', 'any leg unknown'],
      ['sp', 'sw', 'factor > 0'], ['sp', 'sv', 'all legs void', 30],
    ],
    notes: `<ul>
      <li>Leg results and their factors: won = odds, half-won = (odds + 1)/2, void = 1, half-lost = 0.5, lost = 0 [[booker/history.py:384-393]].</li>
      <li>A slip waits while any leg is pending. A slip with a half-lost leg and no lost leg ends <b>won</b> with a reduced <code>payout_factor</code> (possibly below 1) [[booker/history.py:456-472]].</li>
      <li>Live view adds display states (winning, losing, locked) from in-play scores; they are not stored [[booker/live.py:22-90]].</li></ul>` },
  bet: {
    title: 'Bet (My bets)', w: 760, h: 240,
    states: [['open', 'open', 20, 100, 'start'], ['won', 'won', 300, 20, 'end'], ['lost', 'lost', 300, 100, 'end'], ['void', 'void', 300, 180, 'end'], ['del', 'deleted (hidden, still counts)', 520, 100, 'bad']],
    tr: [['open', 'won', 'slip won / manual'], ['open', 'lost', 'slip lost / manual'], ['open', 'void', 'slip void / manual'], ['lost', 'del', 'DELETE'], ['open', 'del', 'DELETE', -40]],
    notes: `<ul>
      <li>Created by <code>POST /api/bets</code>; status starts <code>open</code> [[booker/account.py:36-48]] [[booker/account.py:387-407]].</li>
      <li>Linked bets copy their slip's result, return and worst loss automatically [[booker/account.py:418-431]]; the user can also set open/won/lost/void by hand [[booker/account.py:434-446]]. <code>worst_loss</code> only ever grows, so flipping a lost bet back cannot hand back loss allowance [[booker/account.py:446]] [[booker/account.py:326-328]].</li>
      <li>Delete is soft (<code>deleted_ms</code>); deleted bets still count toward today's stake and this week's loss [[booker/account.py:449-453]] [[booker/account.py:337-349]].</li></ul>` },
  playsafe: {
    title: 'Play safe: limits, cool-offs, breaks, account deletion', w: 980, h: 400,
    states: [
      ['none', 'no limit', 20, 60, 'start'], ['set', 'limit active', 260, 60], ['pend', 'change pending (24 h)', 520, 60],
      ['free', 'not on break', 20, 200, 'start'], ['brk', 'on break (1/7/30 d)', 260, 200, 'bad'],
      ['acct', 'account', 20, 320], ['sg', 'safeguard (email hash)', 300, 320], ['new', 'new account, same email', 600, 320, 'end'],
    ],
    tr: [
      ['none', 'set', 'set → applies now'], ['set', 'set', 'lower → applies now'], ['set', 'pend', 'raise / remove'], ['pend', 'set', 'after 24 h', 30],
      ['pend', 'set', 'cancel', -30], ['free', 'brk', 'take break'], ['brk', 'brk', 'extend (max)'], ['brk', 'free', 'time passes'],
      ['acct', 'sg', 'delete data (hosted)'], ['sg', 'new', 'first sign-in ≤ 30 d'],
    ],
    notes: `<ul>
      <li>Limits: <code>daily_stake</code>, <code>weekly_loss</code>, <code>max_slip</code> [[booker/account.py:33]]. Lowering or newly setting applies at once; raising or removing waits <code>COOL_OFF_MS</code> = 1 day in <code>limit_changes</code> [[booker/account.py:32]] [[booker/account.py:273-296]]. Due changes apply when limits are next read [[booker/account.py:255-259]]; a pending change can be cancelled [[booker/account.py:299-302]].</li>
      <li>Breaks are 1, 7 or 30 days and can be extended but not shortened (<code>max</code> of the old and new end) [[booker/account.py:229-239]]. A break blocks booking codes [[booker/account.py:365-367]], rollover jobs [[booker/web.py:828-834]] and hides the booking UI [[frontend/src/components/BookingSlip.tsx:268]].</li>
      <li>Deleting your data keeps a running break, limits, pending changes and the amounts of the last 8 days' bets (re-inserted as deleted bets) [[booker/account.py:585-615]] [[booker/account.py:617-631]]. Hosted, they are also stored against a salted SHA-256 of the normalised email (Gmail dots and +tags removed) for <code>SAFEGUARD_KEEP_MS</code> = 30 days or until the break ends [[booker/account.py:576-582]] [[booker/account.py:61]] [[booker/account.py:632-639]], and restored on that email's first sign-in [[booker/account.py:642-654]] [[booker/users.py:195-196]].</li></ul>` },
};
