// Same-origin proxy for non-crypto OHLCV from Yahoo Finance.
//
// Yahoo chart JSON is public and does not need the options crumb. The proxy
// allow-lists catalogue chart symbols and aggregates 1H bars into 4H when the
// desk asks for its 4H timeframe.

import { marketById } from '../src/platform/crypto/marketCatalog.js';

const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart';
const YAHOO_FALLBACK = 'https://query2.finance.yahoo.com/v8/finance/chart';
const BARS = new Set(['5m', '15m', '1H', '4H', '1D']);
const RANGE = { '5m': '1mo', '15m': '1mo', '1H': '1y', '4H': '2y', '1D': '5y' };
const INTERVAL = { '5m': '5m', '15m': '15m', '1H': '1h', '4H': '1h', '1D': '1d' };
const cache = new Map();
const TTL = 30000;

function aggregate(rows, hours) {
  const buckets = new Map();
  for (const row of rows) {
    const width = hours * 3600000;
    const start = Math.floor(row[0] / width) * width;
    const current = buckets.get(start);
    if (!current) {
      buckets.set(start, { t: start, o: row.o, h: row.h, l: row.l, c: row.c, v: row.v });
    } else {
      current.h = Math.max(current.h, row.h);
      current.l = Math.min(current.l, row.l);
      current.c = row.c;
      current.v += row.v;
    }
  }
  return [...buckets.values()].sort((a, b) => a.t - b.t);
}

function parseChart(json) {
  const result = json?.chart?.result?.[0];
  const timestamps = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote) return [];
  const rows = [];
  for (let index = 0; index < timestamps.length; index += 1) {
    const o = Number(quote.open?.[index]);
    const h = Number(quote.high?.[index]);
    const l = Number(quote.low?.[index]);
    const c = Number(quote.close?.[index]);
    const v = Number(quote.volume?.[index]) || 0;
    if (!(o > 0 && h > 0 && l > 0 && c > 0)) continue;
    rows.push({ t: Number(timestamps[index]) * 1000, o, h, l, c, v });
  }
  return rows;
}

async function fetchYahoo(symbol, bar) {
  const interval = INTERVAL[bar];
  const range = RANGE[bar];
  const path = `/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}&includePrePost=false`;
  for (const base of [YAHOO, YAHOO_FALLBACK]) {
    try {
      const response = await fetch(`${base}${path}`, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) continue;
      const json = await response.json();
      const rows = parseChart(json);
      if (rows.length) return rows;
    } catch { /* try the fallback host */ }
  }
  return [];
}

export async function handleMarketCandlesRequest(req, res) {
  const market = marketById(req.query?.symbol);
  const bar = String(req.query?.bar || '1H');
  const limit = Math.max(50, Math.min(500, Number(req.query?.limit) || 300));
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (!market || market.source !== 'cboe' || !BARS.has(bar)) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Unsupported candle request' }));
    return;
  }
  const key = `${market.id}:${bar}:${limit}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < TTL) {
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    res.end(cached.body);
    return;
  }
  try {
    let rows = await fetchYahoo(market.chartSymbol, bar);
    if (bar === '4H') rows = aggregate(rows, 4);
    rows = rows.slice(-limit).map(row => [String(row.t), row.o, row.h, row.l, row.c, row.v]);
    if (rows.length < 30) throw new Error('Not enough candles');
    const body = JSON.stringify({ symbol: market.id, bar, data: rows, ts: Date.now() });
    cache.set(key, { at: Date.now(), body });
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    res.end(body);
  } catch (error) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: error?.message || 'Candles unavailable' }));
  }
}
