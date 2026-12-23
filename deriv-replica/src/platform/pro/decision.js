// APEX Pro decision engine.
//
// This is deliberately deterministic. It reads the confluence, multi-timeframe
// and volatility layers that already drive the chart, then prices two Touch /
// No Touch candidates against the same reflection model the broker uses. It
// never calls a language model and never claims certainty.

import { barrierFromPercent } from '../../lib/contracts.js';
import { planTouch, sigmaPerSecond } from '../../lib/touch.js';
import { tfSeconds } from '../periods.js';
import { buildRiseFallCandidate } from './risefall.js';
import { buildMultiplierCandidate } from './multiplier.js';

const REGIME = { Expanding: 'expansion', Compressed: 'compression', Normal: 'normal' };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const tone = v => (v > 0.15 ? 'up' : v < -0.15 ? 'down' : 'flat');

export function regimeFromLabel(label) {
  return REGIME[label] || 'normal';
}

export function confidenceGrade(confidence) {
  const n = Number(confidence) || 0;
  if (n >= 82) return 'A+';
  if (n >= 72) return 'A';
  if (n >= 62) return 'B';
  if (n >= 50) return 'C';
  return 'D';
}

export function directionFor(side, bias, momentumScore = 0) {
  const up = Number(momentumScore) >= 0;
  if (side === 'no_touch') {
    if (bias === 'bullish') return 'below';
    if (bias === 'bearish') return 'above';
    return up ? 'below' : 'above';
  }
  if (bias === 'bullish') return 'above';
  if (bias === 'bearish') return 'below';
  return up ? 'above' : 'below';
}

function nearestLevel(list, price, side) {
  if (!Array.isArray(list) || !(Number(price) > 0)) return null;
  const filtered = list.filter(l => Number.isFinite(Number(l?.price)) && (side === 'above' ? l.price > price : l.price < price));
  filtered.sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price));
  return filtered[0] || null;
}

