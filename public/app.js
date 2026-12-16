const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let state = null, openSym = null, detail = null, seenWire = new Set();

// ─── formatting ───────────────────────────────────────────────
const pts = d => d == null ? '<span class="muted">·</span>' : `<span class="${d > 0 ? 'up' : d < 0 ? 'down' : 'muted'}">${d > 0 ? '+' : ''}${(d * 100).toFixed(1)}</span>`;
const pct = d => d == null ? '·' : `<span class="${d > 0 ? 'up' : d < 0 ? 'down' : 'muted'}">${d > 0 ? '+' : ''}${(d * 100).toFixed(2)}%</span>`;
const prob = p => p == null ? '·' : `${(p * 100).toFixed(p < .1 || p > .9 ? 1 : 0)}%`;
function price(v) {
  if (v == null) return '·';
  const a = Math.abs(v);
  return v.toLocaleString(undefined, { maximumFractionDigits: a >= 1000 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : 4 });
}
const ago = t => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`; };
const until = t => { const s = Math.round((t - Date.now()) / 1000); if (s < 0) return 'closed'; if (s < 3600) return `${Math.ceil(s / 60)}m`; if (s < 172800) return `${Math.round(s / 3600)}h`; return `${Math.round(s / 86400)}d`; };
const kalshiUrl = series => `https://kalshi.com/markets/${String(series || '').toLowerCase()}`;
const rhoCell = r => r.rho == null ? '<span class="muted">·</span>' : `<span class="${r.rho > 0 ? 'up' : 'down'}">${r.rho > 0 ? '+' : ''}${r.rho.toFixed(2)}</span>${r.lead != null && Math.abs(r.lead) > .25 && Math.abs(r.lead) > Math.abs(r.rho) ? ' <span class="tag lead" title="Moves a minute before price">leads</span>' : ''}`;

function spark(vals, { min, max, color } = {}) {
  vals = (vals || []).filter(v => v != null);
  if (vals.length < 2) return '<svg class="spark"></svg>';
  const lo = min ?? Math.min(...vals), hi = max ?? Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${28 - ((v - lo) / span) * 26}`).join(' ');
  const c = color || (vals[vals.length - 1] >= vals[0] ? 'var(--up)' : 'var(--down)');
  return `<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${c}" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>`;
}

// ─── rendering ────────────────────────────────────────────────
function assetCard(a) {
  const v = a.pulse ? a.pulse.v : 50;
  const col = v >= 55 ? 'up' : v <= 45 ? 'down' : '';
  const hz = a.horizons.length ? `<table class="hz">${a.horizons.map(h => `
      <tr><td>${h.h}</td><td title="Kalshi-implied median price">${h.median ? '~' + price(h.median) : '·'}</td>
      <td title="P(settles above current price)">${h.pUp != null ? 'P↑ ' + prob(h.pUp) : '<span class="muted">P↑ ·</span>'}</td>
      <td class="muted">${until(h.close)}</td></tr>`).join('')}</table>`
    : `<div class="muted" style="font-size:11px;margin-top:4px">No price ladder on Kalshi; index uses linked events.</div>`;
  const mini = a.movers.slice(0, 4).map(r => `<div class="m"><span title="${esc(r.title)}"><span class="tag ${r.tier}">${r.tier[0].toUpperCase()}</span>${esc(short(r))}</span><span class="mono">${prob(r.p)} ${pts(r.d5 ?? r.d24)}</span></div>`).join('');
  return `<div class="card asset" data-sym="${a.sym}">
    <div class="a-top">
      <div><span class="a-sym">${a.sym}</span><span class="a-name">${esc(a.name)}${a.proxy ? ` · priced via ${a.priceSym}` : ''}</span></div>
      <div><div class="a-px">${price(a.spot)}${a.open === false ? ' <span class="muted" title="perp market closed">⏸</span>' : ''}</div>
      ${a.ladderRef && a.ladderSpot ? `<div class="a-chg" title="Index level used against Kalshi's ladders: ${a.ladderRef} perp × index/ETF ratio from the last Kalshi settlement">index ≈ ${price(a.ladderSpot)} via ${a.ladderRef}</div>` : ''}
      <div class="a-chg">1m ${pct(a.chg && a.chg.m1)} · 15m ${pct(a.chg && a.chg.m15)} · 1h ${pct(a.chg && a.chg.h1)}</div></div>
    </div>
    <div class="pulse"><div class="pulse-v ${col}">${v.toFixed(1)}</div><div class="gauge"><i style="left:${Math.max(0, Math.min(100, v))}%"></i></div></div>
    <div class="pulse-src"><span>${esc(a.pulse ? a.pulse.src : '')}</span><span>${a.count} mkts · ${a.series} series</span></div>
    <div class="sparks"><div>pulse${spark(a.pulseSpark, { color: 'var(--amber)' })}</div><div>price${spark(a.priceSpark)}</div></div>
    ${hz}
    <div class="mini">${mini || '<div class="empty">Discovering markets…</div>'}</div>
  </div>`;
}
function short(r) {
  const t = r.title || '';
  const y = r.yes && !t.includes(r.yes) ? ` — ${r.yes}` : '';
  return (t.length > 70 ? t.slice(0, 68) + '…' : t) + y;
}

