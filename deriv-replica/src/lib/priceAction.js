// Price action and market structure.
//
// This is the desk's trade filter, not a forecast. It labels the swing
// structure, locates the last imbalance (fair-value gap), measures how far price
// has run from value, checks ADX/Efficiency/MACD confluence and liquidity
// sweeps, and only calls a setup confirmed when a closed candle triggers at
// value or a validated structural level.
import {
  emaSeries, rsiSeries, atrSeries, adxSeries, macdSeries, bollingerSeries, efficiencyRatio,
} from './indicators.js';

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const lastNum = arr => {
  for (let i = arr.length - 1; i >= 0; i--) if (isNum(arr[i])) return arr[i];
  return null;
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Confirmed pivots only: a swing high must be above `look` bars on both sides,
// so evaluating the latest bar cannot repaint it.
export function findSwings(candles, look = 3, span = 180) {
  const n = candles.length;
  const highs = [];
  const lows = [];
  const from = Math.max(look, n - span);
  for (let i = from; i < n - look; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= look; j++) {
      if (candles[i].high < candles[i - j].high || candles[i].high <= candles[i + j].high) isHigh = false;
      if (candles[i].low > candles[i - j].low || candles[i].low >= candles[i + j].low) isLow = false;
    }
    if (isHigh) highs.push({ i, price: candles[i].high });
    if (isLow) lows.push({ i, price: candles[i].low });
  }
  return { highs, lows };
}

// The most recent unfilled 3-candle imbalance, preferring one in the direction
// of the current bias. A fair-value gap is the space between candle i-2 and i.
// Tracks mitigation across subsequent bars so fully filled gaps are skipped.
export function findFVG(candles, dir = null, span = 80, opts = {}) {
  const n = candles.length;
  const from = Math.max(2, n - span);
  const atr = isNum(opts.atr) && opts.atr > 0 ? opts.atr : null;
  const includeMitigated = Boolean(opts.includeMitigated);
  const lastClose = n > 0 ? candles[n - 1].close : null;
  const tol = atr ? atr * 0.25 : 0;

  for (let i = n - 1; i >= from; i--) {
    const a = candles[i - 2];
    const c = candles[i];
    const isUp = c.low > a.high && (!dir || dir === 'up');
    const isDown = c.high < a.low && (!dir || dir === 'down');
    if (!isUp && !isDown) continue;

    const lo = isUp ? a.high : c.high;
    const hi = isUp ? c.low : a.low;
    const size = hi - lo;
    if (!(size > 0)) continue;

    let fillPct = 0;
    let tapped = false;
    if (isUp) {
      let minLow = Infinity;
      for (let j = i + 1; j < n; j++) {
        if (candles[j].low < minLow) minLow = candles[j].low;
      }
      if (minLow < Infinity) {
        tapped = minLow <= hi;
        if (minLow < hi) fillPct = clamp((hi - minLow) / size, 0, 1);
      }
    } else {
      let maxHigh = -Infinity;
      for (let j = i + 1; j < n; j++) {
        if (candles[j].high > maxHigh) maxHigh = candles[j].high;
      }
      if (maxHigh > -Infinity) {
        tapped = maxHigh >= lo;
        if (maxHigh > lo) fillPct = clamp((maxHigh - lo) / size, 0, 1);
      }
    }

    const mitigated = fillPct >= 1;
    if (mitigated && !includeMitigated) continue;

    const mid = (lo + hi) / 2;
    const inZone = isNum(lastClose) && lastClose >= lo - tol && lastClose <= hi + tol;
    const tapFrom = Math.max(i + 1, n - 2);
    let recentlyTapped = false;
    for (let j = tapFrom; j < n; j++) {
      if (isUp ? candles[j].low <= hi + tol && candles[j].high >= lo - tol
        : candles[j].high >= lo - tol && candles[j].low <= hi + tol) {
        recentlyTapped = true;
        break;
      }
    }
    return {
      lo,
      hi,
      mid,
      kind: isUp ? 'demand' : 'supply',
      i,
      dir: isUp ? 'up' : 'down',
      size,
      sizeAtr: atr ? +(size / atr).toFixed(2) : null,
      fillPct: +fillPct.toFixed(2),
      mitigated,
      tapped,
      recentlyTapped,
      inZone,
      ageBars: n - 1 - i,
    };
  }
  return null;
}

