// Sell-only institutional options engine for listed crypto and non-crypto chains.
//
// The Python package in /quant is the research reference. This module is the
// deterministic browser port used by the live terminal: same formulas, same
// weights, same hard filters.

import {
  analyzeStrategy,
  blackScholes,
  clamp,
  expectedMove,
  intrinsic,
  mean,
  realizedVolatility,
  summarizeChain,
} from './optionsMath.js';
import { dealerFlow } from './dealerFlow.js';

export const SELL_WEIGHTS = {
  delta: 0.15,
  gamma: 0.15,
  vega: 0.20,
  theta: 0.15,
  iv: 0.10,
  pricing: 0.10,
  liquidity: 0.05,
  structure: 0.10,
};

export const SELL_THRESHOLDS = [
  [90, 'STRONG SELL CANDIDATE'],
  [80, 'SELL CANDIDATE'],
  [70, 'CONDITIONAL'],
];

const DAYS_PER_YEAR = 365;
const HOURS_PER_YEAR = 24 * DAYS_PER_YEAR;
const TIMEFRAME_HOURS = { '5m': 5 / 60, '15m': 15 / 60, '1H': 1, '4H': 4, '1D': 24 };

function last(values, count) {
  return (values || []).slice(-count);
}

function ema(values, period) {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i += 1) out.push(values[i] * k + out[i - 1] * (1 - k));
  return out;
}

function rsi(values, period = 14) {
  if (values.length < period + 1) return 50;
  let gain = 0;
  let loss = 0;
  for (let i = values.length - period; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    if (change >= 0) gain += change;
    else loss -= change;
  }
  if (loss === 0) return 100;
  const rs = (gain / period) / (loss / period);
  return 100 - 100 / (1 + rs);
}

function atr(candles, period = 14) {
  const rows = last(candles, period + 1);
  if (rows.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < rows.length; i += 1) {
    const previous = rows[i - 1].c;
    total += Math.max(
      rows[i].h - rows[i].l,
      Math.abs(rows[i].h - previous),
      Math.abs(rows[i].l - previous),
    );
  }
  return total / (rows.length - 1);
}

export function marketRead(candles = []) {
  const closes = candles.map(bar => bar.c).filter(value => value > 0);
  if (closes.length < 60) {
    return {
      ready: false,
      trend: 0,
      rsi: 50,
      rangePosition: 0.5,
      atrPct: 0,
      volatilityPercentile: 50,
      support: null,
      resistance: null,
    };
  }
  const ema9 = ema(closes, 9);
  const ema21 = ema(closes, 21);
  const ema50 = ema(closes, 50);
  const current = closes[closes.length - 1];
  const atrValue = atr(candles, 14);
  const atrPct = current > 0 ? (atrValue / current) * 100 : 0;
  const slope = (ema21[ema21.length - 1] - ema21[ema21.length - 6]) / Math.max(atrValue, 1e-9);
  const trend = clamp(((ema9[ema9.length - 1] - ema21[ema21.length - 1]) / Math.max(atrValue, 1e-9)) * 28 + slope * 18, -100, 100);
  const recent = last(candles, 60);
  const high = Math.max(...recent.map(bar => bar.h));
  const low = Math.min(...recent.map(bar => bar.l));
  const rangePosition = high > low ? (current - low) / (high - low) : 0.5;
  const ranges = [];
  for (let i = 15; i < candles.length; i += 1) {
    const window = candles.slice(i - 14, i + 1);
    ranges.push(atr(window, 14) / Math.max(candles[i].c, 1e-9));
  }
  const currentRange = ranges[ranges.length - 1] || 0;
  const percentile = ranges.length
    ? (ranges.filter(value => value <= currentRange).length / ranges.length) * 100
    : 50;
  return {
    ready: true,
    trend,
    rsi: rsi(closes, 14),
    rangePosition,
    atrPct,
    volatilityPercentile: percentile,
    support: low,
    resistance: high,
    ema9: ema9[ema9.length - 1],
    ema21: ema21[ema21.length - 1],
    ema50: ema50[ema50.length - 1],
  };
}

