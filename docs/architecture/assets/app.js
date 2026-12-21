/* booker docs: rendering and interaction. Vanilla JS, no network, works from file://. */
(function () {
  'use strict';
  const D = window.DOCS;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const SVGNS = 'http://www.w3.org/2000/svg';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const slug = (s) => String(s).toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Print mode (index.html?print): every interactive part laid out statically, for the PDF (tools/make_pdf.js).
  const PRINT = new URLSearchParams(location.search).has('print');
  if (PRINT) { document.documentElement.dataset.theme = 'light'; document.documentElement.classList.add('print') }

  /* ---------------------------------------------------------------- citations */
  const CITE = /\[\[([^\]\s:]+)(?::(\d+)(?:-(\d+))?)?\]\]/g;
  function citeUrl(path, a, b) {
    let u = `https://github.com/${D.repo}/blob/${D.branch}/${path}`;
    if (a) u += `#L${a}` + (b ? `-L${b}` : '');
    return u;
  }
  function cites(html) {
    return String(html).replace(CITE, (_, p, a, b) =>
      `<a class="cite" href="${citeUrl(p, a, b)}" target="_blank" rel="noopener" title="Open ${esc(p)} on GitHub">${esc(p)}${a ? ':' + a + (b ? '-' + b : '') : ''}</a>`);
  }
  function el(tag, attrs = {}, html) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
    if (html != null) e.innerHTML = html;
    return e;
  }
  function sv(tag, attrs = {}, parent) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }

  /* ---------------------------------------------------------------- theme + menu */
  $('#themeBtn').addEventListener('click', () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('booker-docs-theme', root.dataset.theme) } catch (e) { /* file:// may refuse */ }
  });
  const side = $('#side'), menuBtn = $('#menuBtn');
  menuBtn.addEventListener('click', () => {
    const open = !side.classList.contains('open');
    side.classList.toggle('open', open); menuBtn.setAttribute('aria-expanded', String(open));
  });

  /* ---------------------------------------------------------------- sections + nav */
  const main = $('#main');
  let lastGroup = null;
  for (const s of D.sections) {
    if (s.group !== lastGroup) { side.appendChild(el('div', { class: 'grp' }, esc(s.group))); lastGroup = s.group; }
    side.appendChild(el('a', { href: '#' + s.id, 'data-nav': s.id }, (s.num ? `<span class="mono" style="color:var(--tx3)">${s.num}</span>&nbsp; ` : '') + esc(s.title)));
    const sec = el('section', { class: 'doc', id: s.id, 'aria-labelledby': 'h-' + s.id });
    sec.innerHTML = (s.num ? `<div class="kicker">SECTION ${s.num}</div>` : '') + `<h2 id="h-${s.id}">${esc(PRINT ? s.title.replace(' (steppable)', '') : s.title)}</h2>` + cites(s.html);
    main.appendChild(sec);
  }
  // Anchors for sub-headings, so every heading can be deep-linked.
  for (const h of $$('section.doc h3, section.doc h4.anchor')) {
    const sec = h.closest('section');
    if (!h.id) h.id = sec.id + '--' + slug(h.textContent);
  }
  side.addEventListener('click', (e) => { if (e.target.closest('a')) { side.classList.remove('open'); menuBtn.setAttribute('aria-expanded', 'false') } });

  // Scroll spy
  const navLinks = new Map($$('[data-nav]').map((a) => [a.dataset.nav, a]));
  const spy = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) {
      navLinks.forEach((a) => a.classList.remove('on'));
      const a = navLinks.get(en.target.id); if (a) { a.classList.add('on'); a.setAttribute('aria-current', 'true') }
    }
  }, { rootMargin: '-20% 0px -70% 0px' });
  $$('section.doc').forEach((s) => spy.observe(s));

  /* ---------------------------------------------------------------- drawer (cards) */
  const drawer = $('#drawer'), scrim = $('#scrim'), drawerBody = $('#drawerBody');
  let lastFocus = null;
  function moduleHtml(m) {
    return `<p class="kicker mono" style="color:var(--br);font-size:12px">BACKEND MODULE · ${esc(m.file)}</p>
      <h3 ${PRINT ? `id="mod-${m.id}"` : 'id="drawerTitle"'}>${esc(m.name)}</h3><p>${cites(m.purpose)}</p>
      <h4>Key functions</h4><ul>${m.fns.map(([n, c]) => `<li><code>${esc(n)}</code> ${cites('[[' + c + ']]')}</li>`).join('')}</ul>
      <dl class="kv"><dt>Reads</dt><dd>${cites(m.reads)}</dd><dt>Writes</dt><dd>${cites(m.writes)}</dd><dt>Called by</dt><dd>${cites(m.calledBy)}</dd></dl>
      <p>${cites('[[' + m.file + ']]')}${PRINT ? '' : ' · <a href="#components">All components</a>'}</p>`;
  }
  function openCard(id, focusBack) {
    let html = null;
    if (D.cards[id]) {
      const c = D.cards[id];
      html = `<p class="mono" style="color:var(--br);font-size:12px">${esc(c.kind.toUpperCase())}</p><h3 id="drawerTitle">${esc(c.title)}</h3>` + cites(c.body);
    } else {
      const m = D.modules.find((x) => 'm-' + x.id === id || x.id === id);
      if (m) html = moduleHtml(m);
      const t = D.tables.find((x) => 't-' + x.name === id);
      if (t) html = tableHtml(t, true);
    }
    if (!html) return false;
    lastFocus = focusBack || document.activeElement;
    drawerBody.innerHTML = html;
    drawer.classList.add('open'); scrim.classList.add('open'); drawer.setAttribute('aria-hidden', 'false');
    $('#drawerClose').focus();
    return true;
  }
  function closeCard() {
    if (!drawer.classList.contains('open')) return;
    drawer.classList.remove('open'); scrim.classList.remove('open'); drawer.setAttribute('aria-hidden', 'true');
    if (location.hash.startsWith('#card:')) history.replaceState(null, '', location.pathname + location.search);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  $('#drawerClose').addEventListener('click', closeCard);
  scrim.addEventListener('click', closeCard);
  drawer.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const f = $$('a[href], button, [tabindex="0"]', drawer).filter((x) => x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus() }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus() }
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-card]');
    if (b) { e.preventDefault(); openCard(b.dataset.card, b) }
  });

  /* ---------------------------------------------------------------- geometry helpers */
  function clip(box, tx, ty) { // point on the box border toward (tx, ty)
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2, dx = tx - cx, dy = ty - cy;
    if (!dx && !dy) return [cx, cy];
    const sx = dx ? (box.w / 2) / Math.abs(dx) : Infinity, sy = dy ? (box.h / 2) / Math.abs(dy) : Infinity;
    const s = Math.min(sx, sy);
    return [cx + dx * s, cy + dy * s];
  }
  function wrap(text, max) {
    const words = String(text).split(' '), lines = []; let cur = '';
    for (const w of words) { if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w } else cur = (cur + ' ' + w).trim() }
    if (cur) lines.push(cur);
    return lines;
  }
  function markers(svg, id) {
    const defs = sv('defs', {}, svg);
    const m = sv('marker', { id, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' }, defs);
    sv('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'var(--tx3)' }, m);
    const m2 = sv('marker', { id: id + '-hot', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' }, defs);
    sv('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'var(--br)' }, m2);
  }

  /* ---------------------------------------------------------------- zoomable architecture diagram */
  let archApi = null;
  function archWidget(host) {
    const levels = ['context', 'containers', 'components'];
    const names = { context: 'System context', containers: 'Containers', components: 'Backend components' };
    host.innerHTML = `<nav class="crumbs" aria-label="Diagram level"></nav>
      <div class="diagram"><svg role="group" aria-label="Architecture diagram" tabindex="0"></svg>
      <div class="ctl"><button class="btn sm" type="button" data-z="in" aria-label="Zoom in">+</button><button class="btn sm" type="button" data-z="out" aria-label="Zoom out">−</button><button class="btn sm" type="button" data-z="reset" aria-label="Reset zoom">Fit</button></div></div>
      <div class="legend"><span><i style="background:var(--infs)"></i>person</span><span><i style="background:var(--brs);border-color:var(--br)"></i>booker</span><span><i style="background:var(--sf2);border-style:dashed"></i>external</span><span><i style="background:var(--wrns)"></i>data store</span><span>Drag to pan · wheel or +/− to zoom · Enter on a box opens it</span></div>`;
    const svg = $('svg', host), crumbs = $('.crumbs', host);
    let level = 'context', view = { x: 0, y: 0, k: 1 }, vp;
    function apply() { vp.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`) }
    function zoom(f, cx, cy) {
      const L = D.arch[level];
      cx = cx ?? L.w / 2; cy = cy ?? L.h / 2;
      const k = Math.max(0.4, Math.min(4, view.k * f));
      view.x = cx - (cx - view.x) * (k / view.k); view.y = cy - (cy - view.y) * (k / view.k); view.k = k; apply();
    }
    function render(lv) {
      level = lv; view = { x: 0, y: 0, k: 1 };
      const L = D.arch[lv];
      svg.innerHTML = ''; svg.setAttribute('viewBox', `0 0 ${L.w} ${L.h}`);
      markers(svg, 'ah');
      vp = sv('g', {}, svg);
      const nodes = lv === 'components' ? compNodes(L) : L.nodes;
      const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
      (L.groups || []).forEach((g) => { const gg = sv('g', { class: 'node k-group' }, vp); sv('rect', { x: g.x, y: g.y, width: g.w, height: g.h, rx: 14 }, gg); const t = sv('text', { x: g.x + 12, y: g.y + 20 }, gg); t.textContent = g.label; gg.style.cursor = 'default' });
      nodes.filter((n) => n.kind === 'boundary' || n.kind === 'group').forEach((n) => drawNode(n));
      const eg = sv('g', {}, vp);
      const edges = (L.edges || []).map(([a, b, label]) => {
        const A = byId[a], B = byId[b]; if (!A || !B) return null;
        const [x1, y1] = clip(A, B.x + B.w / 2, B.y + B.h / 2), [x2, y2] = clip(B, A.x + A.w / 2, A.y + A.h / 2);
        const g = sv('g', { class: 'edge', 'data-a': a, 'data-b': b }, eg);
        sv('path', { d: `M${x1},${y1} L${x2},${y2}`, 'marker-end': 'url(#ah)' }, g);
        if (label) { const t = sv('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 4, 'text-anchor': 'middle' }, g); t.textContent = label }
        return g;
      }).filter(Boolean);
      nodes.filter((n) => n.kind !== 'boundary' && n.kind !== 'group').forEach((n) => drawNode(n, edges));
      apply();
      crumbs.innerHTML = levels.slice(0, levels.indexOf(lv) + 1).map((x, i, arr) =>
        (i ? '<span aria-hidden="true">›</span>' : '') + `<button type="button" data-level="${x}" ${i === arr.length - 1 ? 'aria-current="page"' : ''}>${names[x]}</button>`).join('');
    }
    function drawNode(n, edges) {
      const cls = `node k-${n.kind}${n.drill ? ' drill' : ''}`;
      const interactive = n.drill || n.card;
      const g = sv('g', { class: cls, tabindex: interactive ? 0 : null, role: interactive ? 'button' : null,
        'aria-label': interactive ? `${n.label}${n.sub ? ', ' + n.sub : ''}${n.drill ? ' (drill in)' : ' (open card)'}` : null }, vp);
      sv('rect', { x: n.x, y: n.y, width: n.w, height: n.h, rx: n.kind === 'person' ? 30 : 12 }, g);
      const top = n.kind === 'boundary' ? n.y + 22 : n.y + (n.sub ? Math.max(22, n.h / 2 - 8) : n.h / 2 + 5);
      const tx = n.kind === 'boundary' ? n.x + 14 : n.x + n.w / 2, anchor = n.kind === 'boundary' ? 'start' : 'middle';
      const t = sv('text', { x: tx, y: top, 'text-anchor': anchor }, g); t.textContent = n.label;
      if (n.sub) wrap(n.sub, Math.floor(n.w / 6.6)).slice(0, 3).forEach((line, i) => { const s = sv('text', { class: 'sub', x: tx, y: top + 17 + i * 14, 'text-anchor': anchor }, g); s.textContent = line });
      if (n.tag) { const s = sv('text', { class: 'tag', x: tx, y: n.y + n.h - 10, 'text-anchor': anchor }, g); s.textContent = PRINT && n.drill ? 'DETAILED IN THE NEXT DIAGRAM' : PRINT && n.tag === 'OPEN CARD' ? 'CARD IN APPENDIX A' : n.tag }
      if (!interactive) { g.style.cursor = 'default'; return }
      const act = () => { if (n.drill) { render(n.drill); svg.focus() } else openCard(n.card, g) };
      g.addEventListener('click', (e) => { if (!moved) act(); e.stopPropagation() });
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act() } });
      if (edges) {
        const hl = (on) => edges.forEach((ed) => {
          const hit = ed.dataset.a === n.id || ed.dataset.b === n.id;
          ed.classList.toggle('hot', on && hit); ed.classList.toggle('dim', on && !hit);
          $('path', ed).setAttribute('marker-end', on && hit ? 'url(#ah-hot)' : 'url(#ah)');
        });
        g.addEventListener('mouseenter', () => hl(true)); g.addEventListener('mouseleave', () => hl(false));
        g.addEventListener('focus', () => hl(true)); g.addEventListener('blur', () => hl(false));
      }
    }
    function compNodes(L) {
      const out = [];
      for (const col of L.columns) col.items.forEach((id, i) => {
        const m = D.modules.find((x) => x.id === id);
        out.push({ id, kind: id === 'web' ? 'core' : ['db', 'store'].includes(id) ? 'store' : ['client', 'stats', 'oddsapi', 'ai'].includes(id) ? 'ext' : 'module',
          x: col.x, y: 50 + i * 66, w: 210, h: 52, label: m ? m.name : id, sub: m ? m.file : '', card: 'm-' + id });
      });
      return out;
    }
    // pan + zoom
    let drag = null, moved = false;
    const pt = (e) => { const r = svg.getBoundingClientRect(), L = D.arch[level], s = Math.max(L.w / r.width, L.h / r.height);
      const ox = (r.width * s - L.w) / 2, oy = (r.height * s - L.h) / 2; return [(e.clientX - r.left) * s - ox, (e.clientY - r.top) * s - oy] };
    svg.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; drag = { p: pt(e), x: view.x, y: view.y }; moved = false });
    window.addEventListener('pointermove', (e) => { if (!drag) return; const p = pt(e), dx = p[0] - drag.p[0], dy = p[1] - drag.p[1];
      if (Math.abs(dx) + Math.abs(dy) > 4) { moved = true; svg.classList.add('dragging') }
      if (moved) { view.x = drag.x + dx; view.y = drag.y + dy; apply() } });
    window.addEventListener('pointerup', () => { drag = null; svg.classList.remove('dragging'); setTimeout(() => { moved = false }, 0) });
    svg.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = pt(e); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, x, y) }, { passive: false });
    svg.addEventListener('keydown', (e) => {
      if (e.target !== svg) return;
      if (e.key === '+' || e.key === '=') zoom(1.2); else if (e.key === '-') zoom(1 / 1.2); else if (e.key === '0') render(level);
      else if (e.key === 'ArrowLeft') { view.x += 40; apply() } else if (e.key === 'ArrowRight') { view.x -= 40; apply() }
      else if (e.key === 'ArrowUp') { view.y += 40; apply() } else if (e.key === 'ArrowDown') { view.y -= 40; apply() } else return;
      e.preventDefault();
    });
    $$('[data-z]', host).forEach((b) => b.addEventListener('click', () => b.dataset.z === 'in' ? zoom(1.2) : b.dataset.z === 'out' ? zoom(1 / 1.2) : render(level)));
    crumbs.addEventListener('click', (e) => { const b = e.target.closest('[data-level]'); if (b) render(b.dataset.level) });
    render('context');
    if (PRINT) {
      const figs = levels.map((lv, i) => {
        render(lv);
        const L = D.arch[lv], c = svg.cloneNode(true);
        c.removeAttribute('tabindex'); c.setAttribute('role', 'img'); c.setAttribute('aria-label', names[lv] + ' diagram');
        c.style.aspectRatio = `${L.w} / ${L.h}`;
        const f = el('figure', { class: 'pfig' }, `<figcaption>Level ${i + 1} of 3 · ${names[lv]}</figcaption>`);
        f.appendChild(c); return f;
      });
      const legend = $('.legend', host);
      $('span:last-child', legend).textContent = 'Box details: Appendix A (people, external systems, containers) and Section 3 (backend modules).';
      host.innerHTML = ''; figs.forEach((f) => host.appendChild(f)); host.appendChild(legend);
      return { show() {} };
    }
    return { show: (lv) => { render(lv); host.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' }) } };
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-arch-level]'); if (b && archApi) archApi.show(b.dataset.archLevel) });

  /* ---------------------------------------------------------------- module cards grid */
  function modulesWidget(host) {
    if (PRINT) { host.className = 'pcards'; host.innerHTML = D.modules.map((m) => `<article class="pcard">${moduleHtml(m)}</article>`).join(''); return }
    host.className = 'grid';
    host.innerHTML = D.modules.map((m) => `<button class="card" type="button" data-card="m-${m.id}" id="mod-${m.id}">
      <h4><code>${esc(m.name)}</code></h4><p>${esc(m.purpose.replace(/<[^>]+>/g, ''))}</p><p class="mono" style="font-size:12px;color:var(--tx3)">${esc(m.file)}</p></button>`).join('');
  }

  /* ---------------------------------------------------------------- page map */
  function pagesWidget(host) {
    host.className = 'tablewrap';
    host.innerHTML = `<table><thead><tr><th>Route</th><th>Component</th><th>Who sees it</th><th>Endpoints</th><th>Notes</th></tr></thead><tbody>${
      D.pages.map(([r, f, who, eps, note]) => `<tr><td><code>${esc(r)}</code></td><td>${f.startsWith('(') ? esc(f) : cites(`[[frontend/src/${f.split(' ')[0]}]]`) + (f.includes(' ') ? ' ' + esc(f.slice(f.indexOf(' ') + 1)) : '')}</td><td>${esc(who)}</td>
      <td>${eps.map((p) => p.startsWith('/api') ? `<button class="btn sm" type="button" data-apifind="${esc(p.replace('/*', ''))}" title="Show in API reference"><code>${esc(p)}</code></button>` : esc(p)).join(' ')}</td><td>${cites(note)}</td></tr>`).join('')}</tbody></table>`;
  }

  /* ---------------------------------------------------------------- API table */
  let apiState = null;
  function apiWidget(host) {
    const pages = [...new Set(D.api.flatMap((r) => r[6]))].sort();
    host.innerHTML = `<div class="toolbar" role="group" aria-label="Filter routes">
      <label>Auth <select data-f="auth"><option value="">All levels</option>${Object.entries(D.authLabels).map(([k, v]) => `<option value="${k}">${v[0]}</option>`).join('')}</select></label>
      <label>Page <select data-f="page"><option value="">All pages</option><option value="__none">No frontend caller</option>${pages.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>
      <label>Method <select data-f="m"><option value="">Any</option><option>GET</option><option>POST</option><option>PUT</option><option>PATCH</option><option>DELETE</option></select></label>
      <label>Find <input type="search" data-f="q" placeholder="path, input, note…" aria-label="Filter routes by text"></label>
      <span class="count" aria-live="polite"></span></div>
      <div class="tablewrap"><table><thead><tr><th>Method</th><th>Path</th><th>Auth</th><th>Inputs</th><th>Output</th><th>Used by</th><th>Handler</th></tr></thead><tbody></tbody></table></div>`;
    const tb = $('tbody', host), count = $('.count', host), f = {};
    $$('[data-f]', host).forEach((x) => x.addEventListener('input', () => { f[x.dataset.f] = x.value; draw() }));
    function draw() {
      const q = (f.q || '').toLowerCase();
      const rows = D.api.filter((r) => (!f.auth || r[2] === f.auth) && (!f.m || r[0] === f.m)
        && (!f.page || (f.page === '__none' ? !r[6].length : r[6].includes(f.page)))
        && (!q || r.join(' ').toLowerCase().includes(q)));
      count.textContent = `${rows.length} of ${D.api.length} routes`;
      tb.innerHTML = rows.map((r) => {
        const [m, p, auth, line, inp, out, pg, note] = r, a = D.authLabels[auth];
        return `<tr id="api-${slug(m + ' ' + p)}"><td><span class="badge" style="background:var(--sf2)">${m}</span></td><td><code>${esc(p)}</code>${note ? `<div style="font-size:12.5px;color:var(--tx2);margin-top:4px">${cites(note)}</div>` : ''}</td>
          <td><span class="badge ${a[1]}" title="${esc(a[2])}">${a[0]}</span></td><td>${cites(inp)}</td><td>${esc(out)}</td><td>${pg.length ? esc(pg.join(', ')) : '<span style="color:var(--tx3)">—</span>'}</td>
          <td>${cites(`[[booker/web.py:${line}]]`)}</td></tr>`;
      }).join('') || '<tr><td colspan="7">No routes match.</td></tr>';
    }
    draw();
    apiState = { find: (q) => { const i = $('[data-f="q"]', host); $$('select', host).forEach((s) => { s.value = ''; f[s.dataset.f] = '' }); i.value = q; f.q = q; draw(); host.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' }) } };
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-apifind]'); if (b && apiState) apiState.find(b.dataset.apifind) });
  function authLegend(host) {
    host.className = 'tablewrap';
    host.innerHTML = `<table><tbody>${Object.values(D.authLabels).map(([n, c, d]) => `<tr><td><span class="badge ${c}">${n}</span></td><td>${esc(d)}</td></tr>`).join('')}</tbody></table>`;
  }

  /* ---------------------------------------------------------------- sequence diagrams */
  function seqWidget(host, id) {
    const S = D.sequences[id]; if (!S) return;
    const COLW = 138, LEFT = 70, TOP = 56, ROW = 40;
    const W = LEFT * 2 + COLW * (S.actors.length - 1) + 40, H = TOP + S.steps.length * ROW + 30;
    const ax = Object.fromEntries(S.actors.map(([a], i) => [a, LEFT + i * COLW]));
    host.className = 'seq'; host.id = 'seq-' + id;
    host.innerHTML = `<div class="seq-head"><h4 id="seqt-${id}">${esc(S.title)}</h4>
      <button class="btn sm" type="button" data-s="first" aria-label="First step">⏮</button>
      <button class="btn sm" type="button" data-s="prev" aria-label="Previous step">◀ Prev</button>
      <button class="btn sm pri" type="button" data-s="next" aria-label="Next step">Next ▶</button>
      <button class="btn sm" type="button" data-s="play" aria-pressed="false">Play</button>
      <button class="btn sm" type="button" data-s="all" aria-pressed="false" title="Show every step at once">Show all</button>
      <span class="count mono" aria-hidden="true"></span></div>
      <div class="seq-scroll" tabindex="0" role="group" aria-labelledby="seqt-${id}" aria-describedby="seqd-${id}"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"></svg></div>
      <div class="seq-step" id="seqd-${id}" aria-live="polite"></div>`;
    const svg = $('svg', host), scroll = $('.seq-scroll', host), det = $('.seq-step', host), cnt = $('.count', host);
    markers(svg, 'sq-' + id);
    S.actors.forEach(([a, label]) => {
      const g = sv('g', { class: 'life' }, svg); sv('line', { x1: ax[a], y1: TOP - 10, x2: ax[a], y2: H - 10 }, g);
      const ag = sv('g', { class: 'actor' }, svg); sv('rect', { x: ax[a] - 62, y: 8, width: 124, height: 32, rx: 8 }, ag);
      const t = sv('text', { x: ax[a], y: 29, 'text-anchor': 'middle' }, ag); t.textContent = label.length > 19 ? label.slice(0, 18) + '…' : label;
    });
    const msgs = S.steps.map((st, i) => {
      const y = TOP + i * ROW + 18, x1 = ax[st.f], x2 = ax[st.t];
      const g = sv('g', { class: 'msg' + (st.back ? ' alt' : '') }, svg);
      let tx;
      if (st.f === st.t) {
        sv('path', { d: `M${x1},${y - 8} h34 v16 h-32`, 'marker-end': `url(#sq-${id})` }, g); tx = x1 + 40;
        const t = sv('text', { x: tx, y: y + 4 }, g); t.textContent = st.m;
      } else {
        sv('path', { d: `M${x1},${y} L${x2 + (x2 > x1 ? -2 : 2)},${y}`, 'marker-end': `url(#sq-${id})` }, g);
        const t = sv('text', { x: (x1 + x2) / 2, y: y - 6, 'text-anchor': 'middle' }, g); t.textContent = st.m;
      }
      const n = sv('text', { class: 'num', x: 8, y: y + 4 }, g); n.textContent = String(i + 1).padStart(2, '0');
      g.addEventListener('click', () => go(i));
      return g;
    });
    let cur = 0, timer = null, all = false;
    function go(i) {
      cur = Math.max(0, Math.min(S.steps.length - 1, i));
      msgs.forEach((g, k) => { g.classList.toggle('future', !all && k > cur); g.classList.toggle('cur', k === cur); g.querySelectorAll('path').forEach((p) => p.setAttribute('marker-end', `url(#sq-${id}${k === cur ? '-hot' : ''})`)) });
      const st = S.steps[cur], from = S.actors.find((a) => a[0] === st.f)[1], to = S.actors.find((a) => a[0] === st.t)[1];
      det.innerHTML = `<div class="n">STEP ${cur + 1} / ${S.steps.length} · ${esc(from)} → ${esc(to)}</div><p><b>${esc(st.m)}</b></p><p>${cites(st.d)}</p>`;
      cnt.textContent = `${cur + 1}/${S.steps.length}`;
      $('[data-s="prev"]', host).disabled = cur === 0; $('[data-s="first"]', host).disabled = cur === 0; $('[data-s="next"]', host).disabled = cur === S.steps.length - 1;
      const y = TOP + cur * ROW; if (y < scroll.scrollTop + 40 || y > scroll.scrollTop + scroll.clientHeight - 60) scroll.scrollTop = Math.max(0, y - 120);
    }
    function play(on) {
      clearInterval(timer); timer = null; $('[data-s="play"]', host).setAttribute('aria-pressed', String(on)); $('[data-s="play"]', host).textContent = on ? 'Pause' : 'Play';
      if (on) { if (cur >= S.steps.length - 1) go(0); timer = setInterval(() => { if (cur >= S.steps.length - 1) play(false); else go(cur + 1) }, 2200) }
    }
    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-s]'); if (!b) return;
      const a = b.dataset.s;
      if (a === 'next') go(cur + 1); else if (a === 'prev') go(cur - 1); else if (a === 'first') go(0);
      else if (a === 'play') play(!timer);
      else if (a === 'all') { all = !all; b.setAttribute('aria-pressed', String(all)); go(cur) }
      if (a !== 'play') play(false);
    });
    if (PRINT) {
      const name = (a) => S.actors.find((x) => x[0] === a)[1];
      det.innerHTML = `<ol class="psteps">${S.steps.map((st) => `<li><div class="n">${esc(name(st.f))} → ${esc(name(st.t))}</div><b>${esc(st.m)}</b><div>${cites(st.d)}</div></li>`).join('')}</ol>`;
      cnt.textContent = ''; svg.style.width = '100%'; svg.style.height = 'auto'; svg.removeAttribute('height');
      return;
    }
    scroll.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') go(cur + 1); else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') go(cur - 1);
      else if (e.key === 'Home') go(0); else if (e.key === 'End') go(S.steps.length - 1); else if (e.key === ' ') play(!timer); else return;
      e.preventDefault();
    });
    go(0);
  }

  /* ---------------------------------------------------------------- ERD */
  function tableHtml(t, inDrawer) {
    const rel = D.rels.filter((r) => r[0] === t.name || r[1] === t.name);
    const scope = { user: 'Per user (user_id)', public: 'Public record', system: 'System / site-wide' }[t.scope];
    return `<p class="mono" style="color:var(--br);font-size:12px">TABLE · ${esc(scope.toUpperCase())}${t.wo ? ' · WRITE-ONCE' : ''}</p>
      <${inDrawer ? 'h3 id="drawerTitle"' : 'h4'}><code>${esc(t.name)}</code></${inDrawer ? 'h3' : 'h4'}><p>${cites(t.note)}</p><p>Defined at ${cites('[[' + t.file + ']]')}</p>
      <div class="tablewrap" style="max-height:none"><table><thead><tr><th>Column</th><th>Type</th><th>Key</th></tr></thead><tbody>${t.cols.map(([c, ty, k]) => `<tr><td><code>${esc(c)}</code></td><td class="mono">${esc(ty)}</td><td>${k ? `<span class="badge b-public">${k}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>
      ${rel.length ? `<h4>Links</h4><ul>${rel.map((r) => `<li><code>${esc(r[0])}</code> → <code>${esc(r[1])}</code>: ${esc(r[2])}${r[3] ? ' <span class="badge b-user">declared FK</span>' : ' <span style="color:var(--tx3)">(logical)</span>'}</li>`).join('')}</ul>` : ''}`;
  }
  function erdWidget(host) {
    const TW = 200, HDR = 26, RH = 15, MAXC = 8;
    host.className = 'erd-wrap';
    host.innerHTML = `<div><div class="toolbar"><span class="badge b-user">per user</span><span class="badge b-public">public record</span><span class="badge b-cron">system</span><span class="count">Solid line: declared foreign key · dashed: logical link · ★ write-once</span></div>
      <div class="diagram"><svg role="group" aria-label="Entity relationship diagram" viewBox="0 0 1190 820" style="height:auto;aspect-ratio:1190/820;cursor:default"></svg></div></div>
      <div class="erd-detail" aria-live="polite"><p>Select a table to see its columns, scope and links.</p></div>`;
    const svg = $('svg', host), det = $('.erd-detail', host);
    const box = (t) => ({ x: t.x, y: t.y, w: TW, h: HDR + Math.min(t.cols.length, MAXC + 1) * RH + 8 });
    const by = Object.fromEntries(D.tables.map((t) => [t.name, t]));
    markers(svg, 'er');
    const relG = sv('g', {}, svg);
    const rels = D.rels.map(([a, b, label, hard]) => {
      const A = box(by[a]), B = box(by[b]);
      const [x1, y1] = clip(A, B.x + B.w / 2, B.y + B.h / 2), [x2, y2] = clip(B, A.x + A.w / 2, A.y + A.h / 2);
      const g = sv('g', { class: 'rel' + (hard ? ' hard' : ''), 'data-a': a, 'data-b': b }, relG);
      sv('path', { d: `M${x1},${y1} L${x2},${y2}`, 'marker-end': 'url(#er)' }, g);
      const t = sv('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 3, 'text-anchor': 'middle' }, g); t.textContent = label.length > 30 ? label.slice(0, 29) + '…' : label;
      return g;
    });
    const groups = D.tables.map((t) => {
      const b = box(t);
      const g = sv('g', { class: `tbl s-${t.scope}`, tabindex: 0, role: 'button', 'aria-label': `Table ${t.name}, ${t.cols.length} columns` }, svg);
      sv('rect', { class: 'body', x: b.x, y: b.y, width: b.w, height: b.h, rx: 10 }, g);
      sv('rect', { class: 'hd', x: b.x + 1, y: b.y + 1, width: b.w - 2, height: HDR - 2, rx: 9 }, g);
      const tt = sv('text', { x: b.x + 10, y: b.y + 18 }, g); tt.textContent = t.name + (t.wo ? ' ★' : '');
      t.cols.slice(0, MAXC).forEach(([c, ty, k], i) => { const r = sv('text', { class: 'col' + (k ? ' pk' : ''), x: b.x + 10, y: b.y + HDR + 12 + i * RH }, g); r.textContent = `${k ? k + ' ' : ''}${c}  ${ty}` });
      if (t.cols.length > MAXC) { const r = sv('text', { class: 'col', x: b.x + 10, y: b.y + HDR + 12 + MAXC * RH }, g); r.textContent = `+ ${t.cols.length - MAXC} more…` }
      const pick = () => {
        groups.forEach((x) => x.classList.remove('sel')); g.classList.add('sel');
        rels.forEach((r) => r.classList.toggle('hot', r.dataset.a === t.name || r.dataset.b === t.name));
        det.innerHTML = tableHtml(t);
      };
      g.addEventListener('click', pick);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick() } });
      g.id = 'erd-' + t.name; g._pick = pick;
      return g;
    });
    if (PRINT) det.innerHTML = D.tables.map((t) => `<article class="pcard" id="t-${t.name}">${tableHtml(t)}</article>`).join('');
    erdPick = (name) => { const g = groups.find((x) => x.id === 'erd-' + name); if (g) { g._pick(); g.focus() } };
  }
  let erdPick = null;

  /* ---------------------------------------------------------------- state machines */
  function smWidget(host, id) {
    const M = D.machines[id]; if (!M) return;
    host.innerHTML = `<h3 id="sm-${id}">${esc(M.title)}</h3><div class="sm"><svg viewBox="0 0 ${M.w} ${M.h}" width="100%" style="${PRINT ? '' : `min-width:${Math.min(M.w, 720)}px;`}max-height:${M.h}px" role="img" aria-label="${esc(M.title)} state diagram"></svg></div><div>${cites(M.notes)}</div>`;
    const svg = $('svg', host); markers(svg, 'sm-' + id);
    const boxes = {};
    M.states.forEach(([sid, label, x, y]) => { boxes[sid] = { x, y, w: Math.max(90, label.length * 7.6 + 24), h: 34 } });
    const tg = sv('g', {}, svg);
    M.tr.forEach(([a, b, label, bend]) => {
      const A = boxes[a], B = boxes[b], g = sv('g', { class: 'tr' }, tg);
      if (a === b) {
        const x = A.x + A.w / 2, y = A.y;
        sv('path', { d: `M${x - 14},${y} C${x - 30},${y - 44} ${x + 30},${y - 44} ${x + 14},${y}`, 'marker-end': `url(#sm-${id})` }, g);
        const t = sv('text', { x, y: y - 38, 'text-anchor': 'middle' }, g); t.textContent = label; return;
      }
      const [x1, y1] = clip(A, B.x + B.w / 2, B.y + B.h / 2), [x2, y2] = clip(B, A.x + A.w / 2, A.y + A.h / 2);
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, len = Math.hypot(x2 - x1, y2 - y1) || 1, off = bend || 0;
      const cx = mx - (y2 - y1) / len * off, cy = my + (x2 - x1) / len * off;
      sv('path', { d: `M${x1},${y1} Q${cx},${cy} ${x2},${y2}`, 'marker-end': `url(#sm-${id})` }, g);
      if (label) { const t = sv('text', { x: (mx + cx) / 2, y: (my + cy) / 2 - 4, 'text-anchor': 'middle' }, g); t.textContent = label }
    });
    M.states.forEach(([sid, label, x, y, cls]) => {
      const b = boxes[sid], g = sv('g', { class: 'st' + (cls ? ' ' + cls : '') }, svg);
      sv('rect', { x, y, width: b.w, height: b.h, rx: 17 }, g);
      const t = sv('text', { x: x + b.w / 2, y: y + 22, 'text-anchor': 'middle' }, g); t.textContent = label;
    });
  }

  /* ---------------------------------------------------------------- glossary + cross-check */
  function glossaryWidget(host) {
    host.innerHTML = `<dl class="kv" style="grid-template-columns:minmax(140px,max-content) 1fr;gap:10px 18px">${
      D.glossary.map(([t, d]) => `<dt id="g-${slug(t)}"><b>${esc(t)}</b></dt><dd>${cites(d)}</dd>`).join('')}</dl>`;
  }
  function xcheckWidget(host) {
    const X = D.xcheck;
    if (!X) { host.innerHTML = '<p>Cross-check data missing.</p>'; return }
    const ok = (b) => b ? '<span class="badge b-public">match</span>' : '<span class="badge b-admin">mismatch</span>';
    host.innerHTML = `<p class="lead">Computed by a script against the code at commit <code>${esc(X.commit)}</code> (${esc(X.when)}).</p>
      <div class="tablewrap"><table><thead><tr><th>Check</th><th>In the code</th><th>In these docs</th><th>Result</th></tr></thead><tbody>
      <tr><td>API routes in <code>web.py</code> (method + path)</td><td>${X.routes.code}</td><td>${X.routes.docs}</td><td>${ok(!X.routes.missing.length && !X.routes.extra.length)}</td></tr>
      <tr><td>Route branches in <code>App.tsx</code></td><td>${X.pages.code}</td><td>${X.pages.docs}</td><td>${ok(!X.pages.missing.length)}</td></tr>
      <tr><td>Tables in the schemas (history, account, prices, users, store)</td><td>${X.tables.code}</td><td>${X.tables.docs}</td><td>${ok(!X.tables.missing.length && !X.tables.extra.length)}</td></tr>
      <tr><td>Citations: file exists and line range is inside the file</td><td colspan="2">${X.cites.total} citations checked</td><td>${ok(!X.cites.bad.length)}</td></tr>
      </tbody></table></div>
      <h3>Could not place</h3>${X.unplaced.length ? `<ul>${X.unplaced.map((u) => `<li>${cites(u)}</li>`).join('')}</ul>` : '<p>Nothing.</p>'}
      ${X.routes.missing.length ? `<p>Routes missing from the table: ${X.routes.missing.map(esc).join(', ')}</p>` : ''}
      ${X.cites.bad.length ? `<p>Bad citations: ${X.cites.bad.map(esc).join(', ')}</p>` : ''}`;
  }

  /* ---------------------------------------------------------------- mount widgets */
  for (const w of $$('[data-widget]')) {
    const t = w.dataset.widget;
    if (t === 'arch') archApi = archWidget(w);
    else if (t === 'modules') modulesWidget(w);
    else if (t === 'pages') pagesWidget(w);
    else if (t === 'api') apiWidget(w);
    else if (t === 'authlegend') authLegend(w);
    else if (t === 'seq') seqWidget(w, w.dataset.id);
    else if (t === 'erd') erdWidget(w);
    else if (t === 'sm') smWidget(w, w.dataset.id);
    else if (t === 'glossary') glossaryWidget(w);
    else if (t === 'xcheck') xcheckWidget(w);
  }
  for (const h of $$('section.doc h3')) { const sec = h.closest('section'); if (!h.id) h.id = sec.id + '--' + slug(h.textContent) }

  /* ---------------------------------------------------------------- search */
  const strip = (h) => { const d = document.createElement('div'); d.innerHTML = cites(h); return d.textContent.replace(/\s+/g, ' ').trim() };
  const index = [];
  for (const s of $$('section.doc')) {
    const title = $('h2', s).textContent;
    // split a section into chunks at its h3 headings so results land near the match
    let cur = { title, where: title, href: '#' + s.id, text: '' };
    const push = () => { if (cur.text.trim() || cur.title) index.push(cur) };
    for (const node of Array.from(s.children)) {
      if (node.tagName === 'H3') { push(); cur = { title: node.textContent, where: title, href: '#' + node.id, text: '' } }
      else if (!node.matches('[data-widget], .kicker, h2')) cur.text += ' ' + node.textContent;
    }
    push();
  }
  D.modules.forEach((m) => index.push({ title: m.name + ' (module)', where: 'Backend components', href: '#card:m-' + m.id, text: strip(m.purpose + ' ' + m.fns.map((f) => f[0]).join(' ') + ' ' + m.file) }));
  Object.entries(D.cards).forEach(([id, c]) => index.push({ title: c.title, where: c.kind, href: '#card:' + id, text: strip(c.body) }));
  D.api.forEach((r) => index.push({ title: `${r[0]} ${r[1]}`, where: 'API reference', href: '#api', api: r[1], text: strip(r.slice(4, 8).flat().join(' ')) + ' ' + D.authLabels[r[2]][0] }));
  D.tables.forEach((t) => index.push({ title: t.name + ' (table)', where: 'Data model', href: '#data', table: t.name, text: t.cols.map((c) => c[0]).join(' ') + ' ' + strip(t.note) }));
  D.glossary.forEach(([t, d]) => index.push({ title: t, where: 'Glossary', href: '#g-' + slug(t), text: strip(d) }));
  Object.entries(D.sequences).forEach(([id, S]) => index.push({ title: S.title, where: 'Data flows', href: '#seq-' + id, text: S.steps.map((st) => st.m + ' ' + strip(st.d)).join(' ') }));
  Object.entries(D.machines).forEach(([id, M]) => index.push({ title: M.title, where: 'State machines', href: '#sm-' + id, text: strip(M.notes) + ' ' + M.states.map((s) => s[1]).join(' ') }));
  D.pages.forEach((p) => index.push({ title: p[0], where: 'Frontend page map', href: '#frontend', text: p.slice(1, 4).flat().join(' ') + ' ' + strip(p[4]) }));
  index.forEach((e) => { e.lt = e.title.toLowerCase(); e.lx = (e.text || '').toLowerCase() });

  const q = $('#q'), res = $('#results');
  let hits = [], sel = -1;
  function search(text) {
    const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    const scored = [];
    for (const e of index) {
      let score = 0, ok = true;
      for (const t of terms) {
        const inT = e.lt.includes(t), inX = e.lx.includes(t);
        if (!inT && !inX) { ok = false; break }
        score += (inT ? 10 : 0) + (inX ? 1 : 0) + (e.lt.startsWith(t) ? 5 : 0);
      }
      if (ok) scored.push([score, e]);
    }
    return scored.sort((a, b) => b[0] - a[0]).slice(0, 14).map((x) => x[1]);
  }
  function snippet(e, terms) {
    const t = e.text || ''; const i = e.lx.indexOf(terms[0]);
    if (i < 0) return esc(t.slice(0, 110));
    const s = Math.max(0, i - 50), part = t.slice(s, i + 80);
    let h = esc(part);
    terms.forEach((tm) => { if (tm.length > 1) h = h.replace(new RegExp('(' + tm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>') });
    return (s ? '…' : '') + h + '…';
  }
  function showResults() {
    const terms = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    hits = search(q.value); sel = -1;
    res.innerHTML = hits.length ? hits.map((e, i) => `<a href="${e.href}" role="option" id="r-${i}" data-i="${i}">${esc(e.title)}<small>${esc(e.where)} · ${snippet(e, terms)}</small></a>`).join('')
      : (terms.length ? '<div class="none">No matches.</div>' : '');
    const open = !!terms.length;
    res.classList.toggle('open', open); q.setAttribute('aria-expanded', String(open));
  }
  function choose(e) {
    res.classList.remove('open'); q.setAttribute('aria-expanded', 'false'); q.blur();
    if (e.api && apiState) { location.hash = '#api'; apiState.find(e.api); return }
    if (e.table && erdPick) { location.hash = '#data'; setTimeout(() => erdPick(e.table), 50); return }
    if (location.hash === e.href) route(); else location.hash = e.href;
  }
  q.addEventListener('input', showResults);
  q.addEventListener('focus', () => { if (q.value) showResults() });
  q.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault(); if (!hits.length) return;
      sel = (sel + (ev.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
      $$('a', res).forEach((a, i) => a.setAttribute('aria-selected', String(i === sel)));
      q.setAttribute('aria-activedescendant', 'r-' + sel); $('#r-' + sel).scrollIntoView({ block: 'nearest' });
    } else if (ev.key === 'Enter') { ev.preventDefault(); if (hits.length) choose(hits[Math.max(0, sel)]) }
    else if (ev.key === 'Escape') { q.value = ''; showResults(); q.blur() }
  });
  res.addEventListener('click', (ev) => { const a = ev.target.closest('a[data-i]'); if (a) { ev.preventDefault(); choose(hits[+a.dataset.i]) } });
  document.addEventListener('click', (ev) => { if (!ev.target.closest('.search')) { res.classList.remove('open'); q.setAttribute('aria-expanded', 'false') } });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { ev.preventDefault(); q.focus(); q.select() }
    else if (ev.key === 'Escape') { closeCard(); side.classList.remove('open') }
  });

  /* ---------------------------------------------------------------- print: cover, contents, appendix */
  if (PRINT) {
    const kinds = [['People', 'p-'], ['External systems', 'x-'], ['Containers', 'c-']];
    const app = el('section', { class: 'doc', id: 'appendix-a', 'aria-labelledby': 'h-appendix-a' });
    app.innerHTML = `<div class="kicker">APPENDIX A</div><h2 id="h-appendix-a">People, external systems and containers</h2>
      <p class="lead">The cards behind the boxes of the system-context and container diagrams (Sections 1 and 2). Backend module cards are in Section 3.</p>` +
      kinds.map(([g, pre]) => `<h3>${g}</h3>` + Object.entries(D.cards).filter(([id]) => id.startsWith(pre))
        .map(([id, c]) => `<article class="pcard" id="card-${id}"><p class="mono" style="color:var(--br);font-size:11px;margin:0">${esc(c.kind.toUpperCase())}</p><h4>${esc(c.title)}</h4>${cites(c.body)}</article>`).join('')).join('');
    main.appendChild(app);
    const X = D.xcheck || {};
    const cover = el('section', { class: 'doc pcover', id: 'cover' });
    cover.innerHTML = `<div class="pbrand"><span class="pmark">B</span> booker</div>
      <h1>Technical documentation and system architecture</h1>
      <p class="lead">An autonomous football prediction web app: how it is built, how it decides, what it stores, how it is secured and run, and where the risks are.</p>
      <dl class="kv"><dt>Source</dt><dd><a href="https://github.com/${D.repo}">github.com/${esc(D.repo)}</a>, branch <code>${esc(D.branch)}</code>, commit <code>${esc(D.commit)}</code></dd>
      <dt>Generated</dt><dd>${esc(X.when || '')}, from the interactive site in <code>docs/architecture/</code></dd>
      <dt>Citations</dt><dd>Every green <code>file:line</code> reference links to that line on GitHub. Line numbers are exact for the commit above.</dd>
      <dt>Marks</dt><dd>${U} marks anything the code cannot confirm.</dd></dl>
      <h3>Contents</h3><ol class="ptoc">${$$('section.doc', main).map((sec) => {
        const k = $('.kicker', sec), num = k ? k.textContent.replace('SECTION', '').replace('APPENDIX', '').trim() : '';
        return `<li><a href="#${sec.id}"><span class="mono">${esc(num)}</span> ${esc($('h2', sec).textContent)}</a></li>`;
      }).join('')}</ol>`;
    main.insertBefore(cover, main.firstChild);
    $$('a[href^="#card:"]', main).forEach((a) => { const id = a.getAttribute('href').slice(6); a.setAttribute('href', id.startsWith('m-') ? '#mod-' + id.slice(2) : id.startsWith('t-') ? '#t-' + id.slice(2) : '#card-' + id) });
    document.documentElement.dataset.ready = '1';
    return;
  }

  /* ---------------------------------------------------------------- hash routing */
  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!h) return;
    if (h.startsWith('card:')) { const id = h.slice(5); if (openCard(id)) { const m = D.modules.find((x) => 'm-' + x.id === id); if (m) $('#mod-' + m.id)?.scrollIntoView({ block: 'center' }) } return }
    const t = document.getElementById(h);
    if (t) closeCard(); // a section link (from the drawer, search or the address bar) leaves the open card
    if (t) { t.scrollIntoView({ behavior: 'auto', block: 'start' }); if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true }) }
  }
  window.addEventListener('hashchange', route);
  route();
})();