function buildInsights({ analysis, multi, lastPrice, decimals = 2, timeframeId = '5m' }) {
  const c = analysis?.confluence;
  const snap = analysis?.snap;
  if (!c || !snap) {
    return {
      ready: false,
      bias: 'neutral',
      confidence: 0,
      grade: 'D',
      score: 50,
      regime: 'normal',
      atrPct: null,
      insights: [],
      warnings: ['Waiting for enough bars to build a Pro read.'],
      narrative: 'The Pro read needs at least 60 closed bars.',
      invalidation: { support: null, resistance: null, pivot: null, vwap: null },
      mtf: null,
      patterns: [],
      rows: [],
    };
  }

  const price = num(Number(lastPrice)) ?? num(snap.price);
  const scanOnly = !!multi?.scanOnly;
  const agg = multi?.aggregate || (multi && (multi.bias != null || multi.alignment != null || multi.score != null) ? multi : null);
  const rows = agg?.rows || (Array.isArray(multi?.rows) && multi.rows.some(r => r.bias != null) ? multi.rows : []);
  const patterns = analysis.patterns || [];
  const levels = analysis.levels || {};
  const pivots = levels.pivots || {};
  const support = nearestLevel(levels.support, price, 'below')
    || (Number(pivots.s1) > 0 && pivots.s1 < price ? { price: pivots.s1 } : null)
    || (Number(levels.dayLow) > 0 && levels.dayLow < price ? { price: levels.dayLow } : null);
  const resistance = nearestLevel(levels.resistance, price, 'above')
    || (Number(pivots.r1) > 0 && pivots.r1 > price ? { price: pivots.r1 } : null)
    || (Number(levels.dayHigh) > 0 && levels.dayHigh > price ? { price: levels.dayHigh } : null);
  const atrPct = num(c.volatility?.atrPct) ?? (snap.atr > 0 && price > 0 ? (snap.atr / price) * 100 : null);
  const alignment = Number(agg?.alignment) || 0;
  const score = Number(c.score) || 50;
  const t = Number(c.trend?.score) || 0;
  const m = Number(c.momentum?.score) || 0;
  const s = Number(c.structure?.score) || 0;
  const tDir = tone(t);
  const mDir = tone(m);
  const sDir = tone(s);
  const factorConflict = tDir !== 'flat' && mDir !== 'flat' && tDir !== mDir;
  let bias = c.bias || 'neutral';
  if (factorConflict) bias = 'neutral';
  else if (tDir === 'up' && mDir === 'up') bias = 'bullish';
  else if (tDir === 'down' && mDir === 'down') bias = 'bearish';
  if (sDir !== 'flat' && bias !== 'neutral' && sDir !== bias) bias = 'neutral';
  if (bias === 'neutral' && agg && agg.bias !== 'neutral' && alignment >= 70 && !factorConflict) bias = agg.bias;
  const conflict = !!(agg && agg.bias !== 'neutral' && bias !== 'neutral' && agg.bias !== bias && alignment >= 55);
  let confidence = 38 + Math.abs(score - 50) * 0.75;
  confidence += Math.max(0, alignment - 50) * 0.35;
  if (tDir !== 'flat' && tDir === mDir) confidence += 7;
  if (sDir !== 'flat' && sDir === tDir) confidence += 5;
  if (factorConflict) confidence -= 8;
  if (c.volatility?.label === 'Normal') confidence += 2;
  if (c.volatility?.label === 'Expanding') confidence += 1;
  if (c.volatility?.label === 'Compressed') confidence -= 3;
  if (patterns.length) confidence += Math.min(4, patterns.length * 2);
  if (analysis.pa?.state === 'wait') confidence -= 6;
  else if (analysis.pa?.state === 'armed') confidence -= 2;
  if (conflict) confidence -= 12;
  if (!agg) confidence -= 4;
  confidence = Math.round(clamp(confidence, 0, 98));

  const insights = [
    {
      id: 'trend',
      title: 'Trend',
      value: c.trend?.label || 'Mixed',
      detail: `EMA 20 ${num(snap.ema20) != null ? snap.ema20.toFixed(decimals) : '—'} · EMA 50 ${num(snap.ema50) != null ? snap.ema50.toFixed(decimals) : '—'}`,
      tone: tDir,
      weight: Math.abs(t),
    },
    {
      id: 'momentum',
      title: 'Momentum',
      value: c.momentum?.label || 'Neutral',
      detail: `RSI ${num(snap.rsi) != null ? snap.rsi.toFixed(1) : '—'} · MACD hist ${num(snap.macd?.hist) != null ? snap.macd.hist.toFixed(2) : '—'}`,
      tone: mDir,
      weight: Math.abs(m),
    },
    {
      id: 'structure',
      title: 'Structure',
      value: c.structure?.label || 'Range',
      detail: `${analysis.pa?.state || 'wait'} · ${analysis.pa?.bos ? `BOS ${analysis.pa.bos.dir}` : analysis.pa?.choch ? `CHOCH ${analysis.pa.choch.dir}` : 'no break'}`,
      tone: sDir,
      weight: Math.abs(s),
    },
    {
      id: 'volatility',
      title: 'Volatility',
      value: c.volatility?.label || 'Unknown',
      detail: atrPct != null ? `ATR ${atrPct.toFixed(2)}% of spot${num(c.volatility?.percentile) != null ? ` · ${Math.round(c.volatility.percentile)}th percentile` : ''}` : 'ATR is still warming up',
      tone: c.volatility?.label === 'Compressed' ? 'warn' : 'flat',
      weight: 0.3,
    },
    {
      id: 'mtf',
      title: 'Multi-timeframe',
      value: agg ? `${alignment}% aligned` : scanOnly ? 'Single TF' : 'Scanning',
      detail: agg ? `${Number(agg.bull) || 0} bullish · ${Number(agg.bear) || 0} bearish across ${rows.length || '—'} frames` : scanOnly ? `All-market scan uses ${timeframeId}` : 'Waiting for the timeframe scan',
      tone: agg ? tone((agg.score ?? 50) - 50) : 'flat',
      weight: alignment / 100,
    },
    {
      id: 'flow',
      title: 'Flow',
      value: c.volume?.label || 'Balanced',
      detail: 'OBV, CMF and MFI order-flow read',
      tone: tone(c.volume?.score),
      weight: Math.abs(Number(c.volume?.score) || 0),
    },
  ];

  const smc = analysis.smc;
  if (smc?.ready) {
    insights.push({
      id: 'smc',
      title: 'Smart SMC',
      value: `${smc.bias === 'neutral' ? 'Neutral' : smc.bias === 'bullish' ? 'Bullish' : 'Bearish'} · ${smc.score}`,
      detail: `${smc.choch ? `CHoCH ${smc.choch.dir}` : smc.bos ? `BOS ${smc.bos.dir}` : smc.structure} · ${smc.orderBlock ? `${smc.orderBlock.kind} OB ${smc.orderBlock.state}` : 'no OB'} · ${smc.location?.zone || 'range'}`,
      tone: smc.bias === 'bullish' ? 'up' : smc.bias === 'bearish' ? 'down' : 'flat',
      weight: Math.abs(smc.score - 50) / 50,
    });
  }

  if (patterns.length) {
    const p = patterns[0];
    insights.push({
      id: 'pattern',
      title: 'Pattern',
      value: p.name,
      detail: `${p.direction || 'neutral'} · ${Math.round(p.strength || 0)}/100 strength`,
      tone: p.direction === 'bullish' ? 'up' : p.direction === 'bearish' ? 'down' : 'flat',
      weight: (p.strength || 0) / 100,
    });
  }

  if (support || resistance) {
    insights.push({
      id: 'levels',
      title: 'Nearest levels',
      value: support ? `S ${support.price.toFixed(decimals)}` : `R ${resistance.price.toFixed(decimals)}`,
      detail: [support ? `support ${support.price.toFixed(decimals)}` : null, resistance ? `resistance ${resistance.price.toFixed(decimals)}` : null].filter(Boolean).join(' · '),
      tone: 'flat',
      weight: 0.2,
    });
  }

  const warnings = [];
  if (factorConflict) warnings.push('Trend and momentum disagree. Pro prefers to wait for a cleaner alignment.');
  if (conflict) warnings.push('Confluence and multi-timeframe bias disagree. Reduce size or wait for alignment.');
  if (agg && alignment < 50) warnings.push('Timeframes are split; the read is not broadly confirmed.');
  if (c.volatility?.label === 'Compressed') warnings.push('Volatility is compressed. A Touch contract needs a fast move before expiry.');
  if (!patterns.length) warnings.push('No recent candlestick or breakout pattern is confirming the direction.');
  if (Math.abs(score - 50) < 5) warnings.push('Confluence is close to neutral; there is no strong directional edge.');
  if (analysis.pa?.state !== 'confirmed') warnings.push('Market structure is not confirmed yet.');

  const narrative = `${bias === 'neutral' ? 'Mixed' : bias} ${confidenceGrade(confidence)} read at ${score}/100. ` +
    `${c.trend?.label || 'Mixed'} trend, ${c.momentum?.label || 'neutral'} momentum and ${c.structure?.label || 'range'} structure. ` +
    (agg ? `${alignment}% of the scanned timeframes agree.` : scanOnly ? `All-market scan uses the ${timeframeId} chart timeframe.` : 'The multi-timeframe scan is still loading.');

  return {
    ready: true,
    bias,
    confidence,
    grade: confidenceGrade(confidence),
    score,
    regime: regimeFromLabel(c.volatility?.label),
    atrPct,
    insights,
    warnings,
    narrative,
    conflict,
    scanOnly,
    mtf: agg ? {
      score: agg.score,
      bias: agg.bias,
      alignment,
      bull: Number(agg.bull) || 0,
      bear: Number(agg.bear) || 0,
    } : null,
    rows: rows.map(r => ({
      id: r.id,
      label: r.label,
      bias: r.bias,
      score: r.score,
      grade: r.grade,
      trend: r.trend,
      momentum: r.momentum,
      rsi: r.rsi,
    })),
    patterns: patterns.slice(0, 3),
    invalidation: {
      support: support?.price ?? null,
      resistance: resistance?.price ?? null,
      pivot: levels.pivots?.p ?? levels.pivots?.pivot ?? null,
      vwap: levels.vwap ?? null,
    },
    price,
  };
}

