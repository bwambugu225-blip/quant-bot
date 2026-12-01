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
export function findFVG(candles, dir = null, span = 80) {
  const n = candles.length;
  const from = Math.max(2, n - span);
  for (let i = n - 1; i >= from; i--) {
    const a = candles[i - 2];
    const c = candles[i];
    if (c.low > a.high && (!dir || dir === 'up')) {
      return { lo: a.high, hi: c.low, kind: 'demand', i, dir: 'up' };
    }
    if (c.high < a.low && (!dir || dir === 'down')) {
      return { lo: c.high, hi: a.low, kind: 'supply', i, dir: 'down' };
    }
  }
  return null;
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

export function analyzePriceAction(candles, opts = {}) {
  const pip = opts.pip ?? 2;
  const empty = {
    state: 'wait', bias: null, structure: 'unknown', phase: 'unknown', regime: 'quiet', quality: 0,
    reason: 'Warming up — waiting for enough closed bars.', confirmations: [],
    extension: 0, atr: null, ema20: null, ema50: null, rsi: null,
    adx: null, efficiency: null, macdHist: null, bbSqueeze: false, sweep: null,
    swingHigh: null, swingLow: null, supportLevel: null, resistanceLevel: null,
    swings: [], zone: null, fvg: null, entry: null, stop: null, target: null,
    bos: null, choch: null, atSupport: false, atResistance: false,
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

  const { highs, lows } = findSwings(candles, 3, 180);
  const sh = highs.length ? highs[highs.length - 1] : null;
  const sl = lows.length ? lows[lows.length - 1] : null;
  const prevSh = highs.length > 1 ? highs[highs.length - 2] : null;
  const prevSl = lows.length > 1 ? lows[lows.length - 2] : null;

  let structure = 'range';
  if (sh && sl && prevSh && prevSl && sh.price > prevSh.price && sl.price > prevSl.price) structure = 'up';
  else if (sh && sl && prevSh && prevSl && sh.price < prevSh.price && sl.price < prevSl.price) structure = 'down';
  else if (e20 - e50 > atr * 0.5 && px > e50) structure = 'up';
  else if (e50 - e20 > atr * 0.5 && px < e50) structure = 'down';

  const bosUp = sh ? px > sh.price : false;
  const bosDown = sl ? px < sl.price : false;
  const bos = bosUp ? { dir: 'up', level: sh.price, bars: n - 1 - sh.i, at: n - 1 }
    : bosDown ? { dir: 'down', level: sl.price, bars: n - 1 - sl.i, at: n - 1 } : null;
  const choch = structure === 'down' && bosUp ? { dir: 'up', level: sh.price, at: n - 1 }
    : structure === 'up' && bosDown ? { dir: 'down', level: sl.price, at: n - 1 } : null;

  const ext = (px - e20) / atr;
  const extAbs = Math.abs(ext);
  const dir = structure === 'up' ? 'up' : structure === 'down' ? 'down' : null;
  const fvg = findFVG(candles, dir, 90);
  const valueLo = e20 - atr * 0.8;
  const valueHi = e20 + atr * 0.8;
  const nearEma = px >= valueLo && px <= valueHi;
  const inFvg = fvg ? px >= fvg.lo - atr * 0.3 && px <= fvg.hi + atr * 0.3 : false;
  const nearValue = nearEma || inFvg;

  const c = candles[n - 1];
  const p = candles[n - 2];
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
  const sweep = bullSweep ? 'bull_sweep' : bearSweep ? 'bear_sweep' : null;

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
  if (bullSweep) conf.push('liquidity sweep low');
  if (bearSweep) conf.push('liquidity sweep high');
  if (closeBackAbove) conf.push('closed back above value');
  if (closeBackBelow) conf.push('closed back below value');
  if (rsiTurnUp || rsiTurnDown) conf.push('momentum turning');
  if (adxTrend) conf.push(`ADX ${adxVal.toFixed(0)}`);
  if (bos) conf.push(`break of structure ${bos.dir === 'up' ? 'up' : 'down'}`);

  let state = 'wait';
  let bias = dir;
  let reason = '';
  let zone = fvg ? { lo: fvg.lo, hi: fvg.hi, kind: fvg.kind } : { lo: valueLo, hi: valueHi, kind: 'value' };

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
      reason = `Pullback into demand — wait for a bullish close back above ${e20.toFixed(pip)}.`;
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
      reason = `Pullback into supply — wait for a bearish close back below ${e20.toFixed(pip)}.`;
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
    if (isNum(adxVal) && adxVal < 15 && structure !== 'range') quality -= 8;
    if (state === 'confirmed' && extAbs > 1.4) quality -= 10;
  } else if (state === 'armed') {
    if (adxTrend) quality += 5;
    if (bullSweep || bearSweep) quality += 6;
    if (bbSqueeze) quality += 4;
  }
  quality = clamp(Math.round(quality), 0, 96);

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

  return {
    state, bias, structure, phase: nearValue ? 'pullback' : extAbs > 1.5 ? 'extended' : 'trend',
    regime, quality, reason, confirmations: conf, extension: +ext.toFixed(2), atr, ema20: e20, ema50: e50, rsi,
    adx: adxVal, pdi: pdiVal, mdi: mdiVal, efficiency: efficiencyVal, macdHist, bbSqueeze, sweep,
    swingHigh: sh?.price ?? null, swingLow: sl?.price ?? null,
    supportLevel, resistanceLevel,
    swings: labelSwings(highs, lows),
    zone, fvg, entry, stop, target, bos, choch, atSupport, atResistance,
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