export function ivStats(dvol = [], currentIv = null) {
  const values = (dvol || [])
    .map(row => (typeof row === 'number' ? row : (Array.isArray(row) ? row[4] : row?.close)))
    .map(value => (Number.isFinite(value) && value > 5 ? value / 100 : value))
    .filter(value => Number.isFinite(value) && value > 0);
  if (values.length < 60 || !(currentIv > 0)) {
    return { ivRank: null, ivPercentile: null, ivObservations: values.length };
  }
  const low = Math.min(...values);
  const high = Math.max(...values);
  const rank = high > low ? clamp((currentIv - low) / (high - low), 0, 1) : null;
  const percentile = values.filter(value => value < currentIv).length / values.length;
  return {
    ivRank: rank == null ? null : rank * 100,
    ivPercentile: clamp(percentile, 0, 1) * 100,
    ivObservations: values.length,
    ivLow: low,
    ivHigh: high,
  };
}

export function volState({ candles = [], dailyCandles = [], dvol = [], atmIv = null, skew = null, termSlope = null }) {
  const rv7 = realizedVolatility(candles, { window: 168, periodsPerYear: HOURS_PER_YEAR });
  const rv30 = realizedVolatility(dailyCandles, { window: 30, periodsPerYear: DAYS_PER_YEAR });
  const expected = rv7 > 0 && rv30 > 0 ? 0.65 * rv7 + 0.35 * rv30 : (rv7 || rv30 || 0);
  const iv = atmIv > 0 ? atmIv : null;
  const vrp = iv != null && expected > 0 ? iv - expected : null;
  const stats = ivStats(dvol, iv);
  return {
    rv7: rv7 || null,
    rv30: rv30 || null,
    expectedRv: expected > 0 ? clamp(expected, 0.05, 3) : null,
    atmIv: iv,
    vrp,
    modelSigma: iv != null && expected > 0 ? clamp(0.75 * expected + 0.25 * iv, 0.12, 3) : null,
    skew,
    termSlope,
    ...stats,
    limitations: [
      ...(stats.ivRank == null ? ['DVOL history is too short for IV rank/percentile'] : []),
      ...(rv7 <= 0 ? ['Hourly candles unavailable for RV7'] : []),
      ...(rv30 <= 0 ? ['Daily candles unavailable for RV30'] : []),
    ],
  };
}

function enrich(option, modelSigma, r = 0) {
  const T = Math.max(option.dte / DAYS_PER_YEAR, 1e-8);
  const greeks = blackScholes({
    type: option.type,
    S: option.spot,
    K: option.strike,
    T,
    r,
    sigma: option.iv,
  });
  const fair = blackScholes({
    type: option.type,
    S: option.spot,
    K: option.strike,
    T,
    r,
    sigma: modelSigma,
  }).price;
  const value = intrinsic(option.type, option.spot, option.strike);
  const up = blackScholes({ type: option.type, S: option.spot * 1.01, K: option.strike, T, r, sigma: option.iv }).gamma;
  const down = blackScholes({ type: option.type, S: option.spot * 0.99, K: option.strike, T, r, sigma: option.iv }).gamma;
  return {
    ...option,
    ...greeks,
    fair,
    intrinsic: value,
    extrinsic: Math.max(0, option.mid - value),
    mispricingPct: fair > 1e-9 ? (option.mid - fair) / fair : 0,
    spreadPct: option.mid > 0 ? Math.max(0, (option.ask - option.bid) / option.mid) : null,
    deltaToPremium: option.mid > 0 ? Math.abs(greeks.delta) / option.mid : null,
    gammaToPremium: option.mid > 0 ? greeks.gamma / option.mid : null,
    vegaToPremium: option.mid > 0 ? greeks.vega / option.mid : null,
    thetaToPremium: option.mid > 0 ? Math.abs(greeks.theta) / option.mid : null,
    gammaAcceleration: up - down,
  };
}

export function enrichChain(chain, modelSigma, r = 0) {
  return chain.map(option => enrich(option, modelSigma, r));
}

function pick(options, type, targetDelta) {
  const pool = options.filter(option => option.type === type && option.mid > 0 && option.iv > 0);
  if (!pool.length) return null;
  return [...pool].sort((a, b) => Math.abs(a.delta - targetDelta) - Math.abs(b.delta - targetDelta))[0];
}

