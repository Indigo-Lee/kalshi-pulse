// Kalshi Pulse — live probability feed for tradeable assets.
// Zero dependencies. Node 18+.   node server.js   →  http://localhost:8787

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const U = require('./universe');

const API = process.env.KALSHI_API || 'https://api.elections.kalshi.com/trade-api/v2';
const PORT = +process.env.PORT || 8790;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_POLL_MS = +process.env.POLL_MS || 2000; // price refresh without a key
const PUBLIC_RPS = +process.env.RPS || 5;              // Kalshi's anonymous limit is about 5 req/s; bursts above it get 429s
let POLL_MS = PUBLIC_POLL_MS, RPS = PUBLIC_RPS;
const CRED_FILE = path.join(__dirname, 'credentials.json');
const ALLOW_REMOTE_KEY = process.env.ALLOW_REMOTE_KEY === '1';
// Kalshi read budgets per tier (requests/s at the default 10-token cost), and the
// refresh interval we aim for on each. We use 80% of the budget to leave headroom.
const TIERS = {
  basic:    { rps: 20,  poll: 1000 },
  advanced: { rps: 30,  poll: 750 },
  expert:   { rps: 60,  poll: 500 },
  premier:  { rps: 120, poll: 500 },
  prime:    { rps: 480, poll: 250 },
};
const ALERT_PTS = +process.env.ALERT_PTS || 4;      // 1-min move (prob points) that becomes a feed alert
const BOOK_FILE = path.join(__dirname, 'book.json');
// Fully tracked by default: everything Kalshi lists recurring price markets for, plus NVDA.
// Every other perp still shows in the watchlist (price, change, chart) and is tracked on demand when opened.
const DEFAULT_BOOK = ['GOLD', 'SILVER', 'COPPER', 'PLATINUM', 'PALLADIUM', 'WTI', 'BRENT', 'HHGAS',
  'BTC', 'ETH', 'XRP', 'SOL', 'DOGE', 'BNB', 'HYPE', 'LINK', 'LTC',
  'US500', 'USTECH100', 'US2000', 'EURUSD', 'GBPUSD', 'USDJPY', 'USDCAD', 'AUDUSD', 'NVDA'];

const now = () => Date.now();
const minute = t => Math.floor(t / 60000);
const num = v => (v === undefined || v === null || v === '' ? null : +v);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ─── Rate-limited Kalshi client (two priorities: prices first) ────────────
const queues = [[], []];
let tokens = RPS, pausedUntil = 0, reqCount = 0, errCount = 0, limited = 0;
// Without a key, keep the bucket shallow so requests go out evenly instead of in bursts.
setInterval(() => { tokens = Math.min(creds ? RPS : 2, tokens + RPS / 10); drain(); }, 100);
let served = 0;
function drain() {
  while (tokens >= 1 && now() >= pausedUntil) {
    // every 4th slot goes to background work so discovery never starves
    const bg = queues[1].length && (++served % 4 === 0 || !queues[0].length);
    const job = bg ? queues[1].shift() : queues[0].shift();
    if (!job) return;
    tokens--; job();
  }
}
function kalshi(p, prio = 1, tries = 3) {
  return new Promise((resolve, reject) => {
    queues[prio].push(async () => {
      reqCount++;
      try {
        const r = await fetch(API + p, { headers: authHeaders('GET', p), signal: AbortSignal.timeout(15000) });
        if (r.status === 401 && creds) {   // key revoked or wrong: fall back to the public API
          keyError = 'Kalshi rejected the API key. Running on the public API.'; useKey(null);
          return resolve(kalshi(p, prio, tries));
        }
        if (r.status === 429) {          // back off and retry without burning a try
          limited++;
          pausedUntil = now() + 1200; tokens = 0;
          return resolve(kalshi(p, prio, tries));
        }
        if (!r.ok) throw new Error(`${r.status} ${p.slice(0, 80)}`);
        resolve(await r.json());
      } catch (e) {
        errCount++;
        if (tries > 1) setTimeout(() => resolve(kalshi(p, prio, tries - 1)), 500);
        else reject(e);
      }
    });
    drain();
  });
}

// ─── Optional user API key (RSA-PSS signed requests) ──────────────────────
// The key never leaves this server: it is kept in memory and in credentials.json
// (git-ignored, mode 600), and is never sent back to the browser.
let creds = null, keyError = null;
function sign(c, method, p) {
  const ts = String(Date.now());
  const pathOnly = new URL(API + p).pathname;          // Kalshi signs path without the query string
  const sig = crypto.sign('sha256', Buffer.from(ts + method + pathOnly), {
    key: c.key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST,
  }).toString('base64');
  return { 'KALSHI-ACCESS-KEY': c.keyId, 'KALSHI-ACCESS-TIMESTAMP': ts, 'KALSHI-ACCESS-SIGNATURE': sig };
}
function authHeaders(method, p) {
  return creds ? { accept: 'application/json', ...sign(creds, method, p) } : { accept: 'application/json' };
}
function useKey(c) {
  creds = c;
  const t = c && TIERS[c.tier];
  RPS = t ? Math.floor(t.rps * 0.8) : PUBLIC_RPS;
  POLL_MS = t ? Math.min(PUBLIC_POLL_MS, t.poll) : PUBLIC_POLL_MS;
  tokens = Math.min(tokens, RPS);
  if (c) keyError = null;
  autoTrack();
  log(c ? `API key active (${c.tier}): ${RPS} req/s, refresh every ${POLL_MS} ms` : `public API: ${RPS} req/s, refresh every ${POLL_MS} ms`);
}
// With an API key there's budget to track every perp's own Kalshi price markets live
// (direct series only, so the load stays proportional). Without one, those rows stay price-only.
function autoTrack() {
  if (!perps.size) return;
  let changed = false;
  if (creds) { for (const sym of perps.keys()) if (!book.has(sym)) { buildAsset(sym, true); changed = true; } }
  else for (const [sym, a] of book) if (a.auto) { book.delete(sym); changed = true; }
  if (!changed) return;
  relink();
  if (booted) discoveryLoop().then(backfill).then(refreshCorr).catch(() => {});
}
// Validate a key against Kalshi and read its tier from GET /account/limits.
async function checkKey(keyId, pem) {
  let key;
  try { key = crypto.createPrivateKey(pem); } catch { throw new Error('That private key could not be read. Paste the full PEM file, including the BEGIN/END lines.'); }
  const c = { keyId, key };
  const p = '/account/limits';
  const r = await fetch(API + p, { headers: { accept: 'application/json', ...sign(c, 'GET', p) }, signal: AbortSignal.timeout(10000) });
  if (r.status === 401) throw new Error('Kalshi did not accept this key. Check the key ID and that the private key belongs to it.');
  if (!r.ok) throw new Error(`Kalshi returned ${r.status} while checking the key.`);
  const body = JSON.stringify(await r.json()).toLowerCase();
  const tier = ['prime', 'premier', 'expert', 'advanced', 'basic'].find(t => body.includes(`"${t}"`)) || 'basic';
  return { keyId, key, tier };
}
function loadCreds() {
  try {
    const c = JSON.parse(fs.readFileSync(CRED_FILE, 'utf8'));
    useKey({ keyId: c.keyId, key: crypto.createPrivateKey(c.pem), tier: TIERS[c.tier] ? c.tier : 'basic' });
  } catch (e) { if (e.code !== 'ENOENT') log('credentials.json unreadable, using public API'); }
}
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

