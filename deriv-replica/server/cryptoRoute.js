// Same-origin proxy for OKX dealer statistics.
//
// OKX publishes funding and open-interest snapshots with CORS, but the Rubik
// statistics (open-interest history, long/short ratio and taker volume) are
// browser-blocked. This route exposes a strict allow-list so Crypto Oracle can
// read them without a key and without opening an SSRF hole.

const OKX = 'https://www.okx.com';
const CCY = /^[A-Z0-9]{2,12}$/;
const SWAP = /^[A-Z0-9]{2,12}-USDT-SWAP$/;

const KINDS = {
  'open-interest': ({ ccy }) => `${OKX}/api/v5/rubik/stat/contracts/open-interest-volume?ccy=${ccy}&period=1H`,
  'long-short': ({ ccy }) => `${OKX}/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${ccy}&period=1H`,
  taker: ({ ccy }) => `${OKX}/api/v5/rubik/stat/taker-volume?ccy=${ccy}&instType=CONTRACTS&period=1H`,
  funding: ({ swap }) => `${OKX}/api/v5/public/funding-rate?instId=${swap}`,
  'funding-history': ({ swap }) => `${OKX}/api/v5/public/funding-rate-history?instId=${swap}&limit=30`,
  'open-interest-snapshot': ({ swap }) => `${OKX}/api/v5/public/open-interest?instType=SWAP&instId=${swap}`,
};

export function upstreamUrl(query) {
  const kind = String(query.kind || '');
  const build = KINDS[kind];
  if (!build) return null;
  const ccy = String(query.ccy || '').toUpperCase();
  const swap = String(query.swap || '').toUpperCase();
  if (!CCY.test(ccy) || !SWAP.test(swap)) return null;
  return build({ ccy, swap });
}

export async function handleCryptoDealerRequest(req, res) {
  const url = upstreamUrl(req.query || {});
  if (!url) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Unknown dealer kind or invalid market' }));
    return;
  }
  try {
    const upstream = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(12000),
    });
    const body = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end(body);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err?.message || 'Dealer upstream unavailable' }));
  }
}