// Last opposing candle prior to an impulsive displacement leg, filtered to
// unmitigated (unbroken) institutional supply/demand origin zones.
export function findOrderBlock(candles, atr, dir = null, span = 60) {
  const n = candles.length;
  if (n < 6 || !isNum(atr) || atr <= 0) return null;
  const from = Math.max(1, n - span);
  const lastClose = candles[n - 1].close;
  const tol = atr * 0.25;

  for (let i = n - 2; i >= from; i--) {
    const leg = candles[i];
    const legShape = candleShape(leg);
    const legDir = legShape.bull ? 'up' : legShape.bear ? 'down' : null;
    if (!legDir || (dir && legDir !== dir)) continue;

    const next = candles[i + 1];
    const twoBarMove = legDir === 'up'
      ? Math.max(leg.close, next.close) - leg.open
      : leg.open - Math.min(leg.close, next.close);
    const dispAtr = Math.max(legShape.body / atr, twoBarMove / atr * 0.7);
    if (dispAtr < 1.15) continue;

    // Locate the opposing base candle right before the impulse (up to 2 bars back).
    let obIdx = -1;
    for (let k = i - 1; k >= Math.max(0, i - 2); k--) {
      const s = candleShape(candles[k]);
      if ((legDir === 'up' && s.bear) || (legDir === 'down' && s.bull)) {
        obIdx = k;
        break;
      }
    }
    if (obIdx < 0) continue;

    const ob = candles[obIdx];
    const lo = Math.min(ob.open, ob.close, ob.low);
    const hi = Math.max(ob.open, ob.close, ob.high);
    if (!(hi > lo)) continue;

    let invalidated = false;
    let tapped = false;
    let recentlyTapped = false;
    for (let j = i + 1; j < n; j++) {
      if (legDir === 'up') {
        if (candles[j].close < lo) { invalidated = true; break; }
        if (candles[j].low <= hi) {
          tapped = true;
          if (j >= n - 2) recentlyTapped = true;
        }
      } else {
        if (candles[j].close > hi) { invalidated = true; break; }
        if (candles[j].high >= lo) {
          tapped = true;
          if (j >= n - 2) recentlyTapped = true;
        }
      }
    }
    if (invalidated) continue;

    const inZone = isNum(lastClose) && lastClose >= lo - tol && lastClose <= hi + tol;
    return {
      lo,
      hi,
      mid: (lo + hi) / 2,
      kind: legDir === 'up' ? 'demand' : 'supply',
      dir: legDir,
      i: obIdx,
      ageBars: n - 1 - obIdx,
      tapped,
      recentlyTapped,
      inZone,
      mitigated: false,
      displacementAtr: +dispAtr.toFixed(2),
    };
  }
  return null;
}

// Equal highs (EQH) and equal lows (EQL) liquidity pools plus recent sweeps.
export function findLiquidityPools(candles, highs = [], lows = [], atr = null) {
  const n = candles.length;
  if (n < 5) return { eqh: [], eql: [], nearestPool: null, recentSweep: null };
  const px = candles[n - 1].close;
  const effAtr = isNum(atr) && atr > 0 ? atr : px * 0.002;
  const tol = effAtr * 0.35;

  const cluster = (pivots, side) => {
    const pools = [];
    for (const pt of pivots) {
      const match = pools.find(p => Math.abs(p.level - pt.price) <= tol);
      if (match) {
        match.level = (match.level * match.touches + pt.price) / (match.touches + 1);
        match.touches += 1;
        match.lastIdx = Math.max(match.lastIdx, pt.i);
        match.high = Math.max(match.high, pt.price);
        match.low = Math.min(match.low, pt.price);
      } else {
        pools.push({ side, label: side === 'high' ? 'EQH' : 'EQL', level: pt.price, touches: 1, lastIdx: pt.i, high: pt.price, low: pt.price });
      }
    }
    return pools
      .filter(p => p.touches >= 2)
      .map(p => {
        let swept = false;
        let sweepAge = null;
        for (let j = p.lastIdx + 1; j < n; j++) {
          const bar = candles[j];
          if (side === 'high' && bar.high > p.high && bar.close < p.level) {
            swept = true;
            sweepAge = n - 1 - j;
          } else if (side === 'low' && bar.low < p.low && bar.close > p.level) {
            swept = true;
            sweepAge = n - 1 - j;
          }
        }
        return {
          ...p,
          ageBars: n - 1 - p.lastIdx,
          swept,
          sweepAge,
          distanceAtr: +((p.level - px) / effAtr).toFixed(2),
        };
      })
      .sort((a, b) => Math.abs(a.distanceAtr) - Math.abs(b.distanceAtr))
      .slice(0, 3);
  };

  const eqh = cluster(highs, 'high');
  const eql = cluster(lows, 'low');
  const all = [...eqh, ...eql].sort((a, b) => Math.abs(a.distanceAtr) - Math.abs(b.distanceAtr));

  // Scan the last 3 bars for fresh swing or pool sweeps.
  let recentSweep = null;
  const lastLow = lows.length ? lows[lows.length - 1] : null;
  const lastHigh = highs.length ? highs[highs.length - 1] : null;
  for (let j = n - 1; j >= Math.max(0, n - 3); j--) {
    const bar = candles[j];
    const s = candleShape(bar);
    if (lastLow && j > lastLow.i && bar.low < lastLow.price && bar.close > lastLow.price && s.lower > s.body * 0.7) {
      recentSweep = {
        kind: 'bull_sweep',
        level: lastLow.price,
        ageBars: n - 1 - j,
        wickAtr: +(Math.abs(lastLow.price - bar.low) / effAtr).toFixed(2),
      };
      break;
    }
    if (lastHigh && j > lastHigh.i && bar.high > lastHigh.price && bar.close < lastHigh.price && s.upper > s.body * 0.7) {
      recentSweep = {
        kind: 'bear_sweep',
        level: lastHigh.price,
        ageBars: n - 1 - j,
        wickAtr: +(Math.abs(bar.high - lastHigh.price) / effAtr).toFixed(2),
      };
      break;
    }
  }

  return { eqh, eql, nearestPool: all[0] || null, recentSweep };
}