// ─── State ────────────────────────────────────────────────────────────────
const series = new Map();     // ticker → {ticker,title,category,frequency}
const perps = new Map();      // sym → {ticker,title,cls,cs,spot,ticks,mins,...}
const markets = new Map();    // ticker → market state
const seriesSeen = new Map(); // series ticker → {at, tickers:Set, empty}
const book = new Map();       // sym → asset {def, links: Map(series → {tier, rel}), pulse, pulseTicks}
const feed = [];              // recent big moves (headline replacements)
const needCandles = new Set();
let lastTick = 0, tickMs = 0, booted = false, bootAt = Date.now(), effPoll = POLL_MS, lastBatch = 0;

function loadBook() {
  try { return JSON.parse(fs.readFileSync(BOOK_FILE, 'utf8')); } catch { return { syms: DEFAULT_BOOK, custom: {} }; }
}
let bookCfg = loadBook();
function saveBook() { fs.writeFileSync(BOOK_FILE, JSON.stringify(bookCfg, null, 2)); }

// ─── Time-series helpers ──────────────────────────────────────────────────
function pushTick(obj, t, v) {
  const tk = obj.ticks;
  const last = tk[tk.length - 1];
  if (!last || last[1] !== v || t - last[0] > 30000) tk.push([t, v]);
  while (tk.length && tk[0][0] < t - 3 * 3600e3) tk.shift();
  obj.mins.set(minute(t), v);
  if (obj.mins.size > 400) { const cut = minute(t) - 360; for (const k of obj.mins.keys()) { if (k < cut) obj.mins.delete(k); else break; } }
}
function valueAt(ticks, t) { // last value at or before t
  let lo = 0, hi = ticks.length - 1, ans = null;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (ticks[mid][0] <= t) { ans = ticks[mid][1]; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}
function delta(obj, ms) {
  const cur = obj.ticks.length ? obj.ticks[obj.ticks.length - 1][1] : null;
  if (cur == null || !obj.ticks.length || obj.ticks[0][0] > now() - ms) return null;
  const past = valueAt(obj.ticks, now() - ms);
  return past == null ? null : cur - past;
}
function minuteSeries(obj, from, to) { // forward-filled minute closes
  const out = []; let last = null;
  for (let m = from; m <= to; m++) { if (obj.mins.has(m)) last = obj.mins.get(m); out.push(last); }
  return out;
}
function pearson(x, y) {
  const n = x.length; if (n < 20) return null;
  let sx = 0, sy = 0; for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
  const mx = sx / n, my = sy / n; let a = 0, bx = 0, by = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; a += dx * dy; bx += dx * dx; by += dy * dy; }
  return bx > 0 && by > 0 ? a / Math.sqrt(bx * by) : null;
}
// ρ between minute changes in a market's probability and the asset's log returns.
// Also a lead version: does the market move one minute *before* price?
function correlate(mk, px) {
  const to = minute(now()) - 1, from = to - 180;
  const a = minuteSeries(mk, from, to), b = minuteSeries(px, from, to);
  const dq = [], r = [], dqLag = [], rLead = [];
  let moves = 0;
  for (let i = 2; i < a.length; i++) {
    if (a[i] == null || a[i - 1] == null || b[i] == null || b[i - 1] == null || b[i - 1] <= 0) continue;
    const d = a[i] - a[i - 1], ret = Math.log(b[i] / b[i - 1]);
    dq.push(d); r.push(ret); if (d !== 0) moves++;
    if (a[i - 2] != null) { dqLag.push(a[i - 1] - a[i - 2]); rLead.push(ret); }
  }
  if (moves < 4) return { rho: null, lead: null, n: dq.length };
  return { rho: pearson(dq, r), lead: pearson(dqLag, rLead), n: dq.length };
}

