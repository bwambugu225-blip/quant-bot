// Estimated dealer gamma / forced-move read from the listed option chain.
//
// Deribit does not publish dealer positioning. This module estimates it from
// open interest and Black-Scholes gamma, using the common convention that call
// open interest is positive gamma and put open interest is negative gamma.
// Treat every level as a probabilistic pressure map, not a promise.

import { blackScholes, clamp } from './optionsMath.js';

const DAYS_PER_YEAR = 365;

const TIMEFRAME_HOURS = {
  '5m': 5 / 60,
  '15m': 15 / 60,
  '1H': 1,
  '4H': 4,
  '1D': 24,
};

function finite(value, fallback = 0) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function optionGreeks(option, spot, T, sigma, overrides = {}) {
  return blackScholes({
    type: option.type,
    S: spot,
    K: option.strike,
    T: Math.max(T, 1e-8),
    r: 0,
    sigma,
    ...overrides,
  });
}

function gammaNotional(gamma, spot, openInterest, contractSize = 1) {
  return Math.abs(gamma) * spot * spot * 0.01 * Math.max(0, openInterest) * Math.max(1, contractSize);
}

function maxPainFor(strikes, options) {
  if (!strikes.length) return null;
  let bestStrike = strikes[0];
  let bestValue = Infinity;
  for (const terminal of strikes) {
    const value = options.reduce((sum, option) => {
      const intrinsic = option.type === 'call'
        ? Math.max(0, terminal - option.strike)
        : Math.max(0, option.strike - terminal);
      return sum + intrinsic * Math.max(0, option.openInterest) * Math.max(1, option.contractSize || 1);
    }, 0);
    if (value < bestValue) {
      bestValue = value;
      bestStrike = terminal;
    }
  }
  return bestStrike;
}

function gammaFlipFor(rows) {
  let cumulative = 0;
  let previous = null;
  for (const row of rows) {
    const next = cumulative + row.netGamma;
    if (previous && Math.sign(previous.cumulative) !== Math.sign(next) && previous.cumulative !== 0) {
      const span = Math.abs(previous.cumulative) + Math.abs(next);
      const ratio = span > 0 ? Math.abs(previous.cumulative) / span : 0;
      return previous.strike + (row.strike - previous.strike) * ratio;
    }
    previous = { strike: row.strike, cumulative: next };
    cumulative = next;
  }
  return null;
}

function nearestLevel(spot, levels) {
  const candidates = levels.filter(value => Number.isFinite(value) && value > 0);
  if (!candidates.length) return null;
  return candidates.reduce((best, value) => (
    Math.abs(value - spot) < Math.abs(best - spot) ? value : best
  ), candidates[0]);
}