function leg(option, qty, modelSigma) {
  if (!option) return null;
  return {
    name: option.name,
    type: option.type,
    strike: option.strike,
    qty,
    premium: option.mid,
    fairPremium: option.fair,
    iv: option.iv,
    delta: option.delta,
    gamma: option.gamma,
    vega: option.vega,
    theta: option.theta,
    rho: option.rho,
    openInterest: option.openInterest,
    volume: option.volume,
    spreadPct: option.spreadPct,
    multiplier: option.multiplier || 1,
    modelSigma,
  };
}

function tradingCosts(legs, spot, multiplier = 1) {
  return legs.reduce((sum, item) => {
    const scale = item.multiplier || multiplier;
    const fee = Math.min(0.0003 * spot, 0.125 * item.premium) * scale;
    const slippage = 0.001 * item.premium * scale;
    return sum + Math.abs(item.qty) * (fee + slippage);
  }, 0);
}

function sellStructure({ label, kind, legs, spot, T, modelSigma, shortOptions, width, cashSecured, covered, multiplier = 1 }) {
  const filtered = legs.filter(Boolean);
  if (filtered.length < 1) return null;
  const result = analyzeStrategy({
    legs: filtered,
    S: spot,
    sigma: modelSigma,
    T,
    fairSigma: modelSigma,
    multiplier,
  });
  if (!result) return null;
  const credit = -result.netPremium;
  if (!(credit > 0)) return null;
  const fees = tradingCosts(filtered, spot, multiplier);
  const ev = result.ev - fees;
  const widthUsd = width * multiplier;
  let maxProfit = credit - fees;
  let maxLoss = -(widthUsd - credit + fees);
  if (kind === 'cash_put') {
    maxProfit = credit - fees;
    maxLoss = -(shortOptions[0].strike * multiplier - credit + fees);
  } else if (kind === 'covered_call') {
    maxProfit = credit - fees;
    maxLoss = -(spot * multiplier - credit + fees);
  }
  const definedRisk = ['bull_put', 'bear_call', 'iron_condor', 'cash_put', 'covered_call'].includes(kind);
  const collateral = kind === 'cash_put'
    ? Math.max(0, shortOptions[0].strike * multiplier - credit + fees)
    : kind === 'covered_call'
      ? spot * multiplier
      : Math.max(0, widthUsd - credit + fees);
  return {
    label,
    kind,
    legs: filtered,
    shortOptions,
    credit,
    maxProfit,
    maxLoss,
    width: widthUsd,
    multiplier,
    collateral,
    definedRisk,
    cashSecured,
    covered,
    pop: result.pop,
    ev,
    fees,
    breakevens: result.breakevens,
    payoffCurve: result.payoffCurve,
    rewardRisk: maxLoss < 0 ? maxProfit / Math.abs(maxLoss) : null,
    returnOnRisk: maxLoss < 0 ? ev / Math.abs(maxLoss) : null,
    fairSigma: modelSigma,
  };
}