// ─── Market parsing ───────────────────────────────────────────────────────
function probOf(m) {
  const b = num(m.yes_bid_dollars), a = num(m.yes_ask_dollars), l = num(m.last_price_dollars);
  if (b > 0 && a > 0 && a < 1 && a - b <= 0.15) return (a + b) / 2;
  if (b > 0 && a >= 1) return b;               // only bids: bid is the floor
  if (a > 0 && a < 1 && !b) return l > 0 && l <= a ? l : a / 2; // only asks
  if (l > 0) return l;
  return null;
}
function updateMarket(m, seriesTicker) {
  let mk = markets.get(m.ticker);
  if (!mk) {
    mk = { ticker: m.ticker, series: seriesTicker, ticks: [], mins: new Map(), assets: new Map() };
    markets.set(m.ticker, mk);
    needCandles.add(m.ticker);
  }
  if (seriesTicker) mk.series = seriesTicker;
  Object.assign(mk, {
    event: m.event_ticker, title: m.title, yes: m.yes_sub_title, strikeType: m.strike_type,
    floor: num(m.floor_strike), cap: num(m.cap_strike), close: Date.parse(m.close_time),
    bid: num(m.yes_bid_dollars), ask: num(m.yes_ask_dollars), last: num(m.last_price_dollars),
    prev: num(m.previous_price_dollars), vol24: num(m.volume_24h_fp) || 0, oi: num(m.open_interest_fp) || 0,
    status: m.status,
  });
  const p = probOf(m);
  if (p != null) {
    const before = mk.ticks.length ? mk.ticks[mk.ticks.length - 1][1] : null;
    if (before != null && before !== p) mk.changedAt = now();
    pushTick(mk, now(), p);
    mk.prob = p;
    if (booted && before != null) maybeAlert(mk, before, p);
  }
  return mk;
}
function maybeAlert(mk, before, p) {
  const d1 = delta(mk, 60e3);
  if (d1 == null || Math.abs(d1) * 100 < ALERT_PTS || mk.vol24 < 10) return;
  const recent = feed.find(f => f.ticker === mk.ticker && now() - f.t < 120e3);
  if (recent) { recent.to = p; recent.t = now(); recent.d = d1; return; }
  feed.unshift({ t: now(), ticker: mk.ticker, title: mk.title, yes: mk.yes, series: mk.series, from: p - d1, to: p, d: d1, assets: [...mk.assets.keys()] });
  feed.length = Math.min(feed.length, 200);
}

// ─── Discovery: which series belong to which asset ────────────────────────
async function loadSeries() {
  const d = await kalshi('/series?limit=10000', 0);
  for (const s of d.series || []) series.set(s.ticker, { ticker: s.ticker, title: s.title, category: s.category, frequency: s.frequency, updated: s.last_updated_ts });
  log(`series: ${series.size}`);
}
async function loadPerps(prio = 0) {
  const d = await kalshi('/margin/markets?limit=1000', prio);
  const t = now();
  for (const m of d.markets || []) {
    const sym = U.symFromPerp(m.ticker);
    let p = perps.get(sym);
    if (!p) { p = { sym, ticker: m.ticker, ticks: [], mins: new Map() }; perps.set(sym, p); }
    const cs = +m.contract_size || 1, bid = num(m.bid), ask = num(m.ask), last = num(m.price);
    // Kalshi sends a huge placeholder ask (int64 max) when nobody is offering: only use a sane two-sided quote.
    const px = bid > 0 && ask > bid && ask < bid * 1.2 ? (bid + ask) / 2 : last > 0 ? last : 0;
    Object.assign(p, { title: m.title, cls: m.asset_class, cs, open: m.schedule ? m.schedule.is_open : true, oi: num(m.open_interest_notional_value_dollars), vol24: num(m.volume_24h_notional_value_dollars) });
    if (px > 0) { p.spot = px / cs; if (p.open) pushTick(p, t, p.spot); } // while closed, keep the last session's history instead of a flat line
  }
}

function linksFor(def, directOnly = false) {
  const links = new Map();
  const add = (tk, tier, rel) => { const cur = links.get(tk); if (!cur || cur.rel < rel) links.set(tk, { tier, rel }); };
  const secRe = U.SECTORS[def.sector];
  const sectorHits = [], macroHits = [];
  for (const s of series.values()) {
    if (U.JUNK.test(s.ticker)) continue;
    const text = `${s.title}`;
    if (U.CATS.direct.has(s.category) && (def.kw.test(text) || (def.tk && def.tk.test(s.ticker)))) { add(s.ticker, 'direct', 1); continue; }
    if (directOnly) continue;
    if (secRe && U.CATS.sector.has(s.category) && secRe.test(text)) sectorHits.push(s);
    else if (U.CATS.macro.has(s.category) && U.MACRO.test(text)) macroHits.push(s);
  }
  // Keep the freshest few dozen sector/macro series; liquidity filters later.
  const fresh = (a, b) => String(b.updated || '').localeCompare(String(a.updated || ''));
  sectorHits.sort(fresh).slice(0, 40).forEach(s => add(s.ticker, 'sector', 0.6));
  macroHits.sort(fresh).slice(0, 50).forEach(s => add(s.ticker, 'macro', 0.4));
  return links;
}

function buildAsset(sym, auto = false) {
  const custom = (bookCfg.custom || {})[sym];
  const perp = perps.get(sym);
  if (!perp && !custom) return null;
  const def = U.assetDef(sym, perp, custom);
  def.priceSym = perp ? sym : (custom.proxy || 'US500');
  const a = book.get(sym) || { pulseTicks: [], mins: new Map(), ticks: [] };
  Object.assign(a, { def, links: linksFor(def, auto || a.auto) });
  if (auto) a.auto = true;
  book.set(sym, a);
  return a;
}