function render() {
  if (!state) return;
  $('#live').classList.toggle('on', Date.now() - state.t < 10000);
  $('#status').textContent = `${state.markets} markets · tick ${state.tickMs}ms / ${state.pollMs}ms · ${state.reqs} API calls${state.errs ? ` · ${state.errs} errors` : ''}${state.booted ? '' : ' · warming up…'}`;
  $('#assets').innerHTML = state.book.map(assetCard).join('') || '<div class="empty">Add an asset to start.</div>';

  // Wire: newest first, flash new ones
  const wire = state.feed.map(f => {
    const fresh = !seenWire.has(f.ticker + f.t); seenWire.add(f.ticker + f.t);
    return `<div class="w" style="${fresh ? '' : 'animation:none'}">
      <div class="t">${ago(f.t)} ago · ${f.assets.map(s => `<span class="tag">${s}</span>`).join('')}</div>
      <div class="h"><a href="${kalshiUrl(f.series)}" target="_blank" rel="noopener">${esc(f.title)}${f.yes && !String(f.title).includes(f.yes) ? ' — ' + esc(f.yes) : ''}</a></div>
      <div class="mono">${prob(f.from)} → <b>${prob(f.to)}</b> ${pts(f.d)}</div></div>`;
  }).join('');
  $('#wire').innerHTML = wire || '<div class="empty">Waiting for the first big move…</div>';

  // Top movers across the book (dedupe by ticker)
  const seen = new Map();
  for (const a of state.book) for (const r of a.movers) {
    const cur = seen.get(r.ticker);
    if (!cur || r.score > cur.score) seen.set(r.ticker, { ...r, sym: a.sym, syms: [...((cur && cur.syms) || []), a.sym] });
    else cur.syms.push(a.sym);
  }
  // one row per event: neighbouring strikes of a ladder move together
  const byEvent = new Map();
  for (const r of [...seen.values()].sort((a, b) => b.score - a.score)) if (!byEvent.has(r.event)) byEvent.set(r.event, r);
  const top = [...byEvent.values()].slice(0, 18);
  $('#movers').innerHTML = top.map(r => `<div class="mv">
    <div class="q"><a href="${kalshiUrl(r.series)}" target="_blank" rel="noopener" title="${esc(r.title)}">${esc(short(r))}</a></div>
    <div class="n">${prob(r.p)}</div>
    <div class="muted" style="font-size:11px">${[...new Set(r.syms)].map(s => `<span class="tag">${s}</span>`).join('')}<span class="tag ${r.tier}">${r.tier}</span> ρ ${rhoCell(r)}</div>
    <div class="n">${pts(r.d1)} ${pts(r.d5)} ${pts(r.d60)}</div></div>`).join('') || '<div class="empty">Collecting price history…</div>';

  if (openSym) loadDetail();
}

