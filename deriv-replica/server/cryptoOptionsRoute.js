// Same-origin proxy for the public Deribit option chain.
//
// Deribit's public JSON-RPC endpoints need no key, but the desk keeps every
// upstream call behind an allow-list so the browser cannot turn the proxy into
// an arbitrary fetch. Only BTC and ETH option metadata are exposed.

const DERIBIT = 'https://www.deribit.com/api/v2/public';
const CURRENCIES = new Set(['BTC', 'ETH']);
const cache = new Map();
const TTL = 15000;

export function optionsUpstreamUrls(currency, now = Date.now()) {
  const ccy = String(currency || '').toUpperCase();
  if (!CURRENCIES.has(ccy)) return null;
  const start = now - 1000 * 86400000;
  return {
    instruments: `${DERIBIT}/get_instruments?currency=${ccy}&kind=option&expired=false`,
    books: `${DERIBIT}/get_book_summary_by_currency?currency=${ccy}&kind=option`,
    dvol: `${DERIBIT}/get_volatility_index_data?currency=${ccy}&start_timestamp=${start}&end_timestamp=${now}&resolution=1D`,
  };
}

export async function handleCryptoOptionsRequest(req, res) {
  const currency = String(req.query?.currency || 'BTC').toUpperCase();
  const urls = optionsUpstreamUrls(currency);
  if (!urls) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Only BTC and ETH option chains are supported' }));
    return;
  }
  const cached = cache.get(currency);
  if (cached && Date.now() - cached.at < TTL) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');
    res.end(cached.body);
    return;
  }
  try {
    const [instrumentsResponse, booksResponse, dvolResponse] = await Promise.all([
      fetch(urls.instruments, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) }),
      fetch(urls.books, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) }),
      fetch(urls.dvol, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) }).catch(() => null),
    ]);
    if (!instrumentsResponse.ok || !booksResponse.ok) {
      throw new Error(`Deribit HTTP ${instrumentsResponse.status}/${booksResponse.status}`);
    }
    const [instruments, books, dvol] = await Promise.all([
      instrumentsResponse.json(),
      booksResponse.json(),
      dvolResponse?.ok ? dvolResponse.json().catch(() => null) : Promise.resolve(null),
    ]);
    const body = JSON.stringify({
      currency,
      instruments: instruments.result || [],
      books: books.result || [],
      dvol: dvol?.result?.data || [],
      ts: Date.now(),
    });
    cache.set(currency, { at: Date.now(), body });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(body);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'Deribit option chain unavailable' }));
  }
}