export function dealerFlow({
  chain = [],
  spot,
  now = Date.now(),
  expiry = null,
  micro = false,
  timeframe = '15m',
  market = null,
  maxDte = null,
} = {}) {
  if (!(spot > 0)) return null;
  const horizonDays = maxDte ?? (micro ? 3 : 14);
  const options = (chain || []).filter(option => {
    if (!option || !(option.strike > 0) || !(option.mid > 0) || !(option.iv > 0)) return false;
    if (!(option.expiry > now)) return false;
    const dte = (option.expiry - now) / 86400000;
    return dte >= 0.4 && dte <= horizonDays;
  });
  if (!options.length) return null;

  const byStrike = new Map();
  for (const option of options) {
    const T = Math.max((option.expiry - now) / 86400000 / DAYS_PER_YEAR, 1e-8);
    const sigma = finite(option.iv);
    const greeks = optionGreeks(option, spot, T, sigma);
    const nextDay = optionGreeks(option, spot, Math.max(T - 1 / DAYS_PER_YEAR, 1e-8), sigma);
    const higherVol = optionGreeks(option, spot, T, sigma + 0.01);
    const oi = Math.max(0, finite(option.openInterest));
    const size = Math.max(1, finite(option.contractSize, 1));
    const gamma = gammaNotional(greeks.gamma, spot, oi, size);
    const delta = greeks.delta * spot * oi * size;
    const charm = (nextDay.delta - greeks.delta) * spot * oi * size;
    const vanna = (higherVol.delta - greeks.delta) * spot * oi * size;
    const row = byStrike.get(option.strike) || {
      strike: option.strike,
      callOi: 0,
      putOi: 0,
      callGamma: 0,
      putGamma: 0,
      callDelta: 0,
      putDelta: 0,
      charm: 0,
      vanna: 0,
      openInterest: 0,
    };
    if (option.type === 'call') {
      row.callOi += oi;
      row.callGamma += gamma;
      row.callDelta += delta;
    } else {
      row.putOi += oi;
      row.putGamma += gamma;
      row.putDelta += delta;
    }
    row.charm += charm;
    row.vanna += vanna;
    row.openInterest += oi;
    byStrike.set(option.strike, row);
  }

  const rows = [...byStrike.values()]
    .map(row => ({ ...row, netGamma: row.callGamma - row.putGamma }))
    .sort((a, b) => a.strike - b.strike);
  const strikes = rows.map(row => row.strike);
  const netGex = rows.reduce((sum, row) => sum + row.netGamma, 0);
  const grossGex = rows.reduce((sum, row) => sum + Math.abs(row.netGamma), 0);
  const gammaFlip = gammaFlipFor(rows);
  const maxPain = maxPainFor(strikes, options);
  const callWall = rows.filter(row => row.callGamma > 0).sort((a, b) => b.callGamma - a.callGamma)[0]?.strike ?? null;
  const putWall = rows.filter(row => row.putGamma > 0).sort((a, b) => b.putGamma - a.putGamma)[0]?.strike ?? null;
  const nearest = nearestLevel(spot, [gammaFlip, maxPain, callWall, putWall]);
  const selectedExpiry = expiry && options.some(option => option.expiry === expiry)
    ? expiry
    : Math.min(...options.map(option => option.expiry));
  const selectedDte = (selectedExpiry - now) / 86400000;
  const nearPin = maxPain && Math.abs(spot - maxPain) / spot <= 0.0035 && selectedDte <= 2.5;
  let bias = 'RANGE';
  if (nearPin) bias = 'PIN';
  else if (callWall && spot > callWall) bias = 'UP';
  else if (putWall && spot < putWall) bias = 'DOWN';
  else if (gammaFlip && netGex < 0 && spot > gammaFlip) bias = 'UP';
  else if (gammaFlip && netGex > 0 && spot < gammaFlip) bias = 'DOWN';

  let score = 0;
  if (selectedDte <= 1.5) score += 30;
  else if (selectedDte <= 3) score += 20;
  else if (selectedDte <= 7) score += 10;
  if (gammaFlip) {
    const distance = Math.abs(spot - gammaFlip) / spot;
    score += clamp(1 - distance / 0.01, 0, 1) * 25;
  }
  if (callWall || putWall) {
    const wallDistance = Math.min(
      ...([callWall, putWall].filter(Number.isFinite).map(level => Math.abs(spot - level) / spot)),
    );
    score += clamp(1 - wallDistance / 0.02, 0, 1) * 15;
  }
  if (maxPain) score += clamp(1 - Math.abs(spot - maxPain) / spot / 0.02, 0, 1) * 10;
  score += (grossGex > 0 ? clamp(Math.abs(netGex) / grossGex, 0, 1) : 0) * 10;
  if (market?.trend) score += clamp(Math.abs(market.trend) / 100, 0, 1) * 10;
  if (bias === 'RANGE') score -= 10;
  score = clamp(score, 0, 100);

  const timeframeHours = TIMEFRAME_HOURS[timeframe] || 1;
  const timeStopHours = Math.min(Math.max(1, timeframeHours * 8), Math.max(1, selectedDte * 24 * 0.5));
  const trigger = bias === 'UP' ? callWall : bias === 'DOWN' ? putWall : maxPain;
  const upsideTarget = rows.filter(row => row.strike > spot && row.netGamma > 0).sort((a, b) => a.strike - b.strike)[0]?.strike;
  const downsideTarget = rows.filter(row => row.strike < spot && row.netGamma < 0).sort((a, b) => b.strike - a.strike)[0]?.strike;
  const target = bias === 'UP' ? upsideTarget ?? maxPain : bias === 'DOWN' ? downsideTarget ?? maxPain : maxPain;
  const invalidation = gammaFlip ?? nearest;
  const topStrikes = [...rows]
    .sort((a, b) => Math.abs(b.netGamma) - Math.abs(a.netGamma))
    .slice(0, 8)
    .map(row => ({
      strike: row.strike,
      netGamma: row.netGamma,
      callOi: row.callOi,
      putOi: row.putOi,
      openInterest: row.openInterest,
      distancePct: (row.strike - spot) / spot,
    }));

  const flipSide = gammaFlip == null
    ? 'no clear flip'
    : spot >= gammaFlip ? 'above the flip' : 'below the flip';
  const scenario = bias === 'PIN'
    ? `Spot is pinning near ${maxPain.toLocaleString('en-US')}. Dealers can dampen moves into that strike until expiry; a clean break of the pin releases the move.`
    : bias === 'UP'
      ? `Spot is above the ${callWall?.toLocaleString('en-US') || 'call'} wall and ${flipSide}. A hold above the wall can force dealer hedging into the move; failure back through ${invalidation?.toLocaleString('en-US') || 'the flip'} invalidates it.`
      : bias === 'DOWN'
        ? `Spot is below the ${putWall?.toLocaleString('en-US') || 'put'} wall and ${flipSide}. A hold below the wall can force dealer hedging into the move; recovery through ${invalidation?.toLocaleString('en-US') || 'the flip'} invalidates it.`
        : `Spot is between the gamma walls with no clean forced-move trigger. The ${nearest?.toLocaleString('en-US') || 'nearest'} level is the first pressure point; wait for acceptance through it.`;

  return {
    score,
    bias,
    spot,
    expiry: selectedExpiry,
    dte: selectedDte,
    timeframe,
    timeframeHours,
    timeStopHours,
    netGex,
    grossGex,
    gammaFlip,
    maxPain,
    callWall,
    putWall,
    nearest,
    trigger,
    target,
    invalidation,
    topStrikes,
    scenario,
    assumptions: [
      'Dealer gamma is estimated from open interest: calls positive, puts negative.',
      'No dealer flow tape is available on the public API.',
      'Max pain is the strike that minimizes aggregate option intrinsic value at expiry.',
    ],
    limitations: [
      'This is a probabilistic hedging-pressure map, not a guarantee of direction.',
      'Open interest lags; a large print can invalidate the map.',
    ],
  };
}
