// Rise / Fall candidate builder for the Pro engine.
//
// Deriv lists CALL/PUT on ticks for synthetics and on intraday/daily expiries
// for forex, metals and indices. The plan follows the venue windows instead of
// assuming a tick contract is always available.
import { expiryLabel, tickSecondsFor } from '../../lib/touch.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const confidenceGrade = n => (n >= 82 ? 'A+' : n >= 72 ? 'A' : n >= 62 ? 'B' : n >= 50 ? 'C' : 'D');

export function riseFallExpiry(contracts, symbol, tickSeconds = null) {
  const rf = contracts?.riseFall;
  const windows = rf?.windows || {};
  const secondsPerTick = Number(rf?.tickSeconds) || tickSeconds || tickSecondsFor(symbol);
  if (windows.tick) {
    const min = Math.max(1, Number(windows.tick.minTicks) || 1);
    const max = Math.max(min, Math.min(10, Number(windows.tick.maxTicks) || 10));
    const duration = clamp(5, min, max);
    return { duration, unit: 't', seconds: duration * secondsPerTick, type: 'tick', label: expiryLabel({ duration, unit: 't' }) };
  }
  if (windows.intraday) {
    const seconds = Math.max(60, Number(windows.intraday.minSeconds) || 900);
    const unit = seconds >= 3600 && seconds % 3600 === 0 ? 'h' : 'm';
    const duration = Math.max(1, Math.round(seconds / (unit === 'h' ? 3600 : 60)));
    return { duration, unit, seconds: duration * (unit === 'h' ? 3600 : 60), type: 'intraday', label: expiryLabel({ duration, unit }) };
  }
  if (windows.daily) {
    return { duration: 1, unit: 'd', seconds: 86400, type: 'daily', label: expiryLabel({ duration: 1, unit: 'd' }) };
  }
  return null;
}

export function directionalProbability({ insights, analysis }) {
  const c = analysis?.confluence;
  const pa = analysis?.pa;
  const smc = analysis?.smc;
  let p = 0.5;
  p += Math.max(0, Number(c?.trend?.score) || 0) * 0.055;
  p += Math.max(0, Number(c?.momentum?.score) || 0) * 0.045;
  if (pa?.state === 'confirmed') p += 0.025;
  else if (pa?.state === 'late') p -= 0.02;
  if (smc?.bias === insights?.bias) p += 0.025;
  if (insights?.mtf?.alignment >= 70) p += 0.02;
  if (c?.volatility?.label === 'Compressed') p -= 0.015;
  return +clamp(p, 0.5, 0.78).toFixed(4);
}

export function buildRiseFallCandidate({
  insights, analysis, contracts, symbol, edgeFloor = 0.04, payout = 1.9, tickSeconds = null,
}) {
  if (!contracts?.hasRiseFall) return null;
  if (insights.bias !== 'bullish' && insights.bias !== 'bearish') return null;
  const expiry = riseFallExpiry(contracts, symbol, tickSeconds);
  if (!expiry) return null;
  const direction = insights.bias === 'bullish' ? 'rise' : 'fall';
  const prob = directionalProbability({ insights, analysis });
  const ev = prob * payout - 1;
  if (ev < edgeFloor) return null;
  const confidence = Math.round(clamp(
    insights.confidence
      + (prob - 0.5) * 80
      + (analysis?.pa?.state === 'confirmed' ? 4 : 0)
      + (analysis?.smc?.bias === insights.bias ? 4 : 0),
    0,
    99,
  ));
  const candidateScore = confidence * 0.65 + prob * 100 * 0.25 + Math.max(0, ev * 100) * 0.1;
  const warnings = [...(insights.warnings || [])];
  if (expiry.type === 'daily') warnings.push('Rise/Fall only lists a daily expiry on this market; the signal has to survive a slow settlement.');
  if (prob < 0.54) warnings.push('Directional probability is close to a coin flip.');
  return {
    tradeType: 'risefall',
    side: 'risefall',
    direction,
    label: direction === 'rise' ? 'RISE' : 'FALL',
    duration: expiry.duration,
    unit: expiry.unit,
    expirySeconds: expiry.seconds,
    expiryType: expiry.type,
    expiryLabel: expiry.label,
    prob,
    ev,
    payout,
    confidence,
    grade: confidenceGrade(confidence),
    score: candidateScore,
    rationale: [
      `${direction === 'rise' ? 'Bullish' : 'Bearish'} ${analysis?.pa?.state || 'structure'} read with ${analysis?.confluence?.trend?.label || 'mixed'} trend.`,
      `${analysis?.smc?.bias === insights.bias ? 'Smart SMC agrees with the direction.' : 'Smart SMC is not confirming the direction yet.'}`,
      `Venue expiry is ${expiry.label}; a Rise/Fall contract settles at the exit spot.`,
      insights.mtf ? `${insights.mtf.alignment}% multi-timeframe alignment.` : 'Single-timeframe scan.',
    ],
    warnings,
    rules: contracts,
  };
}