export function buildSellStructures({ chain, spot, now, expiry, modelSigma, cashSecured = true, covered = false }) {
  const options = chain.filter(option => option.expiry === expiry && option.mid > 0 && option.iv > 0);
  if (options.length < 4 || !(spot > 0) || !(modelSigma > 0)) return [];
  const multiplier = Math.max(1, ...options.map(option => option.multiplier || 1));
  const T = Math.max((expiry - now) / 86400000 / DAYS_PER_YEAR, 1e-8);
  const shortPut = pick(options, 'put', -0.25);
  const longPut = pick(options, 'put', -0.10);
  const shortCall = pick(options, 'call', 0.25);
  const longCall = pick(options, 'call', 0.10);
  const structures = [];
  const putWidth = shortPut && longPut ? shortPut.strike - longPut.strike : 0;
  const callWidth = shortCall && longCall ? longCall.strike - shortCall.strike : 0;
  if (shortPut && longPut && putWidth > 0) {
    const built = sellStructure({
      label: 'Bull put credit spread',
      kind: 'bull_put',
      legs: [leg(shortPut, -1, modelSigma), leg(longPut, 1, modelSigma)],
      spot,
      T,
      modelSigma,
      shortOptions: [shortPut],
      width: putWidth,
      cashSecured,
      covered,
      multiplier,
    });
    if (built) structures.push(built);
  }
  if (shortCall && longCall && callWidth > 0) {
    const built = sellStructure({
      label: 'Bear call credit spread',
      kind: 'bear_call',
      legs: [leg(shortCall, -1, modelSigma), leg(longCall, 1, modelSigma)],
      spot,
      T,
      modelSigma,
      shortOptions: [shortCall],
      width: callWidth,
      cashSecured,
      covered,
      multiplier,
    });
    if (built) structures.push(built);
  }
  if (shortPut && longPut && shortCall && longCall && putWidth > 0 && callWidth > 0) {
    const built = sellStructure({
      label: 'Iron condor',
      kind: 'iron_condor',
      legs: [
        leg(shortPut, -1, modelSigma),
        leg(longPut, 1, modelSigma),
        leg(shortCall, -1, modelSigma),
        leg(longCall, 1, modelSigma),
      ],
      spot,
      T,
      modelSigma,
      shortOptions: [shortPut, shortCall],
      width: Math.max(putWidth, callWidth),
      cashSecured,
      covered,
      multiplier,
    });
    if (built) structures.push(built);
  }
  if (shortPut && cashSecured) {
    const built = sellStructure({
      label: 'Cash-secured put',
      kind: 'cash_put',
      legs: [leg(shortPut, -1, modelSigma)],
      spot,
      T,
      modelSigma,
      shortOptions: [shortPut],
      width: shortPut.strike,
      cashSecured,
      covered,
      multiplier,
    });
    if (built) structures.push(built);
  }
  if (shortCall && covered) {
    const built = sellStructure({
      label: 'Covered call',
      kind: 'covered_call',
      legs: [leg(shortCall, -1, modelSigma)],
      spot,
      T,
      modelSigma,
      shortOptions: [shortCall],
      width: spot,
      cashSecured,
      covered,
      multiplier,
    });
    if (built) structures.push(built);
  }
  return structures;
}

export function marketScore(market, kind) {
  const trend = market?.trend || 0;
  const rsiValue = market?.rsi ?? 50;
  const rangePosition = market?.rangePosition ?? 0.5;
  if (kind === 'bear_call' || kind === 'covered_call') {
    return clamp(50 - trend * 0.45 + Math.max(0, rsiValue - 55) * 1.2, 0, 100);
  }
  if (kind === 'bull_put' || kind === 'cash_put') {
    return clamp(50 + trend * 0.45 + Math.max(0, 55 - rsiValue) * 1.2, 0, 100);
  }
  return clamp(100 - Math.abs(trend) * 0.8 - Math.abs(rangePosition - 0.5) * 80, 0, 100);
}

function component(value, low, high) {
  if (!(high > low)) return 0;
  return 100 * clamp((value - low) / (high - low), 0, 1);
}