// Dealing range, premium/discount equilibrium (50%), and OTE (0.618-0.786) pocket.
export function analyzeDealingRange(candles, highs = [], lows = [], px = null, bias = null) {
  const n = candles.length;
  if (!n) return null;
  const price = isNum(px) ? px : candles[n - 1].close;
  const recent = candles.slice(-50);
  const rangeHi = Math.max(...recent.map(k => k.high));
  const rangeLo = Math.min(...recent.map(k => k.low));
  const lastHi = highs.length ? highs[highs.length - 1].price : rangeHi;
  const lastLo = lows.length ? lows[lows.length - 1].price : rangeLo;
  const high = Math.max(lastHi, rangeHi);
  const low = Math.min(lastLo, rangeLo);
  const width = high - low;
  if (!(width > 0)) return null;

  const eq = (high + low) / 2;
  const position = clamp((price - low) / width, 0, 1);
  const zone = position < 0.4 ? 'discount' : position > 0.6 ? 'premium' : 'equilibrium';
  const bullOte = position >= 0.214 && position <= 0.382;
  const bearOte = position >= 0.618 && position <= 0.786;

  let biasFit = 'neutral';
  if (bias === 'up') {
    biasFit = position <= 0.5 ? 'favorable' : position >= 0.8 ? 'extended' : 'neutral';
  } else if (bias === 'down') {
    biasFit = position >= 0.5 ? 'favorable' : position <= 0.2 ? 'extended' : 'neutral';
  }

  return {
    high,
    low,
    eq,
    position: +position.toFixed(3),
    positionPct: Math.round(position * 100),
    zone,
    inOte: { bull: bullOte, bear: bearOte },
    biasFit,
  };
}

// Micro-candle orderflow read: close strength, displacement, impulse streak,
// compression coil (inside bar / NR7), wick dominance and absorption.
export function analyzeCandleMicro(candles, atr = null) {
  const n = candles.length;
  if (n < 2) return null;
  const c = candles[n - 1];
  const p = candles[n - 2];
  const s = candleShape(c);
  const effAtr = isNum(atr) && atr > 0 ? atr : s.range;
  const closeStrength = (c.close - c.low) / s.range;
  const upperWickRatio = s.upper / s.range;
  const lowerWickRatio = s.lower / s.range;
  const displacementAtr = s.body / effAtr;
  const direction = s.bull ? 'bull' : s.bear ? 'bear' : 'doji';

  // Consecutive same-direction closes ending at current bar.
  let impulseStreak = 0;
  if (direction === 'bull' || direction === 'bear') {
    const sign = direction === 'bull' ? 1 : -1;
    for (let i = n - 1; i >= 0; i--) {
      const k = candles[i];
      if ((sign > 0 && k.close > k.open) || (sign < 0 && k.close < k.open)) impulseStreak += sign;
      else break;
    }
  }

  const insideBar = c.high < p.high && c.low > p.low;
  const ranges7 = candles.slice(-7).map(k => Math.max(0, k.high - k.low));
  const nr7 = ranges7.length >= 7 && (c.high - c.low) <= Math.min(...ranges7);
  const avgRange3 = candles.slice(-3).reduce((sum, k) => sum + (k.high - k.low), 0) / Math.min(3, n);
  const coil = insideBar || nr7 || avgRange3 < effAtr * 0.65;
  const absorption = Math.max(upperWickRatio, lowerWickRatio) >= 0.55 && s.bodyRatio <= 0.32;

  const last3 = candles.slice(-3).map(candleShape);
  const avgLower = last3.reduce((sum, k) => sum + k.lower / k.range, 0) / last3.length;
  const avgUpper = last3.reduce((sum, k) => sum + k.upper / k.range, 0) / last3.length;
  const wickDominance = avgLower - avgUpper > 0.14 ? 'buying' : avgUpper - avgLower > 0.14 ? 'selling' : 'balanced';

  let orderflow = 'mixed';
  if ((closeStrength >= 0.65 && impulseStreak >= 1) || (wickDominance === 'buying' && s.bull)) orderflow = 'bullish';
  else if ((closeStrength <= 0.35 && impulseStreak <= -1) || (wickDominance === 'selling' && s.bear)) orderflow = 'bearish';

  return {
    direction,
    closeStrength: +closeStrength.toFixed(2),
    bodyRatio: +s.bodyRatio.toFixed(2),
    upperWickRatio: +upperWickRatio.toFixed(2),
    lowerWickRatio: +lowerWickRatio.toFixed(2),
    displacementAtr: +displacementAtr.toFixed(2),
    impulseStreak,
    insideBar,
    nr7,
    coil,
    absorption,
    wickDominance,
    orderflow,
  };
}

