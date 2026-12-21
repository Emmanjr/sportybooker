/* Architecture diagram levels and component cards. Citations: [[path:line]] or [[path:start-end]]. */
window.DOCS = window.DOCS || {};

DOCS.arch = {
  context: {
    title: 'System context', w: 1200, h: 640,
    nodes: [
      { id: 'visitor', kind: 'person', x: 30, y: 70, w: 200, h: 74, label: 'Visitor', sub: 'signed out · reads public pages', card: 'p-visitor' },
      { id: 'user', kind: 'person', x: 30, y: 270, w: 200, h: 74, label: 'Signed-in user', sub: 'Supabase account · slips, bets, Play safe', card: 'p-user' },
      { id: 'admin', kind: 'person', x: 30, y: 470, w: 200, h: 74, label: 'Admin', sub: 'email in BOOKER_ADMIN_EMAILS', card: 'p-admin' },
      { id: 'booker', kind: 'core', x: 420, y: 240, w: 300, h: 150, label: 'booker', sub: 'React SPA + FastAPI on Vercel', tag: 'CLICK TO DRILL IN', drill: 'containers' },
      { id: 'vercel', kind: 'ext', x: 440, y: 40, w: 260, h: 70, label: 'Vercel', sub: 'hosting · one Python function · fra1', card: 'x-vercel' },
      { id: 'pgcron', kind: 'ext', x: 440, y: 520, w: 260, h: 70, label: 'Supabase pg_cron', sub: 'calls /api/cron/tick every 15 min', card: 'x-pgcron' },
      { id: 'sportybet', kind: 'ext', x: 900, y: 20, w: 270, h: 72, label: 'SportyBet API', sub: 'fixtures, odds, booking codes', card: 'x-sportybet' },
      { id: 'sportradar', kind: 'ext', x: 900, y: 120, w: 270, h: 72, label: 'Sportradar stats', sub: 'form, h2h, seasons, results', card: 'x-sportradar' },
      { id: 'oddsapi', kind: 'ext', x: 900, y: 220, w: 270, h: 72, label: 'The Odds API', sub: 'other bookmakers (price page)', card: 'x-oddsapi' },
      { id: 'ai', kind: 'ext', x: 900, y: 320, w: 270, h: 72, label: 'AI / news providers', sub: 'Tavily · Groq · Hugging Face · Typesafe', card: 'x-ai' },
      { id: 'supapg', kind: 'ext', x: 900, y: 420, w: 270, h: 72, label: 'Supabase Postgres', sub: 'all hosted state', card: 'x-supapg' },
      { id: 'supaauth', kind: 'ext', x: 900, y: 520, w: 270, h: 72, label: 'Supabase Auth', sub: 'sign-up, sign-in, JWTs', card: 'x-supaauth' },
    ],
    edges: [
      ['visitor', 'booker', 'browses (GET)'], ['user', 'booker', 'HTTPS + Bearer JWT'], ['admin', 'booker', 'scans, ops, backtest'],
      ['user', 'supaauth', 'sign-in (supabase-js)'],
      ['vercel', 'booker', 'hosts'], ['pgcron', 'booker', 'Bearer CRON_SECRET'],
      ['booker', 'sportybet', 'HTTP JSON'], ['booker', 'sportradar', 'HTTP JSON'], ['booker', 'oddsapi', 'HTTP (≤10/day)'],
      ['booker', 'ai', 'on demand'], ['booker', 'supapg', 'psycopg SQL'], ['booker', 'supaauth', 'JWKS, admin API'],
    ],
  },
  containers: {
    title: 'Containers', w: 1200, h: 680,
    nodes: [
      { id: 'browser', kind: 'person', x: 20, y: 60, w: 220, h: 80, label: 'Browser', sub: 'visitor · user · admin', card: 'p-user' },
      { id: 'vbound', kind: 'boundary', x: 290, y: 20, w: 560, h: 330, label: 'Vercel project · region fra1' },
      { id: 'spa', kind: 'core', x: 320, y: 80, w: 230, h: 100, label: 'React SPA', sub: 'frontend/ → booker/static/app', tag: 'OPEN CARD', card: 'c-spa' },
      { id: 'api', kind: 'core', x: 590, y: 80, w: 230, h: 110, label: 'FastAPI function', sub: 'api/index.py → booker/web.py', tag: 'CLICK TO DRILL IN', drill: 'components' },
      { id: 'assets', kind: 'store', x: 320, y: 230, w: 230, h: 80, label: '/tmp/booker', sub: 'working dir; ephemeral SQLite if no DB URL', card: 'c-tmp' },
      { id: 'routes', kind: 'group', x: 590, y: 230, w: 230, h: 80, label: 'vercel.json', sub: 'all paths → /api/index · 300 s max', card: 'x-vercel' },
      { id: 'sbound', kind: 'boundary', x: 290, y: 400, w: 560, h: 230, label: 'Supabase project' },
      { id: 'pg', kind: 'store', x: 310, y: 460, w: 160, h: 110, label: 'Postgres', sub: '16 tables + files', card: 'x-supapg' },
      { id: 'auth', kind: 'ext', x: 490, y: 460, w: 160, h: 110, label: 'Auth', sub: 'email + Google', card: 'x-supaauth' },
      { id: 'cron', kind: 'ext', x: 670, y: 460, w: 160, h: 110, label: 'pg_cron', sub: '*/15 tick', card: 'x-pgcron' },
      { id: 'local', kind: 'store', x: 20, y: 440, w: 230, h: 160, label: 'Local Mac mode', sub: 'SQLite + plain files + threads', tag: 'db.hosted() = false', card: 'c-local' },
      { id: 'sportybet', kind: 'ext', x: 920, y: 40, w: 250, h: 70, label: 'SportyBet API', card: 'x-sportybet' },
      { id: 'sportradar', kind: 'ext', x: 920, y: 140, w: 250, h: 70, label: 'Sportradar stats', card: 'x-sportradar' },
      { id: 'oddsapi', kind: 'ext', x: 920, y: 240, w: 250, h: 70, label: 'The Odds API', card: 'x-oddsapi' },
      { id: 'ai', kind: 'ext', x: 920, y: 340, w: 250, h: 70, label: 'AI / news providers', card: 'x-ai' },
    ],
    edges: [
      ['browser', 'spa', 'loads / (no-cache)'], ['browser', 'api', 'fetch /api/* + JWT'], ['browser', 'auth', 'PKCE sign-in'],
      ['spa', 'api', 'lib/api.ts'], ['api', 'pg', 'SQL'], ['api', 'auth', 'JWKS / delete user'], ['cron', 'api', 'POST tick'],
      ['api', 'sportybet', ''], ['api', 'sportradar', ''], ['api', 'oddsapi', ''], ['api', 'ai', ''], ['api', 'assets', 'cwd'],
    ],
  },
  components: {
    title: 'Backend components (booker/)', w: 1300, h: 660,
    groups: [
      { x: 15, y: 15, w: 240, h: 300, label: 'Entry & HTTP' },
      { x: 265, y: 15, w: 240, h: 450, label: 'Scan & model' },
      { x: 515, y: 15, w: 240, h: 580, label: 'Features (one per page)' },
      { x: 765, y: 15, w: 240, h: 450, label: 'Records & accounts' },
      { x: 1015, y: 15, w: 260, h: 450, label: 'Storage & integrations' },
    ],
    columns: [
      { x: 30, items: ['web', 'users', 'cli', 'jobs'] },
      { x: 280, items: ['scanner', 'service', 'selector', 'edge', 'ratings', 'sports'] },
      { x: 530, items: ['match', 'live', 'checker', 'team', 'tickets', 'rollover', 'backtest', 'motivated'] },
      { x: 780, items: ['history', 'prices', 'record', 'performance', 'account', 'alerts'] },
      { x: 1030, items: ['db', 'store', 'client', 'stats', 'oddsapi', 'ai'] },
    ],
    edges: [
      ['web', 'scanner'], ['web', 'history'], ['web', 'account'], ['web', 'users'], ['web', 'service'], ['web', 'match'], ['web', 'live'],
      ['web', 'checker'], ['web', 'team'], ['web', 'backtest'], ['web', 'record'], ['web', 'prices'], ['web', 'ai'], ['web', 'oddsapi'],
      ['web', 'performance'], ['web', 'alerts'], ['web', 'store'], ['web', 'jobs'], ['web', 'tickets'], ['web', 'rollover'],
      ['scanner', 'client'], ['scanner', 'stats'], ['scanner', 'edge'], ['scanner', 'selector'], ['scanner', 'history'], ['scanner', 'prices'],
      ['scanner', 'alerts'], ['scanner', 'store'], ['scanner', 'service'], ['scanner', 'sports'],
      ['edge', 'ratings'], ['edge', 'stats'], ['ratings', 'stats'], ['service', 'client'], ['service', 'edge'], ['service', 'selector'], ['service', 'history'],
      ['history', 'db'], ['account', 'db'], ['prices', 'db'], ['store', 'db'], ['users', 'db'], ['users', 'account'], ['history', 'stats'],
      ['alerts', 'account'], ['record', 'history'], ['performance', 'history'], ['record', 'prices'],
      ['backtest', 'edge'], ['backtest', 'store'], ['backtest', 'ratings'], ['team', 'account'], ['team', 'stats'], ['match', 'client'], ['match', 'edge'],
      ['live', 'client'], ['live', 'history'], ['checker', 'client'], ['checker', 'edge'], ['tickets', 'service'], ['rollover', 'service'],
      ['motivated', 'edge'], ['cli', 'web'], ['stats', 'store'], ['ai', 'store'], ['oddsapi', 'store'],
    ],
  },
};

