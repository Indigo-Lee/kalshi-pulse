// Asset universe: how each tradeable asset maps onto Kalshi event markets.
//
// Every Kalshi perp / future becomes an asset automatically (symbol = ticker minus
// KX…PERP/FUTURE). META adds the human name, a regex for "this event is directly
// about this asset", and a sector so sector-wide events (chip export rules, OPEC,
// FDA, bank capital rules…) get attached too. Assets not in META still work: they
// fall back to matching their symbol.

const S = (re) => re; // readability

const META = {
  // ── Metals ───────────────────────────────────────────────────────────
  GOLD:      { name: 'Gold',      kw: /\bgold\b/i,      tk: /^(KX)?GOLD(?!EN|CARD|MAN)/, sector: 'metals' },
  SILVER:    { name: 'Silver',    kw: /\bsilver\b/i,    tk: /^(KX)?SILVER/, sector: 'metals' },
  COPPER:    { name: 'Copper',    kw: /\bcopper\b/i,    tk: /^(KX)?COPPER/, sector: 'metals' },
  PLATINUM:  { name: 'Platinum',  kw: /\bplatinum\b/i,  tk: /^(KX)?PLAT/,   sector: 'metals' },
  PALLADIUM: { name: 'Palladium', kw: /\bpalladium\b/i, tk: /^(KX)?PALL/,   sector: 'metals' },
  ALUMINUM:  { name: 'Aluminum',  kw: /\balumin(i)?um\b/i, tk: /^(KX)?ALUM/, sector: 'metals' },
  // ── Energy ───────────────────────────────────────────────────────────
  WTI:    { name: 'WTI crude',   kw: /\bWTI\b|crude oil|\boil price|price of oil/i, tk: /^(KX)?(WTI|OIL)/, sector: 'energy' },
  BRENT:  { name: 'Brent crude', kw: /\bbrent\b/i, tk: /^(KX)?BRENT/, sector: 'energy' },
  // The perp is a front-month future; Kalshi's gas ladders settle on a different reference,
  // so comparing the two gives a fake rise probability. Show the ladder, not P(up).
  HHGAS:  { name: 'Natural gas (Henry Hub)', kw: /natural gas|henry hub/i, tk: /^(KX)?(NATGAS|NGAS)/, sector: 'energy', noRise: true },
  TTF:    { name: 'Dutch TTF gas', kw: /\bTTF\b|european gas/i, sector: 'energy' },
  RBOB:   { name: 'RBOB gasoline', kw: /gasoline|gas price|\bAAA\b/i, tk: /^(KX)?(AAAGAS|GAS)/, sector: 'energy' },
  DIESEL: { name: 'Diesel', kw: /\bdiesel\b/i, sector: 'energy' },
  // ── Crypto ───────────────────────────────────────────────────────────
  BTC:   { name: 'Bitcoin',  kw: /\bbitcoin\b|\bBTC\b/i, tk: /^(KX)?BTC/, sector: 'crypto' },
  ETH:   { name: 'Ethereum', kw: /\bethereum\b|\bETH\b/i, tk: /^(KX)?ETH/, sector: 'crypto' },
  XRP:   { name: 'XRP',      kw: /\bXRP\b|\bripple\b/i, tk: /^(KX)?XRP/, sector: 'crypto' },
  SOL:   { name: 'Solana',   kw: /\bsolana\b|\bSOL\b/, tk: /^(KX)?SOL(?!AR)/, sector: 'crypto' },
  DOGE:  { name: 'Dogecoin', kw: /\bdoge(coin)?\b/i, tk: /^(KX)?DOGE/, sector: 'crypto' },
  ADA:   { name: 'Cardano',  kw: /\bcardano\b|\bADA\b/, sector: 'crypto' },
  BNB:   { name: 'BNB',      kw: /\bBNB\b|binance/i, sector: 'crypto' },
  LTC:   { name: 'Litecoin', kw: /\blitecoin\b/i, sector: 'crypto' },
  BCH:   { name: 'Bitcoin Cash', kw: /bitcoin cash/i, sector: 'crypto' },
  LINK:  { name: 'Chainlink', kw: /\bchainlink\b/i, sector: 'crypto' },
  AAVE:  { name: 'Aave', kw: /\baave\b/i, sector: 'crypto' },
  UNI:   { name: 'Uniswap', kw: /\buniswap\b/i, sector: 'crypto' },
  NEAR:  { name: 'NEAR', kw: /\bNEAR protocol\b/i, sector: 'crypto' },
  SUI:   { name: 'Sui', kw: /\bSUI\b/, sector: 'crypto' },
  HYPE:  { name: 'Hyperliquid', kw: /hyperliquid|\bHYPE\b/i, tk: /^(KX)?HYPE/, sector: 'crypto' },
  KSHIB: { name: 'Shiba Inu', kw: /shiba/i, sector: 'crypto' },
  ZEC:   { name: 'Zcash', kw: /\bzcash\b/i, sector: 'crypto' },
  WLD:   { name: 'Worldcoin', kw: /worldcoin|\bWLD\b/i, sector: 'crypto' },
  VVV:   { name: 'Venice', kw: /\bVVV\b/, sector: 'crypto' },
  // ── Indices ──────────────────────────────────────────────────────────
  // Kalshi's US500/US Tech 100 perps are on their own scale, so ladders are compared
  // against the SPY/QQQ perps, scaled by index÷ETF at the last Kalshi settlement.
  US500:     { name: 'S&P 500', kw: /S&P ?500|\bSPX\b/i, tk: /^(KX)?INX/, sector: 'index', ladderRef: 'SPY', calib: 'KXINXU' },
  USTECH100: { name: 'Nasdaq-100', kw: /nasdaq/i, tk: /^(KX)?(NASDAQ100|NDX|NDQ)/, sector: 'index', ladderRef: 'QQQ', calib: 'KXNASDAQ100U' },
  US2000:    { name: 'Russell 2000', kw: /russell ?2000/i, tk: /^(KX)?(RUT|R2K)/, sector: 'index' },
  GERMANY:   { name: 'DAX', kw: /\bDAX\b|germany/i, sector: 'intl' },
  CHINA:     { name: 'China equities', kw: /\bchina\b|hang seng|\bCSI\b/i, sector: 'intl' },
  SPY:       { name: 'SPY (S&P 500 ETF)', kw: /S&P ?500|\bSPX\b|\bSPY\b/i, tk: /^(KX)?INX/, sector: 'index' },
  QQQ:       { name: 'QQQ (Nasdaq-100 ETF)', kw: /nasdaq|\bQQQ\b/i, tk: /^(KX)?(NASDAQ100|NDX|NDQ)/, sector: 'index' },
  // ── FX ───────────────────────────────────────────────────────────────
  EURUSD: { name: 'EUR/USD', kw: /\bEUR\b|\beuro\b(?! ?(cup|league|vision|basket))|\bECB\b|EUR\/USD/i, tk: /^(KX)?EUR(USD)?$/, sector: 'fx' },
  GBPUSD: { name: 'GBP/USD', kw: /\bGBP\b|british pound|\bsterling\b|bank of england/i, tk: /^(KX)?GBP/, sector: 'fx' },
  USDJPY: { name: 'USD/JPY', kw: /\bJPY\b|\byen\b|bank of japan|\bBOJ\b/i, tk: /^(KX)?JPY/, sector: 'fx' },
  USDCAD: { name: 'USD/CAD', kw: /\bCAD\b|canadian dollar|bank of canada/i, sector: 'fx' },
  AUDUSD: { name: 'AUD/USD', kw: /\bAUD\b|australian dollar|\bRBA\b/i, sector: 'fx' },
  EURCHF: { name: 'EUR/CHF', kw: /\bCHF\b|swiss franc|\bSNB\b/i, sector: 'fx' },
  // ── Equities (names are matched case-sensitively) ─────────────────────
  AAPL: { name: 'Apple', kw: /\bApple\b|\biPhone\b|Tim Cook|\bAAPL\b/, sector: 'bigtech' },
  MSFT: { name: 'Microsoft', kw: /\bMicrosoft\b|\bMSFT\b/, sector: 'bigtech' },
  GOOGL:{ name: 'Alphabet', kw: /\bGoogle\b|\bAlphabet\b|\bYouTube\b|\bWaymo\b|\bGemini\b|\bGOOGL?\b/, sector: 'bigtech' },
  AMZN: { name: 'Amazon', kw: /\bAmazon\b|\bAWS\b|\bAMZN\b/, sector: 'bigtech' },
  META: { name: 'Meta', kw: /\bMeta\b|\bFacebook\b|\bInstagram\b|\bZuckerberg\b|\bWhatsApp\b/, sector: 'bigtech' },
  NVDA: { name: 'Nvidia', kw: /\bNvidia\b|\bNVIDIA\b|\bNvdia\b|\bNVDA\b|\bH20\b|\bH200\b|Jensen Huang/, tk: /^(KX)?NVDA/, sector: 'semis' },
  TSLA: { name: 'Tesla', kw: /\bTesla\b|\bTSLA\b|\bRobotaxi\b|\bCybertruck\b/, tk: /^(KX)?TSLA/, sector: 'autos' },
  NFLX: { name: 'Netflix', kw: /\bNetflix\b|\bNFLX\b/, sector: 'media' },
  AMD:  { name: 'AMD', kw: /\bAMD\b|Advanced Micro/, sector: 'semis' },
  AVGO: { name: 'Broadcom', kw: /\bBroadcom\b|\bAVGO\b/, sector: 'semis' },
  INTC: { name: 'Intel', kw: /\bIntel\b|\bINTC\b/, sector: 'semis' },
  MU:   { name: 'Micron', kw: /\bMicron\b/, sector: 'semis' },
  QCOM: { name: 'Qualcomm', kw: /\bQualcomm\b/, sector: 'semis' },
  TXN:  { name: 'Texas Instruments', kw: /Texas Instruments/, sector: 'semis' },
  LRCX: { name: 'Lam Research', kw: /Lam Research/, sector: 'semis' },
  KLAC: { name: 'KLA', kw: /\bKLA\b/, sector: 'semis' },
  AMAT: { name: 'Applied Materials', kw: /Applied Materials/, sector: 'semis' },
  ADI:  { name: 'Analog Devices', kw: /Analog Devices/, sector: 'semis' },
  MRVL: { name: 'Marvell', kw: /\bMarvell\b/, sector: 'semis' },
  ASML: { name: 'ASML', kw: /\bASML\b/, sector: 'semis' },
  TSM:  { name: 'TSMC', kw: /\bTSMC\b|Taiwan Semiconductor/, sector: 'semis' },
  ARM:  { name: 'Arm Holdings', kw: /\bArm Holdings\b|\bARM\b/, sector: 'semis' },
  SKHY: { name: 'SK Hynix', kw: /\bSK ?Hynix\b/i, sector: 'semis' },
  SNDK: { name: 'SanDisk', kw: /\bSan[Dd]isk\b/, sector: 'semis' },
  STX:  { name: 'Seagate', kw: /\bSeagate\b/, sector: 'semis' },
  WDC:  { name: 'Western Digital', kw: /Western Digital/, sector: 'semis' },
  DELL: { name: 'Dell', kw: /\bDell\b/, sector: 'bigtech' },
  IBM:  { name: 'IBM', kw: /\bIBM\b/, sector: 'bigtech' },
  CSCO: { name: 'Cisco', kw: /\bCisco\b/, sector: 'bigtech' },
  ORCL: { name: 'Oracle', kw: /\bOracle\b|\bStargate\b/, sector: 'bigtech' },
  CRM:  { name: 'Salesforce', kw: /\bSalesforce\b/, sector: 'software' },
  ADBE: { name: 'Adobe', kw: /\bAdobe\b/, sector: 'software' },
  PLTR: { name: 'Palantir', kw: /\bPalantir\b/, sector: 'software' },
  CRWD: { name: 'CrowdStrike', kw: /\bCrowdStrike\b/, sector: 'software' },
  PANW: { name: 'Palo Alto Networks', kw: /Palo Alto Networks/, sector: 'software' },
  NET:  { name: 'Cloudflare', kw: /\bCloudflare\b/, sector: 'software' },
  SNOW: { name: 'Snowflake', kw: /\bSnowflake\b/, sector: 'software' },
  APP:  { name: 'AppLovin', kw: /\bAppLovin\b/, sector: 'software' },
  ANET: { name: 'Arista', kw: /\bArista\b/, sector: 'semis' },
  APH:  { name: 'Amphenol', kw: /\bAmphenol\b/, sector: 'industrial' },
  SHOP: { name: 'Shopify', kw: /\bShopify\b/, sector: 'software' },
  SPOT: { name: 'Spotify', kw: /\bSpotify\b/, sector: 'media' },
  UBER: { name: 'Uber', kw: /\bUber\b/, sector: 'autos' },
  BABA: { name: 'Alibaba', kw: /\bAlibaba\b/, sector: 'intl' },
  ANT:  { name: 'Anthropic (pre-IPO)', kw: /\bAnthropic\b|\bClaude\b/, sector: 'bigtech' },
  SPCX: { name: 'SpaceX (pre-IPO)', kw: /\bSpaceX\b|\bStarship\b|\bStarlink\b/, sector: 'industrial' },
  JPM:  { name: 'JPMorgan', kw: /\bJPMorgan\b|\bJP Morgan\b|Jamie Dimon/, sector: 'banks' },
  BAC:  { name: 'Bank of America', kw: /Bank of America/, sector: 'banks' },
  WFC:  { name: 'Wells Fargo', kw: /Wells Fargo/, sector: 'banks' },
  C:    { name: 'Citigroup', kw: /\bCitigroup\b|\bCiti\b/, sector: 'banks' },
  GS:   { name: 'Goldman Sachs', kw: /\bGoldman\b/, sector: 'banks' },
  MS:   { name: 'Morgan Stanley', kw: /Morgan Stanley/, sector: 'banks' },
  SCHW: { name: 'Charles Schwab', kw: /\bSchwab\b/, sector: 'banks' },
  BLK:  { name: 'BlackRock', kw: /\bBlackRock\b/, sector: 'banks' },
  BRKB: { name: 'Berkshire Hathaway', kw: /\bBerkshire\b|\bBuffett\b/, sector: 'banks' },
  V:    { name: 'Visa', kw: /\bVisa (Inc|earnings|revenue|EPS|KPI)\b/, sector: 'payments' },
  MA:   { name: 'Mastercard', kw: /\bMastercard\b/, sector: 'payments' },
  AXP:  { name: 'American Express', kw: /American Express|\bAmex\b/, sector: 'payments' },
  ADP:  { name: 'ADP', kw: /\bADP\b/, sector: 'payments' },
  LLY:  { name: 'Eli Lilly', kw: /\bLilly\b|\bZepbound\b|\bMounjaro\b|orforglipron/, sector: 'pharma' },
  UNH:  { name: 'UnitedHealth', kw: /\bUnitedHealth\b|\bUHC\b/, sector: 'pharma' },
  JNJ:  { name: 'Johnson & Johnson', kw: /Johnson & Johnson|\bJ&J\b/, sector: 'pharma' },
  MRK:  { name: 'Merck', kw: /\bMerck\b/, sector: 'pharma' },
  PFE:  { name: 'Pfizer', kw: /\bPfizer\b/, sector: 'pharma' },
  MRNA: { name: 'Moderna', kw: /\bModerna\b|mRNA/, sector: 'pharma' },
  ABBV: { name: 'AbbVie', kw: /\bAbbVie\b/, sector: 'pharma' },
  ABT:  { name: 'Abbott', kw: /\bAbbott\b/, sector: 'pharma' },
  AMGN: { name: 'Amgen', kw: /\bAmgen\b/, sector: 'pharma' },
  GILD: { name: 'Gilead', kw: /\bGilead\b/, sector: 'pharma' },
  TMO:  { name: 'Thermo Fisher', kw: /Thermo Fisher/, sector: 'pharma' },
  DHR:  { name: 'Danaher', kw: /\bDanaher\b/, sector: 'pharma' },
  ISRG: { name: 'Intuitive Surgical', kw: /Intuitive Surgical/, sector: 'pharma' },
  XOM:  { name: 'Exxon', kw: /\bExxon\b/, sector: 'energy' },
  CVX:  { name: 'Chevron', kw: /\bChevron\b/, sector: 'energy' },
  COP:  { name: 'ConocoPhillips', kw: /\bConocoPhillips\b/, sector: 'energy' },
  NEE:  { name: 'NextEra', kw: /\bNextEra\b/, sector: 'utilities' },
  GEV:  { name: 'GE Vernova', kw: /GE Vernova/, sector: 'utilities' },
  NEM:  { name: 'Newmont', kw: /\bNewmont\b/, sector: 'metals' },
  WMT:  { name: 'Walmart', kw: /\bWalmart\b/, sector: 'retail' },
  COST: { name: 'Costco', kw: /\bCostco\b/, sector: 'retail' },
  HD:   { name: 'Home Depot', kw: /Home Depot/, sector: 'housing' },
  TJX:  { name: 'TJX', kw: /\bTJX\b|\bT\.?J\.? Maxx\b/, sector: 'retail' },
  MCD:  { name: "McDonald's", kw: /McDonald'?s/, sector: 'retail' },
  SBUX: { name: 'Starbucks', kw: /\bStarbucks\b/, sector: 'retail' },
  KO:   { name: 'Coca-Cola', kw: /Coca[- ]Cola|\bCoke\b/, sector: 'staples' },
  PEP:  { name: 'PepsiCo', kw: /\bPepsi(Co)?\b/, sector: 'staples' },
  PG:   { name: 'Procter & Gamble', kw: /Procter|\bP&G\b/, sector: 'staples' },
  PM:   { name: 'Philip Morris', kw: /Philip Morris|\bZyn\b/, sector: 'staples' },
  MAR:  { name: 'Marriott', kw: /\bMarriott\b/, sector: 'retail' },
  BKNG: { name: 'Booking Holdings', kw: /Booking Holdings|Booking\.com/, sector: 'retail' },
  DIS:  { name: 'Disney', kw: /\bDisney\b/, sector: 'media' },
  T:    { name: 'AT&T', kw: /\bAT&T\b/, sector: 'telecom' },
  VZ:   { name: 'Verizon', kw: /\bVerizon\b/, sector: 'telecom' },
  TMUS: { name: 'T-Mobile', kw: /\bT-Mobile\b/, sector: 'telecom' },
  BA:   { name: 'Boeing', kw: /\bBoeing\b/, sector: 'defense' },
  LMT:  { name: 'Lockheed Martin', kw: /\bLockheed\b|\bF-35\b/, sector: 'defense' },
  RTX:  { name: 'RTX', kw: /\bRTX\b|\bRaytheon\b/, sector: 'defense' },
  GE:   { name: 'GE Aerospace', kw: /GE Aerospace|General Electric/, sector: 'industrial' },
  CAT:  { name: 'Caterpillar', kw: /\bCaterpillar\b/, sector: 'industrial' },
  DE:   { name: 'Deere', kw: /\bDeere\b/, sector: 'industrial' },
  ETN:  { name: 'Eaton', kw: /\bEaton\b/, sector: 'industrial' },
  UNP:  { name: 'Union Pacific', kw: /Union Pacific/, sector: 'industrial' },
  LIN:  { name: 'Linde', kw: /\bLinde\b/, sector: 'industrial' },
  ACN:  { name: 'Accenture', kw: /\bAccenture\b/, sector: 'software' },
  PLD:  { name: 'Prologis', kw: /\bPrologis\b/, sector: 'housing' },
  WELL: { name: 'Welltower', kw: /\bWelltower\b/, sector: 'housing' },
};

// Events that move a whole sector. Matched against series titles in
// non-entertainment categories.
const SECTORS = {
  metals:    /\btariff|central bank.*gold|gold reserve|\bdollar index|\bDXY\b|section 232/i,
  energy:    /\boil\b|crude|\bOPEC|gasoline|gas price|natural gas|strategic petroleum|\bSPR\b|refiner|\bIEA\b|drilling|LNG/i,
  crypto:    /crypto|stablecoin|bitcoin reserve|\bSEC\b.*(crypto|ETF)|digital asset|CLARITY Act|GENIUS Act/i,
  index:     /S&P ?500|nasdaq|\bVIX\b|volatility|earnings season|stock market/i,
  intl:      /\bchina\b|\bxi\b|taiwan|trade deal|\bECB\b|europe/i,
  fx:        /\bECB\b|bank of (england|japan|canada)|\bBOJ\b|\bRBA\b|\bSNB\b|intervention|exchange rate/i,
  bigtech:   /\bAI\b|artificial intelligence|OpenAI|antitrust|big tech|data cent|hyperscal|\bFTC\b/,
  semis:     /semiconductor|\bchips?\b|export control|\bH20\b|\bH200\b|taiwan|CHIPS Act|section 232/i,
  software:  /\bAI\b|artificial intelligence|OpenAI|cyber|\bSaaS\b/,
  autos:     /\bEV\b|electric vehicle|tax credit|autonomous|robotaxi|auto tariff|car sales/i,
  media:     /streaming|box office|\bFCC\b|subscriber/i,
  banks:     /\bbank|capital requirement|Basel|stress test|yield curve|deregulat|\bFDIC\b|\bOCC\b/i,
  payments:  /credit card|interest rate cap|swipe fee|stablecoin|payments/i,
  pharma:    /\bFDA\b|drug pric|pharma|medicare|medicaid|\bACA\b|vaccine|GLP-1|Ozempic|\bRFK\b|\bHHS\b|most favored nation/i,
  utilities: /electricity|power grid|nuclear|data cent|energy demand/i,
  retail:    /retail sales|consumer (sentiment|confidence|spending)|holiday sales|black friday|tariff/i,
  staples:   /consumer (sentiment|confidence)|tariff|food prices|SNAP/i,
  housing:   /mortgage|housing|home sales|home prices|case-shiller|building permits/i,
  telecom:   /\bFCC\b|spectrum|broadband/i,
  defense:   /defense (budget|spending)|\bNATO\b|ukraine|russia|israel|iran|military|pentagon|ceasefire|\bwar\b/i,
  industrial:/\bISM\b|\bPMI\b|manufacturing|infrastructure|tariff|steel|aluminum|section 232/i,
};

// Macro factors that touch everything.
const MACRO = /\bfed\b|federal funds|\bFOMC\b|rate (cut|hike)|interest rate|\bCPI\b|inflation|\bPCE\b|payroll|jobs report|unemployment|\bGDP\b|recession|tariff|treasury (yield|note|bond)|10[- ]?year|\byield\b|dollar index|\bDXY\b|shutdown|debt ceiling|S&P ?500|nasdaq/i;

// Categories each kind of link is allowed to come from.
const CATS = {
  direct: new Set(['Financials', 'Economics', 'Commodities', 'Crypto', 'Companies', 'Science and Technology', 'Politics', 'World', 'Health', 'Transportation']),
  sector: new Set(['Financials', 'Economics', 'Commodities', 'Crypto', 'Companies', 'Science and Technology', 'Politics', 'World', 'Health']),
  macro:  new Set(['Economics', 'Financials', 'Politics']),
};
// Series we never want: mention markets, sports, novelty.
const JUNK = /MENTION|SAY|TWEET|POST|SPOTIFY|BILLBOARD|NETFLIXRANK|RANKLIST|SONG|MOVIE|TOPAPP|GOLDEN|BACHELOR/;

function symFromPerp(ticker) {
  return ticker.replace(/^KX/, '').replace(/(PERP|FUTURE)$/, '');
}

function assetDef(sym, perp, custom) {
  const m = META[sym] || {};
  const name = (custom && custom.name) || m.name || (perp && perp.title) || sym;
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const kw = m.kw || (custom && custom.kw ? new RegExp(custom.kw, 'i') : new RegExp(`\\b${esc(name)}\\b|\\b${esc(sym)}\\b`));
  const tk = m.tk || (sym.length >= 4 ? new RegExp(`^(KX)?${esc(sym)}`) : null);
  const cls = perp ? (perp.cls || perp.asset_class) : (custom && custom.cls) || 'Equities';
  const sector = m.sector || (custom && custom.sector) || ({ Crypto: 'crypto', Metals: 'metals', Energy: 'energy', FX: 'fx', Indices: 'index' }[cls] || 'index');
  return { sym, name, kw, tk, cls, sector, ladderRef: m.ladderRef, calib: m.calib, noRise: !!m.noRise };
}

module.exports = { META, SECTORS, MACRO, CATS, JUNK, symFromPerp, assetDef };
