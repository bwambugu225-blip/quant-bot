// SNIPER — the high-conviction entry layer on top of ORACLE.
//
// A sniper plan is not "buy now". It is a future strike: a price level where
// several independent reads agree, a trigger that must happen first, and a
// stop/target pair that makes the risk measurable. The replay helper runs the
// same price model over historical bars so the desk can show what previous
// signals did instead of only streaming a live opinion.

import { clamp, computeCryptoModel, logistic, mean } from './model.js';

export const SNIPER_VERSION = 'sniper-1';
export const SNIPER_MIN_SCORE = 72;
export const SNIPER_REPLAY_MIN_SCORE = 64;

const TYPE_LABEL = {
  pullback: 'Pullback limit',
  breakout: 'Breakout stop',
  breakdown: 'Breakdown stop',
  fade: 'Fade limit',
};

const isSupport = level => level.kind === 'poc' || level.kind === 'val' || level.kind === 'pivot' || level.kind === 'ema' || level.kind === 'round';
const isResistance = level => level.kind === 'poc' || level.kind === 'vah' || level.kind === 'pivot' || level.kind === 'ema' || level.kind === 'round';

function chooseLevel({ levels, spot, direction, mode }) {
  const candidates = levels
    .filter(level => Number.isFinite(level.price) && level.price > 0)
    .filter(level => {
      if (direction === 'long') {
        if (mode === 'breakout') return level.price > spot && isResistance(level);
        return level.price < spot && isSupport(level);
      }
      if (mode === 'breakdown') return level.price < spot && isSupport(level);
      return level.price > spot && isResistance(level);
    })
    .map(level => ({
      ...level,
      distance: Math.abs(level.price / spot - 1),
    }))
    .filter(level => level.distance >= 0.0015 && level.distance <= 0.06);

  if (!candidates.length) return null;
  const strong = candidates.filter(level => level.strength >= 52);
  const pool = strong.length ? strong : candidates;
  return pool.sort((a, b) => (
    (b.strength - a.strength) * 0.7 - Math.abs(b.distance - 0.012) * 900
  ))[0];
}

function scenarioDirection(model) {
  const id = model.scenario?.id;
  if (id === 'long-squeeze') return 'short';
  if (id === 'short-squeeze') return 'long';
  if (id === 'range-fade') {
    if (model.reversal?.direction === 'down') return 'short';
    if (model.reversal?.direction === 'up') return 'long';
    return null;
  }
  if (model.bias === 'long' || model.bias === 'short') return model.bias;
  if (id === 'expansion-breakout') {
    return model.structure?.rangePos >= 0.5 ? 'long' : 'short';
  }
  return null;
}

function scenarioMode(model, direction) {
  const id = model.scenario?.id;
  if (id === 'expansion-breakout') return direction === 'long' ? 'breakout' : 'breakdown';
  if (id === 'short-squeeze') return 'breakout';
  if (id === 'long-squeeze') return 'breakdown';
  if (id === 'range-fade') return 'fade';
  return 'pullback';
}

function alignment(value, direction) {
  const sign = direction === 'long' ? 1 : -1;
  if (!Number.isFinite(value) || value === 0) return 0.5;
  return Math.sign(value) === sign ? 1 : 0;
}

function structureAlignment(model, direction, mode) {
  const pos = model.structure?.rangePos ?? 0.5;
  if (mode === 'breakout' || mode === 'breakdown') {
    return direction === 'long' ? clamp(pos, 0, 1) : clamp(1 - pos, 0, 1);
  }
  return direction === 'long' ? clamp(1 - pos, 0, 1) : clamp(pos, 0, 1);
}

function reversalAlignment(model, direction, mode) {
  const probability = (model.reversal?.probability ?? 50) / 100;
  if (mode === 'fade') {
    return model.reversal?.direction === direction ? probability : 0.35;
  }
  return 1 - probability * 0.8;
}

function volatilityAlignment(model, mode) {
  const regime = model.volatility?.regime || 'normal';
  if (mode === 'breakout' || mode === 'breakdown') {
    return regime === 'compression' ? 1 : regime === 'normal' ? 0.72 : 0.35;
  }
  return regime === 'expansion' ? 0.42 : 0.85;
}

