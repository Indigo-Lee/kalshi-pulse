const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let state = null;
let detail = null;
let selected = localStorage.getItem('pulse.selected');
let filter = '';
let sortBy = 'score';
const seenWire = new Set();

const GROUPS = [
  ['Metals', 'Metals'], ['Energy', 'Energy'], ['Crypto', 'Crypto'],
  ['Indices', 'Indices'], ['Equities', 'Stocks'], ['FX', 'Currencies'],
];

// ─── formatting ───────────────────────────────────────────────
function signed(v, digits, suffix = '') {
  if (v == null || isNaN(v)) return '<span class="muted">–</span>';
  const cls = v > 0 ? 'up' : v < 0 ? 'down' : 'muted';
  return `<span class="${cls}">${v > 0 ? '+' : ''}${v.toFixed(digits)}${suffix}</span>`;
}
const pts = d => d == null ? '<span class="muted">–</span>' : signed(d * 100, 1);
const pct = d => d == null ? '<span class="muted">–</span>' : signed(d * 100, 2, '%');
const prob = p => p == null ? '–' : `${(p * 100).toFixed(p < .1 || p > .9 ? 1 : 0)}%`;
function price(v) {
  if (v == null) return '–';
  const a = Math.abs(v);
  return v.toLocaleString(undefined, { minimumFractionDigits: a >= 1000 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : 4, maximumFractionDigits: a >= 1000 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : 4 });
}
function ago(t) { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`; }
function until(t) {
  const s = Math.round((t - Date.now()) / 1000);
  if (s < 0) return 'closed';
  if (s < 3600) return `${Math.ceil(s / 60)} min`;
  if (s < 172800) return `${Math.round(s / 3600)} hr`;
  return `${Math.round(s / 86400)} days`;
}
const kalshiUrl = series => `https://kalshi.com/markets/${String(series || '').toLowerCase()}`;
function label(r) {
  const t = r.title || '';
  return r.yes && !t.includes(r.yes) ? `${t} (${r.yes})` : t;
}
function spark(vals) {
  vals = (vals || []).filter(v => v != null);
  if (vals.length < 2) return '<svg class="spark"></svg>';
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const d = vals.map((v, i) => `${(i / (vals.length - 1)) * 100},${24 - ((v - lo) / span) * 22}`).join(' ');
  const col = vals[vals.length - 1] >= vals[0] ? 'var(--up)' : 'var(--down)';
  return `<svg class="spark" viewBox="0 0 100 26" preserveAspectRatio="none"><polyline points="${d}" fill="none" stroke="${col}" stroke-width="1.25" vector-effect="non-scaling-stroke"/></svg>`;
}
const hz = (a, h) => (a.horizons || []).find(x => x.h === h);

// ─── watchlist ────────────────────────────────────────────────
function renderWatch() {
  const head = `<thead>
    <tr class="groups"><th></th><th></th><th colspan="2" class="span">Price change</th><th></th>
      <th colspan="4" class="span">Chance the price is higher in…</th><th></th><th></th><th></th></tr>
    <tr>
    <th>Asset</th><th>Price</th>
    <th title="Price change over the last 15 minutes">15 min</th><th title="Price change over the last hour">1 hour</th>
    <th title="50 means even odds. Above 50, Kalshi traders lean toward the price going up; below 50, down.">Sentiment<small>50 = even odds</small></th>
    <th title="Chance the price is higher at Kalshi's next hourly settlement">1 hour</th>
    <th title="Chance the price is higher at Kalshi's next daily settlement">1 day</th>
    <th title="Chance the price is higher at Kalshi's next weekly settlement">1 week</th>
    <th title="Chance the price is higher at Kalshi's month-end settlement">1 month</th>
    <th title="The middle of Kalshi's price markets for the next daily settlement">Expected price<small>next close</small></th>
    <th title="Open Kalshi markets linked to this asset">Kalshi markets</th><th>Last 3 hours</th></tr></thead>`;
  const groups = new Map(GROUPS.map(([k]) => [k, []]));
  for (const a of state.book) (groups.get(a.cls) || groups.get('Equities')).push(a);
  let body = '';
  for (const [cls, title] of GROUPS) {
    const rows = groups.get(cls); if (!rows.length) continue;
    body += `<tr class="group"><td colspan="12">${title}</td></tr>`;
    for (const a of rows) {
      const v = a.pulse ? a.pulse.v : null;
      const p = h => { const x = hz(a, h); return x && x.pUp != null ? prob(x.pUp) : '<span class="muted">–</span>'; };
      const day = hz(a, 'day');
      const last = a.ladderSpot && a.ladderRef ? a.ladderSpot : a.spot;
      body += `<tr class="asset${a.sym === selected ? ' selected' : ''}" data-sym="${a.sym}">
        <td><span class="sym">${a.sym}</span><span class="name">${esc(a.name)}</span></td>
        <td class="num">${price(last)}${a.open === false ? ' <span class="muted" title="Perpetual market closed">(closed)</span>' : ''}</td>
        <td class="num">${pct(a.chg && a.chg.m15)}</td>
        <td class="num">${pct(a.chg && a.chg.h1)}</td>
        <td class="num" title="${esc(a.pulse ? a.pulse.src : '')}"><span class="pulse">${v == null ? '–' : v.toFixed(1)}<span class="bar"><i style="width:${v == null ? 0 : Math.max(0, Math.min(100, v))}%"></i></span></span></td>
        <td class="num">${p('1h')}</td><td class="num">${p('day')}</td><td class="num">${p('week')}</td><td class="num">${p('month')}</td>
        <td class="num">${day && day.median ? price(day.median) : '<span class="muted">–</span>'}</td>
        <td class="num">${a.count.toLocaleString()}</td>
        <td>${spark(a.priceSpark)}</td></tr>`;
    }
  }
  $('#watch').innerHTML = head + `<tbody>${body}</tbody>`;
}
$('#watch').addEventListener('click', e => {
  const tr = e.target.closest('tr.asset'); if (!tr) return;
  select(tr.dataset.sym);
});
function select(sym) {
  selected = sym; localStorage.setItem('pulse.selected', sym);
  detail = null; renderWatch(); loadDetail();
}

// ─── detail ───────────────────────────────────────────────────
async function loadDetail() {
  if (!selected) return;
  try {
    const r = await fetch(`/api/asset/${encodeURIComponent(selected)}`);
    if (!r.ok) { selected = state && state.book[0] ? state.book[0].sym : null; return; }
    detail = await r.json();
  } catch { return; }
  renderDetail();
}
function renderDetail() {
  const d = detail, el = $('#detail');
  if (!d) { el.innerHTML = '<p class="empty">Select an asset above.</p>'; return; }
  const last = d.ladderSpot && d.ladderRef ? d.ladderSpot : d.spot;
  const outlook = d.horizons.length ? `
    <table class="outlook">
      <thead><tr><th>Settles</th><th>Expected price</th><th>Chance higher than now</th><th>Price markets</th><th>Closes in</th></tr></thead>
      <tbody>${d.horizons.map(h => `<tr>
        <td><a href="${kalshiUrl(h.series)}" target="_blank" rel="noopener">${{ '15m': 'Next 15 minutes (vs. window open)', '1h': 'Next hour', day: 'Day', week: 'Week', month: 'Month', year: 'Year' }[h.h]}</a></td>
        <td class="num">${h.median ? price(h.median) : '–'}</td>
        <td class="num">${h.pUp != null ? prob(h.pUp) : '–'}</td>
        <td class="num">${h.n}</td>
        <td class="num">${until(h.close)}</td></tr>`).join('')}</tbody>
    </table>` : '<p class="note">Kalshi has no price markets for this asset, so sentiment comes from the related events below.</p>';

  let rows = d.movers.filter(r => !filter || r.tier === filter);
  const key = { score: r => -r.score, rho: r => -Math.abs(r.rho ?? 0), vol: r => -r.vol24, close: r => r.close }[sortBy];
  rows.sort((a, b) => key(a) - key(b));
  const counts = d.movers.reduce((m, r) => (m[r.tier] = (m[r.tier] || 0) + 1, m), {});
  const f = (v, t) => `<a href="#" data-filter="${v}" class="${filter === v ? 'on' : ''}">${t}${v ? ` (${counts[v] || 0})` : ''}</a>`;

  el.innerHTML = `
    <div class="detail-head">
      <div><h2>${esc(d.name)} <span class="muted">${d.sym}</span></h2>
        <div class="sub">${d.proxy ? `Priced via ${d.priceSym}. ` : ''}${d.ladderRef ? `Index level from ${d.ladderRef} × last Kalshi settlement ratio. ` : ''}${d.series} linked Kalshi series, ${d.count} open markets.</div></div>
      <div><div class="price">${price(last)}</div><div class="sub" style="text-align:right">1m ${pct(d.chg && d.chg.m1)} · 15m ${pct(d.chg && d.chg.m15)} · 1h ${pct(d.chg && d.chg.h1)}</div></div>
    </div>
    <div class="stats">
      <div><b>${d.pulse ? d.pulse.v.toFixed(1) : '–'}</b>Sentiment (50 = even odds)</div>
      <div><b>${d.tilt != null ? (d.tilt * 100 >= 0 ? '+' : '') + (d.tilt * 100).toFixed(2) + ' pts' : '–'}</b>Related events, last hour</div>
      <div class="src">${d.pulse ? esc(d.pulse.src) : ''}</div>
    </div>
    <div class="subhead"><h3>Outlook</h3></div>
    ${outlook}
    <div class="subhead">
      <h3>Related markets</h3>
      <div class="filters">${f('', 'All')} ${f('direct', 'Direct')} ${f('sector', 'Sector')} ${f('macro', 'Macro')}
        <select id="sortBy" aria-label="Sort">
          <option value="score">Biggest movers</option><option value="rho">Correlation</option>
          <option value="vol">24h volume</option><option value="close">Closing soonest</option>
        </select>
        <button class="link" id="removeAsset">Remove ${d.sym}</button>
      </div>
    </div>
    <div class="table-scroll"><table class="markets">
      <thead><tr><th>Market</th><th style="text-align:left">Link</th><th>Yes</th><th>Bid / ask</th><th>1 min</th><th>5 min</th><th>1 hour</th><th>24 hours</th>
      <th title="Correlation of minute-by-minute probability changes with ${esc(d.priceSym)} returns over the last 3 hours">Corr.</th><th>Vol 24h</th><th>Closes in</th></tr></thead>
      <tbody>${rows.slice(0, 150).map(r => `<tr>
        <td><a href="${kalshiUrl(r.series)}" target="_blank" rel="noopener">${esc(label(r))}</a></td>
        <td class="kind">${r.tier[0].toUpperCase() + r.tier.slice(1)}</td>
        <td class="num"><b>${prob(r.p)}</b></td>
        <td class="num muted">${r.bid != null ? Math.round(r.bid * 100) : '–'} / ${r.ask != null ? Math.round(r.ask * 100) : '–'}</td>
        <td class="num">${pts(r.d1)}</td><td class="num">${pts(r.d5)}</td><td class="num">${pts(r.d60)}</td><td class="num">${pts(r.d24)}</td>
        <td class="num">${r.rho == null ? '<span class="muted">–</span>' : signed(r.rho, 2)}${r.lead != null && Math.abs(r.lead) > .25 && Math.abs(r.lead) > Math.abs(r.rho ?? 0) ? ' <span class="muted" title="Moves about a minute before the price">leads</span>' : ''}</td>
        <td class="num">${Math.round(r.vol24).toLocaleString()}</td>
        <td class="num muted">${until(r.close)}</td></tr>`).join('') || '<tr><td colspan="11" class="empty">No markets yet. Discovery runs every 30 seconds.</td></tr>'}</tbody>
    </table></div>`;
  $('#sortBy').value = sortBy;
}
$('#detail').addEventListener('click', async e => {
  const a = e.target.closest('a[data-filter]');
  if (a) { e.preventDefault(); filter = a.dataset.filter; renderDetail(); return; }
  if (e.target.id === 'removeAsset' && detail) {
    const sym = detail.sym;
    await post({ sym, remove: true }); toast(`Removed ${sym}`);
    selected = null; detail = null; $('#detail').innerHTML = '';
  }
});
$('#detail').addEventListener('change', e => { if (e.target.id === 'sortBy') { sortBy = e.target.value; renderDetail(); } });

// ─── feeds ────────────────────────────────────────────────────
function renderFeeds() {
  $('#wire').innerHTML = state.feed.slice(0, 25).map(f => {
    const id = f.ticker + f.t, fresh = !seenWire.has(id); seenWire.add(id);
    return `<li class="${fresh && state.booted ? 'new' : ''}">
      <a href="${kalshiUrl(f.series)}" target="_blank" rel="noopener">${esc(label(f))}</a>
      <div class="meta">${prob(f.from)} → <b>${prob(f.to)}</b> (${pts(f.d)})${f.assets.length ? ' · ' + f.assets.join(', ') : ''} · ${ago(f.t)}</div></li>`;
  }).join('') || '<li class="empty">No large moves yet.</li>';

  const best = new Map();
  for (const a of state.book) for (const r of a.movers) {
    const cur = best.get(r.event);
    if (!cur || r.score > cur.score) best.set(r.event, { ...r, syms: new Set([...(cur ? cur.syms : []), a.sym]) });
    else cur.syms.add(a.sym);
  }
  const top = [...best.values()].sort((a, b) => b.score - a.score).slice(0, 15);
  $('#movers').innerHTML = top.map(r => `<li>
      <a href="${kalshiUrl(r.series)}" target="_blank" rel="noopener">${esc(label(r))}</a>
      <div class="meta"><b>${prob(r.p)}</b> · 5m ${pts(r.d5)} · 1h ${pts(r.d60)} · ${[...r.syms].join(', ')}</div></li>`).join('')
    || '<li class="empty">Collecting price history…</li>';
}

// ─── live stream ──────────────────────────────────────────────
function renderStatus() {
  if (!state) return;
  const live = Date.now() - state.t < 15000;
  $('#status').textContent = `${live ? 'Live' : 'Reconnecting'} · updated ${ago(state.t)} · ${state.markets.toLocaleString()} markets, refreshing every ${(state.pollMs / 1000).toFixed(1)}s · ${state.auth ? `your API key (${state.auth})` : 'public API'}${state.booted ? '' : ' · starting up'}`;
  $('#keyBtn').textContent = state.auth ? 'API key' : 'Faster updates';
}
function connect() {
  const es = new EventSource('/api/stream');
  es.onmessage = e => {
    state = JSON.parse(e.data);
    if (!selected || !state.book.find(a => a.sym === selected)) selected = state.book[0] && state.book[0].sym;
    renderStatus(); renderWatch(); renderFeeds(); loadDetail();
  };
}
setInterval(renderStatus, 1000);

// ─── adding symbols ───────────────────────────────────────────
async function post(b) { const r = await fetch('/api/book', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return r.json(); }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 3500); }
let universe = [];
async function loadUniverse() {
  universe = await (await fetch('/api/universe')).json();
  $('#universe').innerHTML = universe.map(u => `<option value="${u.sym}">${esc(u.name)} (${u.cls})</option>`).join('');
}
$('#addForm').onsubmit = async e => {
  e.preventDefault();
  const sym = $('#addSym').value.trim().toUpperCase(); if (!sym) return;
  if (!universe.find(u => u.sym === sym)) { $('#cSym').textContent = sym; $('#cName').value = ''; $('#customDlg').showModal(); return; }
  const r = await post({ sym }); $('#addSym').value = '';
  toast(r.ok ? `Added ${sym}. Scanning ${r.series} series.` : r.error);
};
$('#cCancel').onclick = () => $('#customDlg').close();
$('#customForm').onsubmit = async e => {
  e.preventDefault();
  const sym = $('#cSym').textContent;
  const r = await post({ sym, name: $('#cName').value, kw: $('#cKw').value || undefined, sector: $('#cSector').value, proxy: $('#cProxy').value.toUpperCase() });
  $('#customDlg').close(); $('#addSym').value = '';
  toast(r.ok ? `Tracking ${sym} through ${r.series} series.` : r.error);
};
$('#cSector').innerHTML = ['index', 'bigtech', 'semis', 'software', 'banks', 'payments', 'pharma', 'energy', 'metals', 'retail', 'staples', 'autos', 'media', 'telecom', 'defense', 'industrial', 'housing', 'utilities', 'crypto', 'intl', 'fx'].map(s => `<option>${s}</option>`).join('');

loadUniverse();
connect();

// ─── API key ──────────────────────────────────────────────────
async function openKey() {
  $('#keyMsg').textContent = ''; $('#keyMsg').className = 'note';
  const k = await (await fetch('/api/key')).json();
  $('#keyState').textContent = k.active
    ? `Using key ${k.keyId} (${k.tier} tier): up to ${k.rps} requests/s, refreshing every ${(k.pollMs / 1000).toFixed(2)}s. Paste a new key to replace it.`
    : (k.error || '');
  $('#keyRemove').hidden = !k.active;
  const locked = !k.canEdit;
  ['#keyId', '#keyPem', '#keyFile', '#keySave'].forEach(s => $(s).disabled = locked);
  if (locked) { $('#keyMsg').textContent = 'Keys can only be added from the computer running this server.'; }
  $('#keyDlg').showModal();
}
$('#keyBtn').onclick = openKey;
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