// Turn confirmed pivots into chart labels.
export function labelSwings(highs, lows) {
  const marks = highs.map((h, i) => {
    const prev = highs[i - 1];
    return { i: h.i, price: h.price, kind: 'high', label: !prev ? 'H' : h.price > prev.price ? 'HH' : 'LH' };
  }).concat(lows.map((l, i) => {
    const prev = lows[i - 1];
    return { i: l.i, price: l.price, kind: 'low', label: !prev ? 'L' : l.price > prev.price ? 'HL' : 'LL' };
  }));
  return marks.sort((a, b) => a.i - b.i).slice(-14);
}

function candleShape(c) {
  const range = Math.max(1e-12, c.high - c.low);
  const body = Math.abs(c.close - c.open);
  const upper = c.high - Math.max(c.open, c.close);
  const lower = Math.min(c.open, c.close) - c.low;
  return { range, body, upper, lower, bodyRatio: body / range, bull: c.close > c.open, bear: c.close < c.open };
}

function classifySwingStructure(highs, lows) {
  const sh = highs.length ? highs[highs.length - 1] : null;
  const sl = lows.length ? lows[lows.length - 1] : null;
  const prevSh = highs.length > 1 ? highs[highs.length - 2] : null;
  const prevSl = lows.length > 1 ? lows[lows.length - 2] : null;
  if (sh && sl && prevSh && prevSl) {
    if (sh.price > prevSh.price && sl.price > prevSl.price) return 'up';
    if (sh.price < prevSh.price && sl.price < prevSl.price) return 'down';
  }
  return 'range';
}