function planScore({ model, level, direction, mode }) {
  const confidence = (model.confidence ?? 0) / 100;
  const levelStrength = clamp((level?.strength ?? 40) / 100, 0, 1);
  const dealer = model.dealer?.available
    ? alignment(model.dealer.score, direction)
    : 0.5;
  const trend = model.trend?.direction === 'neutral'
    ? 0.5
    : alignment(model.trend?.score, direction);
  const structure = structureAlignment(model, direction, mode);
  const reversal = reversalAlignment(model, direction, mode);
  const volatility = volatilityAlignment(model, mode);
  return Math.round(clamp(100 * (
    confidence * 0.34
    + levelStrength * 0.18
    + dealer * 0.16
    + trend * 0.12
    + structure * 0.08
    + reversal * 0.07
    + volatility * 0.05
  ), 0, 100));
}

function sniperGrade(score) {
  if (score >= 84) return 'A+';
  if (score >= 76) return 'A';
  if (score >= 68) return 'B';
  if (score >= 60) return 'C';
  return 'D';
}

function planTrigger({ type, direction, entry, zone, level }) {
  const lo = zone[0];
  const hi = zone[1];
  if (type === 'breakout') return `Wait for a 1H close above ${entry.toFixed(6)} (${level.kind} break).`;
  if (type === 'breakdown') return `Wait for a 1H close below ${entry.toFixed(6)} (${level.kind} break).`;
  if (type === 'fade' && direction === 'short') return `Wait for a sweep of ${hi.toFixed(6)} and a rejection back below ${entry.toFixed(6)}.`;
  if (type === 'fade' && direction === 'long') return `Wait for a sweep of ${lo.toFixed(6)} and a rejection back above ${entry.toFixed(6)}.`;
  if (direction === 'long') return `Wait for a wick into ${lo.toFixed(6)}–${hi.toFixed(6)} and a close back above ${entry.toFixed(6)}.`;
  return `Wait for a wick into ${lo.toFixed(6)}–${hi.toFixed(6)} and a close back below ${entry.toFixed(6)}.`;
}

function buildReasons({ model, level, direction, mode, rr, target, score }) {
  const reasons = [];
  const trend = model.trend;
  if (trend?.direction !== 'neutral') {
    reasons.push(`${trend.label} ${trend.direction === direction ? 'aligns' : 'is against'} (${trend.score.toFixed(0)} strength)`);
  } else {
    reasons.push('Trend is flat; the level and dealer read carry the setup');
  }
  if (model.dealer?.available) {
    const agrees = alignment(model.dealer.score, direction) === 1;
    reasons.push(`Dealer flow ${agrees ? 'confirms' : 'does not confirm'} (${model.dealer.positioning.replace('-', ' ')})`);
  } else {
    reasons.push('Price-only replay; venue dealer feed unavailable');
  }
  if (level) {
    reasons.push(`${level.kind.toUpperCase()} at ${level.price.toFixed(6)} with ${level.strength}% strength`);
  }
  reasons.push(`Reversal risk ${model.reversal?.probability?.toFixed(0) ?? '—'}% · ${model.volatility?.label || 'normal'} volatility`);
  reasons.push(`R:R ${rr.toFixed(2)} to ${target.toFixed(6)} · score ${score}`);
  if (mode === 'breakout' || mode === 'breakdown') reasons.push('Breakout/breakdown trigger, not a market chase');
  if (mode === 'fade') reasons.push('Fade only after the sweep rejects');
  return reasons;
}