export function scoreSellStructure(structure, vol, market, { dte, eventChecked = false, minOi = 50, maxSpread = 0.25, micro = false, flow = null }) {
  const shorts = structure.shortOptions || [];
  if (!shorts.length) {
    return { decision: 'NO TRADE', score: 0, components: {}, hardFilters: ['No short leg'], reasonsFor: [], reasonsAgainst: [] };
  }
  const delta = Math.max(...shorts.map(option => Math.abs(option.delta)));
  const gamma1Pct = Math.max(...shorts.map(option => (
    option.mid > 0 ? (option.gamma * option.spot * 0.01) / option.mid : 1
  )));
  const thetaPct = Math.max(...shorts.map(option => (option.mid > 0 ? Math.abs(option.theta) / option.mid : 0)));
  const mispricing = mean(shorts.map(option => option.mispricingPct || 0));
  const spread = Math.max(...shorts.map(option => option.spreadPct || 0));
  const oi = Math.min(...shorts.map(option => option.openInterest || 0));
  const volume = Math.min(...shorts.map(option => option.volume || 0));
  const vrp = vol.vrp ?? -1;

  const components = {
    delta: 100 * clamp(1 - Math.abs(delta - 0.25) / 0.25, 0, 1),
    gamma: 100 * clamp(1 - gamma1Pct / 0.5, 0, 1),
    vega: component(vrp, 0, 0.15),
    theta: component(thetaPct, 0, 0.02),
    iv: 0.5 * ((vol.ivRank || 0) + (vol.ivPercentile || 0)),
    pricing: component(mispricing, 0, 0.15),
    liquidity: 100 * (
      0.4 * clamp(Math.log10(Math.max(oi, 0) + 1) / 3, 0, 1)
      + 0.4 * clamp(Math.log10(Math.max(volume, 0) + 1) / 2, 0, 1)
      + 0.2 * clamp(1 - spread / maxSpread, 0, 1)
    ),
    structure: marketScore(market, structure.kind),
  };
  const score = Object.entries(SELL_WEIGHTS).reduce((sum, [key, weight]) => sum + weight * components[key], 0);

  const reasonsFor = [];
  const reasonsAgainst = [];
  if (vrp > 0) reasonsFor.push(`VRP +${(vrp * 100).toFixed(1)} vol points`);
  else reasonsAgainst.push(`VRP ${(vrp * 100).toFixed(1)} vol points`);
  if (delta <= 0.35) reasonsFor.push(`Short delta ${delta.toFixed(2)} is outside the assignment danger zone`);
  else reasonsAgainst.push(`Short delta ${delta.toFixed(2)} is close to the money`);
  if (gamma1Pct > 0.25) reasonsAgainst.push(`Gamma consumes ${(gamma1Pct * 100).toFixed(1)}% of premium per 1% spot move`);
  else reasonsFor.push(`Gamma consumes only ${(gamma1Pct * 100).toFixed(1)}% of premium per 1% spot move`);
  if (mispricing > 0) reasonsFor.push(`Market mid is ${(mispricing * 100).toFixed(1)}% above model fair`);
  else reasonsAgainst.push(`Market mid is ${Math.abs(mispricing * 100).toFixed(1)}% below model fair`);
  if (structure.kind === 'iron_condor') reasonsFor.push('Two-sided premium capture with defined wings');
  if (structure.kind === 'bull_put') reasonsFor.push('Bullish/neutral credit spread with defined downside');
  if (structure.kind === 'bear_call') reasonsFor.push('Bearish/neutral credit spread with defined upside');
  if (spread > maxSpread) reasonsAgainst.push(`Bid-ask spread ${(spread * 100).toFixed(1)}% above ${(maxSpread * 100).toFixed(0)}% limit`);
  if (oi < minOi) reasonsAgainst.push(`Open interest ${oi.toFixed(0)} below ${minOi}`);
  if (volume < 1) reasonsAgainst.push('No traded volume');
  const minDte = micro ? 0.4 : 3;
  if (dte < minDte) reasonsAgainst.push(`Less than ${minDte} days to expiry`);
  if (dte > 45) reasonsAgainst.push('More than 45 days to expiry');
  if (micro) {
    reasonsFor.push('Small-TF mode: short-dated expiry');
    if (flow) {
      if (flow.score >= 55) reasonsFor.push(`Forced-move score ${flow.score.toFixed(0)} / 100`);
      else reasonsAgainst.push(`Forced-move score ${flow.score.toFixed(0)} / 100`);
      if (flow.bias === 'RANGE') reasonsAgainst.push('No directional dealer pressure');
    }
  }

  const hardFilters = [];
  if (dte < minDte || dte > 45) hardFilters.push(`DTE outside ${minDte}-45 days`);
  if (spread > maxSpread) hardFilters.push('Bid-ask spread too wide');
  if (oi < minOi) hardFilters.push('Open interest too thin');
  if (volume < 1) hardFilters.push('No volume');
  if (delta > 0.45) hardFilters.push('Short delta above 0.45');
  if (!(structure.ev > 0)) hardFilters.push('Expected value is not positive');
  if (!(structure.maxLoss < 0) || !Number.isFinite(structure.maxLoss)) hardFilters.push('Maximum loss is not quantified');
  if (structure.kind === 'cash_put' && !structure.cashSecured) hardFilters.push('Cash securing not confirmed');
  if (structure.kind === 'covered_call' && !structure.covered) hardFilters.push('Call coverage not confirmed');
  if (micro) {
    if (dte > 5) hardFilters.push('Small-TF mode requires expiry within 5 days');
    if (delta > 0.30) hardFilters.push('Small-TF short delta above 0.30');
    if (gamma1Pct > 0.35) hardFilters.push('Small-TF gamma above 35% of premium per 1% move');
    if (flow && flow.score < 55) hardFilters.push('Forced-move score below 55');
    if (flow && flow.bias === 'RANGE') hardFilters.push('No directional dealer pressure');
  }
  const popGate = micro ? 0.65 : structure.kind === 'iron_condor' ? 0.55 : 0.60;
  if (structure.pop < popGate) hardFilters.push(`POP below ${(popGate * 100).toFixed(0)}%`);

  let decision = 'NO TRADE';
  if (!hardFilters.length) {
    if (score >= 90) decision = 'STRONG SELL CANDIDATE';
    else if (score >= 80) decision = 'SELL CANDIDATE';
    else if (score >= 70) decision = 'CONDITIONAL';
  }
  if ((decision === 'STRONG SELL CANDIDATE' || decision === 'SELL CANDIDATE') && !eventChecked) {
    decision = 'CONDITIONAL';
    reasonsAgainst.push('Macro-event check unconfirmed; decision capped at CONDITIONAL');
  }
  return {
    decision,
    score: Math.round(score * 10) / 10,
    components,
    hardFilters,
    reasonsFor,
    reasonsAgainst,
    riskClass: structure.definedRisk ? 'DEFINED' : 'UNQUANTIFIED',
  };
}