/* Cards. kind: person | external | container | module. Every behaviour claim carries a citation. */
DOCS.cards = {
  'p-visitor': { title: 'Visitor (signed out)', kind: 'Actor', body: `
    <p>Anyone with the link. Every <code>GET /api/*</code> passes the auth gate without a token [[booker/web.py:1279-1288]], so a visitor can read Predictions, Accumulators, Results &amp; record, Match, Price, Teams &amp; leagues and the Model lab. Personal sections (My bets, Alerts, Play safe, Settings, Rollover, Check a code) show a "sign in" card instead [[frontend/src/App.tsx:58-65]] [[frontend/src/App.tsx:317]].</p>
    <p>Some GET handlers still need a user: they call <code>users.uid()</code>, which raises <code>PermissionError</code> for a visitor [[booker/users.py:71-76]], turned into a 401 by [[booker/web.py:1319-1324]]. See <a href="#risks">Known risks</a> for the list.</p>
    <p>Two non-GET calls are open to visitors: <code>POST /api/accumulators</code> and <code>POST /api/slip/check</code> (<code>PUBLIC_WRITES</code>, [[booker/web.py:1273]]).</p>` },
  'p-user': { title: 'Signed-in user', kind: 'Actor', body: `
    <p>Has a Supabase Auth account. The browser gets a JWT from supabase-js and sends it as <code>Authorization: Bearer</code> on every API call [[frontend/src/lib/api.ts:12-15]]. The server verifies it on each request [[booker/web.py:1300-1301]] [[booker/users.py:115-144]] and scopes personal rows by <code>user_id</code> [[booker/users.py:71-76]].</p>
    <p>Can build slips and get booking codes, track bets, set Play safe limits and breaks, follow teams, receive alerts and export or delete their data.</p>` },
  'p-admin': { title: 'Admin', kind: 'Actor', body: `
    <p>A signed-in user whose verified JWT email is listed in <code>BOOKER_ADMIN_EMAILS</code> [[booker/users.py:59-60]] [[booker/users.py:141-143]]. The gate gives admins alone: <code>/api/ops*</code>, <code>/api/jobs/backtest</code>, <code>/api/history/settle</code> and every non-GET under <code>/api/scan</code> [[booker/web.py:1274-1275]] [[booker/web.py:1284-1285]]. Admins can also change the site-wide publishing switch [[booker/account.py:208-226]].</p>
    <p>On every admin request <code>users.touch</code> attempts <code>account.claim_legacy</code>, which hands pre-accounts data (user_id '') to the admin once [[booker/users.py:197-198]] [[booker/account.py:657-670]].</p>
    <p>On a local machine (accounts off) the single implicit user is an admin [[booker/users.py:38]].</p>` },
  'x-vercel': { title: 'Vercel (hosting)', kind: 'External system', body: `
    <dl class="kv"><dt>What</dt><dd>Hosts the whole app as one Python serverless function. <code>vercel.json</code> pins region <code>fra1</code> [[vercel.json:3]], gives <code>api/index.py</code> a 300-second limit [[vercel.json:4-6]] and rewrites every path to <code>/api/index</code> [[vercel.json:7]].</dd>
    <dt>Entry</dt><dd><code>api/index.py</code> changes the working directory to <code>/tmp/booker</code> (the only writable disk) and imports the FastAPI app [[api/index.py:12-17]].</dd>
    <dt>Deployed files</dt><dd><code>.vercelignore</code> leaves out <code>frontend</code>, <code>docs</code>, <code>tests</code>, <code>.env*</code> and local caches [[.vercelignore:1-13]], so the built page in <code>booker/static/app</code> must be committed. This documentation folder is not deployed.</dd>
    <dt>If down</dt><dd>The whole hosted site is unavailable. The scheduled tick has nothing to call.</dd></dl>
    <p class="unv"><span class="badge b-unv">Unverified</span> Project settings (Git integration, preview environment variables, Deployment Protection) live in the Vercel dashboard, not in the repo.</p>` },
  'x-pgcron': { title: 'Supabase pg_cron (the 15-minute tick)', kind: 'External system', body: `
    <dl class="kv"><dt>What</dt><dd>A scheduler inside Supabase calls <code>GET/POST /api/cron/tick</code> with <code>Authorization: Bearer &lt;CRON_SECRET&gt;</code>. The code records the schedule as 15 minutes (<code>CRON_EVERY_MIN = 15</code>, "the Supabase pg_cron schedule") [[booker/web.py:1136]] and the ops page uses it to show the next scan [[booker/web.py:1180-1183]].</dd>
    <dt>Tick does</dt><dd>One full scan (synchronous), one settlement pass plus alerts, then deletes cached rows under <code>.booker_cache/</code> older than 24 h except <code>KEEP_FILES</code> [[booker/web.py:1250-1266]].</dd>
    <dt>Auth</dt><dd>Header only, constant-time compare, and refused outright if <code>CRON_SECRET</code> is unset [[booker/web.py:1238-1247]].</dd>
    <dt>If down</dt><dd>When hosted there is no other scheduler (the scan and settle threads start only in local <code>main</code> [[booker/web.py:1359-1383]]): the feed stops refreshing, picks stop settling, no alerts are sent, caches are not pruned.</dd></dl>
    <p class="unv"><span class="badge b-unv">Unverified</span> The <code>cron.schedule(...)</code> definition and the HTTP extension call are not in the repository. Only the comment at [[booker/web.py:1136]] and [[booker/web.py:1181]] describes them.</p>` },
  'x-sportybet': { title: 'SportyBet API', kind: 'External system', body: `
    <dl class="kv"><dt>Base</dt><dd><code>https://www.sportybet.com/api/{region}</code>, regions ng/gh/ke/tz/ug/zm [[booker/client.py:11]] [[booker/client.py:63-76]]. A response is accepted only with <code>bizCode</code> 10000 [[booker/client.py:77-92]].</dd>
    <dt>Calls</dt><dd><ul>
      <li><code>factsCenter/pcUpcomingEvents</code>: paged fixture list with odds, the input to every scan [[booker/client.py:98-136]] (up to <code>MAX_PAGES</code> = 30 pages [[booker/scanner.py:45]]).</li>
      <li><code>factsCenter/sportList</code>: sports list, also the ops health probe [[booker/client.py:94-96]] [[booker/web.py:1127-1133]].</li>
      <li><code>orders/share/{code}</code> (GET): load a booking code for Check a code [[booker/client.py:138-143]].</li>
      <li><code>factsCenter/event</code>: one event's live markets, for Live, Match and slip checks [[booker/client.py:145-147]].</li>
      <li><code>orders/share</code> (POST): create a booking code [[booker/client.py:149-158]].</li></ul></dd>
    <dt>How often</dt><dd>Every scan (each 15 min when hosted); on demand for bookings, checks, live and match pages; the ops probe at most once a minute [[booker/web.py:1146-1147]].</dd>
    <dt>If down</dt><dd>The scan raises; the previous snapshot keeps being served. <code>/api/book</code> answers 502 [[booker/web.py:493-496]]. Ops shows "Down".</dd></dl>
    <p class="unv"><span class="badge b-unv">Unverified</span> These endpoints are undocumented and not under contract. The README says SportyBet blocks most cloud IPs and Frankfurt works; the code only pins <code>fra1</code> [[vercel.json:3]].</p>` },
  'x-sportradar': { title: 'Sportradar stats (gismo feed)', kind: 'External system', body: `
    <dl class="kv"><dt>Base</dt><dd><code>https://stats.fn.sportradar.com/common/en/Etc:UTC/gismo</code> [[booker/stats.py:21]].</dd>
    <dt>Calls</dt><dd>Recent matches per team, head-to-head, season fixtures (for ratings), the tournament tree and league tables [[booker/stats.py:173-302]].</dd>
    <dt>Caching</dt><dd>Responses are cached 3 h (<code>ttl_seconds</code>) with 6 parallel workers [[booker/stats.py:124-135]] via <code>store.read_fresh</code> [[booker/stats.py:147-170]]. Settlement deliberately bypasses the cache (<code>cache_dir=None</code>) [[booker/history.py:414]].</dd>
    <dt>How often</dt><dd>Every scan, for up to <code>MAX_MATCHES</code> = 250 fixtures [[booker/scanner.py:44]]; every settlement pass; on demand for match, team, tables and backtests.</dd>
    <dt>If down</dt><dd>Matches come back unrated (no model probability, so no edge and nothing published); settlement leaves legs pending and marks them <code>unknown</code> after 7 days [[booker/history.py:23]] [[booker/history.py:424-427]].</dd></dl>
    <p class="unv"><span class="badge b-unv">Unverified</span> Public but undocumented feed; no contract or rate limit is stated in the repo.</p>` },
  'x-oddsapi': { title: 'The Odds API', kind: 'External system', body: `
    <dl class="kv"><dt>Base</dt><dd><code>https://api.the-odds-api.com/v4</code>, region <code>uk</code> [[booker/oddsapi.py:25-26]]; key from <code>ODDS_API_KEY</code> [[booker/oddsapi.py:65-74]].</dd>
    <dt>Calls</dt><dd>League odds (h2h + totals) for a mapped league [[booker/oddsapi.py:116-151]], used only by the Price page through <code>GET /api/price</code> [[booker/web.py:1053-1084]] and only for markets 1 and 18 [[booker/oddsapi.py:216-255]].</dd>
    <dt>Budget</dt><dd>Cached 6 h, at most 10 uncached calls a day, stops when fewer than 20 credits remain [[booker/oddsapi.py:27-29]]. Ops warns under 300 credits [[booker/web.py:1137]] [[booker/web.py:1189-1190]].</dd>
    <dt>If down</dt><dd>The price page shows no comparison. Nothing else depends on it.</dd></dl>` },
  'x-ai': { title: 'AI and news providers', kind: 'External system', body: `
    <p>All AI output is informational and never changes a pick or a rule. The research flag is stored so it can be graded first [[booker/history.py:85-86]].</p>
    <dl class="kv"><dt>Tavily</dt><dd>News search [[booker/ai.py:43]] [[booker/ai.py:108-116]] (<code>TAVILY_API_KEY</code>).</dd>
    <dt>Hugging Face</dt><dd>Sentence-embedding relevance ranking [[booker/ai.py:44]] [[booker/ai.py:125-144]] (<code>HUGGINGFACE_API_KEY</code>).</dd>
    <dt>Groq</dt><dd>LLM summary, model <code>openai/gpt-oss-120b</code>, overridable with <code>GROQ_MODEL</code> [[booker/ai.py:40-42]] [[booker/ai.py:181-200]].</dd>
    <dt>Typesafe "Jev"</dt><dd>Risk flag from the evidence, threshold 0.5 [[booker/ai.py:45]] [[booker/ai.py:57]] [[booker/ai.py:147-178]].</dd>
    <dt>How often</dt><dd>Only when someone opens research on a pick (<code>/api/ai/explain</code>, <code>/api/ai/outcome</code>) [[booker/web.py:565-584]]. Cached 3 h, 30 uncached runs a day, only within 120 h of kick-off [[booker/ai.py:54-56]].</dd>
    <dt>If down</dt><dd>The research panel says nothing was found. The feed's <code>newsRisk</code> field only reads the cache [[booker/ai.py:285-294]] [[booker/web.py:694]].</dd></dl>` },
  'x-supapg': { title: 'Supabase Postgres', kind: 'External system / container', body: `
    <dl class="kv"><dt>Switch</dt><dd>Used when <code>BOOKER_DATABASE_URL</code> or <code>POSTGRES_URL</code> is set (and not the literal <code>sqlite</code>) [[booker/db.py:28-50]].</dd>
    <dt>Driver</dt><dd>psycopg, one connection per thread reused while the function stays warm, <code>prepare_threshold=None</code> for Supabase's transaction pooler [[booker/db.py:201-213]].</dd>
    <dt>Dialect</dt><dd><code>PgConnection</code> rewrites the SQLite SQL: <code>?</code> → <code>%s</code>, column types, <code>INTEGER PRIMARY KEY</code> → <code>BIGSERIAL</code>, and adds <code>RETURNING id</code> for slips, legs, limit_changes, bets, alerts [[booker/db.py:55-83]] [[booker/db.py:143-192]].</dd>
    <dt>Holds</dt><dd>Every table in <a href="#data">Data model</a>, plus the <code>files</code> table that stands in for the local cache directory [[booker/store.py:16-18]].</dd>
    <dt>If down</dt><dd>Every data-backed route fails; the hosted app is effectively down.</dd></dl>
    <p class="unv"><span class="badge b-unv">Unverified</span> Schema placement, Row Level Security and Data API exposure are configured in Supabase, not in the repo. See the risk "Tables may be reachable through Supabase's Data API".</p>` },
  'x-supaauth': { title: 'Supabase Auth', kind: 'External system / container', body: `
    <dl class="kv"><dt>Browser</dt><dd>supabase-js (loaded on demand) with PKCE, session persistence and URL session detection [[frontend/src/lib/auth.tsx:54-70]]: email/password, Google OAuth, password reset, resend confirmation [[frontend/src/lib/auth.tsx:98-131]].</dd>
    <dt>Server</dt><dd>Verifies the access token: HS256 with <code>SUPABASE_JWT_SECRET</code>, or ES256/RS256 against <code>{SUPABASE_URL}/auth/v1/.well-known/jwks.json</code>; audience <code>authenticated</code>, issuer <code>{url}/auth/v1</code>, role <code>authenticated</code> [[booker/users.py:106-144]].</dd>
    <dt>Admin API</dt><dd>Deleting an account calls <code>DELETE /auth/v1/admin/users/{id}</code> with the service-role key [[booker/users.py:147-163]].</dd>
    <dt>Switch</dt><dd>Accounts are on only when hosted and <code>SUPABASE_URL</code> is set [[booker/users.py:44-46]]. Hosted without it, the API fails closed with 503 [[booker/web.py:1295-1299]].</dd>
    <dt>If down</dt><dd>No one can sign in; tokens that cannot be verified count as signed out, so visitors can still read public pages. JWKS keys are cached for an hour [[booker/users.py:106-112]].</dd></dl>` },
  'c-spa': { title: 'React SPA (frontend/)', kind: 'Container', body: `
    <p>Vite + React, hash router [[frontend/src/main.tsx:22-26]]. Built by <code>npm run build</code> into <code>booker/static/app</code> and served by FastAPI at <code>/</code> with <code>Cache-Control: no-cache</code>; hashed files are served from <code>/assets</code> [[booker/web.py:348-363]]. Until it is built, <code>/</code> falls back to the older single-file page, also at <code>/classic</code> [[booker/web.py:366-368]].</p>
    <p>All requests go through <code>lib/api.ts</code> (a guardrail in <code>scripts/check.sh</code> enforces this). Context providers wrap the app in the order Options → Toast → Status → Auth → Account [[frontend/src/main.tsx]]. See <a href="#frontend">Frontend</a>.</p>` },
  'c-tmp': { title: '/tmp/booker (function working directory)', kind: 'Container detail', body: `
    <p>Vercel's disk is read-only except <code>/tmp</code>, so the function works from <code>/tmp/booker</code> [[api/index.py:1-15]]. When hosted, durable state goes to Postgres through <code>db</code> and <code>store</code>. If a deployment has no database URL, <code>db.hosted()</code> is false and booker falls back to SQLite and plain files under this ephemeral directory [[booker/db.py:48-50]] [[booker/history.py:98-99]].</p>` },
  'c-local': { title: 'Local Mac mode', kind: 'Container', body: `
    <p><code>python -m booker web</code> runs the same FastAPI app with uvicorn [[booker/cli.py:195-198]] [[booker/web.py:1359-1383]]. Without a database URL:</p>
    <ul><li>Data lives in SQLite (<code>history.db_path()</code>) [[booker/history.py:98-120]] and caches are plain files [[booker/store.py:50-70]].</li>
    <li>Accounts are off: every request is the single <code>LOCAL</code> admin user with id '' [[booker/users.py:38]] [[booker/users.py:63-68]].</li>
    <li>A scheduler thread scans every <code>BOOKER_SCAN_MINUTES</code> (default 15) and a settler thread runs every 300 s [[booker/web.py:1342-1350]] [[booker/web.py:1359-1383]] [[booker/scanner.py:628-642]].</li>
    <li>Long jobs run in background threads and are polled [[booker/web.py:223-258]].</li></ul>
    <p><code>scripts/copy_to_postgres.py</code> copies a local SQLite database and cache files into Postgres [[scripts/copy_to_postgres.py]].</p>` },
};