export function buildSniperPlan(model, { now = Date.now(), minScore = SNIPER_MIN_SCORE } = {}) {
  if (!model?.ready) return null;
  const direction = scenarioDirection(model);
  if (!direction) return null;
  const mode = scenarioMode(model, direction);
  const spot = model.price;
  if (!(spot > 0)) return null;
  const atr = Math.max((model.volatility?.atrPct || 0) / 100 * spot, spot * 0.0025);
  const level = chooseLevel({ levels: model.levels || [], spot, direction, mode });

  const buffer = Math.max(atr * 0.08, spot * 0.0005);
  let entry;
  if (level) {
    entry = direction === 'long' ? level.price + buffer : level.price - buffer;
  } else {
    const offset = Math.max(atr * 0.7, spot * 0.004);
    entry = direction === 'long'
      ? (mode === 'breakout' ? spot + offset : spot - offset)
      : (mode === 'breakdown' ? spot - offset : spot + offset);
  }

  const minDistance = Math.max(spot * 0.0025, atr * 0.25);
  if (Math.abs(entry - spot) < minDistance) {
    const pull = mode === 'pullback' || mode === 'fade';
    if (direction === 'long') entry = pull ? spot - minDistance : spot + minDistance;
    else entry = pull ? spot + minDistance : spot - minDistance;
  }

  const distancePct = ((entry / spot) - 1) * 100;
  const risk = clamp(Math.max(atr * 1.15, entry * 0.006), entry * 0.002, entry * 0.22);
  let stop = direction === 'long' ? entry - risk : entry + risk;
  const invalidation = model.scenario?.invalidation;
  if (Number.isFinite(invalidation)) {
    if (direction === 'long' && invalidation < entry && entry - invalidation <= risk * 1.8) {
      stop = invalidation - buffer;
    }
    if (direction === 'short' && invalidation > entry && invalidation - entry <= risk * 1.8) {
      stop = invalidation + buffer;
    }
  }
  if (direction === 'long') stop = Math.min(stop, entry - entry * 0.002);
  else stop = Math.max(stop, entry + entry * 0.002);

  const levels = (model.levels || []).filter(levelItem => Number.isFinite(levelItem.price));
  const beyond = levels
    .filter(levelItem => (direction === 'long' ? levelItem.price > entry + risk * 0.8 : levelItem.price < entry - risk * 0.8))
    .sort((a, b) => (direction === 'long' ? a.price - b.price : b.price - a.price));
  const minTarget = direction === 'long' ? entry + risk * 1.6 : entry - risk * 1.6;
  const targets = beyond
    .map(levelItem => levelItem.price)
    .filter(price => (direction === 'long' ? price >= minTarget : price <= minTarget))
    .slice(0, 2);
  while (targets.length < 2) {
    const step = risk * (targets.length + 2);
    targets.push(direction === 'long' ? entry + step : entry - step);
  }
  const target = targets[0];
  const rr = Math.abs(target - entry) / Math.max(Math.abs(entry - stop), 1e-9);
  const score = planScore({ model, level, direction, mode });
  const pTarget = Math.round(clamp(logistic((score - 62) / 10) * 100, 18, 92));
  const zone = [entry - buffer, entry + buffer];
  const live = spot >= zone[0] && spot <= zone[1];
  const missedBreak = (mode === 'breakout' && direction === 'long' && spot > zone[1])
    || (mode === 'breakdown' && direction === 'short' && spot < zone[0]);
  const invalid = (mode === 'pullback' || mode === 'fade')
    && (direction === 'long' ? spot < stop : spot > stop);
  const status = invalid ? 'INVALID' : missedBreak ? 'LATE' : live ? 'LIVE' : 'ARMED';
  const horizonHours = model.volatility?.regime === 'compression' ? 36 : model.volatility?.regime === 'expansion' ? 12 : 24;

  return {
    version: SNIPER_VERSION,
    id: model.id,
    sym: model.sym,
    name: model.name,
    direction,
    mode,
    typeLabel: TYPE_LABEL[mode],
    status,
    qualifies: score >= minScore && rr >= 1.6 && status !== 'INVALID' && status !== 'LATE',
    score,
    grade: sniperGrade(score),
    pTarget,
    price: spot,
    entry,
    entryZone: zone,
    distancePct,
    stop,
    targets,
    target,
    rr,
    risk,
    horizonHours,
    expiresAt: now + horizonHours * 3600 * 1000,
    trigger: planTrigger({ type: mode, direction, entry, zone, level }),
    level: level ? {
      price: level.price,
      kind: level.kind,
      strength: level.strength,
      note: level.note,
    } : null,
    reasons: buildReasons({ model, level, direction, mode, rr, target, score }),
    modelConfidence: model.confidence,
    dealerAvailable: Boolean(model.dealer?.available),
    scenario: model.scenario?.label || '—',
  };
}

