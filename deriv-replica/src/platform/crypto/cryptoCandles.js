// OHLCV adapter for the options chart. Crypto uses OKX/Coinbase; non-crypto
// uses the Yahoo chart proxy.

import { marketById } from './marketCatalog.js';

const TIMEFRAMES = [
  ['5m', '5M'],
  ['15m', '15M'],
  ['1H', '1H'],
  ['4H', '4H'],
  ['1D', '1D'],
];

const cache = new Map();

export { TIMEFRAMES };

export function parseOkxCandles(json) {
  const rows = Array.isArray(json?.data) ? json.data : [];
  return rows
    .map(row => ({
      t: Number(row[0]),
      o: Number(row[1]),
      h: Number(row[2]),
      l: Number(row[3]),
      c: Number(row[4]),
      v: Number(row[5]) || 0,
    }))
    .filter(bar => bar.t && bar.o > 0 && bar.h > 0 && bar.l > 0 && bar.c > 0)
    .sort((a, b) => a.t - b.t);
}

export function parseYahooCandles(json) {
  const rows = Array.isArray(json?.data) ? json.data : [];
  return rows
    .map(row => ({
      t: Number(row[0]),
      o: Number(row[1]),
      h: Number(row[2]),
      l: Number(row[3]),
      c: Number(row[4]),
      v: Number(row[5]) || 0,
    }))
    .filter(bar => bar.t && bar.o > 0 && bar.h > 0 && bar.l > 0 && bar.c > 0)
    .sort((a, b) => a.t - b.t);
}

export async function fetchMarketCandles(marketId = 'BTC', bar = '1H', options = {}) {
  const market = marketById(marketId);
  if (!market) throw new Error(`Unknown market ${marketId}`);
  if (market.source === 'deribit') return fetchCryptoCandles(market.id, bar, options);
  const { signal, limit = 300 } = options;
  const key = `${market.id}:${bar}:${limit}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 12000) return cached.value;
  const response = await fetch(`/api/markets/candles?symbol=${encodeURIComponent(market.id)}&bar=${encodeURIComponent(bar)}&limit=${limit}`, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Candles HTTP ${response.status}`);
  const json = await response.json();
  const bars = parseYahooCandles(json);
  if (bars.length < 30) throw new Error('Not enough candles');
  cache.set(key, { at: Date.now(), value: bars });
  return bars;
}

export async function fetchCryptoCandles(currency = 'BTC', bar = '1H', { signal, limit = 300 } = {}) {
  const key = `${currency}:${bar}:${limit}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 12000) return cached.value;
  const response = await fetch(`/api/crypto/candles?currency=${encodeURIComponent(currency)}&bar=${encodeURIComponent(bar)}&limit=${limit}`, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Candles HTTP ${response.status}`);
  const json = await response.json();
  const bars = parseOkxCandles(json);
  if (bars.length < 30) throw new Error('Not enough candles');
  cache.set(key, { at: Date.now(), value: bars });
  return bars;
}