export function stressStructure(structure, spot, T, modelSigma) {
  const entry = structure.legs.reduce((sum, item) => sum + item.qty * item.premium * (item.multiplier || structure.multiplier || 1), 0);
  const rows = [];
  for (const spotShock of [-0.05, -0.02, -0.01, 0.01, 0.02, 0.05]) {
    for (const ivShock of [-0.10, -0.05, 0, 0.05, 0.10]) {
      const value = structure.legs.reduce((sum, item) => sum + item.qty * blackScholes({
        type: item.type,
        S: spot * (1 + spotShock),
        K: item.strike,
        T,
        sigma: Math.max(0.01, (item.iv || modelSigma) + ivShock),
      }).price * (item.multiplier || structure.multiplier || 1), 0);
      rows.push({ spotShock, ivShock, pnl: value - entry });
    }
  }
  for (const days of [1, 7]) {
    const remaining = Math.max(T - days / DAYS_PER_YEAR, 1e-6);
    const value = structure.legs.reduce((sum, item) => sum + item.qty * blackScholes({
      type: item.type,
      S: spot,
      K: item.strike,
      T: remaining,
      sigma: item.iv || modelSigma,
    }).price * (item.multiplier || structure.multiplier || 1), 0);
    rows.push({ spotShock: 0, ivShock: 0, days, pnl: value - entry });
  }
  return rows;
}

export function sizePosition(structure, riskBudget, { availableCollateral = null, maxContracts = 25 } = {}) {
  const perContract = Math.abs(structure.maxLoss);
  const byRisk = perContract > 0 ? Math.floor(riskBudget / perContract) : 0;
  const byCollateral = availableCollateral != null && structure.collateral > 0
    ? Math.floor(availableCollateral / structure.collateral)
    : maxContracts;
  const contracts = Math.max(0, Math.min(maxContracts, byRisk, byCollateral));
  return {
    contracts,
    riskBudget,
    maxLossPerContract: perContract,
    totalMaxLoss: contracts * perContract,
    collateral: contracts * structure.collateral,
    cappedByCollateral: byCollateral < byRisk,
  };
}