function excursionFor({ bars, startIndex, plan, horizon }) {
  const start = bars[startIndex]?.c;
  const future = bars.slice(startIndex + 1, startIndex + 1 + horizon);
  if (!(start > 0) || !future.length) {
    return { mfePct: 0, maePct: 0, signalMovePct: 0, directionHit: false };
  }
  const maxHigh = Math.max(...future.map(bar => bar.h));
  const minLow = Math.min(...future.map(bar => bar.l));
  const last = future.at(-1).c;
  const mfePct = plan.direction === 'long' ? ((maxHigh / start) - 1) * 100 : ((start / minLow) - 1) * 100;
  const maePct = plan.direction === 'long' ? ((minLow / start) - 1) * 100 : ((start / maxHigh) - 1) * 100;
  const signalMovePct = plan.direction === 'long' ? ((last / start) - 1) * 100 : ((start / last) - 1) * 100;
  return { mfePct, maePct, signalMovePct, directionHit: mfePct > Math.abs(maePct) };
}

function outcomeFor({ bars, startIndex, plan, horizon }) {
  const future = bars.slice(startIndex + 1, startIndex + 1 + horizon);
  if (!future.length) return { outcome: 'open', movePct: 0, rMultiple: 0, barsToTrigger: null, barsToExit: null, exit: null };
  const [zoneLow, zoneHigh] = plan.entryZone;
  let triggerIndex = -1;
  for (let i = 0; i < future.length; i += 1) {
    const bar = future[i];
    if (bar.l <= zoneHigh && bar.h >= zoneLow) {
      triggerIndex = i;
      break;
    }
  }
  if (triggerIndex < 0) {
    return { outcome: 'missed', movePct: 0, rMultiple: 0, barsToTrigger: null, barsToExit: null, exit: null };
  }
  const risk = Math.abs(plan.entry - plan.stop) || 1e-9;
  for (let i = triggerIndex; i < future.length; i += 1) {
    const bar = future[i];
    if (plan.direction === 'long') {
      if (bar.l <= plan.stop) {
        return {
          outcome: 'loss',
          movePct: ((plan.stop / plan.entry) - 1) * 100,
          rMultiple: -1,
          barsToTrigger: triggerIndex + 1,
          barsToExit: i + 1,
          exit: plan.stop,
        };
      }
      if (bar.h >= plan.target) {
        return {
          outcome: 'win',
          movePct: ((plan.target / plan.entry) - 1) * 100,
          rMultiple: (plan.target - plan.entry) / risk,
          barsToTrigger: triggerIndex + 1,
          barsToExit: i + 1,
          exit: plan.target,
        };
      }
    } else {
      if (bar.h >= plan.stop) {
        return {
          outcome: 'loss',
          movePct: ((plan.entry / plan.stop) - 1) * 100,
          rMultiple: -1,
          barsToTrigger: triggerIndex + 1,
          barsToExit: i + 1,
          exit: plan.stop,
        };
      }
      if (bar.l <= plan.target) {
        return {
          outcome: 'win',
          movePct: ((plan.entry / plan.target) - 1) * 100,
          rMultiple: (plan.entry - plan.target) / risk,
          barsToTrigger: triggerIndex + 1,
          barsToExit: i + 1,
          exit: plan.target,
        };
      }
    }
  }
  const last = future.at(-1).c;
  return {
    outcome: 'open',
    movePct: plan.direction === 'long' ? ((last / plan.entry) - 1) * 100 : ((plan.entry / last) - 1) * 100,
    rMultiple: plan.direction === 'long' ? (last - plan.entry) / risk : (plan.entry - last) / risk,
    barsToTrigger: triggerIndex + 1,
    barsToExit: future.length,
    exit: last,
  };
}

