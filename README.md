# Kalshi Pulse

Live probability feed for tradeable assets, built on Kalshi's public REST API (no API key needed).
For each asset in your book it finds every related Kalshi market, streams the probabilities, ranks the biggest movers, measures how each one correlates with the asset's price, and shows the market-implied chance that the price moves up over the next hour, day, week and month.

```
node server.js            # Node 18+, no npm install
open http://localhost:8790
```

## What it tracks

| Source | Endpoint | Used for |
|---|---|---|
| 150 Kalshi perps / futures: metals, crypto, ~100 US stocks, S&P/Nasdaq/Russell, FX, oil, gas | `GET /margin/markets` | live price of each asset (price ÷ contract_size) |
| Event markets: gold/silver/copper/BTC/XRP price ladders, Fed, CPI, tariffs, earnings, export controls… | `GET /markets?series_ticker=…`, `GET /markets?tickers=…` | probabilities, deltas, implied prices |
| 1-minute candles (perps and events) | `GET /margin/markets/{t}/candlesticks`, `GET /markets/candlesticks` | backfills 3h of history so correlations work at startup |

Default watchlist (26 assets): gold, silver, copper, platinum, palladium, WTI, Brent, natural gas, BTC, ETH, XRP, SOL, DOGE, BNB, HYPE, LINK, LTC, S&P 500, Nasdaq-100, Russell 2000, EUR/USD, GBP/USD, USD/JPY, USD/CAD, AUD/USD and NVDA. Every other Kalshi perp (all ~150) is listed below them with its live price, change and 3-hour chart; click one to load its related Kalshi events. With an API key, every perp's own Kalshi price markets are tracked live automatically. On-demand assets are dropped after 15 minutes without a viewer. Add anything else from the box at the top:
- **Any Kalshi perp symbol** (AAPL, NVDA, ETH, WTI, USDJPY…) uses its own perp price.
- **Any other ticker** (say F for Ford): give it a name, and it's tracked through events that mention it, priced via a proxy perp (US500 by default).

## How markets get linked to an asset

Each asset is linked to Kalshi *series* in three tiers (see `universe.js`):

- **direct** (weight 1.0): the series is about the asset itself (gold price ladders, "Nvidia EPS", "Tesla deliveries").
- **sector** (0.6): events that move its sector (chip export controls for semis, OPEC for energy, FDA for pharma…).
- **macro** (0.4): Fed, CPI, payrolls, GDP, recession, tariffs, yields.

Discovery re-scans short-dated series every 60 s, others every 5 min. Prices refresh every `POLL_MS` (2 s) using batched ticker requests (200 markets per call). Markets that moved in the last 5 minutes, plus near-the-money direct ones closing within 36 h, refresh every tick; quiet ones are split into 8 rotating slices, so each is refreshed at least every 8 ticks and the load stays even. If the book outgrows the request budget, the interval stretches automatically so discovery still gets about 30% of the requests.

## The numbers

- **Δ1m / Δ5m / Δ15m / Δ1h** are probability changes in points. **Δ24h** comes from Kalshi's `previous_price`.
- **ρ** is the Pearson correlation, over the last 3 h, between a market's minute-by-minute probability changes and the asset's minute log-returns. A **leads** tag means the market's move one minute earlier correlates better with price than its same-minute move.
- **Implied price ladder:** for each expiry (15m, 1h, day, week, month, year), the ladder of "above $X" or range markets becomes a survival curve, forced to be non-increasing. That gives:
  - the **implied median** price;
  - **P↑**, the probability the asset settles above the current perp price.
- **Sentiment (0–100, API only, not shown on the dashboard)**:
  - If a price ladder exists, Sentiment is P↑ on the nearest usable horizon (day first). 50 means neutral, and above 50 means the market prices more upside than downside from here.
  - Otherwise it's an **event tilt**: the liquidity- and relevance-weighted 1 h change of linked markets whose direction against the asset is known (from ρ once learned, else from strike direction), squashed to 0–100.