// ─── detail drawer ────────────────────────────────────────────
async function loadDetail() {
  try { detail = await (await fetch(`/api/asset/${encodeURIComponent(openSym)}`)).json(); } catch { return; }
  if (detail.error) { closeDrawer(); return; }
  renderDetail();
}
function renderDetail() {
  const d = detail; if (!d) return;
  $('#dTitle').textContent = `${d.sym} · ${d.name}`;
  $('#dSub').textContent = `${price(d.spot)} · pulse ${d.pulse ? d.pulse.v.toFixed(1) : '·'} (${d.pulse ? d.pulse.src : ''}) · ${d.count} markets`;
  const sort = $('#dSort').value, tier = $('#dTier').value;
  let rows = d.movers.filter(r => !tier || r.tier === tier);
  const key = { score: r => -r.score, rho: r => -Math.abs(r.rho ?? 0), vol: r => -r.vol24, close: r => r.close }[sort];
  rows.sort((a, b) => key(a) - key(b));
  $('#dBody').innerHTML = `<table class="mk"><thead><tr>
    <th>Market</th><th>P(yes)</th><th>bid/ask</th><th>Δ1m</th><th>Δ5m</th><th>Δ15m</th><th>Δ1h</th><th>Δ24h</th><th title="Correlation of minute moves with ${esc(d.priceSym)} returns, last 3h">ρ</th><th>vol 24h</th><th>closes</th><th>last hour</th></tr></thead><tbody>
    ${rows.slice(0, 300).map(r => `<tr>
      <td><span class="tag ${r.tier}">${r.tier}</span><a href="${kalshiUrl(r.series)}" target="_blank" rel="noopener">${esc(r.title)}</a>${r.yes && !String(r.title).includes(r.yes) ? ` <span class="muted">— ${esc(r.yes)}</span>` : ''}</td>
      <td><b>${prob(r.p)}</b></td><td class="muted">${r.bid != null ? Math.round(r.bid * 100) : '·'}/${r.ask != null ? Math.round(r.ask * 100) : '·'}</td>
      <td>${pts(r.d1)}</td><td>${pts(r.d5)}</td><td>${pts(r.d15)}</td><td>${pts(r.d60)}</td><td>${pts(r.d24)}</td>
      <td>${rhoCell(r)}</td><td>${Math.round(r.vol24).toLocaleString()}</td><td class="muted">${until(r.close)}</td>
      <td>${spark(r.spark, { min: 0, max: 1, color: 'var(--blue)' })}</td></tr>`).join('')}
    </tbody></table>`;
}
function openDrawer(sym) { openSym = sym; $('#drawer').classList.remove('hidden'); $('#dBody').innerHTML = '<div class="empty">Loading…</div>'; loadDetail(); }
function closeDrawer() { openSym = null; detail = null; $('#drawer').classList.add('hidden'); }
$('#assets').addEventListener('click', e => { const c = e.target.closest('.asset'); if (c) openDrawer(c.dataset.sym); });
$('#dClose').onclick = closeDrawer;
$('#dSort').onchange = $('#dTier').onchange = renderDetail;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });
$('#dRemove').onclick = async () => { await post({ sym: openSym, remove: true }); toast(`Removed ${openSym}`); closeDrawer(); };

// ─── add assets ───────────────────────────────────────────────
async function post(b) { const r = await fetch('/api/book', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return r.json(); }
function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 3500); }
let universe = [];
async function loadUniverse() {
  universe = await (await fetch('/api/universe')).json();
  $('#universe').innerHTML = universe.map(u => `<option value="${u.sym}">${esc(u.name)} · ${u.cls}</option>`).join('');
}
$('#addForm').onsubmit = async e => {
  e.preventDefault();
  const sym = $('#addSym').value.trim().toUpperCase(); if (!sym) return;
  if (!universe.find(u => u.sym === sym)) { $('#cSym').textContent = sym; $('#cName').value = ''; $('#customDlg').classList.remove('hidden'); $('#cName').focus(); return; }
  const r = await post({ sym }); $('#addSym').value = '';
  toast(r.ok ? `Added ${sym}: scanning ${r.series} series…` : r.error);
};
$('#cCancel').onclick = () => $('#customDlg').classList.add('hidden');
$('#customForm').onsubmit = async e => {
  e.preventDefault();
  const sym = $('#cSym').textContent;
  const r = await post({ sym, name: $('#cName').value, kw: $('#cKw').value || undefined, sector: $('#cSector').value, proxy: $('#cProxy').value.toUpperCase() });
  $('#customDlg').classList.add('hidden'); $('#addSym').value = '';
  toast(r.ok ? `Tracking ${sym} via ${r.series} series` : r.error);
};
$('#cSector').innerHTML = ['index', 'bigtech', 'semis', 'software', 'banks', 'payments', 'pharma', 'energy', 'metals', 'retail', 'staples', 'autos', 'media', 'telecom', 'defense', 'industrial', 'housing', 'utilities', 'crypto', 'intl', 'fx'].map(s => `<option>${s}</option>`).join('');

// ─── live stream ──────────────────────────────────────────────
function connect() {
  const es = new EventSource('/api/stream');
  es.onmessage = e => { state = JSON.parse(e.data); render(); };
  es.onerror = () => { $('#live').classList.remove('on'); };
}
loadUniverse(); connect();
setInterval(() => { if (state) $('#live').classList.toggle('on', Date.now() - state.t < 10000); }, 2000);