// Pull open markets for each linked series. Short-dated series refresh fast.
async function discoverSeries(tk) {
  const s = series.get(tk) || {};
  const out = new Set(); let cursor = '', pages = 0;
  do {
    const d = await kalshi(`/markets?series_ticker=${encodeURIComponent(tk)}&status=open&limit=1000${cursor ? '&cursor=' + cursor : ''}`, 1);
    for (const m of d.markets || []) {
      const p = probOf(m), v = num(m.volume_24h_fp) || 0, oi = num(m.open_interest_fp) || 0;
      // skip dead tails: near-certain strikes that never move just cost polling
      if (p == null || !((p >= 0.02 && p <= 0.98 && (v > 0 || oi > 0 || (p > 0.05 && p < 0.95))) || v >= 500)) continue;
      updateMarket(m, tk);
      out.add(m.ticker);
    }
    cursor = d.cursor; pages++;
  } while (cursor && pages < 3);
  // Cap huge ladders: keep the most informative strikes.
  let keep = [...out].map(t => markets.get(t));
  if (keep.length > 40) {
    keep.sort((a, b) => score(b) - score(a));
    for (const mk of keep.slice(40)) { out.delete(mk.ticker); dropMarket(mk.ticker); }
    function score(mk) { return (1 - Math.abs(mk.prob - 0.5) * 2) * 2 + Math.log10(1 + mk.vol24) / 3 + (mk.close - now() < 864e5 ? 1 : 0); }
  }
  const prev = seriesSeen.get(tk);
  if (prev) for (const t of prev.tickers) if (!out.has(t)) dropMarket(t);
  seriesSeen.set(tk, { at: now(), tickers: out, empty: out.size === 0, fast: /15M|H$|HOURLY|D$/.test(tk) || s.frequency === 'hourly' || s.frequency === 'daily' });
}
function dropMarket(t) { markets.delete(t); needCandles.delete(t); }

function wantedSeries() {
  const all = new Map();
  for (const a of book.values()) for (const [tk, l] of a.links) all.set(tk, Math.max(all.get(tk) || 0, l.rel));
  return all;
}
let discovering = false;
async function discoveryLoop(limit = 250) {
  if (discovering) return; discovering = true;
  try {
    const want = wantedSeries();
    const due = [...want.keys()].filter(tk => {
      const s = seriesSeen.get(tk);
      if (!s) return true;
      const age = now() - s.at;
      return s.empty ? age > 15 * 60e3 : s.fast ? age > 60e3 : age > 5 * 60e3;
    });
    // never-seen first, then direct > sector > macro, recurring (ladders) before one-offs
    const rank = tk => (seriesSeen.has(tk) ? 0 : 10) + want.get(tk) * 4 + ((series.get(tk) || {}).frequency === 'one_off' ? 0 : 2);
    due.sort((a, b) => rank(b) - rank(a));
    await Promise.all(due.slice(0, limit).map(tk => discoverSeries(tk).catch(e => log('discover', tk, e.message))));
    if (due.length) log(`discovery: ${Math.min(due.length, limit)} series refreshed, ${markets.size} markets`);
    for (const tk of [...seriesSeen.keys()]) if (!want.has(tk)) { for (const t of seriesSeen.get(tk).tickers) dropMarket(t); seriesSeen.delete(tk); }
    relink();
  } finally { discovering = false; }
}
function relink() {
  for (const mk of markets.values()) mk.assets.clear();
  for (const [sym, a] of book) {
    for (const [tk, l] of a.links) {
      const s = seriesSeen.get(tk); if (!s) continue;
      for (const t of s.tickers) { const mk = markets.get(t); if (mk) mk.assets.set(sym, l); }
    }
  }
}

// ─── History bootstrap (1-min candles) so ρ works right away ──────────────
async function backfill(allPerps = false) {
  const end = Math.floor(now() / 1000), start = end - 3 * 3600;
  const bookPerps = [...book.values()].map(a => perps.get(a.def.priceSym)).filter(Boolean);
  for (const p of allPerps ? [...perps.values()] : bookPerps) {
    if (!p || p.backfilled) continue;
    p.backfilled = true;
    try {
      const from = p.open ? start : end - 80 * 3600; // closed (weekend): reach back to the last session (API max is 5000 candles)
      const d = await kalshi(`/margin/markets/${p.ticker}/candlesticks?start_ts=${from}&end_ts=${end}&period_interval=1`, 1);
      const got = [];
      for (const c of d.candlesticks || []) { const v = num(c.price && c.price.close); if (v > 0) got.push([Math.floor(c.end_period_ts / 60) - 1, v / p.cs]); }
      for (const [m, v] of got.slice(-360)) p.mins.set(m, v);
      p.mins = new Map([...p.mins.entries()].sort((x, y) => x[0] - y[0]));
    } catch (e) { log('perp candles', p.ticker, e.message); }
  }
  const batch = [...needCandles].filter(t => markets.has(t)).slice(0, 400);
  for (let i = 0; i < batch.length; i += 25) {
    const chunk = batch.slice(i, i + 25);
    chunk.forEach(t => needCandles.delete(t));
    try {
      const d = await kalshi(`/markets/candlesticks?market_tickers=${chunk.join(',')}&start_ts=${start}&end_ts=${end}&period_interval=1`, 1);
      for (const row of d.markets || []) {
        const mk = markets.get(row.market_ticker || row.ticker); if (!mk) continue;
        for (const c of row.candlesticks || []) {
          const b = num(c.yes_bid && c.yes_bid.close_dollars), a = num(c.yes_ask && c.yes_ask.close_dollars), l = num(c.price && c.price.close_dollars);
          const v = b > 0 && a > 0 && a < 1 && a - b <= .15 ? (a + b) / 2 : l > 0 ? l : null;
          const m = Math.floor(c.end_period_ts / 60) - 1;
          if (v != null && !mk.mins.has(m)) mk.mins.set(m, v);
        }
        mk.mins = new Map([...mk.mins.entries()].sort((x, y) => x[0] - y[0]));
      }
    } catch (e) { log('candles', e.message); }
  }
}