/* Module cards: the components view and the Backend components section use these. */
DOCS.modules = [
  { id: 'web', file: 'booker/web.py', name: 'web', purpose: 'The FastAPI app: every HTTP route, the auth gate, job runner, cron tick and the local server entry point.',
    fns: [['auth_gate (middleware)', 'booker/web.py:1291-1316'], ['_needs', 'booker/web.py:1279-1288'], ['_start_job / job_status', 'booker/web.py:223-275'], ['cron_tick', 'booker/web.py:1250-1266'], ['_feed_payload', 'booker/web.py:679-700'], ['_with_movement', 'booker/web.py:703-731'], ['_settle_once', 'booker/web.py:602-617'], ['ops_view', 'booker/web.py:1140-1212'], ['main', 'booker/web.py:1359-1383']],
    reads: 'Request bodies (Pydantic models [[booker/web.py:51-209]]), scan snapshot, every store', writes: 'Job results (<code>.booker_cache/jobs/{id}.json</code> when hosted), settler state', calledBy: 'api/index.py (Vercel), <code>python -m booker web</code>' },
  { id: 'jobs', file: 'booker/web.py', name: 'jobs (inside web)', purpose: 'Long work (slip build, tickets, rollover, check, backtest) runs as a "job": synchronously inside the request when hosted, in a thread locally. The browser polls <code>/api/jobs/{id}</code> every 700 ms.',
    fns: [['_start_job', 'booker/web.py:223-258'], ['job_status', 'booker/web.py:265-275'], ['runJob (browser)', 'frontend/src/lib/api.ts:50-66']],
    reads: 'Job file', writes: '<code>.booker_cache/jobs/{id}.json</code> via store', calledBy: 'POST /api/jobs/*' },
  { id: 'users', file: 'booker/users.py', name: 'users', purpose: 'Who is calling: JWT verification, the per-request current user, admin detection, profiles, account deletion at Supabase.',
    fns: [['verify', 'booker/users.py:115-144'], ['current / uid', 'booker/users.py:63-76'], ['auth_enabled', 'booker/users.py:44-46'], ['touch', 'booker/users.py:176-199'], ['delete_login', 'booker/users.py:147-163'], ['all_ids / as_background', 'booker/users.py:202-215']],
    reads: 'JWT, JWKS, env names SUPABASE_URL, SUPABASE_JWT_SECRET, BOOKER_ADMIN_EMAILS', writes: '<code>profiles</code>', calledBy: 'web auth_gate, every module that scopes by user (account, history, alerts)' },
  { id: 'cli', file: 'booker/cli.py', name: 'cli', purpose: 'Command-line entry (<code>python -m booker</code>): slip builder plus subcommands rollover, check, performance, tickets, backtest, motivated, history, web.',
    fns: [['main (dispatch)', 'booker/cli.py:165-195'], ['build_parser', 'booker/cli.py:32-122']], reads: 'argv', writes: 'stdout, history', calledBy: 'booker/__main__.py' },
  { id: 'scanner', file: 'booker/scanner.py', name: 'scanner', purpose: 'The autonomous scan: read fixtures, rate every match, apply the caution rules, publish or hold back, write the feed, prices and snapshot, then send alerts.',
    fns: [['run_scan', 'booker/scanner.py:414-545'], ['confidence', 'booker/scanner.py:82-98'], ['held_reason', 'booker/scanner.py:101-116'], ['distrusted_matches', 'booker/scanner.py:125-137'], ['publish_edge', 'booker/scanner.py:145-146'], ['accumulators / acca_ok', 'booker/scanner.py:345-408'], ['start / scheduler', 'booker/scanner.py:582-642'], ['latest', 'booker/scanner.py:313-330']],
    reads: 'SportyBet fixtures, Sportradar stats, calibration.json, publishing switch', writes: '<code>feed</code>, <code>predictions</code> (via service.log_rated), <code>prices</code>, <code>scans</code>, snapshot <code>.booker/scan.json</code>, alerts', calledBy: 'cron tick, POST /api/scan, local scheduler thread' },
  { id: 'service', file: 'booker/service.py', name: 'service', purpose: 'Shared building blocks for slips and tickets: pick mode defaults, outer-totals rule, prediction logging, the slip build pipeline and booking.',
    fns: [['configure_pick_mode', 'booker/service.py:51-80'], ['is_outer_total', 'booker/service.py:96-110'], ['log_rated', 'booker/service.py:113-123'], ['build', 'booker/service.py:422-496'], ['build_tickets', 'booker/service.py:508-549'], ['book', 'booker/service.py:552-554'], ['pick_to_dict', 'booker/service.py:247-271']],
    reads: 'SportyBet, Sportradar', writes: '<code>predictions</code> (log_rated)', calledBy: 'scanner, web (slip, tickets, rollover, book), tickets, rollover' },
  { id: 'selector', file: 'booker/selector.py', name: 'selector', purpose: 'Turns SportyBet events into <code>Candidate</code> picks filtered by odds, time window and leagues; picks one per match; searches for a slip near a target total.',
    fns: [['Candidate', 'booker/selector.py:20-126'], ['OddsSpec', 'booker/selector.py:129-175'], ['extract_candidates', 'booker/selector.py:225-303'], ['one_per_event', 'booker/selector.py:332-364'], ['build_slip', 'booker/selector.py:371-428']],
    reads: 'Event JSON', writes: 'nothing', calledBy: 'scanner, service, match, checker' },
  { id: 'edge', file: 'booker/edge.py', name: 'edge', purpose: 'The model: Poisson goals with Dixon-Coles correction, calibration, the 40/60 blend with the bookmaker and the edge; the anomaly and long-odds guards.',
    fns: [['EdgeConfig', 'booker/edge.py:32-69'], ['fit_goal_model', 'booker/edge.py:270-310'], ['GoalModel', 'booker/edge.py:178-267'], ['market_probability', 'booker/edge.py:373-378'], ['rate_candidates', 'booker/edge.py:381-474'], ['anomaly', 'booker/edge.py:116-125'], ['min_edge_for_odds', 'booker/edge.py:142-143'], ['load_calibration', 'booker/edge.py:75-85']],
    reads: 'Sportradar team stats, ratings, calibration.json', writes: 'nothing', calledBy: 'scanner, service, checker, match, backtest' },
  { id: 'ratings', file: 'booker/ratings.py', name: 'ratings', purpose: 'Opponent-adjusted attack/defence ratings per league season, fitted from results with a 180-day half-life.',
    fns: [['fit_ratings', 'booker/ratings.py:72-121'], ['Ratings.expected_goals', 'booker/ratings.py:58-64'], ['RatingsBook', 'booker/ratings.py:136-180'], ['season_for', 'booker/ratings.py:124-133']],
    reads: 'Sportradar season fixtures', writes: 'nothing (in-memory, one fit per season per day)', calledBy: 'edge.rate_candidates, backtest, team' },
  { id: 'sports', file: 'booker/sports.py', name: 'sports', purpose: 'Static catalogue: sports, market aliases, league tiers (top / big5 / europe) and default exclusions.',
    fns: [['LEAGUE_TIERS', 'booker/sports.py:126-137'], ['DEFAULT_EXCLUDES', 'booker/sports.py:139-142'], ['resolve_leagues', 'booker/sports.py:149-161']], reads: '—', writes: '—', calledBy: 'scanner, web /api/options, service' },
  { id: 'match', file: 'booker/match.py', name: 'match', purpose: 'Match page: every market on one fixture rated, with a verdict per price.',
    fns: [['detail', 'booker/match.py:86-161'], ['verdict', 'booker/match.py:31-42']], reads: 'SportyBet event, Sportradar, scan snapshot', writes: 'nothing', calledBy: 'GET /api/match/{event_id}' },
  { id: 'live', file: 'booker/live.py', name: 'live', purpose: 'Live tracking of the user\'s slips and of published predictions near kick-off.',
    fns: [['track', 'booker/live.py:93-132'], ['track_predictions', 'booker/live.py:139-167'], ['leg_state / slip_state', 'booker/live.py:49-90']], reads: 'slips/legs (current user), feed, SportyBet events', writes: 'nothing', calledBy: 'GET /api/live' },
  { id: 'checker', file: 'booker/checker.py', name: 'checker', purpose: 'Check a code: load any SportyBet booking code, rate each leg and suggest alternatives.',
    fns: [['check', 'booker/checker.py:100-193'], ['verdict', 'booker/checker.py:51-62']], reads: 'SportyBet booking + events, Sportradar', writes: 'nothing', calledBy: 'POST /api/jobs/check' },
  { id: 'team', file: 'booker/team.py', name: 'team', purpose: 'Team search, team detail (form, ratings, booker\'s picks) and the watchlist view.',
    fns: [['search', 'booker/team.py:23-42'], ['detail', 'booker/team.py:55-102'], ['watchlist_view', 'booker/team.py:105-122']], reads: 'scan snapshot, Sportradar, watchlist', writes: 'nothing', calledBy: 'GET /api/search, /api/team/{id}, /api/watchlist' },
  { id: 'tickets', file: 'booker/tickets.py', name: 'tickets', purpose: 'Several varied accumulator tickets that reuse picks sparingly (<code>REUSE_PENALTY</code> 0.25).',
    fns: [['generate', 'booker/tickets.py:24-61']], reads: 'candidates', writes: 'nothing', calledBy: 'service.build_tickets ← POST /api/jobs/tickets' },
  { id: 'rollover', file: 'booker/rollover.py', name: 'rollover', purpose: 'A small daily accumulator from the most likely picks, with a survival ladder.',
    fns: [['run', 'booker/rollover.py:109-209'], ['ladder', 'booker/rollover.py:83-89']], reads: 'SportyBet, Sportradar', writes: 'nothing', calledBy: 'POST /api/jobs/rollover' },
  { id: 'backtest', file: 'booker/backtest.py', name: 'backtest', purpose: 'Replays recent finished matches through the model, scores it (Brier, log loss), fits Platt calibration and publishes the public proof.',
    fns: [['run', 'booker/backtest.py:250-353'], ['fit_platt', 'booker/backtest.py:223-237'], ['publish / published', 'booker/backtest.py:46-62'], ['build_parser', 'booker/backtest.py:65-90']], reads: 'SportyBet (team discovery), Sportradar histories', writes: '<code>.booker_cache/backtest_published.json</code>, <code>calibration.json</code> when saving', calledBy: 'POST /api/jobs/backtest (admin), CLI' },
  { id: 'motivated', file: 'booker/motivated/__init__.py', name: 'motivated/', purpose: 'Motivation mode (CLI): Win/Draw and handicap picks shifted by league-table motivation. Its tables loader backs <code>/api/tables</code>; the web scan does not use motivation (<code>motivation_boost</code> = 0.0).',
    fns: [['package overview', 'booker/motivated/__init__.py:1-10'], ['motivation_boost default', 'booker/edge.py:51'], ['load_tables (used by /api/tables)', 'booker/web.py:475-482'], ['legacy shim', 'motivated/__init__.py']], reads: 'Sportradar tables', writes: 'nothing', calledBy: 'CLI <code>python -m booker motivated</code>, /api/tables, match' },
  { id: 'history', file: 'booker/history.py', name: 'history', purpose: 'The core record: slips and legs, the write-once prediction log, the feed of publish/hold decisions, research flags, and settlement.',
    fns: [['_SCHEMA', 'booker/history.py:30-93'], ['record', 'booker/history.py:150-172'], ['log_predictions', 'booker/history.py:175-195'], ['record_feed', 'booker/history.py:198-210'], ['list_feed', 'booker/history.py:213-220'], ['settle', 'booker/history.py:412-474'], ['settle_leg', 'booker/history.py:345-381'], ['leg_factor', 'booker/history.py:387-393']],
    reads: 'Sportradar results', writes: '<code>slips</code>, <code>legs</code>, <code>predictions</code>, <code>feed</code>, <code>research</code>', calledBy: 'scanner, service, web, live, record, performance' },
  { id: 'prices', file: 'booker/prices.py', name: 'prices', purpose: 'Price history of published/held picks (for line movement and CLV) and the scan log.',
    fns: [['record_prices', 'booker/prices.py:52-77'], ['closing_rows', 'booker/prices.py:100-121'], ['closing_report', 'booker/prices.py:139-183'], ['log_scan / scans', 'booker/prices.py:124-137']], reads: 'feed', writes: '<code>prices</code>, <code>scans</code>', calledBy: 'scanner, web (/api/price, /api/record/closing, /api/ops)' },
  { id: 'record', file: 'booker/record.py', name: 'record', purpose: 'The public track record: hit rate and units by period, market, edge band and calibration bin, plus CSV export.',
    fns: [['report', 'booker/record.py:104-153'], ['summary', 'booker/record.py:160-171'], ['to_csv', 'booker/record.py:174-184'], ['season_start (1 Aug)', 'booker/record.py:35-37']], reads: '<code>feed</code> ⋈ <code>predictions</code>', writes: 'nothing', calledBy: 'GET /api/record, /api/record.csv' },
  { id: 'performance', file: 'booker/performance.py', name: 'performance', purpose: 'Grades the user\'s booked legs and the full prediction log (by market, league, odds and edge band; calibration; news-risk rows).',
    fns: [['report', 'booker/performance.py:274-300'], ['model_report', 'booker/performance.py:239-258']], reads: 'legs/slips (current user), predictions, research', writes: 'nothing', calledBy: 'GET /api/performance' },
  { id: 'account', file: 'booker/account.py', name: 'account', purpose: 'Per-user settings, Play safe (limits, cool-offs, breaks, booking checks), My bets, alerts, watchlist, activity, export and deletion with safeguards.',
    fns: [['_TABLES', 'booker/account.py:36-58'], ['booking_block', 'booker/account.py:358-381'], ['usage', 'booker/account.py:331-355'], ['set_limits', 'booker/account.py:273-296'], ['take_break', 'booker/account.py:229-239'], ['delete_personal_data', 'booker/account.py:617-639'], ['restore_protections', 'booker/account.py:642-654'], ['add_bet / delete_bet', 'booker/account.py:387-453']],
    reads: 'slips (for codes today and bet results)', writes: 'settings, limits, limit_changes, bets, alerts, watchlist, activity, safeguards', calledBy: 'web account/bets/alerts routes, alerts, team, users.touch' },
  { id: 'alerts', file: 'booker/alerts.py', name: 'alerts', purpose: 'Creates in-app alerts after a scan (value, followed teams, price moves) and after settlement, for every user.',
    fns: [['for_everyone', 'booker/alerts.py:16-26'], ['after_scan', 'booker/alerts.py:40-95'], ['after_settle', 'booker/alerts.py:98-112']], reads: 'scan snapshots, watchlist, slips', writes: '<code>alerts</code>', calledBy: 'scanner.run_scan, web._settle_once' },
  { id: 'db', file: 'booker/db.py', name: 'db', purpose: 'Chooses SQLite or Postgres and makes Postgres accept the SQLite dialect the rest of the code is written in.',
    fns: [['database_url / hosted', 'booker/db.py:28-50'], ['schema_to_pg', 'booker/db.py:75-83'], ['PgConnection', 'booker/db.py:143-192'], ['connect', 'booker/db.py:216-224'], ['ensure_schema', 'booker/db.py:227-239']], reads: 'env names BOOKER_DATABASE_URL, POSTGRES_URL', writes: '—', calledBy: 'history, account, prices, store, users' },
  { id: 'store', file: 'booker/store.py', name: 'store', purpose: 'A tiny file API: plain files locally, rows in the <code>files</code> table when hosted. Holds caches, jobs, calibration, the scan snapshot and the published backtest.',
    fns: [['read_text / write_text', 'booker/store.py:50-70'], ['read_fresh', 'booker/store.py:89-98'], ['prune', 'booker/store.py:101-110']], reads: '—', writes: '<code>files</code>', calledBy: 'stats, ai, oddsapi, backtest, edge, scanner, web' },
  { id: 'client', file: 'booker/client.py', name: 'client', purpose: 'SportyBet HTTP client: fixtures with odds, event detail, load and create booking codes.',
    fns: [['SportyBetClient', 'booker/client.py:63-158'], ['iter_upcoming_events', 'booker/client.py:98-136'], ['book', 'booker/client.py:149-158']], reads: 'SportyBet', writes: '—', calledBy: 'scanner, service, match, live, checker, rollover, web' },
  { id: 'stats', file: 'booker/stats.py', name: 'stats', purpose: 'Sportradar client with a 3-hour cache: recent form, head-to-head, season results and tables.',
    fns: [['StatsClient', 'booker/stats.py:123-302'], ['_get (cached)', 'booker/stats.py:147-170'], ['fixtures_stats', 'booker/stats.py:206-229']], reads: 'Sportradar', writes: 'cache via store', calledBy: 'edge, ratings, history.settle, team, backtest, checker' },
  { id: 'oddsapi', file: 'booker/oddsapi.py', name: 'oddsapi', purpose: 'Compare a pick against other bookmakers on The Odds API, under a strict daily budget.',
    fns: [['league_odds', 'booker/oddsapi.py:116-151'], ['compare', 'booker/oddsapi.py:216-256'], ['status', 'booker/oddsapi.py:104-113']], reads: 'The Odds API', writes: 'cache + budget via store', calledBy: 'GET /api/price, /api/ops' },
  { id: 'ai', file: 'booker/ai.py', name: 'ai', purpose: 'Optional news briefing on a pick: search, rank, summarise, flag. Informational only.',
    fns: [['explain_pick', 'booker/ai.py:297-370'], ['explain_outcome', 'booker/ai.py:373-413'], ['cached_news_risk', 'booker/ai.py:285-294'], ['quota', 'booker/ai.py:205-225']], reads: 'Tavily, HF, Groq, Typesafe', writes: 'cache + quota via store; <code>research</code> via web', calledBy: '/api/ai/*, _feed_payload, /api/ops' },
];