function standAside(insights, reason, extra = {}) {
  return {
    ready: insights.ready,
    action: 'stand_aside',
    reason,
    bias: insights.bias,
    score: insights.score,
    grade: insights.grade,
    confidence: insights.confidence,
    regime: insights.regime,
    atrPct: insights.atrPct,
    insights,
    candidates: extra.candidates || [],
    best: extra.best || null,
    warnings: insights.warnings,
    rationale: [
      reason === 'warming-up' ? 'The chart needs at least 60 closed bars.' : null,
      reason === 'no-volatility' ? 'ATR has not produced a usable volatility estimate.' : null,
      reason === 'no-plan' ? 'No candidate clears the structure, confidence and edge gates at the current volatility.' : null,
      reason === 'thin-edge' ? 'The best candidate is below the required expected-value gate.' : null,
      reason === 'low-confidence' ? 'The confluence read is below the confidence floor.' : null,
    ].filter(Boolean),
    generatedAt: Date.now(),
  };
}

export function buildProDecision({
  analysis,
  multi,
  symbolInfo,
  lastPrice,
  decimals = 2,
  timeframeId = '5m',
  mode = 'auto',
  minConfidence = 65,
  minEdge = 0.04,
  payoutTouch = 1.6,
  payoutNoTouch = 1.3,
  minPct,
  maxPct,
  contracts = null,
  tickSeconds = 1,
  stake = 1,
} = {}) {
  const insights = buildInsights({ analysis, multi, lastPrice, decimals, timeframeId });
  if (!insights.ready) return standAside(insights, 'warming-up');

  const price = Number(insights.price);
  const snap = analysis.snap || {};
  const sigma = sigmaPerSecond({
    atr: snap.atr,
    atrPct: insights.atrPct,
    price,
    barSeconds: tfSeconds(timeframeId),
  });
  if (!(Number(price) > 0) || !(sigma > 0)) return standAside(insights, 'no-volatility');

  const selectedMode = ['auto', 'touch_no_touch', 'touch', 'no_touch', 'risefall', 'multiplier'].includes(mode) ? mode : 'touch_no_touch';
  const floor = Number(minConfidence) || 0;
  const edgeFloor = Number(minEdge) || 0;
  const candidates = [];
  const seen = new Set();

  const structureState = analysis.pa?.state || 'wait';
  const addCandidate = (side, direction) => {
    if (contracts && contracts.hasTouch === false) return;
    if (side === 'touch' && structureState === 'wait') return;
    const key = `${side}:${direction}`;
    if (seen.has(key)) return;
    seen.add(key);
    const plan = planTouch({
      side,
      price,
      sigma,
      regime: insights.regime,
      payout: side === 'touch' ? payoutTouch : payoutNoTouch,
      minEdge: edgeFloor,
      minPct: side === 'no_touch' ? Math.max(Number(minPct) || 0, 0.5) : minPct,
      maxPct,
      rules: contracts || undefined,
      tickSeconds,
    });
    if (!plan?.ok || !plan.chosen) return;
    const barrier = barrierFromPercent(price, direction, plan.pct, decimals);
    if (!Number.isFinite(Number(barrier))) return;

    let confidence = insights.confidence;
    confidence += (plan.chosen.prob - 0.6) * 30;
    confidence += Math.min(8, Math.max(0, plan.chosen.ev * 100));
    if ((direction === 'above' && insights.bias === 'bullish') || (direction === 'below' && insights.bias === 'bearish')) confidence += 4;
    if (side === 'no_touch' && insights.regime === 'compression') confidence += 4;
    if (side === 'touch' && insights.regime === 'expansion') confidence += 4;
    if (side === 'touch' && insights.regime === 'compression') confidence -= 8;
    confidence = Math.round(clamp(confidence, 0, 98));

    const candidateScore = confidence * 0.6 + plan.chosen.prob * 100 * 0.25 + Math.max(0, plan.chosen.ev * 100) * 0.15;
    const warnings = [...insights.warnings];
    if (plan.chosen.prob < 0.6) warnings.push('Model hit rate is near the bottom of the probability band.');
    if (plan.chosen.seconds < 120) warnings.push('Short expiry: fast resolution, higher timing risk.');
    if (side === 'touch' && insights.regime === 'compression') warnings.push('Touch in compression needs an immediate move.');
    if (confidence < floor) warnings.push(`Confidence ${confidence}% is below the ${floor}% floor.`);
    if (plan.chosen.ev < edgeFloor) warnings.push(`Modelled EV ${(plan.chosen.ev * 100).toFixed(1)}% is below the ${(edgeFloor * 100).toFixed(0)}% gate.`);

    const rationale = [
      plan.reason,
      `${analysis.confluence.trend?.label || 'Mixed'} trend with ${analysis.confluence.momentum?.label || 'neutral'} momentum.`,
      `Structure is ${analysis.confluence.structure?.label || 'range'} (${analysis.pa?.state || 'wait'}).`,
      insights.mtf ? `${insights.mtf.alignment}% multi-timeframe alignment (${insights.mtf.bull} bull / ${insights.mtf.bear} bear).` : insights.scanOnly ? `All-market scan uses the ${timeframeId} timeframe.` : 'Multi-timeframe scan is still loading.',
      insights.atrPct != null ? `Volatility is ${analysis.confluence.volatility?.label || 'normal'} with ATR at ${insights.atrPct.toFixed(2)}% of spot.` : null,
    ].filter(Boolean);

    candidates.push({
      tradeType: side,
      side,
      direction,
      label: `${side === 'touch' ? 'TOUCH' : 'NO TOUCH'} ${direction.toUpperCase()}`,
      barrier: Number(barrier),
      barrierPct: plan.pct,
      duration: plan.chosen.duration,
      unit: plan.chosen.unit,
      expirySeconds: plan.chosen.seconds,
      expiryType: plan.chosen.type,
      expiryLabel: plan.chosen.label,
      prob: plan.chosen.prob,
      ev: plan.chosen.ev,
      payout: side === 'touch' ? payoutTouch : payoutNoTouch,
      confidence,
      grade: confidenceGrade(confidence),
      score: candidateScore,
      plan,
      rules: plan.rules || contracts,
      rationale,
      warnings,
    });
  };

  if (selectedMode === 'auto' || selectedMode === 'touch_no_touch' || selectedMode === 'touch' || selectedMode === 'no_touch') {
    if (insights.bias === 'bullish') {
      if (selectedMode !== 'no_touch') addCandidate('touch', 'above');
      if (selectedMode !== 'touch') addCandidate('no_touch', 'below');
    } else if (insights.bias === 'bearish') {
      if (selectedMode !== 'no_touch') addCandidate('touch', 'below');
      if (selectedMode !== 'touch') addCandidate('no_touch', 'above');
    } else {
      if (selectedMode !== 'no_touch') {
        addCandidate('touch', 'above');
        addCandidate('touch', 'below');
      }
      if (selectedMode !== 'touch') {
        addCandidate('no_touch', 'above');
        addCandidate('no_touch', 'below');
      }
    }
  }

  if (selectedMode === 'auto' || selectedMode === 'risefall') {
    const rise = buildRiseFallCandidate({
      insights, analysis, contracts, symbol: symbolInfo?.symbol, edgeFloor, payout: 1.9, tickSeconds,
    });
    if (rise) candidates.push(rise);
  }

  if (selectedMode === 'auto' || selectedMode === 'multiplier') {
    const mult = buildMultiplierCandidate({
      insights, analysis, contracts, symbol: symbolInfo?.symbol, stake, minConfidence: Math.max(68, floor),
    });
    if (mult) candidates.push(mult);
  }

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0] || null;
  if (!best) return standAside(insights, 'no-plan', { candidates });

  if (best.confidence < floor) {
    return standAside(insights, 'low-confidence', { candidates, best });
  }
  if (best.ev != null && best.ev < edgeFloor) {
    return standAside(insights, 'thin-edge', { candidates, best });
  }

  return {
    ready: true,
    action: 'trade',
    tradeType: best.tradeType || best.side,
    ...best,
    bias: insights.bias,
    score: insights.score,
    grade: best.grade,
    regime: insights.regime,
    atrPct: insights.atrPct,
    price,
    decimals,
    sigma,
    tickSeconds,
    symbol: symbolInfo?.symbol || null,
    timeframeId,
    minConfidence: floor,
    minEdge: edgeFloor,
    insights,
    candidates,
    rules: best.rules || contracts,
    contracts,
    generatedAt: Date.now(),
  };
}

export { buildInsights as buildProInsights };
