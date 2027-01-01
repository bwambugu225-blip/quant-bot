// Options math for Crypto Oracle.
//
// Everything here is deterministic and exchange-agnostic: Black-Scholes
// pricing, greeks, implied volatility, a risk-neutral probability grid and
// defined-risk strategy analysis. The desk uses it to compare the market's
// implied volatility with a realized-vol estimate instead of guessing
// direction.

const SQRT_2PI = Math.sqrt(2 * Math.PI);
const DAYS_PER_YEAR = 365;

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function mean(values = []) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function normPdf(x) {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

// Abramowitz-Stegun 7.1.26, accurate to about 1e-7.
export function normCdf(x) {
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.2316419 * ax);
  const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = normPdf(ax) * poly;
  return x >= 0 ? 1 - tail : tail;
}

export function intrinsic(type, spot, strike) {
  return type === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
}

export function blackScholes({
  type,
  S,
  K,
  T,
  r = 0,
  sigma,
  q = 0,
}) {
  const call = type === 'call';
  if (!(S > 0) || !(K > 0)) {
    return { price: 0, delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0, d1: 0, d2: 0 };
  }
  if (!(T > 0) || !(sigma > 0)) {
    const value = intrinsic(type, S, K);
    return {
      price: value,
      delta: value > 0 ? (call ? 1 : -1) : 0,
      gamma: 0,
      theta: 0,
      vega: 0,
      rho: 0,
      d1: 0,
      d2: 0,
    };
  }
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const df = Math.exp(-r * T);
  const qf = Math.exp(-q * T);
  const price = call
    ? S * qf * normCdf(d1) - K * df * normCdf(d2)
    : K * df * normCdf(-d2) - S * qf * normCdf(-d1);
  const delta = call ? qf * normCdf(d1) : -qf * normCdf(-d1);
  const gamma = (qf * normPdf(d1)) / Math.max(S * sigma * sqrtT, 1e-12);
  const vega = (S * qf * normPdf(d1) * sqrtT) / 100;
  const theta = (
    -(S * qf * normPdf(d1) * sigma) / Math.max(2 * sqrtT, 1e-12)
    + (call ? -r * K * df * normCdf(d2) : r * K * df * normCdf(-d2))
    + (call ? q * S * qf * normCdf(d1) : -q * S * qf * normCdf(-d1))
  ) / DAYS_PER_YEAR;
  const rho = (call ? K * T * df * normCdf(d2) : -K * T * df * normCdf(-d2)) / 100;
  return { price, delta, gamma, theta, vega, rho, d1, d2 };
}

