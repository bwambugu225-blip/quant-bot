// Option-chain adapter for Deribit and CBOE.
//
// Deribit quotes option premiums in the base coin (BTC or ETH). The desk
// converts them to USD with the chain's underlying price so every strategy,
// max-loss and expected-value figure is in the same unit as the spot book.

import { blackScholes, impliedVolatility } from './optionsMath.js';
import { marketById, MARKETS } from './marketCatalog.js';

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

const num = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function parseOptionInstruments(json) {
  const rows = Array.isArray(json?.result) ? json.result : [];
  return rows
    .map(row => ({
      name: row.instrument_name,
      currency: row.base_currency || String(row.instrument_name || '').split('-')[0],
      expiry: num(row.expiration_timestamp),
      strike: num(row.strike),
      type: row.option_type === 'put' ? 'put' : 'call',
      contractSize: num(row.contract_size) ?? 1,
      tickSize: num(row.tick_size),
      state: row.state,
      settlementPeriod: row.settlement_period,
    }))
    .filter(row => row.name && row.expiry && row.strike > 0 && row.type);
}

export function parseOptionBooks(json) {
  const rows = Array.isArray(json?.result) ? json.result : [];
  const out = new Map();
  for (const row of rows) {
    if (!row?.instrument_name) continue;
    out.set(row.instrument_name, {
      markPriceCoin: num(row.mark_price),
      midPriceCoin: num(row.mid_price),
      bidPriceCoin: num(row.bid_price),
      askPriceCoin: num(row.ask_price),
      lastPriceCoin: num(row.last),
      markIv: num(row.mark_iv),
      underlyingPrice: num(row.underlying_price),
      estimatedDeliveryPrice: num(row.estimated_delivery_price),
      openInterest: num(row.open_interest) ?? 0,
      volume: num(row.volume) ?? 0,
      volumeUsd: num(row.volume_usd) ?? 0,
      interestRate: num(row.interest_rate) ?? 0,
    });
  }
  return out;
}

export function buildOptionChain({ instruments = [], books = [] }, now = Date.now()) {
  const bookMap = books instanceof Map ? books : parseOptionBooks({ result: books });
  const rows = [];
  for (const instrument of instruments) {
    const book = bookMap.get(instrument.name);
    if (!book || !(book.underlyingPrice > 0)) continue;
    const T = (instrument.expiry - now) / (365 * 86400000);
    if (!(T > 0)) continue;
    const markCoin = book.markPriceCoin;
    const midCoin = book.midPriceCoin ?? markCoin;
    if (!(midCoin > 0)) continue;
    const mark = midCoin * book.underlyingPrice;
    const bid = (book.bidPriceCoin ?? midCoin) * book.underlyingPrice;
    const ask = (book.askPriceCoin ?? midCoin) * book.underlyingPrice;
    const mid = (bid + ask) / 2 || mark;
    let iv = book.markIv != null && book.markIv > 0 ? book.markIv / 100 : null;
    if (!(iv > 0)) {
      iv = impliedVolatility({
        price: mid,
        type: instrument.type,
        S: book.underlyingPrice,
        K: instrument.strike,
        T,
        r: 0,
      });
    }
    if (!(iv > 0) || iv > 5) continue;
    const greeks = blackScholes({
      type: instrument.type,
      S: book.underlyingPrice,
      K: instrument.strike,
      T,
      r: 0,
      sigma: iv,
    });
    rows.push({
      name: instrument.name,
      currency: instrument.currency,
      expiry: instrument.expiry,
      dte: T * 365,
      strike: instrument.strike,
      type: instrument.type,
      spot: book.underlyingPrice,
      mark,
      mid,
      bid,
      ask,
      spreadPct: mid > 0 ? Math.max(0, (ask - bid) / mid) : null,
      iv,
      markIv: book.markIv,
      delta: greeks.delta,
      gamma: greeks.gamma,
      vega: greeks.vega,
      theta: greeks.theta,
      openInterest: book.openInterest,
      volume: book.volume,
      volumeUsd: book.volumeUsd,
      contractSize: instrument.contractSize,
    });
  }
  rows.sort((a, b) => a.expiry - b.expiry || a.strike - b.strike || a.type.localeCompare(b.type));
  const spot = rows.length
    ? rows.map(row => row.spot).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
    : null;
  return { rows, spot, updatedAt: now };
}

async function fetchJson(url, { signal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function buildChainFromRows(rows, now = Date.now(), spotOverride = null) {
  const out = [];
  for (const row of rows) {
    const T = (row.expiry - now) / (365 * 86400000);
    if (!(T > 0) || !(row.mid > 0) || !(row.iv > 0)) continue;
    const spot = spotOverride || row.spot;
    if (!(spot > 0)) continue;
    const greeks = blackScholes({
      type: row.type,
      S: spot,
      K: row.strike,
      T,
      r: 0,
      sigma: row.iv,
    });
    out.push({
      ...row,
      dte: T * 365,
      spot,
      mark: row.mid,
      spreadPct: row.mid > 0 ? Math.max(0, (row.ask - row.bid) / row.mid) : null,
      delta: greeks.delta,
      gamma: greeks.gamma,
      vega: greeks.vega,
      theta: greeks.theta,
      rho: greeks.rho,
      multiplier: row.multiplier || 1,
    });
  }
  out.sort((a, b) => a.expiry - b.expiry || a.strike - b.strike || a.type.localeCompare(b.type));
  const spot = spotOverride || (out.length
    ? out.map(row => row.spot).sort((a, b) => a - b)[Math.floor(out.length / 2)]
    : null);
  return { rows: out, spot, updatedAt: now };
}

export async function fetchOptionChain(marketId = 'BTC', { signal } = {}) {
  const market = marketById(marketId);
  if (!market) throw new Error(`Unknown option market ${marketId}`);
  const key = `options:${market.id}`;
  const cached = readCache(key);
  if (cached) return cached;
  if (market.source === 'deribit') {
    const json = await fetchJson(`/api/crypto/options?currency=${encodeURIComponent(market.id)}`, { signal });
    const instruments = parseOptionInstruments({ result: json.instruments });
    const books = parseOptionBooks({ result: json.books });
    const chain = buildOptionChain({ instruments, books }, json.ts || Date.now());
    chain.dvol = Array.isArray(json.dvol) ? json.dvol : [];
    chain.market = market;
    return writeCache(key, chain, 20000);
  }
  const json = await fetchJson(`/api/markets/options?symbol=${encodeURIComponent(market.id)}`, { signal });
  const chain = buildChainFromRows(json.options || [], json.ts || Date.now(), json.spot);
  chain.dvol = [];
  chain.iv30 = json.iv30 ?? null;
  chain.securityType = json.securityType ?? null;
  chain.market = market;
  return writeCache(key, chain, 20000);
}

export const OPTION_CURRENCIES = MARKETS.map(market => market.id);