// ─── Live price polling ───────────────────────────────────────────────────
// Active markets (recently moved, or short-dated direct ones) refresh every tick;
// quiet ones every 4th tick. Keeps the feed fast with a large book.
let tickNo = 0;
function isHot(mk) {
  if (now() - (mk.changedAt || 0) < 5 * 60e3) return true;
  // near-the-money strikes of the asset's own short-dated price markets
  if (mk.prob > 0.03 && mk.prob < 0.97 && mk.close - now() < 36 * 3600e3)
    for (const l of mk.assets.values()) if (l.rel === 1) return true;
  return false;
}
async function poll() {
  const t0 = now();
  // Active markets every tick; quiet ones in 8 rotating slices, so the load is even
  // and every market is still refreshed at least every 8 ticks.
  const slice = tickNo++ % 8;
  const tickers = [];
  let i = 0;
  for (const mk of markets.values()) { if (isHot(mk) || i % 8 === slice) tickers.push(mk.ticker); i++; }
  lastBatch = tickers.length;
  const jobs = [loadPerps(0)];
  for (let i = 0; i < tickers.length; i += 200) {
    const chunk = tickers.slice(i, i + 200);
    jobs.push(kalshi(`/markets?tickers=${chunk.join(',')}&limit=1000`, 0).then(d => {
      const got = new Set();
      for (const m of d.markets || []) { got.add(m.ticker); if (m.status === 'active' || m.status === 'open') updateMarket(m); else dropMarket(m.ticker); }
      for (const t of chunk) if (!got.has(t)) dropMarket(t);
    }).catch(e => log('poll', e.message)));
  }
  // Don't let one slow request hold up the whole feed: late results still land on the next tick.
  await Promise.race([Promise.all(jobs), new Promise(r => setTimeout(r, Math.max(6000, POLL_MS * 3)))]);
  for (const [t, mk] of markets) if (mk.close && mk.close < now()) dropMarket(t);
  computePulses();
  tickMs = now() - t0; lastTick = now();
  broadcast();
}

// ─── Implied distributions & the Pulse index ─────────────────────────────
const TOUCH = /MAX|MIN|HIGH|LOW|HIT|ATH|ABOVE.*BY|BY$|TOUCH|FLIP|VS|EVENT|DIR|POS|YEAR|EOY|THRESHOLD|PRICE$|DIFFICULTY|HASH|ETF|FLOW|SUPPLY|CAP$|DOM/;
function ladder(ms) {
  const between = ms.filter(m => m.strikeType === 'between' && m.floor != null && m.cap != null);
  let pts = [];
  if (between.length >= 3) {
    between.sort((a, b) => a.floor - b.floor);
    // Range buckets only describe the distribution if they cover (nearly) all of it.
    const tot = between.reduce((s, m) => s + m.prob, 0);
    if (tot < 0.85 || tot > 1.2) return null;
    let cum = 0;
    for (const m of between) { cum += m.prob / tot; pts.push({ k: m.cap, p: 1 - cum }); }
    pts.unshift({ k: between[0].floor, p: 1 });
  } else {
    for (const m of ms) {
      if (/greater/.test(m.strikeType) && m.floor != null) pts.push({ k: m.floor, p: m.prob });
      else if (/less/.test(m.strikeType) && m.cap != null) pts.push({ k: m.cap, p: 1 - m.prob });
    }
  }
  if (!pts.length) return null;
  pts.sort((a, b) => a.k - b.k);
  for (let i = 1; i < pts.length; i++) pts[i].p = Math.min(pts[i].p, pts[i - 1].p); // survival is non-increasing
  const surv = x => {
    if (pts.length === 1) return Math.abs(x / pts[0].k - 1) < 0.003 ? pts[0].p : null;
    if (x < pts[0].k || x > pts[pts.length - 1].k) return null;
    for (let i = 1; i < pts.length; i++) if (x <= pts[i].k) { const a = pts[i - 1], b = pts[i]; return b.k === a.k ? b.p : a.p + (b.p - a.p) * (x - a.k) / (b.k - a.k); }
    return null;
  };
  let median = null;
  for (let i = 1; i < pts.length; i++) if (pts[i - 1].p >= .5 && pts[i].p <= .5) { const a = pts[i - 1], b = pts[i]; median = a.p === b.p ? a.k : a.k + (b.k - a.k) * (a.p - .5) / (a.p - b.p); break; }
  return { pts, surv, median, n: pts.length };
}
const HORIZONS = [['15m', 20 * 60e3], ['1h', 2 * 3600e3], ['day', 36 * 3600e3], ['week', 10 * 864e5], ['month', 45 * 864e5], ['year', Infinity]];
function horizonOf(ms) { for (const [h, lim] of HORIZONS) if (ms <= lim) return h; return 'year'; }

// Index ↔ ETF ratio from Kalshi's own settlement value (no circularity with the ladder).
async function calibrate() {
  for (const a of book.values()) {
    const d = a.def; if (!d.calib || !d.ladderRef) continue;
    const etf = perps.get(d.ladderRef); if (!etf) continue;
    try {
      const r = await kalshi(`/markets?series_ticker=${d.calib}&status=settled&limit=1`, 1);
      const m = (r.markets || [])[0]; if (!m || !(+m.expiration_value > 0)) continue;
      const ts = Math.floor(Date.parse(m.close_time) / 1000);
      const c = await kalshi(`/margin/markets/${etf.ticker}/candlesticks?start_ts=${ts - 300}&end_ts=${ts}&period_interval=1`, 1);
      const last = (c.candlesticks || []).filter(x => x.end_period_ts <= ts).pop();
      const px = last && num(last.price && last.price.close) / etf.cs;
      if (px > 0) { a.ladderMult = +m.expiration_value / px; log(`${d.sym}: ${m.expiration_value} settle ÷ ${d.ladderRef} ${px.toFixed(2)} = ×${a.ladderMult.toFixed(4)}`); }
    } catch (e) { log('calibrate', d.sym, e.message); }
  }
}

