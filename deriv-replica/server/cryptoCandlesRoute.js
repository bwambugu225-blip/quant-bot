// Same-origin proxy for BTC/ETH OHLCV used by the options chart.
// OKX public candles are allow-listed by currency, bar and page size.

const OKX = 'https://www.okx.com';
const COINBASE = 'https://api.exchange.coinbase.com';
const CURRENCIES = new Set(['BTC', 'ETH']);
const BARS = new Set(['1m', '5m', '15m', '30m', '1H', '4H', '1D']);
const GRANULARITY = { '1m': 60, '5m': 300, '15m': 900, '30m': 1800, '1H': 3600, '4H': 14400, '1D': 86400 };
const cache = new Map();
const TTL = 12000;

export function candlesUpstreamUrl(currency, bar = '1H', limit = 300) {
  const ccy = String(currency || '').toUpperCase();
  const interval = String(bar || '1H');
  const size = Math.max(50, Math.min(300, Number(limit) || 300));
  if (!CURRENCIES.has(ccy) || !BARS.has(interval)) return null;
  return `${OKX}/api/v5/market/candles?instId=${ccy}-USDT&bar=${interval}&limit=${size}`;
}

function coinbaseFallback(currency, bar, limit) {
  const granularity = GRANULARITY[bar];
  if (!granularity) return null;
  const end = new Date();
  const start = new Date(end.getTime() - granularity * 1000 * limit);
  const url = `${COINBASE}/products/${currency}-USD/candles?granularity=${granularity}&start=${start.toISOString()}&end=${end.toISOString()}`;
  return { url, granularity };
}

async function fetchOkx(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`OKX HTTP ${response.status}`);
  const json = await response.json();
  if (json.code !== '0' || !Array.isArray(json.data)) throw new Error(json.msg || 'OKX candles unavailable');
  return json.data;
}

async function fetchCoinbase(currency, bar, limit) {
  const target = coinbaseFallback(currency, bar, limit);
  if (!target) throw new Error('No fallback interval');
  const response = await fetch(target.url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error(`Coinbase HTTP ${response.status}`);
  const rows = await response.json();
  if (!Array.isArray(rows) || !rows.length) throw new Error('Coinbase candles unavailable');
  return rows.map(row => [
    String(Number(row[0]) * 1000),
    String(row[3]),
    String(row[2]),
    String(row[1]),
    String(row[4]),
    String(row[5]),
  ]);
}

export async function handleCryptoCandlesRequest(req, res) {
  const currency = String(req.query?.currency || 'BTC').toUpperCase();
  const bar = String(req.query?.bar || '1H');
  const url = candlesUpstreamUrl(currency, bar, req.query?.limit);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (!url) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Unsupported candle request' }));
    return;
  }
  const key = `${currency}:${bar}:${req.query?.limit || 300}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < TTL) {
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=12, stale-while-revalidate=24');
    res.end(cached.body);
    return;
  }
  try {
    let data;
    try {
      data = await fetchOkx(url);
    } catch {
      data = await fetchCoinbase(currency, bar, Number(req.query?.limit) || 300);
    }
    const body = JSON.stringify({ currency, bar, data, ts: Date.now() });
    cache.set(key, { at: Date.now(), body });
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=12, stale-while-revalidate=24');
    res.end(body);
  } catch (error) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: error?.message || 'Candles unavailable' }));
  }
}
