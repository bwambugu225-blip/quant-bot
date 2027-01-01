// Deribit public option trade tape -> taker order-flow read.
//
// The tape is real prints, not open-interest inference. Direction is the taker
// side reported by Deribit. Delta is joined from the live chain so premium flow
// and delta flow can be read together.

import { clamp } from './optionsMath.js';

const MONTHS = {
  JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5,
  JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11,
};
const WINDOW_MS = 60 * 60 * 1000;
const FALLBACK_TRADES = 250;
const cache = new Map();

export async function fetchCryptoOrderflow(currency = 'BTC', { signal } = {}) {
  const ccy = String(currency || 'BTC').toUpperCase();
  const cached = cache.get(ccy);
  if (cached && Date.now() - cached.at < 4000) return cached.value;
  const response = await fetch(`/api/crypto/orderflow?currency=${encodeURIComponent(ccy)}`, {
    signal,
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Order flow HTTP ${response.status}`);
  const json = await response.json();
  const value = { trades: Array.isArray(json.trades) ? json.trades : [], ts: json.ts || Date.now() };
  cache.set(ccy, { at: Date.now(), value });
  return value;
}

function num(value, fallback = 0) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

export function parseDeribitInstrument(name) {
  const match = String(name || '').match(/^([A-Z]+)-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:\.\d+)?)-([CP])$/);
  if (!match) return null;
  const [, currency, day, month, year, strike, side] = match;
  const monthIndex = MONTHS[month];
  if (monthIndex == null) return null;
  return {
    currency,
    expiry: Date.UTC(2000 + Number(year), monthIndex, Number(day), 8),
    strike: Number(strike),
    type: side === 'C' ? 'call' : 'put',
  };
}

export function parseDeribitTrades(payload) {
  const rows = Array.isArray(payload?.trades) ? payload.trades : [];
  return rows
    .map(trade => {
      const parsed = parseDeribitInstrument(trade.instrument_name);
      if (!parsed) return null;
      const amount = num(trade.amount ?? trade.contracts);
      const price = num(trade.price);
      const indexPrice = num(trade.index_price);
      if (!(amount > 0) || !(price > 0) || !(indexPrice > 0)) return null;
      return {
        ...parsed,
        name: trade.instrument_name,
        timestamp: num(trade.timestamp),
        amount,
        price,
        indexPrice,
        iv: num(trade.iv) > 0 ? num(trade.iv) / 100 : null,
        direction: trade.direction === 'sell' ? 'sell' : 'buy',
        premiumUsd: amount * price * indexPrice,
        tradeId: trade.trade_id,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.timestamp - a.timestamp);
}

function summarize(rows) {
  return rows.reduce((acc, row) => {
    acc.premium += row.premiumUsd;
    acc.delta += row.deltaUsd || 0;
    acc.count += 1;
    if (row.direction === 'buy') acc.buy += row.premiumUsd;
    else acc.sell += row.premiumUsd;
    return acc;
  }, { premium: 0, delta: 0, count: 0, buy: 0, sell: 0 });
}

export function analyzeOrderFlow({
  trades = [],
  chain = [],
  spot,
  now = Date.now(),
  windowMs = WINDOW_MS,
} = {}) {
  const parsed = parseDeribitTrades({ trades });
  if (!parsed.length) return null;
  const byName = new Map(chain.map(row => [row.name, row]));
  const enriched = parsed.map(trade => {
    const option = byName.get(trade.name);
    const delta = Number.isFinite(option?.delta) ? option.delta : null;
    return {
      ...trade,
      expiry: option?.expiry ?? trade.expiry,
      strike: option?.strike ?? trade.strike,
      type: option?.type ?? trade.type,
      delta,
      deltaUsd: delta == null ? null : (trade.direction === 'buy' ? 1 : -1) * trade.amount * delta * trade.indexPrice,
    };
  });
  const recent = enriched.filter(trade => now - trade.timestamp <= windowMs);
  const rows = recent.length >= 20 ? recent : enriched.slice(0, FALLBACK_TRADES);
  if (!rows.length) return null;

  const total = summarize(rows);
  const calls = summarize(rows.filter(row => row.type === 'call'));
  const puts = summarize(rows.filter(row => row.type === 'put'));
  const netPremium = total.buy - total.sell;
  const grossPremium = total.buy + total.sell;
  const netDeltaUsd = total.delta;
  const callNet = calls.buy - calls.sell;
  const putNet = puts.buy - puts.sell;
  const conviction = grossPremium > 0 ? Math.abs(netPremium) / grossPremium : 0;
  const deltaBias = netDeltaUsd / Math.max(1, spot || 1) / Math.max(1, total.count);
  const score = clamp(
    50
    + clamp(netPremium / Math.max(1, grossPremium) * 100, -35, 35)
    + clamp(deltaBias * 10000, -15, 15),
    0,
    100,
  );

  let bias = 'MIXED';
  if (netDeltaUsd > 0 && callNet >= 0) bias = 'BULLISH';
  else if (netDeltaUsd < 0) bias = 'BEARISH';
  else if (callNet > 0 && putNet < 0) bias = 'BULLISH';
  else if (callNet < 0 && putNet > 0) bias = 'BEARISH';
  else if (netPremium > 0) bias = 'BUY FLOW';
  else if (netPremium < 0) bias = 'SELL FLOW';

  const byStrike = new Map();
  for (const row of rows) {
    const key = `${row.expiry}:${row.strike}`;
    const item = byStrike.get(key) || {
      expiry: row.expiry,
      strike: row.strike,
      netPremium: 0,
      netDelta: 0,
      calls: 0,
      puts: 0,
      count: 0,
    };
    const sign = row.direction === 'buy' ? 1 : -1;
    item.netPremium += sign * row.premiumUsd;
    item.netDelta += row.deltaUsd || 0;
    if (row.type === 'call') item.calls += row.premiumUsd;
    else item.puts += row.premiumUsd;
    item.count += 1;
    byStrike.set(key, item);
  }
  const topStrikes = [...byStrike.values()]
    .sort((a, b) => Math.abs(b.netPremium) - Math.abs(a.netPremium))
    .slice(0, 8);

  const byExpiry = new Map();
  for (const row of rows) {
    const item = byExpiry.get(row.expiry) || { expiry: row.expiry, premium: 0, net: 0, count: 0 };
    item.premium += row.premiumUsd;
    item.net += (row.direction === 'buy' ? 1 : -1) * row.premiumUsd;
    item.count += 1;
    byExpiry.set(row.expiry, item);
  }
  const topExpiries = [...byExpiry.values()]
    .sort((a, b) => b.premium - a.premium)
    .slice(0, 3);

  const topPrints = [...rows]
    .sort((a, b) => b.premiumUsd - a.premiumUsd)
    .slice(0, 10);

  const oldest = rows[rows.length - 1]?.timestamp || now;
  const newest = rows[0]?.timestamp || now;
  const windowMinutes = Math.max(1, Math.round((newest - oldest) / 60000));
  const matched = rows.filter(row => row.delta != null).length;
  const largePrint = topPrints[0]?.premiumUsd || 0;
  const sweeps = rows.filter(row => row.amount >= 10).length;

  return {
    spot,
    bias,
    score,
    conviction,
    netPremium,
    buyPremium: total.buy,
    sellPremium: total.sell,
    grossPremium,
    netDeltaUsd,
    callPremium: calls.premium,
    putPremium: puts.premium,
    callNet,
    putNet,
    putCallRatio: calls.premium > 0 ? puts.premium / calls.premium : null,
    prints: rows.length,
    matched,
    coverage: rows.length > 0 ? matched / rows.length : 0,
    windowMinutes,
    sweeps,
    largePrint,
    topStrikes,
    topExpiries,
    topPrints,
    assumptions: [
      'Direction is the taker side on the public Deribit trade tape.',
      'Premium is converted to USD with each print index price.',
      'Delta is joined from the live chain; unmatched prints are excluded from delta flow.',
    ],
    limitations: [
      'The tape is not dealer inventory. A taker buy is not proof a dealer sold.',
      'The window is recent prints, not the whole session.',
      'Large prints can be rolls, spreads or hedges rather than directional bets.',
    ],
  };
}