function computePulses() {
  const t = now();
  for (const [sym, a] of book) {
    const ref = a.def.ladderRef && a.ladderMult ? perps.get(a.def.ladderRef) : perps.get(a.def.priceSym);
    const spot = ref && ref.spot && ref.spot * (a.def.ladderRef && a.ladderMult ? a.ladderMult : 1);
    a.ladderSpot = spot;
    // Price market closed (weekend/holiday): its last price is stale, so no rise probability.
    a.closed = !!(ref && ref.open === false);
    // group direct markets by event
    const events = new Map();
    for (const mk of markets.values()) {
      const l = mk.assets.get(sym);
      if (!l || l.tier !== 'direct' || mk.prob == null || TOUCH.test(mk.series || '')) continue;
      if (!events.has(mk.event)) events.set(mk.event, []);
      events.get(mk.event).push(mk);
    }
    const byH = {};
    for (const [ev, ms] of events) {
      const L = ladder(ms); if (!L) continue;
      const close = Math.min(...ms.map(m => m.close));
      const h = horizonOf(close - t);
      const liq = ms.reduce((s, m) => s + m.vol24, 0);
      // Ladder must be about the price: implied median within reach of spot.
      if (spot && L.median && Math.abs(spot / L.median - 1) > 0.5) continue;
      let pUp = spot && !a.def.noRise && !a.closed ? L.surv(spot) : null;
      if (h === '15m' && L.n === 1 && !a.closed) pUp = ms[0].prob; // "up vs. window open" market: show as-is
      // Withhold P↑ when the perp and the ladder clearly track different references
      // (futures basis, index scale) or when the ladder has barely traded.
      const tol = ['15m', '1h', 'day', 'week'].includes(h) ? 0.04 : 0.15;
      if (pUp != null && L.median && Math.abs(spot / L.median - 1) > tol) pUp = null;
      // Thin ladder: needs either real 24h volume or at least 3 strikes with live two-sided quotes
      // (a brand-new hourly ladder has no volume yet but is actively quoted).
      const quoted = ms.filter(m => m.bid > 0 && m.ask > 0 && m.ask < 1).length;
      if (pUp != null && L.n > 1 && liq < 100 && quoted < 3) pUp = null;
      const cand = { h, event: ev, series: ms[0].series, close, median: L.median, pUp, n: L.n, liq };
      const cur = byH[h];
      if (!cur || (cand.pUp != null) > (cur.pUp != null) || ((cand.pUp != null) === (cur.pUp != null) && cand.close < cur.close)) byH[h] = cand;
    }
    a.horizons = HORIZONS.map(([h]) => byH[h]).filter(Boolean);
    // Probability history per settlement event, so the UI can show "48% → 52%" and chart the odds live.
    a.phist = a.phist || new Map();
    for (const c of a.horizons) {
      if (c.pUp == null) continue;
      let hs = a.phist.get(c.event);
      if (!hs) a.phist.set(c.event, hs = []);
      const lastP = hs[hs.length - 1];
      if (!lastP || lastP[1] !== c.pUp || t - lastP[0] > 20e3) hs.push([t, c.pUp]);
      while (hs.length && hs[0][0] < t - 3 * 3600e3) hs.shift();
      const ago = ms => { const v = valueAt(hs, t - ms); return v == null ? null : c.pUp - v; };
      c.d15 = ago(15 * 60e3); c.d60 = ago(3600e3);
      c.since = hs[0][0]; c.first = hs[0][1];
      const step = Math.max(1, Math.ceil(hs.length / 90));
      c.hist = hs.filter((x, i) => i % step === 0 || i === hs.length - 1).map(x => [Math.round((x[0] - t) / 1000), Math.round(x[1] * 1000) / 1000]);
    }
    for (const ev of a.phist.keys()) if (!a.horizons.some(c => c.event === ev)) a.phist.delete(ev);
    // Signed event tilt: liquidity- and relevance-weighted 1h move of markets whose
    // direction vs. the asset is known (from ρ once learned, else strike direction).
    let num_ = 0, den = 0;
    for (const mk of markets.values()) {
      const l = mk.assets.get(sym); if (!l) continue;
      const c = mk.corr && mk.corr[sym];
      let sgn = c && c.rho != null && Math.abs(c.rho) > .2 && c.n >= 30 ? Math.sign(c.rho) : 0;
      if (!sgn && l.tier === 'direct') sgn = /greater/.test(mk.strikeType) ? 1 : /less/.test(mk.strikeType) ? -1 : /MAX|HIGH|ABOVE|HIT/.test(mk.series) ? 1 : /MIN|LOW/.test(mk.series) ? -1 : 0;
      const d = delta(mk, 3600e3) ?? delta(mk, 15 * 60e3);
      if (!sgn || d == null) continue;
      const w = l.rel * (0.3 + Math.log10(1 + mk.vol24));
      num_ += w * sgn * d; den += w;
    }
    const tilt = den ? num_ / den : 0;
    const pick = ['day', '1h', 'week', 'month'].map(h => byH[h]).find(x => x && x.pUp != null);
    const HNAME = { '1h': 'next-hour', day: 'next-close', week: 'weekly', month: 'monthly' };
    a.pulse = pick
      ? { v: Math.round(pick.pUp * 1000) / 10, src: `Chance of finishing higher, from Kalshi's ${HNAME[pick.h]} price markets`, h: pick.h }
      : { v: Math.round((50 + 50 * Math.tanh(tilt * 12)) * 10) / 10, src: 'From how related Kalshi events moved in the last hour (no price markets for this asset)' };
    a.tilt = tilt;
    pushTick(a, t, a.pulse.v);
  }
}

function refreshCorr() {
  for (const mk of markets.values()) {
    mk.corr = {};
    for (const sym of mk.assets.keys()) {
      const a = book.get(sym); const p = a && perps.get(a.def.priceSym);
      if (p) mk.corr[sym] = correlate(mk, p);
    }
  }
}

