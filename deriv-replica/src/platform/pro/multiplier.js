// Multipliers candidate builder.
//
// Multipliers have no expiry. The plan is a confirmed structure trade with an
// ATR stop and a 2R target. Deriv lists multipliers on forex, metals, indices
// and crypto; the desk deliberately excludes the synthetic volatility indices
// from this family.
import { multiplierLimitFromPrices } from '../../lib/contracts.js';
import { directionalProbability } from './risefall.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const confidenceGrade = n => (n >= 82 ? 'A+' : n >= 72 ? 'A' : n >= 62 ? 'B' : n >= 50 ? 'C' : 'D');

export function isVolatilitySymbol(symbol) {
  return /^(R_|1HZ)/i.test(String(symbol || ''));
}

export function chooseMultiplier(contracts) {
  const list = (contracts?.multipliers || []).map(Number).filter(n => n > 0).sort((a, b) => a - b);
  if (!list.length) return null;
  return list.find(n => n >= 100) ?? list[0];
}

export function buildMultiplierCandidate({
  insights, analysis, contracts, symbol, stake = 1, minConfidence = 68,
}) {
  if (!contracts?.hasMultiplier || isVolatilitySymbol(symbol)) return null;
  if (insights.bias !== 'bullish' && insights.bias !== 'bearish') return null;
  const pa = analysis?.pa;
  const smc = analysis?.smc;
  const c = analysis?.confluence;
  if (pa?.state !== 'confirmed') return null;
  if (pa?.structure !== (insights.bias === 'bullish' ? 'up' : 'down')) return null;
  if (c?.trend?.label !== (insights.bias === 'bullish' ? 'Bullish' : 'Bearish')) return null;
  if (smc?.bias !== 'neutral' && smc?.bias !== insights.bias) return null;
  if (insights.confidence < minConfidence) return null;

  const price = Number(insights.price);
  const atr = Number(analysis?.snap?.atr);
  if (!(price > 0) || !(atr > 0)) return null;
  const multiplier = chooseMultiplier(contracts);
  if (!multiplier) return null;

  const long = insights.bias === 'bullish';
  const stopDistance = Math.max(atr * 1.2, price * 0.0008);
  const targetDistance = stopDistance * 2;
  const stopPrice = +(long ? price - stopDistance : price + stopDistance).toFixed(8);
  const targetPrice = +(long ? price + targetDistance : price - targetDistance).toFixed(8);
  const limits = multiplierLimitFromPrices({
    side: long ? 'up' : 'down',
    entry: price,
    stop: stopPrice,
    target: targetPrice,
    stake: Number(stake) || 1,
    multiplier,
  });
  if (!limits || limits.riskReward < 1.8) return null;

  const prob = directionalProbability({ insights, analysis });
  const confidence = Math.round(clamp(
    insights.confidence
      + (smc?.bias === insights.bias ? 5 : 0)
      + (prob - 0.5) * 40
      + (limits.riskReward >= 2 ? 2 : 0),
    0,
    99,
  ));
  const score = confidence * 0.65 + prob * 100 * 0.25 + Math.min(10, limits.riskReward * 3);
  const warnings = [...(insights.warnings || [])];
  warnings.push('Multipliers have no expiry. The stop and target are the exit plan.');
  return {
    tradeType: 'multiplier',
    side: 'multiplier',
    direction: long ? 'up' : 'down',
    label: long ? 'MULTIPLIER LONG' : 'MULTIPLIER SHORT',
    multiplier,
    stopLoss: limits.stopLoss,
    takeProfit: limits.takeProfit,
    stopPrice,
    targetPrice,
    riskPct: limits.riskPct,
    rewardPct: limits.rewardPct,
    riskReward: limits.riskReward,
    prob,
    ev: null,
    payout: null,
    confidence,
    grade: confidenceGrade(confidence),
    score,
    rationale: [
      `Confirmed ${long ? 'bullish' : 'bearish'} structure with ${c?.trend?.label || 'aligned'} trend.`,
      `${smc?.bias === insights.bias ? 'Smart SMC confirms the direction.' : 'Smart SMC is neutral, so the structure is the lead.'}`,
      `ATR stop ${limits.riskPct}% away and a 2R target ${limits.rewardPct}% away at x${multiplier}.`,
      `Risk/reward is ${limits.riskReward}:1 with no expiry; the stop is the exit.`,
    ],
    warnings,
    rules: contracts,
  };
}