export function portfolioGreeks(structure, spot, T, modelSigma, contracts = 1) {
  return structure.legs.reduce((totals, item) => {
    const g = blackScholes({
      type: item.type,
      S: spot,
      K: item.strike,
      T,
      sigma: item.iv || modelSigma,
    });
    const scale = item.multiplier || structure.multiplier || 1;
    return {
      delta: totals.delta + item.qty * g.delta * contracts * scale,
      gamma: totals.gamma + item.qty * g.gamma * contracts * scale,
      vega: totals.vega + item.qty * g.vega * contracts * scale,
      theta: totals.theta + item.qty * g.theta * contracts * scale,
      rho: totals.rho + item.qty * g.rho * contracts * scale,
      contracts,
    };
  }, { delta: 0, gamma: 0, vega: 0, theta: 0, rho: 0, contracts });
}

export function analyzeSellOpportunities({
  chain = [],
  spot,
  now = Date.now(),
  expiry = null,
  candles = [],
  dailyCandles = [],
  dvol = [],
  cashSecured = true,
  covered = false,
  eventChecked = false,
  riskBudget = 1000,
  marketCandles = [],
  timeframe = '1H',
  micro = false,
}) {
  if (!(spot > 0) || !chain.length) return null;
  const summary = summarizeChain(chain, spot, now);
  const microRow = micro
    ? summary.expiries
      .filter(item => item.dte >= 0.4 && item.dte <= 5 && item.strikes >= 8)
      .sort((a, b) => a.dte - b.dte)[0] || null
    : null;
  const chosenExpiry = expiry || microRow?.expiry || summary.defaultExpiry;
  const row = summary.expiries.find(item => item.expiry === chosenExpiry) || microRow || summary.defaultRow;
  if (!row) return null;
  const market = marketRead(marketCandles.length ? marketCandles : candles);
  const vol = volState({
    candles,
    dailyCandles,
    dvol,
    atmIv: row.atmIv,
    skew: row.skew,
    termSlope: summary.term?.length >= 2
      ? summary.term[summary.term.length - 1].iv - summary.term[0].iv
      : null,
  });
  if (!(vol.modelSigma > 0)) return null;
  const enriched = enrichChain(chain, vol.modelSigma);
  const flow = dealerFlow({
    chain: enriched,
    spot,
    now,
    expiry: chosenExpiry,
    micro,
    timeframe,
    market,
  });
  const options = enriched.filter(option => option.expiry === chosenExpiry);
  const structures = buildSellStructures({
    chain: enriched,
    spot,
    now,
    expiry: chosenExpiry,
    modelSigma: vol.modelSigma,
    cashSecured,
    covered,
  });
  const T = Math.max(row.dte / DAYS_PER_YEAR, 1e-8);
  const reports = structures.map(structure => {
    const scoring = scoreSellStructure(structure, vol, market, {
      dte: row.dte,
      eventChecked,
      micro,
      flow,
    });
    const short = structure.shortOptions[0];
    const sizing = sizePosition(structure, riskBudget, { maxContracts: micro ? 5 : 25 });
    if (sizing.contracts <= 0) {
      scoring.decision = 'NO TRADE';
      scoring.hardFilters = [...scoring.hardFilters, 'Risk budget too small for one contract'];
    }
    const greeks = portfolioGreeks(structure, spot, T, vol.modelSigma, Math.max(1, sizing.contracts));
    const multiplier = structure.multiplier || 1;
    return {
      underlying: short.currency || 'BTC',
      multiplier,
      expiry: chosenExpiry,
      expiryLabel: new Date(chosenExpiry).toISOString().slice(0, 10),
      dte: row.dte,
      strike: short.strike,
      optionType: short.type,
      shortStrikes: structure.legs.filter(leg => leg.qty < 0).map(leg => leg.strike).sort((a, b) => a - b),
      shortTypes: [...new Set(structure.legs.filter(leg => leg.qty < 0).map(leg => leg.type))],
      strategy: structure.label,
      kind: structure.kind,
      premium: short.mid * multiplier,
      credit: structure.credit,
      delta: short.delta * multiplier,
      gamma: short.gamma * multiplier,
      vega: short.vega * multiplier,
      theta: short.theta * multiplier,
      rho: short.rho * multiplier,
      iv: short.iv,
      ivRank: vol.ivRank,
      ivPercentile: vol.ivPercentile,
      historicalVolatility: vol.rv30,
      expectedRealizedVolatility: vol.expectedRv,
      volatilityRiskPremium: vol.vrp,
      openInterest: short.openInterest,
      volume: short.volume,
      bidAskSpread: short.spreadPct,
      theoreticalFairValue: short.fair * multiplier,
      intrinsic: short.intrinsic * multiplier,
      extrinsic: short.extrinsic * multiplier,
      mispricingPct: short.mispricingPct,
      probabilityOfProfit: structure.pop,
      expectedValue: structure.ev,
      fees: structure.fees,
      maxProfit: structure.maxProfit,
      maxLoss: structure.maxLoss,
      breakevens: structure.breakevens,
      score: scoring.score,
      components: scoring.components,
      decision: scoring.decision,
      riskClass: scoring.riskClass,
      reasonsFor: scoring.reasonsFor,
      reasonsAgainst: scoring.reasonsAgainst,
      hardFilters: scoring.hardFilters,
      stress: stressStructure(structure, spot, T, vol.modelSigma),
      sizing,
      portfolioGreeks: greeks,
      legs: structure.legs,
      collateral: structure.collateral,
      rewardRisk: structure.rewardRisk,
      returnOnRisk: structure.returnOnRisk,
      modelSigma: vol.modelSigma,
      flowScore: flow?.score ?? null,
      flowBias: flow?.bias ?? null,
      limitations: vol.limitations,
    };
  }).sort((a, b) => b.score - a.score);
  const actionable = reports.find(report => report.decision === 'STRONG SELL CANDIDATE' || report.decision === 'SELL CANDIDATE')
    || reports.find(report => report.decision === 'CONDITIONAL')
    || null;
  const best = actionable || reports[0] || null;
  const verdict = !best
    ? 'STAND ASIDE'
    : best.decision === 'STRONG SELL CANDIDATE' || best.decision === 'SELL CANDIDATE'
      ? 'SELL'
      : best.decision === 'CONDITIONAL'
        ? 'CONDITIONAL'
        : 'NO TRADE';
  const timeframeHours = TIMEFRAME_HOURS[timeframe] || 1;
  const horizonHours = micro ? clamp(timeframeHours * 4, 0.5, 24) : 24;
  const horizonMove = expectedMove(spot, vol.modelSigma, horizonHours / HOURS_PER_YEAR);
  const bestBreakeven = best?.breakevens?.length
    ? best.breakevens.reduce((nearest, level) => (
      Math.abs(level - spot) < Math.abs(nearest - spot) ? level : nearest
    ), best.breakevens[0])
    : null;
  const bestContracts = Math.max(1, best?.sizing?.contracts || 1);
  const netGammaPerContract = best ? best.portfolioGreeks.gamma / bestContracts : 0;
  const thetaPerContract = best ? best.portfolioGreeks.theta / bestContracts : 0;
  const microState = {
    enabled: micro,
    timeframe,
    timeframeHours,
    horizonHours,
    horizonMove,
    horizonMovePct: spot > 0 ? horizonMove / spot : null,
    expiryHours: row.dte * 24,
    timeStopHours: flow?.timeStopHours ?? Math.min(row.dte * 24 * 0.5, 8),
    gammaPer1Pct: best ? Math.abs(netGammaPerContract) * spot * spot * 0.01 : null,
    thetaPerHour: best ? thetaPerContract / 24 : null,
    breakevenDistancePct: bestBreakeven == null ? null : (bestBreakeven - spot) / spot,
  };
  return {
    sellOnly: true,
    spot,
    expiry: chosenExpiry,
    dte: row.dte,
    summary,
    vol,
    market,
    options,
    structures,
    reports,
    best,
    actionable,
    verdict,
    atmStrike: row.atmStrike,
    atmIv: row.atmIv,
    expectedMove: row.expectedMove,
    skew: row.skew,
    termSlope: vol.termSlope,
    eventChecked,
    timeframe,
    multiplier: row?.multiplier || options[0]?.multiplier || 1,
    micro: microState,
    flow,
    limitations: [
      ...vol.limitations,
      ...(flow?.limitations || []),
      ...(micro ? ['Small-TF mode uses the nearest daily expiry; listed venues have no 5-minute options.'] : []),
      ...(eventChecked ? [] : ['Macro-event check is unconfirmed']),
    ],
  };
}