// ─── Snapshot for the UI ──────────────────────────────────────────────────
function rowFor(mk, sym) {
  const l = mk.assets.get(sym), c = (mk.corr && mk.corr[sym]) || {};
  const d1 = delta(mk, 60e3), d5 = delta(mk, 5 * 60e3), d15 = delta(mk, 15 * 60e3), d60 = delta(mk, 3600e3);
  const d24 = mk.prev > 0 ? mk.prob - mk.prev : null;
  const move = Math.max(Math.abs(d1 || 0) * 3, Math.abs(d5 || 0) * 1.8, Math.abs(d15 || 0) * 1.2, Math.abs(d60 || 0), Math.abs(d24 || 0) * .25);
  const liq = 0.4 + 0.6 * Math.min(1, Math.log10(1 + mk.vol24) / 4);
  const score = move * l.rel * liq * (1 + Math.abs(c.rho || 0));
  return {
    ticker: mk.ticker, series: mk.series, event: mk.event, title: mk.title, yes: mk.yes, tier: l.tier, rel: l.rel,
    p: mk.prob, bid: mk.bid, ask: mk.ask, d1, d5, d15, d60, d24, vol24: mk.vol24, oi: mk.oi, close: mk.close,
    rho: c.rho ?? null, lead: c.lead ?? null, n: c.n || 0, score,
  };
}
function assetSnapshot(sym, limit = 30) {
  const a = book.get(sym); if (!a) return null;
  const p = perps.get(a.def.priceSym);
  const rows = [];
  for (const mk of markets.values()) if (mk.assets.has(sym) && mk.prob != null) rows.push(rowFor(mk, sym));
  rows.sort((x, y) => y.score - x.score);
  const corr = rows.filter(r => r.rho != null && r.n >= 30 && r.tier !== 'direct').sort((x, y) => Math.abs(y.rho) - Math.abs(x.rho)).slice(0, 8);
  return {
    sym, name: a.def.name, cls: a.def.cls, noRise: a.def.noRise, sector: a.def.sector, priceSym: a.def.priceSym, proxy: a.def.priceSym !== sym,
    spot: p ? p.spot : null, open: p ? p.open : null, closed: !!a.closed,
    chg: p ? { m1: pct(p, 60e3), m15: pct(p, 15 * 60e3), h1: pct(p, 3600e3) } : null,
    ladderSpot: a.def.ladderRef ? a.ladderSpot : null, ladderRef: a.def.ladderRef && a.ladderMult ? a.def.ladderRef : null,
    pulse: a.pulse, tilt: a.tilt, horizons: a.horizons || [], pulseSpark: a.ticks.slice(-120).map(x => x[1]),
    priceSpark: p ? spark3h(p) : [], temp: !!a.temp,
    pending: [...a.links.keys()].filter(tk => !seriesSeen.has(tk)).length,
    count: rows.length, series: a.links.size, movers: rows.slice(0, limit), correlated: corr,
  };
}
// 3 hours of minute closes, thinned to every 3rd minute (60 points) to keep the stream light.
function endMin(p) { if (p.open !== false || !p.mins.size) return minute(now()); let last = 0; for (const k of p.mins.keys()) last = k; return last; }
function spark3h(p) { const e = endMin(p); return minuteSeries(p, e - 180, e).filter((v, i) => v != null && i % 3 === 0); }
// Perps not being fully tracked: price, change and chart only.
function liteSnapshot(p) {
  return { sym: p.sym, name: (U.META[p.sym] || {}).name || p.title, cls: p.cls, lite: true, spot: p.spot, open: p.open,
    chg: { m1: pct(p, 60e3), m15: pct(p, 15 * 60e3), h1: pct(p, 3600e3) }, priceSpark: spark3h(p) };
}
// % change vs. the price ms ago; uses the backfilled minute history so 1h works right after a restart.
function pct(p, ms) {
  const cur = p.open === false && p.mins.size ? p.mins.get(endMin(p)) : p.spot; if (!cur) return null;
  let past = null;
  const target = endMin(p) - Math.round(ms / 60e3); // closed: change into the last session's close
  for (let m = target; m >= target - 5 && past == null; m--) if (p.mins.has(m)) past = p.mins.get(m);
  if (past == null) { const d = delta(p, ms); if (d != null) past = cur - d; }
  return past > 0 ? cur / past - 1 : null;
}
function snapshot() {
  return {
    t: now(), tickMs, pollMs: effPoll, seriesCount: series.size, polled: lastBatch, auth: creds ? creds.tier : null, keyError, warming: now() - bootAt < 4 * 60e3, markets: markets.size, reqs: reqCount, errs: errCount, limited, queued: [queues[0].length, queues[1].length], booted,
    book: [...book.keys()].map(s => assetSnapshot(s, 12)).filter(Boolean),
    others: [...perps.values()].filter(p => !book.has(p.sym) && p.spot).map(liteSnapshot),
    feed: feed.slice(0, 60),
  };
}