export function analyzePriceAction(candles, opts = {}) {
  const pip = opts.pip ?? 2;
  const empty = {
    state: 'wait', bias: null, structure: 'unknown', internalStructure: 'unknown', alignment: 'ranging',
    phase: 'unknown', regime: 'quiet', quality: 0,
    reason: 'Warming up — waiting for enough closed bars.', confirmations: [],
    extension: 0, atr: null, ema20: null, ema50: null, rsi: null,
    adx: null, efficiency: null, macdHist: null, bbSqueeze: false, sweep: null,
    swingHigh: null, swingLow: null, supportLevel: null, resistanceLevel: null,
    swings: [], zone: null, fvg: null, orderBlock: null, dealingRange: null, liquidityPools: null,
    entry: null, stop: null, target: null,
    bos: null, choch: null, wickBreak: null, atSupport: false, atResistance: false,
    micro: null,
    strategy: { side: 'wait', direction: null, distancePct: null, reason: 'Warming up.' },
  };
  if (!Array.isArray(candles) || candles.length < (opts.minBars ?? 45)) return empty;

  const n = candles.length;
  const closes = candles.map(c => c.close);
  const px = closes[n - 1];
  const e20S = emaSeries(closes, 20);
  const e50S = emaSeries(closes, 50);
  const e20 = lastNum(e20S);
  const e50 = lastNum(e50S);
  const e20Prev = e20S[n - 4] ?? e20;
  const atr = lastNum(atrSeries(candles, 14)) || px * 0.001;
  const rsiS = rsiSeries(closes, 14);
  const rsi = lastNum(rsiS);
  const rsiPrev = rsiS[n - 2] ?? rsi;
  if (!isNum(px) || !isNum(e20) || !isNum(e50) || !isNum(atr) || atr <= 0) return empty;

  const adxData = adxSeries(candles, 14);
  const adxVal = lastNum(adxData?.adx || []);
  const pdiVal = lastNum(adxData?.pdi || []);
  const mdiVal = lastNum(adxData?.mdi || []);
  const efficiencyVal = efficiencyRatio(candles, 20);
  const macdData = macdSeries(closes, 12, 26, 9);
  const macdHist = lastNum(macdData?.hist || []);
  const macdHistPrev = macdData?.hist?.[n - 2] ?? macdHist;
  const bbData = bollingerSeries(closes, 20, 2);
  const bbUp = lastNum(bbData?.upper || []);
  const bbLo = lastNum(bbData?.lower || []);
  const bbMid = lastNum(bbData?.mid || []);
  const bbWidth = isNum(bbUp) && isNum(bbLo) && isNum(bbMid) && bbMid > 0 ? (bbUp - bbLo) / bbMid : null;
  const bbSqueeze = isNum(bbWidth) && px > 0 ? bbWidth < (atr / px) * 3.2 : false;

  // Dual-scale swings: external (look=3) for major structure & chart labels,
  // internal (look=2) for micro orderflow shifts & pullback detection.
  const { highs, lows } = findSwings(candles, 3, 180);
  const internalSwings = findSwings(candles, 2, 80);
  const sh = highs.length ? highs[highs.length - 1] : null;
  const sl = lows.length ? lows[lows.length - 1] : null;
  const ish = internalSwings.highs.length ? internalSwings.highs[internalSwings.highs.length - 1] : null;
  const isl = internalSwings.lows.length ? internalSwings.lows[internalSwings.lows.length - 1] : null;

  let structure = classifySwingStructure(highs, lows);
  if (structure === 'range') {
    if (e20 - e50 > atr * 0.5 && px > e50) structure = 'up';
    else if (e50 - e20 > atr * 0.5 && px < e50) structure = 'down';
  }
  let internalStructure = classifySwingStructure(internalSwings.highs, internalSwings.lows);

  const c = candles[n - 1];
  const p = candles[n - 2];

  // Distinguish body-close BOS from wick-only liquidity pokes.
  const bosUp = sh ? px > sh.price : false;
  const bosDown = sl ? px < sl.price : false;
  const bos = bosUp
    ? {
      dir: 'up',
      level: sh.price,
      bars: n - 1 - sh.i,
      at: n - 1,
      kind: 'close',
      fresh: p.close <= sh.price,
      displacementAtr: +((px - sh.price) / atr).toFixed(2),
    }
    : bosDown
      ? {
        dir: 'down',
        level: sl.price,
        bars: n - 1 - sl.i,
        at: n - 1,
        kind: 'close',
        fresh: p.close >= sl.price,
        displacementAtr: +((sl.price - px) / atr).toFixed(2),
      }
      : null;

  const wickUp = !bosUp && sh && c.high > sh.price && c.close <= sh.price;
  const wickDown = !bosDown && sl && c.low < sl.price && c.close >= sl.price;
  const wickBreak = wickUp
    ? { dir: 'up', level: sh.price, kind: 'wick', at: n - 1, wickAtr: +((c.high - sh.price) / atr).toFixed(2) }
    : wickDown
      ? { dir: 'down', level: sl.price, kind: 'wick', at: n - 1, wickAtr: +((sl.price - c.low) / atr).toFixed(2) }
      : null;

  const choch = structure === 'down' && bosUp
    ? { dir: 'up', level: sh.price, at: n - 1, kind: 'close', fresh: p.close <= sh.price, displacementAtr: +((px - sh.price) / atr).toFixed(2) }
    : structure === 'up' && bosDown
      ? { dir: 'down', level: sl.price, at: n - 1, kind: 'close', fresh: p.close >= sl.price, displacementAtr: +((sl.price - px) / atr).toFixed(2) }
      : null;

  // Internal micro BOS / CHOCH (earlier shift signal on look=2 swings).
  const iBosUp = ish ? px > ish.price : false;
  const iBosDown = isl ? px < isl.price : false;
  const internalBos = iBosUp
    ? { dir: 'up', level: ish.price, bars: n - 1 - ish.i, kind: 'close', fresh: p.close <= ish.price }
    : iBosDown
      ? { dir: 'down', level: isl.price, bars: n - 1 - isl.i, kind: 'close', fresh: p.close >= isl.price }
      : null;
  const internalChoch = (internalStructure === 'down' && iBosUp)
    ? { dir: 'up', level: ish.price, kind: 'close', fresh: p.close <= ish.price }
    : (internalStructure === 'up' && iBosDown)
      ? { dir: 'down', level: isl.price, kind: 'close', fresh: p.close >= isl.price }
      : null;

  if (internalStructure === 'range' && internalBos) internalStructure = internalBos.dir;

  const ext = (px - e20) / atr;
  const extAbs = Math.abs(ext);
  const dir = structure === 'up' ? 'up' : structure === 'down' ? 'down' : null;
  const fvg = findFVG(candles, dir, 90, { atr });
  const orderBlock = findOrderBlock(candles, atr, dir, 60);
  const liquidityPools = findLiquidityPools(candles, highs, lows, atr);
  const dealingRange = analyzeDealingRange(candles, highs, lows, px, dir);
  const candleMicro = analyzeCandleMicro(candles, atr);

  const valueLo = e20 - atr * 0.8;
  const valueHi = e20 + atr * 0.8;
  const nearEma = px >= valueLo && px <= valueHi;
  const inFvg = Boolean(fvg?.inZone || fvg?.recentlyTapped) || (fvg ? px >= fvg.lo - atr * 0.3 && px <= fvg.hi + atr * 0.3 : false);
  const inOb = Boolean(orderBlock?.inZone || orderBlock?.recentlyTapped);
  const nearValue = nearEma || inFvg || inOb;

  // Multi-scale alignment between external swing structure and internal micro structure.
  let alignment = 'ranging';
  if (structure === 'up' || structure === 'down') {
    if (internalStructure === structure) alignment = 'aligned';
    else if (internalStructure === 'range' || nearValue) alignment = 'pullback';
    else alignment = 'counter';
  }

  const shape = candleShape(c);
  const pshape = candleShape(p);
  const bullEngulf = shape.bull && pshape.bear && c.close >= p.high && c.open <= p.close;
  const bearEngulf = shape.bear && pshape.bull && c.close <= p.low && c.open >= p.close;
  const bullPin = shape.bull && shape.lower >= Math.max(shape.body * 2, shape.range * 0.35) && shape.upper <= shape.range * 0.3;
  const bearPin = shape.bear && shape.upper >= Math.max(shape.body * 2, shape.range * 0.35) && shape.lower <= shape.range * 0.3;
  const closeBackAbove = p.close <= e20 && c.close > e20;
  const closeBackBelow = p.close >= e20 && c.close < e20;
  const rsiTurnUp = isNum(rsiPrev) && rsi > rsiPrev + 0.5;
  const rsiTurnDown = isNum(rsiPrev) && rsi < rsiPrev - 0.5;
  const vol = candles.slice(-21, -1).reduce((s, k) => s + (k.volume ?? k.ticks ?? 0), 0) / 20;
  const volUp = vol > 0 && (c.volume ?? c.ticks ?? 0) > vol * 1.15;

  // Liquidity sweep / spring & upthrust detection
  const bullSweep = sl && c.low < sl.price && c.close > sl.price && shape.lower > shape.body * 0.8;
  const bearSweep = sh && c.high > sh.price && c.close < sh.price && shape.upper > shape.body * 0.8;
  const sweep = bullSweep ? 'bull_sweep' : bearSweep ? 'bear_sweep' : liquidityPools.recentSweep?.kind || null;

  const macdBull = isNum(macdHist) && isNum(macdHistPrev) && (macdHist > macdHistPrev || macdHist > 0);
  const macdBear = isNum(macdHist) && isNum(macdHistPrev) && (macdHist < macdHistPrev || macdHist < 0);
  const emaSlopeUp = isNum(e20Prev) && e20 > e20Prev;
  const emaSlopeDown = isNum(e20Prev) && e20 < e20Prev;
  const adxTrend = isNum(adxVal) && adxVal >= 20;
  const lowEfficiency = isNum(efficiencyVal) && efficiencyVal < 0.22;

  const conf = [];
  if (bullEngulf) conf.push('bullish engulfing');
  if (bearEngulf) conf.push('bearish engulfing');
  if (bullPin) conf.push('rejection wick');
  if (bearPin) conf.push('rejection wick');
  if (bullSweep || liquidityPools.recentSweep?.kind === 'bull_sweep') conf.push('liquidity sweep low');
  if (bearSweep || liquidityPools.recentSweep?.kind === 'bear_sweep') conf.push('liquidity sweep high');
  if (closeBackAbove) conf.push('closed back above value');
  if (closeBackBelow) conf.push('closed back below value');
  if (inFvg) conf.push(`inside ${fvg.kind} FVG`);
  if (inOb) conf.push(`inside ${orderBlock.kind} OB`);
  if (alignment === 'aligned') conf.push('internal/swing aligned');
  if (rsiTurnUp || rsiTurnDown) conf.push('momentum turning');
  if (adxTrend) conf.push(`ADX ${adxVal.toFixed(0)}`);
  if (bos) conf.push(`break of structure ${bos.dir === 'up' ? 'up' : 'down'}`);
  if (wickBreak) conf.push(`wick sweep ${wickBreak.dir === 'up' ? 'above high' : 'below low'}`);
  if (candleMicro?.coil) conf.push(candleMicro.nr7 ? 'NR7 compression' : 'inside bar coil');

  let state = 'wait';
  let bias = dir;
  let reason = '';
  let zone = inOb
    ? { lo: orderBlock.lo, hi: orderBlock.hi, kind: `${orderBlock.kind} OB` }
    : fvg
      ? { lo: fvg.lo, hi: fvg.hi, kind: fvg.kind }
      : { lo: valueLo, hi: valueHi, kind: 'value' };

  const rangeSlice = candles.slice(-50);
  const rangeHi = Math.max(...rangeSlice.map(k => k.high));
  const rangeLo = Math.min(...rangeSlice.map(k => k.low));
  const rangeWidth = rangeHi - rangeLo;
  const atResistance = rangeWidth > 0 && (rangeHi - px) <= atr * 0.5;
  const atSupport = rangeWidth > 0 && (px - rangeLo) <= atr * 0.5;

  const supportLevel = lows.filter(l => l.price <= px).slice(-1)[0]?.price ?? rangeLo;
  const resistanceLevel = highs.filter(h => h.price >= px).slice(-1)[0]?.price ?? rangeHi;

  if (structure === 'up') {
    bias = 'up';
    const tooExtended = extAbs > 2.2 || rsi > 78 || (bos && bos.dir === 'up' && extAbs > 1.6 && !nearValue);
    const exhaustion = shape.body > atr * 2.2;
    if (tooExtended || exhaustion) {
      state = 'late';
      reason = `Extended ${extAbs.toFixed(1)} ATR above EMA20 — do not chase; wait for a pullback.`;
    } else if (nearValue && (bullEngulf || bullPin || bullSweep || closeBackAbove || (c.close > c.open && rsiTurnUp)) && c.close > e20) {
      state = 'confirmed';
      reason = `${bullSweep ? 'Liquidity sweep' : bullEngulf ? 'Bullish engulfing' : bullPin ? 'Rejection wick' : closeBackAbove ? 'Close back above value' : 'Bullish trigger'} at a pullback — long while above ${Math.min(c.low, e20 - atr * 0.2).toFixed(pip)}.`;
    } else if (nearValue) {
      state = 'armed';
      reason = `Pullback into ${inOb ? 'demand OB' : inFvg ? 'demand FVG' : 'demand'} — wait for a bullish close back above ${e20.toFixed(pip)}.`;
    } else {
      state = 'wait';
      reason = `Uptrend, but ${extAbs.toFixed(1)} ATR above value — wait for a pullback to ${e20.toFixed(pip)}.`;
    }
    if (state === 'confirmed' && !isNum(rsi)) { state = 'wait'; reason = 'Momentum unreadable — stand aside.'; }
  } else if (structure === 'down') {
    bias = 'down';
    const tooExtended = extAbs > 2.2 || rsi < 22 || (bos && bos.dir === 'down' && extAbs > 1.6 && !nearValue);
    const exhaustion = shape.body > atr * 2.2;
    if (tooExtended || exhaustion) {
      state = 'late';
      reason = `Extended ${extAbs.toFixed(1)} ATR below EMA20 — do not chase; wait for a pullback.`;
    } else if (nearValue && (bearEngulf || bearPin || bearSweep || closeBackBelow || (c.close < c.open && rsiTurnDown)) && c.close < e20) {
      state = 'confirmed';
      reason = `${bearSweep ? 'Liquidity sweep' : bearEngulf ? 'Bearish engulfing' : bearPin ? 'Rejection wick' : closeBackBelow ? 'Close back below value' : 'Bearish trigger'} at a pullback — short while below ${Math.max(c.high, e20 + atr * 0.2).toFixed(pip)}.`;
    } else if (nearValue) {
      state = 'armed';
      reason = `Pullback into ${inOb ? 'supply OB' : inFvg ? 'supply FVG' : 'supply'} — wait for a bearish close back below ${e20.toFixed(pip)}.`;
    } else {
      state = 'wait';
      reason = `Downtrend, but ${extAbs.toFixed(1)} ATR below value — wait for a pullback to ${e20.toFixed(pip)}.`;
    }
  } else {
    bias = null;
    if ((atSupport || bullSweep) && (bullEngulf || bullPin || bullSweep) && rsi < 48) {
      state = 'confirmed'; bias = 'up';
      reason = `Range support rejection — long while above ${rangeLo.toFixed(pip)}.`;
      zone = { lo: rangeLo, hi: rangeLo + atr * 0.5, kind: 'demand' };
    } else if ((atResistance || bearSweep) && (bearEngulf || bearPin || bearSweep) && rsi > 52) {
      state = 'confirmed'; bias = 'down';
      reason = `Range resistance rejection — short while below ${rangeHi.toFixed(pip)}.`;
      zone = { lo: rangeHi - atr * 0.5, hi: rangeHi, kind: 'supply' };
    } else if (atSupport) {
      state = 'armed';
      reason = 'At range support — wait for a bullish rejection to confirm.';
    } else if (atResistance) {
      state = 'armed';
      reason = 'At range resistance — wait for a bearish rejection to confirm.';
    } else {
      state = 'wait';
      reason = 'No directional structure — stand aside until a range edge is tested.';
    }
  }

  // Extension guard also applies to a confirmed signal: a huge trigger candle
  // is exhaustion, not confirmation.
  if (state === 'confirmed' && shape.body > atr * 2.2) {
    state = 'late';
    reason = 'Trigger candle is more than 2.2 ATR — wait for the next pullback, do not chase.';
  }

  const regime = shape.range > atr * 2.2 || extAbs > 2.2
    ? 'volatile'
    : structure === 'range' || (isNum(adxVal) && adxVal < 18 && lowEfficiency)
      ? 'ranging'
      : (structure === 'up' || structure === 'down') && (adxTrend || (isNum(efficiencyVal) && efficiencyVal >= 0.28))
        ? 'trending'
        : 'quiet';

  const risk = Math.max(atr * 0.9, Math.abs(px - (bias === 'up' ? c.low : c.high)) || atr);
  const entry = px;
  const active = state === 'confirmed';
  const stop = !active ? null : bias === 'up' ? entry - risk : bias === 'down' ? entry + risk : null;
  const structureTarget = bias === 'up'
    ? (sh && sh.price > px ? sh.price : px + atr * 1.5)
    : bias === 'down'
      ? (sl && sl.price < px ? sl.price : px - atr * 1.5)
      : null;
  const target = !active ? null : bias === 'up'
    ? px + clamp(structureTarget - px + atr * 0.15, atr * 1.0, atr * 2.4)
    : bias === 'down'
      ? px - clamp(px - structureTarget + atr * 0.15, atr * 1.0, atr * 2.4)
      : null;

  let quality = state === 'confirmed' ? 58 : state === 'armed' ? 44 : 24;
  if (state === 'confirmed') {
    if ((bias === 'up' && structure === 'up') || (bias === 'down' && structure === 'down')) quality += 10;
    if (bos && bos.dir === bias) quality += 8;
    if (bullEngulf || bearEngulf) quality += 8;
    if (bullPin || bearPin) quality += 5;
    if (bullSweep || bearSweep) quality += 7;
    if (volUp) quality += 5;
    if (nearValue) quality += 4;
    if (adxTrend) quality += 5;
    if ((bias === 'up' && macdBull && emaSlopeUp) || (bias === 'down' && macdBear && emaSlopeDown)) quality += 5;
    if (isNum(efficiencyVal) && efficiencyVal >= 0.3) quality += 4;
    if (isNum(rsi) && ((bias === 'up' && rsi >= 40 && rsi <= 72) || (bias === 'down' && rsi >= 28 && rsi <= 60))) quality += 5;
    if (alignment === 'aligned') quality += 4;
    if (alignment === 'counter') quality -= 6;
    if (inOb || inFvg) quality += 4;
    if (dealingRange?.biasFit === 'favorable') quality += 3;
    if (dealingRange?.biasFit === 'extended') quality -= 5;
    if ((bias === 'up' && candleMicro?.orderflow === 'bullish') || (bias === 'down' && candleMicro?.orderflow === 'bearish')) quality += 3;
    if (isNum(adxVal) && adxVal < 15 && structure !== 'range') quality -= 8;
    if (state === 'confirmed' && extAbs > 1.4) quality -= 10;
  } else if (state === 'armed') {
    if (adxTrend) quality += 5;
    if (bullSweep || bearSweep) quality += 6;
    if (bbSqueeze || candleMicro?.coil) quality += 4;
    if (inOb || inFvg) quality += 4;
  }
  quality = clamp(Math.round(quality), 0, 96);

  // Market phase classification combining structure, dealing range & compression.
  let phase = nearValue ? 'pullback' : extAbs > 1.5 ? 'extended' : 'trend';
  if (candleMicro?.coil || bbSqueeze) phase = 'compression';
  else if (structure === 'up' && state === 'confirmed' && dealingRange?.zone === 'discount') phase = 'accumulation';
  else if (structure === 'up' && !nearValue && extAbs <= 1.5) phase = 'markup';
  else if (structure === 'down' && state === 'confirmed' && dealingRange?.zone === 'premium') phase = 'distribution';
  else if (structure === 'down' && !nearValue && extAbs <= 1.5) phase = 'markdown';

  // ATR-calibrated strategy recommendation for Touch / No Touch
  const atrPct = px > 0 ? (atr / px) * 100 : 0.25;
  let strategy = { side: 'wait', direction: null, distancePct: null, reason: 'No high-probability barrier edge yet.' };
  if (state === 'confirmed' && bias) {
    const dirSide = bias === 'up' ? 'above' : 'below';
    if (regime === 'ranging' || structure === 'range') {
      const noTouchDir = bias === 'up' ? 'below' : 'above';
      const dist = +clamp(Math.max(atrPct * 1.4, 0.5), 0.5, 2.0).toFixed(2);
      strategy = {
        side: 'no_touch',
        direction: noTouchDir,
        distancePct: dist,
        reason: `Range rejection — No Touch ${noTouchDir} defended swing (${dist}%).`,
      };
    } else {
      const dist = +clamp(atrPct * 0.9, 0.15, 1.25).toFixed(2);
      strategy = {
        side: 'touch',
        direction: dirSide,
        distancePct: dist,
        reason: `Confirmed ${bias === 'up' ? 'bullish' : 'bearish'} pullback — Touch ${dirSide} (${dist}%).`,
      };
    }
  } else if (state === 'late' && (bearPin || bullPin || extAbs > 2.4)) {
    const fadeDir = ext > 0 ? 'above' : 'below';
    const dist = +clamp(Math.max(atrPct * 1.6, 0.55), 0.55, 2.2).toFixed(2);
    strategy = {
      side: 'no_touch',
      direction: fadeDir,
      distancePct: dist,
      reason: `Overextended ${extAbs.toFixed(1)} ATR — No Touch ${fadeDir} exhaustion extreme.`,
    };
  }

  const micro = {
    internalStructure,
    swingStructure: structure,
    alignment,
    internalBos,
    internalChoch,
    wickBreak,
    orderBlock,
    fvg,
    dealingRange,
    liquidityPools,
    candle: candleMicro,
    inFvg,
    inOb,
  };

  return {
    state, bias, structure, internalStructure, alignment, phase,
    regime, quality, reason, confirmations: conf, extension: +ext.toFixed(2), atr, ema20: e20, ema50: e50, rsi,
    adx: adxVal, pdi: pdiVal, mdi: mdiVal, efficiency: efficiencyVal, macdHist, bbSqueeze, sweep,
    swingHigh: sh?.price ?? null, swingLow: sl?.price ?? null,
    supportLevel, resistanceLevel,
    swings: labelSwings(highs, lows),
    zone, fvg, orderBlock, dealingRange, liquidityPools,
    entry, stop, target, bos, choch, wickBreak, atSupport, atResistance,
    micro,
    strategy,
    price: px,
  };
}

export function describeSetup(pa) {
  if (!pa) return '';
  if (pa.state === 'confirmed') return `Confirmed ${pa.bias === 'up' ? 'long' : 'short'} · ${pa.quality}% quality`;
  if (pa.state === 'armed') return `Armed · ${pa.reason}`;
  if (pa.state === 'late') return `Late · ${pa.reason}`;
  return `Waiting · ${pa.reason}`;
}