export function impliedVolatility({
  price,
  type,
  S,
  K,
  T,
  r = 0,
  q = 0,
  low = 1e-6,
  high = 5,
}) {
  if (!(price > 0) || !(S > 0) || !(K > 0) || !(T > 0)) return null;
  const floor = intrinsic(type, S, K) * Math.exp(-r * T);
  if (price <= floor + 1e-10) return 0;
  const cap = type === 'call' ? S * Math.exp(-q * T) : K * Math.exp(-r * T);
  if (price >= cap - 1e-10) return high;
  let lo = low;
  let hi = high;
  for (let i = 0; i < 100; i += 1) {
    const mid = (lo + hi) / 2;
    const value = blackScholes({ type, S, K, T, r, sigma: mid, q }).price;
    if (value > price) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export function realizedVolatility(candles, { window = 168, periodsPerYear = 24 * DAYS_PER_YEAR } = {}) {
  const rows = (candles || []).filter(bar => bar && bar.c > 0).slice(-Math.max(3, window));
  if (rows.length < 3) return 0;
  const returns = [];
  for (let i = 1; i < rows.length; i += 1) {
    const previous = rows[i - 1].c;
    const current = rows[i].c;
    if (previous > 0 && current > 0) returns.push(Math.log(current / previous));
  }
  if (returns.length < 2) return 0;
  const average = mean(returns);
  const variance = returns.reduce((sum, value) => sum + (value - average) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(Math.max(0, variance) * periodsPerYear);
}

export function expectedMove(spot, sigma, T) {
  if (!(spot > 0) || !(sigma > 0) || !(T > 0)) return 0;
  return spot * sigma * Math.sqrt(T);
}

export function strategyPayoff(legs = [], terminalPrice) {
  return legs.reduce((sum, leg) => {
    const value = intrinsic(leg.type, terminalPrice, leg.strike);
    return sum + (leg.qty || 0) * value;
  }, 0);
}

function strategyExtrema(legs, netPremium, spot) {
  const candidates = [0, spot * 0.01, spot * 0.1, spot * 0.5, spot, spot * 2, spot * 10, spot * 20];
  const strikes = legs.map(leg => leg.strike).filter(Number.isFinite);
  for (const strike of strikes) {
    candidates.push(strike * 0.999, strike, strike * 1.001);
  }
  let maxProfit = -Infinity;
  let maxLoss = Infinity;
  for (const terminal of candidates) {
    const profit = strategyPayoff(legs, terminal) - netPremium;
    maxProfit = Math.max(maxProfit, profit);
    maxLoss = Math.min(maxLoss, profit);
  }
  return { maxProfit, maxLoss };
}

function breakevensFromCurve(curve) {
  const out = [];
  for (let i = 1; i < curve.length; i += 1) {
    const previous = curve[i - 1];
    const current = curve[i];
    if (previous.profit === 0) {
      out.push(previous.st);
      continue;
    }
    if ((previous.profit < 0 && current.profit > 0) || (previous.profit > 0 && current.profit < 0)) {
      const span = current.profit - previous.profit;
      const ratio = span === 0 ? 0 : -previous.profit / span;
      out.push(previous.st + (current.st - previous.st) * ratio);
    }
  }
  return out.filter((value, index, all) => all.findIndex(other => Math.abs(other - value) < 1e-8) === index);
}

export function analyzeStrategy({
  legs = [],
  S,
  sigma,
  T,
  r = 0,
  points = 401,
  fairSigma = sigma,
}) {
  if (!legs.length || !(S > 0) || !(sigma > 0) || !(T > 0)) return null;
  const netPremium = legs.reduce((sum, leg) => sum + (leg.qty || 0) * (leg.premium || 0), 0);
  const modelNetPremium = legs.reduce((sum, leg) => {
    const fair = Number.isFinite(leg.fairPremium)
      ? leg.fairPremium
      : blackScholes({ type: leg.type, S, K: leg.strike, T, r, sigma: fairSigma }).price;
    return sum + (leg.qty || 0) * fair;
  }, 0);
  const { maxProfit, maxLoss } = strategyExtrema(legs, netPremium, S);
  const sd = sigma * Math.sqrt(T);
  const lower = Math.max(S * 0.01, S * Math.exp(-6 * sd));
  const upper = Math.min(S * 20, S * Math.exp(6 * sd));
  const step = (upper - lower) / (points - 1);
  const mu = Math.log(S) + (r - 0.5 * sigma * sigma) * T;
  let probability = 0;
  let expectedProfit = 0;
  let profitableProbability = 0;
  const curve = [];
  for (let i = 0; i < points; i += 1) {
    const st = lower + i * step;
    const density = st > 0 && sd > 0
      ? Math.exp(-0.5 * (((Math.log(st) - mu) / sd) ** 2)) / (st * sd * SQRT_2PI)
      : 0;
    const mass = density * step;
    const profit = strategyPayoff(legs, st) - netPremium;
    probability += mass;
    expectedProfit += profit * mass;
    if (profit > 0) profitableProbability += mass;
    curve.push({ st, profit });
  }
  const total = probability || 1;
  const pop = profitableProbability / total;
  const ev = expectedProfit / total;
  const edge = modelNetPremium - netPremium;
  const edgePct = Math.abs(netPremium) > 1e-9 ? (edge / Math.abs(netPremium)) * 100 : 0;
  return {
    netPremium,
    modelNetPremium,
    edge,
    edgePct,
    maxProfit,
    maxLoss,
    pop,
    ev,
    returnOnRisk: maxLoss < 0 ? ev / Math.abs(maxLoss) : 0,
    breakevens: breakevensFromCurve(curve),
    payoffCurve: curve,
    probabilityMass: total,
    fairSigma,
  };
}

export function summarizeChain(chain = [], spot, now = Date.now()) {
  const rows = (chain || []).filter(option => (
    option
    && option.expiry > now
    && option.strike > 0
    && option.mid > 0
    && option.iv > 0
  ));
  const groups = new Map();
  for (const option of rows) {
    if (!groups.has(option.expiry)) groups.set(option.expiry, []);
    groups.get(option.expiry).push(option);
  }
  const expiries = [];
  for (const [expiry, options] of groups) {
    const dte = (expiry - now) / 86400000;
    if (dte < 0.4) continue;
    const sorted = [...options].sort((a, b) => a.strike - b.strike);
    const atmStrike = sorted.reduce((best, option) => (
      Math.abs(option.strike - spot) < Math.abs(best - spot) ? option.strike : best
    ), sorted[0].strike);
    const atm = sorted.filter(option => option.strike === atmStrike);
    const atmCall = atm.find(option => option.type === 'call') || null;
    const atmPut = atm.find(option => option.type === 'put') || null;
    const atmIv = mean(atm.map(option => option.iv).filter(value => value > 0)) || mean(sorted.map(option => option.iv));
    const put25 = sorted
      .filter(option => option.type === 'put' && Number.isFinite(option.delta))
      .sort((a, b) => Math.abs(a.delta + 0.25) - Math.abs(b.delta + 0.25))[0] || null;
    const call25 = sorted
      .filter(option => option.type === 'call' && Number.isFinite(option.delta))
      .sort((a, b) => Math.abs(a.delta - 0.25) - Math.abs(b.delta - 0.25))[0] || null;
    const skew = put25 && call25 ? (put25.iv - call25.iv) * 100 : null;
    const openInterest = sorted.reduce((sum, option) => sum + (option.openInterest || 0), 0);
    const callOi = sorted.filter(option => option.type === 'call').reduce((sum, option) => sum + (option.openInterest || 0), 0);
    const putOi = sorted.filter(option => option.type === 'put').reduce((sum, option) => sum + (option.openInterest || 0), 0);
    expiries.push({
      expiry,
      dte,
      atmStrike,
      atmIv,
      atmCall,
      atmPut,
      skew,
      openInterest,
      callOi,
      putOi,
      putCallOiRatio: callOi > 0 ? putOi / callOi : null,
      expectedMove: spot * atmIv * Math.sqrt(dte / DAYS_PER_YEAR),
      strikes: sorted.length,
    });
  }
  expiries.sort((a, b) => a.dte - b.dte);
  const liquid = expiries.filter(row => row.dte >= 2 && row.dte <= 60);
  const defaultExpiry = (
    liquid.filter(row => row.dte >= 3 && row.dte <= 14).sort((a, b) => b.openInterest - a.openInterest)[0]
    || liquid.sort((a, b) => b.openInterest - a.openInterest)[0]
    || expiries[0]
    || null
  );
  return {
    expiries,
    term: expiries.map(row => ({ dte: row.dte, iv: row.atmIv, expiry: row.expiry })),
    defaultExpiry: defaultExpiry?.expiry || null,
    defaultRow: defaultExpiry,
    atmIv: defaultExpiry?.atmIv || 0,
    skew: defaultExpiry?.skew ?? null,
    spot,
  };
}

function pickByDelta(options, type, targetDelta, fallbackStrike) {
  const pool = options.filter(option => (
    option.type === type
    && option.mid > 0
    && option.iv > 0
    && (option.openInterest || 0) >= 0
    && (option.spreadPct == null || option.spreadPct < 0.35)
  ));
  if (!pool.length) return null;
  const withDelta = pool.filter(option => Number.isFinite(option.delta));
  if (withDelta.length) {
    return [...withDelta].sort((a, b) => Math.abs(a.delta - targetDelta) - Math.abs(b.delta - targetDelta))[0];
  }
  return [...pool].sort((a, b) => Math.abs(a.strike - fallbackStrike) - Math.abs(b.strike - fallbackStrike))[0];
}

function legFromOption(option, qty, S, T, modelSigma, r = 0) {
  if (!option) return null;
  const fair = blackScholes({ type: option.type, S, K: option.strike, T, r, sigma: modelSigma }).price;
  return {
    name: option.name,
    type: option.type,
    strike: option.strike,
    qty,
    premium: option.mid,
    fairPremium: fair,
    iv: option.iv,
    delta: option.delta,
    openInterest: option.openInterest || 0,
    spreadPct: option.spreadPct || 0,
  };
}

function scoreStrategy(result, legs) {
  const liquidity = mean(legs.map(leg => (
    clamp(1 - (leg.spreadPct || 0), 0, 1) * clamp(Math.log10((leg.openInterest || 0) + 1) / 4, 0, 1)
  )));
  const edgeScore = clamp(0.5 + (result.edgePct / 100) * 2, 0, 1);
  const popScore = clamp(result.pop, 0, 1);
  const evScore = clamp(0.5 + (result.maxLoss < 0 ? result.ev / Math.abs(result.maxLoss) : 0) * 4, 0, 1);
  return Math.round(100 * (0.35 * edgeScore + 0.3 * popScore + 0.25 * evScore + 0.1 * liquidity));
}

function strategyResult({ label, kind, legs, S, T, modelSigma, marketIv, preferredKind = null }) {
  const filtered = legs.filter(Boolean);
  if (filtered.length < 2) return null;
  const result = analyzeStrategy({ legs: filtered, S, sigma: modelSigma, T, fairSigma: modelSigma });
  if (!result) return null;
  const baseScore = scoreStrategy(result, filtered);
  const alignment = preferredKind ? (kind === preferredKind ? 8 : -4) : 0;
  const score = Math.max(0, Math.min(100, baseScore + alignment));
  const unbounded = filtered.some(leg => leg.type === 'call' && leg.qty > 0)
    && !filtered.some(leg => leg.type === 'call' && leg.qty < 0);
  const rewardRisk = !unbounded && result.maxLoss < 0 ? result.maxProfit / Math.abs(result.maxLoss) : null;
  const popGate = kind === 'short-vol' ? 0.6 : 0.4;
  const scoreGate = kind === 'short-vol' ? 65 : 60;
  const edgeGate = kind === 'short-vol' ? 5 : 8;
  const aligned = !preferredKind || kind === preferredKind;
  const qualified = aligned
    && result.ev > 0
    && result.maxLoss < 0
    && result.pop >= popGate
    && score >= scoreGate
    && result.edgePct >= edgeGate
    && (kind !== 'short-vol' || rewardRisk >= 0.3);
  const marketSide = result.netPremium >= 0
    ? (result.edge >= 0 ? 'cheaper' : 'richer')
    : (result.edge >= 0 ? 'richer' : 'cheaper');
  const thesis = result.edge >= 0
    ? `Market ${result.netPremium >= 0 ? 'debit' : 'credit'} is ${Math.abs(result.edgePct).toFixed(1)}% ${marketSide} than the model; the structure captures that gap.`
    : `Market ${result.netPremium >= 0 ? 'debit' : 'credit'} is ${Math.abs(result.edgePct).toFixed(1)}% ${marketSide} than the model; the edge is thin.`;
  return {
    label,
    kind,
    legs: filtered,
    ...result,
    rewardRisk,
    unboundedProfit: unbounded,
    score,
    qualified,
    marketIv,
    modelSigma,
    thesis,
  };
}

export function buildVolatilityStrategies({
  chain = [],
  spot,
  now = Date.now(),
  expiry = null,
  realizedVol = 0.5,
}) {
  if (!(spot > 0)) return null;
  const summary = summarizeChain(chain, spot, now);
  const chosenExpiry = expiry || summary.defaultExpiry;
  const row = summary.expiries.find(item => item.expiry === chosenExpiry) || summary.defaultRow;
  if (!row) return null;
  const options = chain.filter(option => option.expiry === chosenExpiry && option.mid > 0 && option.iv > 0);
  if (options.length < 4) return null;
  const T = Math.max(row.dte / DAYS_PER_YEAR, 1e-6);
  const iv = row.atmIv;
  const rv = clamp(realizedVol > 0 ? realizedVol : iv, 0.05, 5);
  const modelSigma = clamp(0.75 * rv + 0.25 * iv, 0.12, 3);
  const expected = expectedMove(spot, modelSigma, T);
  const atmStrike = row.atmStrike;
  const atmCall = pickByDelta(options, 'call', 0.5, atmStrike);
  const atmPut = pickByDelta(options, 'put', -0.5, atmStrike);

  const shortPut = pickByDelta(options, 'put', -0.3, spot - expected * 0.55);
  const longPut = pickByDelta(options, 'put', -0.12, (shortPut?.strike || spot) - expected * 0.55);
  const shortCall = pickByDelta(options, 'call', 0.3, spot + expected * 0.55);
  const longCall = pickByDelta(options, 'call', 0.12, (shortCall?.strike || spot) + expected * 0.55);

  const callLong = pickByDelta(options, 'call', 0.55, atmStrike);
  const callShort = pickByDelta(options, 'call', 0.3, spot + expected);
  const putLong = pickByDelta(options, 'put', -0.55, atmStrike);
  const putShort = pickByDelta(options, 'put', -0.3, spot - expected);

  const vrp = iv - modelSigma;
  const preferredKind = vrp > 0.05 ? 'short-vol' : vrp < -0.05 ? 'long-vol' : null;

  const strategies = [
    strategyResult({
      label: 'Iron condor',
      kind: 'short-vol',
      legs: [
        legFromOption(longPut, 1, spot, T, modelSigma),
        legFromOption(shortPut, -1, spot, T, modelSigma),
        legFromOption(shortCall, -1, spot, T, modelSigma),
        legFromOption(longCall, 1, spot, T, modelSigma),
      ],
      S: spot,
      T,
      modelSigma,
      marketIv: iv,
      preferredKind,
    }),
    strategyResult({
      label: 'Long straddle',
      kind: 'long-vol',
      legs: [
        legFromOption(atmCall, 1, spot, T, modelSigma),
        legFromOption(atmPut, 1, spot, T, modelSigma),
      ],
      S: spot,
      T,
      modelSigma,
      marketIv: iv,
      preferredKind,
    }),
    strategyResult({
      label: 'Bull call spread',
      kind: 'bullish',
      legs: [
        legFromOption(callLong, 1, spot, T, modelSigma),
        legFromOption(callShort, -1, spot, T, modelSigma),
      ],
      S: spot,
      T,
      modelSigma,
      marketIv: iv,
      preferredKind,
    }),
    strategyResult({
      label: 'Bear put spread',
      kind: 'bearish',
      legs: [
        legFromOption(putLong, 1, spot, T, modelSigma),
        legFromOption(putShort, -1, spot, T, modelSigma),
      ],
      S: spot,
      T,
      modelSigma,
      marketIv: iv,
      preferredKind,
    }),
  ].filter(Boolean).sort((a, b) => b.score - a.score);

  const verdict = vrp > 0.05 ? 'SELL PREMIUM' : vrp < -0.05 ? 'BUY PREMIUM' : 'STAND ASIDE';
  const recommended = verdict === 'STAND ASIDE' ? null : strategies.find(strategy => strategy.qualified) || null;
  return {
    spot,
    expiry: chosenExpiry,
    dte: row.dte,
    T,
    iv,
    rv,
    modelSigma,
    vrp,
    expectedMove: expected,
    atmStrike,
    skew: row.skew,
    strategies,
    recommended,
    verdict,
    summary,
    note: recommended
      ? 'Defined-risk structure. Max loss is the premium paid or the width of the spread minus credit.'
      : 'No structure clears positive EV, 45% probability of profit and the score gate. Standing aside is the model output.',
  };
}
