// Same-origin proxy for CBOE delayed option chains.
//
// CBOE publishes one large JSON file per root. The proxy allow-lists the
// catalogue roots, trims the chain to the useful 0.2–60 day window and returns
// compact rows so the browser does not download the full multi-megabyte file.

import { marketById } from '../src/platform/crypto/marketCatalog.js';
import { parseCboePayload } from '../src/platform/crypto/cboeChain.js';

const CBOE = 'https://cdn.cboe.com/api/global/delayed_quotes/options';
const cache = new Map();
const TTL = 30000;

function upstreamUrl(symbol) {
  const market = marketById(symbol);
  if (!market || market.source !== 'cboe') return null;
  return `${CBOE}/${encodeURIComponent(market.cboeSymbol)}.json`;
}

export async function handleMarketOptionsRequest(req, res) {
  const symbol = String(req.query?.symbol || '').toUpperCase();
  const url = upstreamUrl(symbol);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (!url) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Unsupported option market' }));
    return;
  }
  const cached = cache.get(symbol);
  if (cached && Date.now() - cached.at < TTL) {
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(cached.body);
    return;
  }
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://www.cboe.com/',
        Origin: 'https://www.cboe.com',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error(`CBOE HTTP ${response.status}`);
    const payload = await response.json();
    const parsed = parseCboePayload(payload, { symbol, now: Date.now(), maxDte: 60 });
    if (!parsed) throw new Error('CBOE chain was empty');
    const body = JSON.stringify(parsed);
    cache.set(symbol, { at: Date.now(), body });
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(body);
  } catch (error) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: error?.message || 'CBOE option chain unavailable' }));
  }
}
