// Same-origin proxy for the public Deribit option trade tape.
//
// The tape is the taker side of each print. It is not dealer inventory, but it
// is a real order-flow read: direction, premium, size and timestamp.

const DERIBIT = 'https://www.deribit.com/api/v2/public';
const CURRENCIES = new Set(['BTC', 'ETH']);
const cache = new Map();
const TTL = 5000;

export function orderflowUpstreamUrl(currency) {
  const ccy = String(currency || '').toUpperCase();
  if (!CURRENCIES.has(ccy)) return null;
  return `${DERIBIT}/get_last_trades_by_currency?currency=${ccy}&kind=option&count=1000&sorting=desc`;
}

export async function handleCryptoOrderflowRequest(req, res) {
  const currency = String(req.query?.currency || 'BTC').toUpperCase();
  const url = orderflowUpstreamUrl(currency);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (!url) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: 'Only BTC and ETH option flow is supported' }));
    return;
  }
  const cached = cache.get(currency);
  if (cached && Date.now() - cached.at < TTL) {
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=10');
    res.end(cached.body);
    return;
  }
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error(`Deribit HTTP ${response.status}`);
    const json = await response.json();
    const body = JSON.stringify({
      currency,
      trades: json?.result?.trades || [],
      ts: Date.now(),
    });
    cache.set(currency, { at: Date.now(), body });
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=10');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(body);
  } catch (error) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: error?.message || 'Deribit trade tape unavailable' }));
  }
}
