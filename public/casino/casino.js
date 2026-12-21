// Kalshi Pulse · casino view. Same /api/stream data as the classic page, louder presentation.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const GIFT = 'https://kalshi.com/p/gift50';
// "in 14h 22m" style countdown to the settlement the odds are for
function countdown(t) {
  const s = Math.max(0, Math.round((t - Date.now()) / 1000));
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  if (s < 172800) return `${Math.floor(s / 3600)}h ${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h`;
}
const at = t => new Date(t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const CLS = { Metals: 'Metal', Energy: 'Energy', Crypto: 'Crypto', Indices: 'Index', FX: 'Currency', Equities: 'Stock' };

let state = null;
const cards = new Map();          // sym -> card element (kept, so numbers can animate)
const last = new Map();           // sym -> { px, p }
const seenWire = new Set();
let floorOrder = [], floorSortedAt = 0, hotSet = [];

// ─── formatting ───────────────────────────────────────────────
function price(v) {
  if (v == null) return '–';
  const a = Math.abs(v), d = a >= 1000 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : 4;
  return v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
}
const pct1 = p => `${(p * 100).toFixed(1)}%`;
const prob0 = p => p == null ? '–' : `${(p * 100).toFixed(p < .1 || p > .9 ? 1 : 0)}%`;
function chg(v, lbl) {
  if (v == null) return '';
  if (Math.abs(v) < 5e-5) v = 0;
  const c = v > 0 ? 'up' : v < 0 ? 'down' : 'muted';
  return `<span class="${c}">${v > 0 ? '▲' : v < 0 ? '▼' : '■'} ${Math.abs(v * 100).toFixed(2)}%</span> <span class="muted">${lbl}</span>`;
}
function ago(t) { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`; }
const kalshiUrl = series => `https://kalshi.com/markets/${String(series || '').toLowerCase()}`;
const label = r => { const t = r.title || ''; return r.yes && !t.includes(r.yes) ? `${t} (${r.yes})` : t; };

function smooth(pts) { // Catmull-Rom → cubic Bézier for a softer live line
  if (pts.length < 3) return 'M' + pts.map(p => p.join(',')).join(' L');
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
  }
  return d;
}
function chart(box, vals, id, odds) {
  vals = (vals || []).filter(v => v != null);
  const c = box.querySelector('.chart'), end = box.querySelector('.end');
  if (vals.length < 2) { c.innerHTML = ''; end.style.display = 'none'; return; }
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const minSpan = odds ? .02 : Math.abs(hi) * .001;
  if (hi - lo < minSpan) { const m = (hi + lo) / 2; lo = m - minSpan / 2; hi = m + minSpan / 2; }
  const y = v => 4 + (1 - (v - lo) / (hi - lo)) * 34;
  const pts = vals.map((v, i) => [(i / (vals.length - 1)) * 100, y(v)]);
  const up = odds ? vals[vals.length - 1] >= .5 : vals[vals.length - 1] >= vals[0];
  const col = up ? '#00dd94' : '#ff4d5e';
  const line = smooth(pts);
  const mid = odds && lo < .5 && hi > .5 ? `<line x1="0" x2="100" y1="${y(.5)}" y2="${y(.5)}" stroke="rgba(244,239,225,.25)" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>` : '';
  c.innerHTML = `<svg class="spark" viewBox="0 0 100 42" preserveAspectRatio="none">
    <defs><linearGradient id="g${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".4"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
    ${mid}<path d="${line} L100,42 L0,42 Z" fill="url(#g${id})"/>
    <path d="${line}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke" style="filter:drop-shadow(0 0 5px ${col})"/></svg>
    <span class="ctag">${odds ? 'odds, live' : 'price, 3h'}</span>`;
  end.style.display = ''; end.style.top = `${(pts[pts.length - 1][1] / 42) * 100}%`; end.style.setProperty('--c', col);
}
function spark(vals, id) {
  vals = (vals || []).filter(v => v != null);
  if (vals.length < 2) return '<svg class="spark"></svg>';
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${38 - ((v - lo) / span) * 34}`);
  const up = vals[vals.length - 1] >= vals[0], col = up ? '#00dd94' : '#ff4d5e';
  return `<svg class="spark" viewBox="0 0 100 40" preserveAspectRatio="none">
    <defs><linearGradient id="g${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".35"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,40 ${pts.join(' ')} 100,40" fill="url(#g${id})"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="${col}" stroke-width="1.6" vector-effect="non-scaling-stroke" style="filter:drop-shadow(0 0 4px ${col})"/></svg>`;
}

// ─── motion helpers ───────────────────────────────────────────
function tween(el, from, to, fmt, ms = 650, html = false) {
  const put = v => html ? el.innerHTML = fmt(v) : el.textContent = fmt(v);
  cancelAnimationFrame(el._raf);
  if (from == null || from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { put(to); return; }
  const t0 = performance.now();
  const step = now => {
    const k = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - k, 3);
    put(from + (to - from) * e);
    if (k < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}
function flash(el, dir) {
  el.classList.remove('flash-up', 'flash-down'); void el.offsetWidth;
  el.classList.add(dir > 0 ? 'flash-up' : 'flash-down');
}
function bump(el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }

// ─── data shaping ─────────────────────────────────────────────
// Swing = how far the odds moved in the last hour (or since tracking began, if less than an hour of history).
function swingOf(pk) {
  if (pk.d60 != null) return { d: pk.d60, span: '1h' };
  if (pk.first != null) return { d: pk.pUp - pk.first, span: spanLabel((Date.now() - pk.since) / 1000) };
  return { d: 0, span: '' };
}
// Pick the horizon with the biggest swing; stick with the current one unless another beats it by 2+ pts.
const pickedH = new Map();
const pickOf = a => {
  if (a.lite) return null;
  const c = ['15m', '1h', 'day', 'week', 'month'].map(h => (a.horizons || []).find(x => x.h === h)).filter(x => x && x.pUp != null);
  if (!c.length) return null;
  const sz = x => Math.abs(swingOf(x).d);
  let best = c.reduce((m, x) => sz(x) > sz(m) ? x : m);
  const cur = c.find(x => x.h === pickedH.get(a.sym));
  if (cur && sz(best) - sz(cur) < .02) best = cur;
  pickedH.set(a.sym, best.h);
  return best;
};
const lastPx = a => a.ladderSpot && a.ladderRef ? a.ladderSpot : a.spot;
// Ranking: biggest odds swing first, either direction.
const heat = (a, pk) => Math.abs(swingOf(pk).d);
const heatBars = h => `<span class="heat" title="Action level">${[0, 1, 2, 3, 4].map(i => `<i class="${h > i / 5 + .02 ? 'on' : ''}"></i>`).join('')}</span>`;

// ─── cards ────────────────────────────────────────────────────
function makeCard(sym) {
  const el = document.createElement('div');
  el.className = 'card';
  el.innerHTML = `<div class="head"><span class="sym"></span><span class="bar"></span><span class="tgt">Target: <b class="pxv"></b></span><span class="tm"></span></div>
    <div class="big"><span class="sw"></span></div>
    <div class="oc"></div>`;
  el.dataset.sym = sym;
  el.title = 'Get $50 free on Kalshi';
  return el;
}
// Settlement time in ET: "7:00 PM ET", "Mon 4:00 PM ET", or "Jan 1 5:00 PM ET".
function settleET(t) {
  const d = new Date(t), now = new Date(), tz = 'America/New_York';
  const time = d.toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
  const day = x => x.toLocaleDateString('en-US', { timeZone: tz });
  if (day(d) === day(now)) return `${time} ET`;
  if (t - Date.now() < 6 * 864e5) return `${d.toLocaleDateString('en-US', { timeZone: tz, weekday: 'short' })} ${time} ET`;
  return `${d.toLocaleDateString('en-US', { timeZone: tz, month: 'short', day: 'numeric' })} ${time} ET`;
}
function spanLabel(sec) { const m = Math.max(1, Math.round(sec / 60)); return m >= 90 ? `${Math.round(m / 60)}h` : `${m}m`; }
// Clean odds chart: start and end dots with their odds beside them, start/end times underneath.
const clock = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function oddsChart(hist, up, w = 320) {
  const pts = (hist || []).filter(x => x[1] != null);
  if (pts.length < 2) return '<div class="wait">Charting…</div>';
  const h = w === 320 ? 104 : 92, L = 40, R = 40, T = 8, B = 20;
  const vals = pts.map(x => x[1]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < .04) { const m = (hi + lo) / 2; lo = m - .02; hi = m + .02; }
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0], tspan = Math.max(1, t1 - t0);
  const x = t => L + (t - t0) / tspan * (w - L - R), y = v => T + (1 - (v - lo) / (hi - lo)) * (h - T - B);
  const col = up ? '#2fbf87' : '#ef5b66';
  const P = pts.map(p => [x(p[0]), y(p[1])]), line = smooth(P);
  const s0 = P[0], e = P[P.length - 1], now = Date.now();
  return `<svg viewBox="0 0 ${w} ${h}" width="100%">
    <path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="${s0[0]}" cy="${s0[1]}" r="3" fill="${col}"/>
    <circle cx="${e[0]}" cy="${e[1]}" r="3" fill="${col}"/>
    <text x="${s0[0] - 7}" y="${s0[1] + 4}" text-anchor="end" class="v" style="fill:${col}">${Math.round(vals[0] * 100)}%</text>
    <text x="${e[0] + 7}" y="${e[1] + 4}" class="v" style="fill:${col}">${Math.round(vals[vals.length - 1] * 100)}%</text>
    <line x1="${L}" x2="${w - R}" y1="${h - B + 6}" y2="${h - B + 6}" class="ax"/>
    <text x="${L}" y="${h - 2}" class="tx">${clock(now + t0 * 1000)}</text>
    <text x="${w - R}" y="${h - 2}" text-anchor="end" class="tx">${clock(now + t1 * 1000)}</text></svg>`;
}
// When the odds last ticked: from the server history, refreshed by any change we see live.
function lastMoveAt(pk) {
  const h = (pk.hist || []).filter(x => x[1] != null);
  for (let i = h.length - 1; i > 0; i--) if (Math.round(h[i][1] * 1000) !== Math.round(h[i - 1][1] * 1000)) return Date.now() + h[i][0] * 1000;
  return null;
}
function sinceLabel(t) { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`; }
function paintTimer(el) {
  const t = +el.dataset.moved; if (!t) { el.textContent = ''; return; }
  el.textContent = sinceLabel(t);
  el.classList.toggle('fresh', Date.now() - t < 30e3);
}
function updateCard(el, a, pk) {
  const q = s => el.querySelector(s);
  const prev = last.get(a.sym) || {};
  const px = lastPx(a), p = pk.pUp;
  const { d } = swingOf(pk), n = Math.round(d * 100);
  const dir = n > 0 ? 'up' : n < 0 ? 'down' : 'flat';
  el.dataset.dir = dir;
  q('.sym').textContent = a.sym;
  q('.pxv').textContent = `$${price(px)}`;
  if (prev.px != null && px !== prev.px) flash(q('.pxv'), px - prev.px);
  const sw = q('.sw');
  tween(sw, prev.n, n, v => { const r = Math.round(v); return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}%`; }, 650, true);
  sw.className = `sw ${dir}`;
  // urgency timer: how long since the odds last moved
  let moved = Math.max(prev.moved || 0, lastMoveAt(pk) || 0);
  if (prev.p != null && Math.abs(p - prev.p) >= .001) moved = Date.now();
  const tm = q('.tm'); tm.dataset.moved = moved || ''; paintTimer(tm);
  const sig = `${(pk.hist || []).length}:${p}:${dir}:${!!el.closest('.hot')}`;
  if (el._sig !== sig) { q('.oc').innerHTML = oddsChart(pk.hist, dir !== 'down', el.closest('.hot') ? 320 : 250); el._sig = sig; }
  if (prev.p != null && Math.abs(p - prev.p) >= .001) bump(el);
  last.set(a.sym, { px, p, n, moved });
}

// ─── render ───────────────────────────────────────────────────
function render() {
  // Still starting up: say so instead of showing every table as "no odds".
  const booting = !state.booted;
  document.body.classList.toggle('booting', booting);
  if (booting) {
    const left = state.book.reduce((n, a) => n + (a.pending || 0), 0);
    $('#hot').innerHTML = `<div class="loading"><span class="spin"></span><div><b>Opening the tables…</b><br><span class="muted">Scanning Kalshi's markets${left ? ` · ${left.toLocaleString()} series left` : ''}. This takes about a minute after a restart.</span></div></div>`;
    cards.clear(); $('#floor').innerHTML = ''; $('#closed').innerHTML = ''; $('#private').innerHTML = '';
    renderTape(); renderStatus();
    return;
  }
  if ($('#hot .loading')) $('#hot').innerHTML = '';
  const live = [], closed = [];
  for (const a of state.book) {
    const pk = pickOf(a);
    if (pk) live.push({ a, pk, h: heat(a, pk) }); else closed.push(a);
  }
  // Hot table: top 3 by action, sitting members get a small bonus so cards don't flicker between slots.
  const score = x => x.h + (hotSet.includes(x.a.sym) ? .08 : 0);
  live.sort((x, y) => score(y) - score(x));
  const hot = live.slice(0, 3);
  hotSet = hot.map(x => x.a.sym);
  // The floor re-sorts every 8s: fast enough to feel alive, slow enough to read.
  const rest = live.slice(3);
  if (Date.now() - floorSortedAt > 8000 || rest.some(x => !floorOrder.includes(x.a.sym))) {
    floorOrder = rest.sort((x, y) => y.h - x.h).map(x => x.a.sym); floorSortedAt = Date.now();
  }
  const bySym = new Map(rest.map(x => [x.a.sym, x]));
  const place = (container, list) => {
    list.forEach((x, i) => {
      let el = cards.get(x.a.sym);
      if (!el) { el = makeCard(x.a.sym); cards.set(x.a.sym, el); }
      if (container.children[i] !== el) container.insertBefore(el, container.children[i] || null);
      updateCard(el, x.a, x.pk);
    });
    while (container.children.length > list.length) container.lastChild.remove();
  };
  place($('#hot'), hot);
  place($('#floor'), floorOrder.map(s => bySym.get(s)).filter(Boolean));
  $('#floorCount').textContent = `${live.length} live tables`;
  for (const [sym, el] of cards) if (!live.find(x => x.a.sym === sym)) { el.remove(); cards.delete(sym); }

  $('#closed').innerHTML = closed.map(a => `<span class="chip" style="cursor:default" title="${esc(a.closed ? 'Market closed. Odds return when trading reopens.' : 'No live Kalshi price odds right now')}">
    <span class="s">${a.sym}</span><span class="v">${price(lastPx(a))}</span><span class="muted">${a.closed ? 'closed' : 'no odds'}</span></span>`).join('') || '<span class="muted">Every table is live.</span>';

  const others = (state.others || []).slice().sort((x, y) => Math.abs((y.chg && y.chg.h1) || 0) - Math.abs((x.chg && x.chg.h1) || 0));
  const shown = others.slice(0, 28);
  $('#private').innerHTML = shown.map(a => `<span class="chip" data-key title="Unlock live odds with your Kalshi API key">
    <span class="s">${a.sym}</span><span class="v">${price(a.spot)}</span><span class="blur" aria-hidden="true">${40 + (a.sym.charCodeAt(0) * 7 + a.sym.length * 13) % 25}%</span></span>`).join('')
    + (others.length > shown.length ? `<span class="chip more" data-key>+${others.length - shown.length} more tables</span>` : '');

  renderWire(); renderHands(); renderTape(); renderStatus();
}

function renderWire() {
  const items = (state.feed || []).slice(0, 12);
  $('#wire').innerHTML = items.map(f => {
    const isNew = !seenWire.has(f.ticker + f.t) && seenWire.size > 0;
    return `<li class="${isNew ? 'new' : ''}"><span class="pts ${f.d > 0 ? 'up' : 'down'}">${f.d > 0 ? '+' : '−'}${Math.abs(f.d * 100).toFixed(1)}</span>
      <div class="tt"><a href="${kalshiUrl(f.series)}" target="_blank" rel="noopener">${esc(label(f))}</a></div>
      <div class="mt">${prob0(f.from)} → <b>${prob0(f.to)}</b> · ${esc((f.assets || []).join(', '))} · ${ago(f.t)}</div></li>`;
  }).join('') || '<li class="empty">Watching for big moves…</li>';
  const first = seenWire.size === 0;
  for (const f of items) seenWire.add(f.ticker + f.t);
  if (first && !items.length) seenWire.add('_');
}

function renderHands() {
  const m = new Map();
  for (const a of state.book) for (const r of a.movers || []) {
    const cur = m.get(r.ticker);
    if (!cur || r.score > cur.score) m.set(r.ticker, { ...r, syms: new Set([...(cur ? cur.syms : []), a.sym]) });
    else cur.syms.add(a.sym);
  }
  const rows = [...m.values()].filter(r => r.score > 0).sort((x, y) => y.score - x.score).slice(0, 8);
  const max = rows.length ? rows[0].score : 1;
  const pts = d => d == null ? '–' : `<span class="${d > 0 ? 'up' : d < 0 ? 'down' : 'muted'}">${d > 0 ? '+' : ''}${(d * 100).toFixed(1)}</span>`;
  $('#hands').innerHTML = rows.map(r => `<li>
    <div class="tt"><a href="${kalshiUrl(r.series)}" target="_blank" rel="noopener">${esc(label(r))}</a></div>
    <div class="pv">${prob0(r.p)}</div>
    <div class="mt"><span>5m ${pts(r.d5)} · 1h ${pts(r.d60)} · ${esc([...r.syms].join(', '))}</span><span class="bar"><i style="width:${(r.score / max * 100).toFixed(0)}%"></i></span></div></li>`).join('')
    || '<li class="empty">Collecting price history…</li>';
}

function renderTape() {
  const all = [...state.book, ...(state.others || [])].filter(a => a.spot);
  const key = all.map(a => a.sym).join(',');
  const track = $('#tape');
  if (track._key !== key) {
    track.innerHTML = all.map(a => `<span class="t" data-s="${a.sym}"><span class="s">${a.sym}</span><span class="v"></span><span class="c"></span></span>`).join('');
    track.style.animationDuration = `${Math.max(40, all.length * 1.6)}s`;
    track._key = key;
  }
  for (const a of all) {
    const el = track.querySelector(`[data-s="${a.sym}"]`); if (!el) continue;
    const v = price(lastPx(a)); let h1 = a.chg && a.chg.h1; if (h1 != null && Math.abs(h1) < 5e-5) h1 = 0;
    const ve = el.querySelector('.v');
    if (ve.textContent !== v) { if (ve.textContent) flash(ve, parseFloat(v.replace(/,/g, '')) - parseFloat(ve.textContent.replace(/,/g, ''))); ve.textContent = v; }
    el.querySelector('.c').innerHTML = h1 == null ? '' : `<span class="${h1 > 0 ? 'up' : h1 < 0 ? 'down' : 'muted'}">${h1 > 0 ? '▲' : h1 < 0 ? '▼' : '■'}${Math.abs(h1 * 100).toFixed(2)}%</span>`;
  }
}

function renderStatus() {
  const m = $('#mkts'), n = state.markets;
  tween(m, m._v, n, v => Math.round(v).toLocaleString(), 500); m._v = n;
  $('#series').textContent = (state.seriesCount || 0).toLocaleString();
  $('#every').textContent = `${(state.pollMs / 1000).toFixed(1)}s`;
  const tier = state.auth ? state.auth[0].toUpperCase() + state.auth.slice(1) : '';
  $('#mode').textContent = state.auth ? `High roller · ${tier}` : 'Public table';
  $('#mode').classList.toggle('pro', !!state.auth);
  // heartbeat bar fills until the next refresh
  const b = $('#beat');
  b.style.transition = 'none'; b.style.width = '0'; void b.offsetWidth;
  b.style.transition = `width ${state.pollMs}ms linear`; b.style.width = '100%';
}

// ─── stream ───────────────────────────────────────────────────
function connect() {
  const es = new EventSource('/api/stream');
  es.onmessage = e => { state = JSON.parse(e.data); render(); };
}
connect();

// ─── key dialog ───────────────────────────────────────────────
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 3500); }
async function openKey() {
  $('#keyMsg').textContent = ''; $('#keyMsg').className = 'note';
  const k = await (await fetch('/api/key')).json();
  $('#keyState').textContent = k.active
    ? `Using key ${k.keyId} (${k.tier} tier): up to ${k.rps} requests/s, refreshing every ${(k.pollMs / 1000).toFixed(2)}s. Paste a new key to replace it.`
    : (k.error || '');
  $('#keyRemove').hidden = !k.active;
  const locked = !k.canEdit;
  ['#keyId', '#keyPem', '#keyFile', '#keySave'].forEach(s => $(s).disabled = locked);
  if (locked) $('#keyMsg').textContent = 'Keys can only be added from the computer running this server.';
  $('#keyDlg').showModal();
}
$('#mode').onclick = openKey;
document.addEventListener('click', e => {
  if (e.target.closest('[data-key]')) return openKey();
  if (e.target.closest('.card')) window.open(GIFT, '_blank', 'noopener');
});
setInterval(() => { document.querySelectorAll('[data-close]').forEach(el => { el.textContent = countdown(+el.dataset.close); }); document.querySelectorAll('.card .tm').forEach(paintTimer); }, 1000);
$('#keyCancel').onclick = () => $('#keyDlg').close();
$('#keyFile').onchange = async e => { const f = e.target.files[0]; if (f) $('#keyPem').value = (await f.text()).trim(); };
$('#keyForm').onsubmit = async e => {
  e.preventDefault();
  const msg = $('#keyMsg');
  msg.className = 'note'; msg.textContent = 'Checking the key with Kalshi…'; $('#keySave').disabled = true;
  try {
    const r = await (await fetch('/api/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keyId: $('#keyId').value, pem: $('#keyPem').value }) })).json();
    if (r.ok) {
      msg.className = 'note ok'; msg.textContent = `Key works (${r.tier} tier). Now refreshing every ${(r.pollMs / 1000).toFixed(2)}s.`;
      $('#keyId').value = ''; $('#keyPem').value = ''; $('#keyFile').value = '';
      $('#keyRemove').hidden = false;
    } else { msg.className = 'note err'; msg.textContent = r.error; }
  } catch { msg.className = 'note err'; msg.textContent = 'Could not reach the server.'; }
  $('#keySave').disabled = false;
};
$('#keyRemove').onclick = async () => {
  await fetch('/api/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ remove: true }) });
  $('#keyDlg').close(); toast('API key removed. Back on the public API.');
};