- **Wire** is any market with volume moving ≥ `ALERT_PTS` (4) points within a minute. These are your headline replacements.
- **Top movers** score = recent move × link weight × liquidity × (1 + |ρ|).

P↑ is withheld when the perp and the ladder clearly track different references (more than 4% apart within a week, 15% beyond, e.g. a front-month gas future vs. Kalshi's settlement price), when the ladder has traded fewer than 100 contracts in 24 h, or when range buckets cover less than 85% of the probability. S&P 500 and Nasdaq-100 ladders are compared against the SPY/QQQ perps, scaled by index ÷ ETF at the most recent Kalshi settlement. The 15-minute markets ask "up vs. the window's open", so they're shown but never drive Sentiment.

## Two looks

- `/`: the classic dashboard (tagged `v1-classic`).
- `/casino/`: a louder take on the same live data, with a dark felt theme, a ticker tape, animated odds, the three hottest assets on a "hot table", and a "jackpot wire" of big moves.

## Faster updates with your own API key

Out of the box Kalshi Pulse uses Kalshi's public API and refreshes about every 2 seconds. To go faster, click **Use Kalshi for faster updates** in the header and paste your own Kalshi API key ID and private key. Kalshi Pulse checks the key with `GET /account/limits`, reads your tier, and then signs every request (RSA-PSS, as Kalshi requires) so it runs at your account's read limit:

| Kalshi tier | Read budget | Kalshi Pulse uses | Refresh |
|---|---|---|---|
| Basic | 20/s | 16/s | 1 s |
| Advanced | 30/s | 24/s | 0.75 s |
| Expert | 60/s | 48/s | 0.5 s |
| Premier | 120/s | 96/s | 0.5 s |
| Prime | 480/s | 384/s | 0.25 s |

No Kalshi account? Sign up at [kalshi.com/p/gift50](https://kalshi.com/p/gift50) with code **gift50**, then create an API key in your account settings.

The key is stored only on the machine running the server, in `credentials.json` (mode 600, git-ignored), and is never sent back to the browser. Kalshi Pulse only reads market data; it never places orders. Keys can only be added from the same machine (localhost) unless you start the server with `ALLOW_REMOTE_KEY=1`. If Kalshi ever rejects the key, the server drops back to the public API automatically.

## Config (env vars)

| var | default | |
|---|---|---|
| `PORT` | 8790 | |
| `HOST` | 127.0.0.1 | set `0.0.0.0` on a server (put auth/a firewall in front) |
| `POLL_MS` | 2000 | price refresh interval without a key |
| `RPS` | 5 | max Kalshi requests/second without a key (Kalshi's anonymous limit is about 5/s) |
| `ALLOW_REMOTE_KEY` | off | set to `1` to allow adding an API key from a non-localhost browser |
| `ALERT_PTS` | 4 | 1-minute move that hits the Wire |
| `KALSHI_API` | `https://api.elections.kalshi.com/trade-api/v2` | |

Your book is saved to `book.json`.

## API

- `GET /api/stream`: Server-Sent Events, one full snapshot per tick
- `GET /api/state`: the same snapshot, once
- `GET /api/asset/:sym`: every linked market for one asset
- `GET /api/universe`: all perp symbols
- `GET /api/key`: whether a key is active, and its tier (never the key itself)
- `POST /api/key` `{keyId, pem}` | `{remove:true}`: add or remove your key (localhost only)
- `POST /api/book` `{sym}` | `{sym, name, kw?, proxy?, sector?}` | `{sym, remove:true}`

## Deploying (EC2)

Kalshi is hosted in AWS us-east-1, so an instance there is closest. Run it under systemd or pm2 with `HOST=0.0.0.0`, and keep the port behind a security group or reverse proxy with auth.

To go below about 1 s latency, switch the price poll to Kalshi's authenticated WebSocket (`ticker` / `orderbook_delta` channels). Discovery and correlation code stays the same.
