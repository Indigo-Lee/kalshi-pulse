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
// Rows by sector. Each row re-sorts on its own, so cards only shuffle sideways within their row.
const SECTORS = [
  { id: 'stocks', name: 'Stocks & indices', cls: ['Indices', 'Equities'] },
  { id: 'metals', name: 'Metals', cls: ['Metals'] },
  { id: 'crypto', name: 'Crypto', cls: ['Crypto'] },
  { id: 'energy', name: 'Energy', cls: ['Energy'] },
  { id: 'fx', name: 'Currencies', cls: ['FX'] },
];
const DEFAULT_LAYOUT = { rows: SECTORS.map(x => x.id), off: [], hidden: [] };
let layout = (() => { try { return { ...DEFAULT_LAYOUT, ...JSON.parse(localStorage.getItem('pulse.layout')) }; } catch { return { ...DEFAULT_LAYOUT }; } })();
for (const x of SECTORS) if (!layout.rows.includes(x.id)) layout.rows.push(x.id);
const saveLayout = () => localStorage.setItem('pulse.layout', JSON.stringify(layout));
const rowOrder = new Map(), rowSortedAt = new Map();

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
    <text x="${L}" y="${h - 2}" class="tx">${t1 - t0 > 12 * 3600 ? new Date(now + t0 * 1000).toLocaleDateString('en-US', { weekday: 'short' }) + ' ' : ''}${clock(now + t0 * 1000)}</text>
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
  el.textContent = sinceLabel(FILM ? Math.min(t, Date.now() - 1000) : t);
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
  tween(sw, prev.n, n, v => { const r = Math.round(v); return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}%`; }, FILM ? 160 : 650, true);
  sw.className = `sw ${dir}`;
  // urgency timer: how long since the odds last moved
  let moved = Math.max(prev.moved || 0, lastMoveAt(pk) || 0);
  if (FILM) moved = pk.moved || moved;
  else if (prev.p != null && Math.abs(p - prev.p) >= .001) moved = Date.now();
  const tm = q('.tm'); tm.dataset.moved = moved || ''; paintTimer(tm);
  const sig = `${(pk.hist || []).length}:${p}:${dir}`;
  if (el._sig !== sig) { q('.oc').innerHTML = oddsChart(pk.hist, dir !== 'down', 320); el._sig = sig; }
  if (prev.p != null && Math.abs(p - prev.p) >= .001) bump(el);
  last.set(a.sym, { px, p, n, moved });
}

// ─── render ───────────────────────────────────────────────────
function render() {
  // Still starting up: say so instead of showing an empty page.
  const booting = !state.booted;
  document.body.classList.toggle('booting', booting);
  const box = $('#stream');
  if (booting) {
    const left = state.book.reduce((n, a) => n + (a.pending || 0), 0);
    box.innerHTML = `<div class="loading"><span class="spin"></span><div><b>Loading markets…</b><br><span class="muted">Scanning Kalshi${left ? ` · ${left.toLocaleString()} series left` : ''}. This takes about a minute after a restart.</span></div></div>`;
    cards.clear(); renderStatus();
    return;
  }
  if ($('#stream .loading')) box.innerHTML = '';
  const before = new Map([...cards].map(([s, el]) => [s, el.getBoundingClientRect()]));
  const seen = new Set();
  const rows = layout.rows.map(id => SECTORS.find(x => x.id === id)).filter(x => x && !layout.off.includes(x.id));
  rows.forEach((sec, ri) => {
    let row = box.querySelector(`.srow[data-id="${sec.id}"]`);
    if (!row) {
      row = document.createElement('section'); row.className = 'srow'; row.dataset.id = sec.id;
      row.innerHTML = `<div class="rh"><h3>${sec.name}</h3><span class="sp"></span><button class="arr" data-dir="-1" aria-label="Scroll left">‹</button><button class="arr" data-dir="1" aria-label="Scroll right">›</button></div><div class="track"></div><p class="none" hidden></p>`;
      row.querySelector('.track').addEventListener('scroll', () => arrows(row), { passive: true });
    }
    if (box.children[ri] !== row) box.insertBefore(row, box.children[ri] || null);
    const assets = state.book.filter(a => sec.cls.includes(a.cls) && !layout.hidden.includes(a.sym));
    const live = [];
    for (const a of assets) { const pk = pickOf(a); if (pk && !(FILM && Math.round(swingOf(pk).d * 100) === 0)) live.push({ a, pk, h: heat(a, pk) }); }
    // Biggest move first, re-sorted every 4s (or when a market appears) so cards stay readable between shuffles.
    let ord = rowOrder.get(sec.id) || [];
    if (Date.now() - (rowSortedAt.get(sec.id) || 0) > (FILM ? 1200 : 4000) || live.some(x => !ord.includes(x.a.sym))) {
      ord = live.slice().sort((x, y) => y.h - x.h).map(x => x.a.sym); rowOrder.set(sec.id, ord); rowSortedAt.set(sec.id, Date.now());
    }
    const by = new Map(live.map(x => [x.a.sym, x]));
    const list = ord.map(s => by.get(s)).filter(Boolean);
    const track = row.querySelector('.track');
    list.forEach((x, i) => {
      let el = cards.get(x.a.sym);
      if (!el) { el = makeCard(x.a.sym); cards.set(x.a.sym, el); el.classList.add('new'); }
      if (track.children[i] !== el) track.insertBefore(el, track.children[i] || null);
      updateCard(el, x.a, x.pk); seen.add(x.a.sym);
    });
    while (track.children.length > list.length) track.lastChild.remove();
    const none = row.querySelector('.none');
    none.hidden = list.length > 0;
    if (!list.length) none.textContent = assets.some(a => a.closed) ? 'Markets closed. Back when trading reopens.' : 'No live odds right now.';
    arrows(row);
  });
  [...box.querySelectorAll('.srow')].forEach(r => { if (!rows.some(x => x.id === r.dataset.id)) r.remove(); });
  for (const [sym, el] of cards) if (!seen.has(sym)) { el.remove(); cards.delete(sym); }
  // FLIP: slide each card from where it was (only ever sideways, within its row).
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) for (const [sym, el] of cards) {
    const r0 = before.get(sym); if (!r0) continue;
    const r1 = el.getBoundingClientRect(), dx = r0.left - r1.left, dy = r0.top - r1.top;
    if (!dx && !dy) continue;
    el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 550, easing: 'cubic-bezier(.2,.7,.2,1)' });
  }
  renderStatus();
}
function arrows(row) {
  const t = row.querySelector('.track'), [l, r] = row.querySelectorAll('.arr');
  const more = t.scrollWidth - t.clientWidth > 2;
  l.hidden = r.hidden = !more;
  l.disabled = t.scrollLeft < 4; r.disabled = t.scrollLeft > t.scrollWidth - t.clientWidth - 4;
}

// ─── customize ────────────────────────────────────────────────
function openCustomize() {
  const list = layout.rows.map(id => SECTORS.find(x => x.id === id)).filter(Boolean);
  $('#custBody').innerHTML = list.map((sec, i) => {
    const assets = state ? state.book.filter(a => sec.cls.includes(a.cls)) : [];
    const on = !layout.off.includes(sec.id);
    return `<div class="crow ${on ? '' : 'off'}" data-id="${sec.id}">
      <div class="ch"><label><input type="checkbox" data-row ${on ? 'checked' : ''}> ${sec.name}</label><span class="sp"></span>
        <button type="button" data-move="-1" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button type="button" data-move="1" ${i < list.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button></div>
      <div class="ca">${assets.map(a => `<label class="tog"><input type="checkbox" data-sym="${a.sym}" ${layout.hidden.includes(a.sym) ? '' : 'checked'}><span>${a.sym}</span></label>`).join('')}</div></div>`;
  }).join('');
  $('#custDlg').showModal();
}
$('#customize').onclick = openCustomize;
$('#custBody').addEventListener('change', e => {
  const t = e.target, id = t.closest('.crow').dataset.id;
  if (t.matches('[data-row]')) layout.off = t.checked ? layout.off.filter(x => x !== id) : [...layout.off, id];
  if (t.dataset.sym) layout.hidden = t.checked ? layout.hidden.filter(x => x !== t.dataset.sym) : [...layout.hidden, t.dataset.sym];
  saveLayout(); if (state) render(); openCustomize();
});
$('#custBody').addEventListener('click', e => {
  const b = e.target.closest('[data-move]'); if (!b) return;
  const id = b.closest('.crow').dataset.id, i = layout.rows.indexOf(id), j = i + +b.dataset.move;
  [layout.rows[i], layout.rows[j]] = [layout.rows[j], layout.rows[i]];
  saveLayout(); if (state) render(); openCustomize();
});
$('#custReset').onclick = () => { layout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT)); saveLayout(); if (state) render(); openCustomize(); };
$('#custDone').onclick = () => $('#custDlg').close();

function renderStatus() {
  const m = $('#mkts'), n = state.markets;
  tween(m, m._v, n, v => Math.round(v).toLocaleString(), 500); m._v = n;
  $('#series').textContent = (state.seriesCount || 0).toLocaleString();
  $('#every').textContent = `${(state.pollMs / 1000).toFixed(1)}s`;
  const tier = state.auth ? state.auth[0].toUpperCase() + state.auth.slice(1) : '';
  $('#mode').textContent = state.auth ? `Faster data · ${tier}` : 'Get faster data';
  $('#mode').classList.toggle('pro', !!state.auth);
}

// ─── film mode ────────────────────────────────────────────────
// Visit /casino/?d=1 once to turn on (?d=0 turns it off). The flag is stored locally and the
// query string is removed, so nothing shows in the address bar. Fills any table that has no
// live odds (e.g. stocks while the market is closed) with a day of moving data.
const FILM = (() => {
  const q = new URLSearchParams(location.search).get('d');
  if (q != null) { localStorage.setItem('pulse.d', q === '1' ? '1' : ''); history.replaceState(null, '', location.pathname); }
  return !!localStorage.getItem('pulse.d');
})();
const FILM_ASSETS = [
  ['US500', 'S&P 500', 'Indices', 7342.7], ['USTECH100', 'Nasdaq-100', 'Indices', 27825.5], ['US2000', 'Russell 2000', 'Indices', 2481.3],
  ['NVDA', 'Nvidia', 'Equities', 140.89], ['AAPL', 'Apple', 'Equities', 268.42], ['TSLA', 'Tesla', 'Equities', 418.6],
  ['MSFT', 'Microsoft', 'Equities', 512.3], ['META', 'Meta', 'Equities', 712.15], ['AMZN', 'Amazon', 'Equities', 238.07], ['GOOGL', 'Alphabet', 'Equities', 214.55],
];
const filmData = new Map();
const rnd = (a, b) => a + Math.random() * (b - a);
const clampP = p => Math.min(.97, Math.max(.03, p));
function filmSeries(px) {
  const now = Date.now(), pts = [];
  let p = rnd(.35, .65);
  const swing = (Math.random() < .5 ? -1 : 1) * rnd(.1, .32), jumpAt = rnd(5, 50) * 60e3;
  for (let t = now - 24 * 3600e3; t <= now; t += 15 * 60e3) {
    if (now - t <= 3600e3) break;
    p = clampP(p + rnd(-.025, .025)); pts.push([t, p]);
  }
  // last hour: minute-level, with a news-style jump somewhere in it
  for (let t = now - 3600e3; t <= now; t += 60e3) {
    p = clampP(p + rnd(-.012, .012) + (Math.abs(now - jumpAt - t) < 30e3 ? swing * .7 : 0) + swing * .3 / 60);
    pts.push([t, p]);
  }
  return { pts, px, base: px, swing, moved: now - rnd(1, 40) * 1e3 };
}
function film(st) {
  const now = Date.now();
  // every table moves: stock list plus everything in the book, seeded from its real price
  const want = FILM_ASSETS.slice();
  for (const a of st.book) if (!want.some(x => x[0] === a.sym) && a.spot > 0) want.push([a.sym, a.name, a.cls, lastPx(a)]);
  st.book = st.book.filter(a => !want.some(x => x[0] === a.sym));
  for (const [sym, name, cls, px0] of want) {
    let d = filmData.get(sym);
    if (!d) { d = filmSeries(px0); filmData.set(sym, d); }
    // keep it moving: small drift each tick, the odds nudge most ticks, the odd bigger jolt
    const last = d.pts[d.pts.length - 1];
    const at = ms => { const q = d.pts; for (let i = q.length - 1; i >= 0; i--) if (q[i][0] <= now - ms) return q[i][1]; return q[0][1]; };
    if (now - (d.at || 0) > 150) {
      d.at = now;
      const jolt = Math.random() < .14;
      // jitter hard, but get pulled back toward this card's swing so it stays readable and never crosses 0
      const target = clampP(at(3600e3) + d.swing);
      const p = clampP(last[1] + (target - last[1]) * .12 + rnd(-.02, .02) + (jolt ? rnd(-.06, .06) : 0));
      if (now - last[0] > 5e3) d.pts.push([now, p]); else last[1] = p;
      if (jolt) d.moved = now;
      d.px = +(d.px * (1 + rnd(-.0018, .0018))).toFixed(d.px < 10 ? 4 : 2);
    }
    while (d.pts.length && now - d.pts[0][0] > 24 * 3600e3) d.pts.shift();
    const pts = d.pts, pNow = pts[pts.length - 1][1];
    const step = Math.max(1, Math.floor(pts.length / 90));
    const hist = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map(([t, p]) => [(t - now) / 1000, p]);
    st.book.push({
      sym, name, cls, spot: d.px, open: true, closed: false, chg: { m15: (d.px - d.base) / d.base, h1: (d.px - d.base) / d.base },
      horizons: [{ h: '1h', moved: d.moved, pUp: pNow, d15: pNow - at(15 * 60e3), d60: pNow - at(3600e3), first: pts[0][1], since: pts[0][0], hist, close: now + 3600e3 }],
    });
  }
}

let raw = null;
if (FILM) setInterval(() => { if (!raw || !raw.booted) return; state = { ...raw, book: raw.book.slice() }; film(state); render(); }, 180);

// ─── stream ───────────────────────────────────────────────────
function connect() {
  const es = new EventSource('/api/stream');
  es.onmessage = e => { raw = JSON.parse(e.data); state = raw; if (FILM) { state = { ...raw, book: raw.book.slice() }; film(state); } render(); };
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
  const arr = e.target.closest('.arr');
  if (arr) { const t = arr.closest('.srow').querySelector('.track'); t.scrollBy({ left: +arr.dataset.dir * t.clientWidth, behavior: 'smooth' }); return; }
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