export function sniperStats(signals = []) {
  const list = signals.filter(Boolean);
  const triggered = list.filter(signal => signal.outcome !== 'missed');
  const wins = list.filter(signal => signal.outcome === 'win').length;
  const losses = list.filter(signal => signal.outcome === 'loss').length;
  const open = list.filter(signal => signal.outcome === 'open').length;
  const missed = list.filter(signal => signal.outcome === 'missed').length;
  const resolved = wins + losses;
  const directionWins = list.filter(signal => signal.directionHit).length;
  const closed = list.filter(signal => signal.outcome === 'win' || signal.outcome === 'loss');
  const positive = closed.filter(signal => signal.rMultiple > 0).reduce((sum, signal) => sum + signal.rMultiple, 0);
  const negative = Math.abs(closed.filter(signal => signal.rMultiple < 0).reduce((sum, signal) => sum + signal.rMultiple, 0));
  return {
    count: list.length,
    triggered: triggered.length,
    wins,
    losses,
    open,
    missed,
    winRate: resolved ? (wins / resolved) * 100 : 0,
    directionWins,
    directionHitRate: list.length ? (directionWins / list.length) * 100 : 0,
    avgMovePct: triggered.length ? mean(triggered.map(signal => signal.movePct)) : 0,
    avgSignalMovePct: list.length ? mean(list.map(signal => signal.signalMovePct)) : 0,
    avgMfePct: list.length ? mean(list.map(signal => signal.mfePct)) : 0,
    avgMaePct: list.length ? mean(list.map(signal => signal.maePct)) : 0,
    avgR: triggered.length ? mean(triggered.map(signal => signal.rMultiple)) : 0,
    expectancyR: triggered.length ? mean(triggered.map(signal => signal.rMultiple)) : 0,
    profitFactor: negative ? positive / negative : positive ? 99 : 0,
  };
}

export function replaySniper(bars, {
  asset = null,
  horizon = 12,
  step = 2,
  minScore = SNIPER_REPLAY_MIN_SCORE,
  lookback = 120,
  cooldown = 6,
} = {}) {
  const clean = (bars || []).filter(bar => bar && bar.c > 0);
  if (clean.length < 60) {
    const startIndex = Math.max(0, clean.length - lookback);
    return { signals: [], stats: sniperStats([]), points: clean.slice(startIndex), startIndex, version: SNIPER_VERSION };
  }
  const first = Math.max(40, clean.length - lookback);
  const last = Math.max(first, clean.length - horizon - 1);
  const signals = [];
  let lastSignalIndex = -Infinity;
  for (let index = first; index <= last; index += step) {
    if (index - lastSignalIndex < cooldown) continue;
    const windowBars = clean.slice(Math.max(0, index - 219), index + 1);
    if (windowBars.length < 40) continue;
    const close = windowBars.at(-1).c;
    const change24h = windowBars.length > 24
      ? ((close / windowBars.at(-25).c) - 1) * 100
      : 0;
    const model = computeCryptoModel({
      asset: asset || { id: 'replay', sym: '—', name: '—', sector: '', color: '#7c8ca6' },
      ticker: { price: close, change24h },
      candles: windowBars,
      dealer: null,
    });
    if (!model.ready) continue;
    const plan = buildSniperPlan(model, {
      now: (clean[index].t || Date.now()) + 3600 * 1000,
      minScore,
    });
    if (!plan || !plan.qualifies) continue;
    const result = outcomeFor({ bars: clean, startIndex: index, plan, horizon });
    const excursion = excursionFor({ bars: clean, startIndex: index, plan, horizon });
    signals.push({
      index,
      t: clean[index].t,
      price: close,
      direction: plan.direction,
      mode: plan.mode,
      entry: plan.entry,
      stop: plan.stop,
      target: plan.target,
      score: plan.score,
      confidence: plan.modelConfidence,
      rr: plan.rr,
      levelKind: plan.level?.kind || 'model',
      levelStrength: plan.level?.strength || 40,
      ...result,
      ...excursion,
    });
    lastSignalIndex = index;
  }
  const startIndex = Math.max(0, clean.length - lookback);
  return {
    signals,
    stats: sniperStats(signals),
    points: clean.slice(startIndex),
    startIndex,
    version: SNIPER_VERSION,
  };
}