// ─── HTTP + SSE ───────────────────────────────────────────────────────────
const clients = new Set();
function broadcast() {
  if (!clients.size) return;
  const msg = `data: ${JSON.stringify(snapshot())}\n\n`;
  for (const res of clients) res.write(msg);
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
function body(req) { return new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); }); }
function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    clients.add(res); req.on('close', () => clients.delete(res));
    return;
  }
  if (url.pathname === '/api/state') return json(res, 200, snapshot());
  if (url.pathname === '/api/key') {
    if (req.method === 'GET') return json(res, 200, { active: !!creds, tier: creds ? creds.tier : null, keyId: creds ? creds.keyId.slice(0, 4) + '…' + creds.keyId.slice(-4) : null, rps: RPS, pollMs: POLL_MS, canEdit: isLocal(req) || ALLOW_REMOTE_KEY, error: keyError });
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    if (!isLocal(req) && !ALLOW_REMOTE_KEY) return json(res, 403, { error: 'Keys can only be changed from the machine running the server (set ALLOW_REMOTE_KEY=1 to override).' });
    const b = await body(req);
    if (b.remove) { try { fs.unlinkSync(CRED_FILE); } catch {} useKey(null); return json(res, 200, { ok: true, active: false }); }
    const keyId = String(b.keyId || '').trim(), pem = String(b.pem || '').trim();
    if (!/^[0-9a-f-]{20,64}$/i.test(keyId)) return json(res, 400, { error: 'The key ID should look like a UUID, e.g. a1b2c3d4-….' });
    if (!pem.includes('PRIVATE KEY')) return json(res, 400, { error: 'Paste the private key file that Kalshi gave you when you created the key.' });
    try {
      const c = await checkKey(keyId, pem);
      fs.writeFileSync(CRED_FILE, JSON.stringify({ keyId, pem, tier: c.tier }), { mode: 0o600 });
      useKey(c);
      return json(res, 200, { ok: true, active: true, tier: c.tier, rps: RPS, pollMs: POLL_MS });
    } catch (e) { return json(res, 400, { error: e.message }); }
  }
  if (url.pathname === '/api/universe') {
    return json(res, 200, [...perps.values()].map(p => ({ sym: p.sym, name: (U.META[p.sym] || {}).name || p.title, cls: p.cls, spot: p.spot, inBook: book.has(p.sym) })).sort((a, b) => a.cls.localeCompare(b.cls) || a.sym.localeCompare(b.sym)));
  }
  if (url.pathname === '/api/track' && req.method === 'POST') {
    // Track an asset's Kalshi events on demand without adding it to the saved book.
    const sym = String((await body(req)).sym || '').toUpperCase();
    if (!perps.has(sym)) return json(res, 404, { error: 'unknown symbol' });
    if (!book.has(sym)) {
      const a = buildAsset(sym); a.temp = true; a.seen = now();
      discoveryLoop().then(backfill).then(refreshCorr).catch(() => {});
    }
    return json(res, 200, { ok: true });
  }
  if (url.pathname.startsWith('/api/asset/')) {
    const sa = book.get(decodeURIComponent(url.pathname.slice(11)).toUpperCase()); if (sa) sa.seen = now();
    const s = assetSnapshot(decodeURIComponent(url.pathname.slice(11)).toUpperCase(), 500);
    return s ? json(res, 200, s) : json(res, 404, { error: 'not in book' });
  }
  if (url.pathname === '/api/book' && req.method === 'POST') {
    const b = await body(req);
    const sym = String(b.sym || '').toUpperCase().replace(/[^A-Z0-9.]/g, '').replace('.', '');
    if (!sym) return json(res, 400, { error: 'sym required' });
    if (b.remove) {
      book.delete(sym); bookCfg.syms = bookCfg.syms.filter(s => s !== sym); delete (bookCfg.custom || {})[sym];
      saveBook(); relink(); return json(res, 200, { ok: true });
    }
    if (!perps.has(sym)) {
      if (!b.name) return json(res, 400, { error: `${sym} has no Kalshi perp. Give it a name (and optionally a proxy) to track it via events.` });
      bookCfg.custom = bookCfg.custom || {};
      bookCfg.custom[sym] = { name: String(b.name).slice(0, 60), kw: b.kw ? String(b.kw).slice(0, 200) : undefined, proxy: perps.has(String(b.proxy || '').toUpperCase()) ? String(b.proxy).toUpperCase() : 'US500', sector: U.SECTORS[b.sector] ? b.sector : undefined };
    }
    if (!bookCfg.syms.includes(sym)) bookCfg.syms.push(sym);
    if (book.has(sym)) Object.assign(book.get(sym), { temp: false, auto: false });
    saveBook();
    const a = buildAsset(sym);
    json(res, 200, { ok: true, series: a ? a.links.size : 0 });
    discoveryLoop().then(backfill).then(refreshCorr).then(calibrate);
    return;
  }
  if (url.pathname === '/casino') { res.writeHead(301, { location: '/casino/' }); return res.end(); }
  let rel = url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(__dirname, 'public', rel);
  if (!file.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(data);
  });
});

// ─── Boot ─────────────────────────────────────────────────────────────────
async function boot() {
  loadCreds();
  server.listen(PORT, HOST, () => log(`Kalshi Pulse → http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
  await Promise.all([loadSeries(), loadPerps()]);
  log(`perps: ${perps.size}`);
  for (const s of bookCfg.syms) { const a = buildAsset(s); if (a) log(`${s}: ${a.links.size} linked series`); }
  autoTrack();
  await discoveryLoop(350); // direct ladders first; the 30s loop picks up the rest
  log(`tracking ${markets.size} markets across ${seriesSeen.size} series`);
  await backfill(); refreshCorr(); await calibrate();
  booted = true;
  // Poll as often as POLL_MS allows while leaving ~30% of the request budget for discovery.
  const loop = async () => {
    const t = now();
    try { await poll(); } catch (e) { log('tick', e.message); }
    const calls = 1 + Math.ceil(lastBatch / 200);
    effPoll = Math.max(POLL_MS, Math.ceil(calls / (RPS * 0.7) * 1000));
    setTimeout(loop, Math.max(0, effPoll - (now() - t)));
  };
  loop();
  // Log event-loop stalls (also catches the host sleeping), so slow ticks can be told apart from slow API calls.
  let beat = now();
  setInterval(() => { const lag = now() - beat - 1000; if (lag > 2000) log(`stall: event loop paused ${(lag / 1000).toFixed(1)}s`); beat = now(); }, 1000);
  setInterval(() => discoveryLoop().then(backfill).catch(e => log('disc', e.message)), 30e3);
  setInterval(refreshCorr, 20e3);
  backfill(true).catch(() => {});   // 3h charts for every other perp, in the background
  // Drop on-demand assets nobody has looked at for 15 minutes.
  setInterval(() => {
    let dropped = false;
    for (const [sym, a] of book) if (a.temp && now() - a.seen > 15 * 60e3) { book.delete(sym); dropped = true; }
    if (dropped) relink();
  }, 60e3);
  setInterval(() => calibrate().catch(() => {}), 3600e3);
  setInterval(() => loadSeries().then(() => { for (const s of book.keys()) buildAsset(s); }).catch(() => {}), 6 * 3600e3);
}
boot().catch(e => { console.error(e); process.exit(1); });
