// Public crypto market data for Crypto Oracle.
//
// OKX's public REST endpoints are CORS-enabled and need no key. They provide
// spot candles plus the dealer data the model needs: funding, open interest,
// long/short account ratio and taker buy/sell volume. Coinbase Exchange is a
// price-only fallback when OKX is unreachable.

const OKX = 'https://www.okx.com';
const COINBASE = 'https://api.exchange.coinbase.com';
const REQUEST_TIMEOUT = 12000;

const cache = new Map();

function readCache(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > entry.ttl) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache(key, value, ttl) {
  cache.set(key, { at: Date.now(), value, ttl });
  return value;
}

async function fetchJson(url, { timeout = REQUEST_TIMEOUT, signal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function proxyJson(kind, asset, { signal } = {}) {
  const url = `/api/crypto/dealer?kind=${encodeURIComponent(kind)}&ccy=${encodeURIComponent(asset.ccy)}&swap=${encodeURIComponent(asset.swap)}`;
  try {
    return await fetchJson(url, { signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    await sleep(450);
    return fetchJson(url, { signal });
  }
}

function okxData(json) {
  if (!json || (json.code != null && json.code !== '0') || !Array.isArray(json.data)) {
    throw new Error(json?.msg || json?.error_message || 'OKX request failed');
  }
  return json.data;
}

const num = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function parseTickers(json) {
  const data = okxData(json);
  const out = new Map();
  for (const row of data) {
    const price = num(row.last);
    if (!price) continue;
    const open = num(row.open24h);
    out.set(row.instId, {
      instId: row.instId,
      price,
      bid: num(row.bidPx),
      ask: num(row.askPx),
      open24h: open,
      change24h: open ? ((price / open) - 1) * 100 : null,
      high24h: num(row.high24h),
      low24h: num(row.low24h),
      volume24h: num(row.volCcy24h) ?? num(row.vol24h),
      volumeBase24h: num(row.vol24h),
      ts: num(row.ts),
    });
  }
  return out;
}

export function parseCandles(json) {
  const rows = okxData(json);
  return rows
    .map(row => ({
      t: Number(row[0]),
      o: num(row[1]),
      h: num(row[2]),
      l: num(row[3]),
      c: num(row[4]),
      v: num(row[5]) ?? 0,
      qv: num(row[7]) ?? num(row[6]) ?? 0,
      confirm: row[8] == null ? true : String(row[8]) === '1',
    }))
    .filter(bar => bar.t && bar.o && bar.h && bar.l && bar.c)
    .sort((a, b) => a.t - b.t)
    // The last candle is still forming; the model only uses closed bars.
    .filter((bar, index, all) => bar.confirm !== false || index < all.length - 1);
}

export function parseFunding(currentJson, historyJson) {
  const current = okxData(currentJson)[0] || null;
  const history = (historyJson ? okxData(historyJson) : [])
    .map(row => ({ t: Number(row.fundingTime), rate: num(row.realizedRate) ?? num(row.fundingRate) }))
    .filter(row => row.t && row.rate != null)
    .sort((a, b) => a.t - b.t);
  const rate = num(current?.fundingRate);
  return {
    current: rate,
    next: num(current?.nextFundingRate),
    premium: num(current?.premium),
    fundingTime: num(current?.fundingTime),
    nextFundingTime: num(current?.nextFundingTime),
    history: history.map(row => row.rate),
  };
}

export function parseOpenInterest(json) {
  return okxData(json)
    .map(row => ({ t: Number(row[0]), oi: num(row[1]), volume: num(row[2]) }))
    .filter(row => row.t && row.oi != null)
    .sort((a, b) => a.t - b.t);
}

export function parseOpenInterestSnapshot(json) {
  const row = okxData(json)[0];
  if (!row) return [];
  const oi = num(row.oiUsd) ?? num(row.oiCcy) ?? num(row.oi);
  if (oi == null) return [];
  return [{ t: num(row.ts) ?? Date.now(), oi, volume: null }];
}

export function parseLongShort(json) {
  return okxData(json)
    .map(row => ({ t: Number(row[0]), ratio: num(row[1]) }))
    .filter(row => row.t && row.ratio != null)
    .sort((a, b) => a.t - b.t);
}

export function parseTaker(json) {
  return okxData(json)
    .map(row => {
      const sell = num(row[1]) ?? 0;
      const buy = num(row[2]) ?? 0;
      const total = sell + buy;
      return { t: Number(row[0]), sell, buy, ratio: total > 0 ? buy / total : null };
    })
    .filter(row => row.t)
    .sort((a, b) => a.t - b.t);
}

export function parseCoinbaseCandles(json) {
  if (!Array.isArray(json)) throw new Error('Coinbase candles unavailable');
  return json
    .map(row => ({
      t: Number(row[0]) * 1000,
      o: num(row[3]),
      h: num(row[2]),
      l: num(row[1]),
      c: num(row[4]),
      v: num(row[5]) ?? 0,
      qv: 0,
      confirm: true,
    }))
    .filter(bar => bar.t && bar.o && bar.h && bar.l && bar.c)
    .sort((a, b) => a.t - b.t);
}

export function parseCoinbaseTicker(json, statsJson = null) {
  const price = num(json?.price);
  if (!price) throw new Error('Coinbase ticker unavailable');
  const open = num(statsJson?.open);
  return {
    price,
    bid: num(json?.bid),
    ask: num(json?.ask),
    open24h: open,
    change24h: open ? ((price / open) - 1) * 100 : null,
    high24h: num(statsJson?.high),
    low24h: num(statsJson?.low),
    volume24h: num(statsJson?.volume),
    volumeBase24h: num(statsJson?.volume),
    ts: Date.now(),
  };
}

export async function fetchTickers({ signal } = {}) {
  const cached = readCache('tickers');
  if (cached) return cached;
  try {
    const json = await fetchJson(`${OKX}/api/v5/market/tickers?instType=SPOT`, { signal });
    return writeCache('tickers', parseTickers(json), 12000);
  } catch (err) {
    if (signal?.aborted) throw err;
    return writeCache('tickers', new Map(), 4000);
  }
}

export async function fetchCandles(asset, { signal, limit = 200 } = {}) {
  const key = `candles:${asset.instId}:${limit}`;
  const cached = readCache(key);
  if (cached) return cached;
  try {
    const json = await fetchJson(
      `${OKX}/api/v5/market/candles?instId=${encodeURIComponent(asset.instId)}&bar=1H&limit=${limit}`,
      { signal },
    );
    const bars = parseCandles(json);
    if (bars.length < 30) throw new Error('Not enough OKX candles');
    return writeCache(key, bars, 45000);
  } catch (err) {
    if (signal?.aborted) throw err;
    const json = await fetchJson(
      `${COINBASE}/products/${encodeURIComponent(asset.coinbase)}/candles?granularity=3600`,
      { signal },
    );
    const bars = parseCoinbaseCandles(json);
    if (bars.length < 30) throw new Error('Not enough Coinbase candles');
    return writeCache(key, bars, 45000);
  }
}

export async function fetchTicker(asset, tickers, { signal } = {}) {
  const fromMap = tickers?.get(asset.instId);
  if (fromMap) return fromMap;
  const key = `ticker:${asset.instId}`;
  const cached = readCache(key);
  if (cached) return cached;
  try {
    const json = await fetchJson(
      `${OKX}/api/v5/market/ticker?instId=${encodeURIComponent(asset.instId)}`,
      { signal },
    );
    const ticker = parseTickers({ code: '0', data: okxData(json) }).get(asset.instId);
    if (!ticker) throw new Error('Ticker missing');
    return writeCache(key, ticker, 12000);
  } catch (err) {
    if (signal?.aborted) throw err;
    const [tickerJson, statsJson] = await Promise.all([
      fetchJson(`${COINBASE}/products/${encodeURIComponent(asset.coinbase)}/ticker`, { signal }),
      fetchJson(`${COINBASE}/products/${encodeURIComponent(asset.coinbase)}/stats`, { signal }).catch(() => null),
    ]);
    return writeCache(key, parseCoinbaseTicker(tickerJson, statsJson), 12000);
  }
}

export async function fetchDealer(asset, { signal } = {}) {
  const key = `dealer:${asset.ccy}`;
  const cached = readCache(key);
  if (cached) return cached;

  const [funding, openInterest, longShort, taker] = await Promise.allSettled([
    Promise.all([
      fetchJson(`${OKX}/api/v5/public/funding-rate?instId=${encodeURIComponent(asset.swap)}`, { signal }),
      fetchJson(`${OKX}/api/v5/public/funding-rate-history?instId=${encodeURIComponent(asset.swap)}&limit=30`, { signal }).catch(() => null),
    ]).then(([current, history]) => parseFunding(current, history)),
    proxyJson('open-interest', asset, { signal })
      .then(parseOpenInterest)
      .catch(async () => {
        const json = await fetchJson(
          `${OKX}/api/v5/public/open-interest?instType=SWAP&instId=${encodeURIComponent(asset.swap)}`,
          { signal },
        );
        return parseOpenInterestSnapshot(json);
      }),
    proxyJson('long-short', asset, { signal }).then(parseLongShort),
    proxyJson('taker', asset, { signal }).then(parseTaker),
  ]);

  const dealer = {
    source: 'okx',
    available: false,
    partial: false,
    funding: funding.status === 'fulfilled' ? funding.value : null,
    openInterest: openInterest.status === 'fulfilled' ? openInterest.value : [],
    longShort: longShort.status === 'fulfilled' ? longShort.value : [],
    taker: taker.status === 'fulfilled' ? taker.value : [],
    errors: [],
  };
  if (funding.status === 'rejected') dealer.errors.push('funding');
  if (openInterest.status === 'rejected') dealer.errors.push('open interest');
  if (longShort.status === 'rejected') dealer.errors.push('long/short');
  if (taker.status === 'rejected') dealer.errors.push('taker');
  dealer.available = Boolean(
    dealer.funding?.current != null
    || dealer.openInterest.length
    || dealer.longShort.length
    || dealer.taker.length,
  );
  dealer.partial = dealer.available && dealer.errors.length > 0;
  if (!dealer.available) dealer.source = 'price-proxy';
  if (signal?.aborted) return dealer;
  return writeCache(key, dealer, dealer.available && !dealer.partial ? 90000 : 20000);
}

export async function fetchBundle(asset, { tickers, deep = false, signal } = {}) {
  const [ticker, candles, dealer] = await Promise.allSettled([
    fetchTicker(asset, tickers, { signal }),
    fetchCandles(asset, { signal }),
    deep ? fetchDealer(asset, { signal }) : Promise.resolve(null),
  ]);
  return {
    asset,
    ticker: ticker.status === 'fulfilled' ? ticker.value : null,
    candles: candles.status === 'fulfilled' ? candles.value : [],
    dealer: dealer.status === 'fulfilled' ? dealer.value : null,
    errors: [
      ticker.status === 'rejected' ? 'ticker' : null,
      candles.status === 'rejected' ? 'candles' : null,
      dealer.status === 'rejected' ? 'dealer' : null,
    ].filter(Boolean),
  };
}

export async function mapLimit(items, limit, fn, signal) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      if (signal?.aborted) return;
      const index = cursor;
      cursor += 1;
      out[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function scanMarketData(assets, { deep = false, signal, onProgress } = {}) {
  const tickers = await fetchTickers({ signal });
  let done = 0;
  const bundles = await mapLimit(assets, deep ? 2 : 3, async asset => {
    const bundle = await fetchBundle(asset, { tickers, deep, signal });
    done += 1;
    onProgress?.({ done, total: assets.length, asset });
    return bundle;
  }, signal);
  return bundles.filter(Boolean);
}

export function clearMarketCache() {
  cache.clear();
}
