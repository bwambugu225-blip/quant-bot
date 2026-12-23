// Market analysis for the charting workspace. Everything here is deterministic:
// the "AI" panel is a statistical confluence read, not a language model and not
// a forecast. The heavy indicator maths lives in the existing tested library.
import {
  indicatorSnapshot, emaSeries, rsiSeries, macdSeries, atrSeries, bollingerSeries,
  adxSeries, stochSeries, rocSeries, obvSeries, cmfSeries, mfiSeries,
  superTrendSeries, pivotPoints, volumeProfile, lastOf,
} from '../lib/indicators.js';
import { analyzePriceAction, findSwings, labelSwings } from '../lib/priceAction.js';
import { analyzeSmartSMC } from '../lib/smc.js';
import { rangeStats } from './candles.js';

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const last = arr => {
  for (let i = arr.length - 1; i >= 0; i--) if (isNum(arr[i])) return arr[i];
  return null;
};
const pct = (v, base) => (isNum(v) && isNum(base) && base !== 0 ? ((v - base) / Math.abs(base)) * 100 : null);

function slope(series, look = 5) {
  if (!series?.length) return null;
  const a = series[series.length - 1 - look];
  const b = series[series.length - 1];
  if (!isNum(a) || !isNum(b) || a === 0) return null;
  return ((b - a) / Math.abs(a)) * 100;
}

function scoreTrend(candles, snap) {
  const px = candles[candles.length - 1].close;
  const e20 = snap.ema20;
  const e50 = snap.ema50;
  const e200 = snap.ema200;
  let s = 0;
  if (isNum(e20) && isNum(e50)) s += px > e20 ? 0.25 : -0.25;
  if (isNum(e20) && isNum(e50)) s += e20 > e50 ? 0.25 : -0.25;
  if (isNum(e50) && isNum(e200)) s += e50 > e200 ? 0.2 : -0.2;
  const slope20 = slope(emaSeries(candles.map(c => c.close), 20), 6);
  if (isNum(slope20)) s += clamp(slope20 / 2, -0.2, 0.2);
  if (snap.superTrend?.dir === 1) s += 0.15;
  if (snap.superTrend?.dir === -1) s -= 0.15;
  const ich = snap.ichimoku;
  if (ich && isNum(ich.senkouA) && isNum(ich.senkouB)) {
    const top = Math.max(ich.senkouA, ich.senkouB);
    const bottom = Math.min(ich.senkouA, ich.senkouB);
    if (px > top) s += 0.15;
    else if (px < bottom) s -= 0.15;
  }
  return { score: clamp(s, -1, 1), label: s > 0.25 ? 'Bullish' : s < -0.25 ? 'Bearish' : 'Mixed' };
}

function scoreMomentum(candles, snap) {
  const px = candles[candles.length - 1].close;
  let s = 0;
  if (isNum(snap.rsi)) s += clamp((snap.rsi - 50) / 40, -0.4, 0.4);
  if (isNum(snap.macd?.hist)) {
    s += snap.macd.hist > 0 ? 0.2 : -0.2;
    const hist = macdSeries(candles.map(c => c.close)).hist;
    const prev = hist[hist.length - 2];
    if (isNum(prev)) s += snap.macd.hist > prev ? 0.1 : -0.1;
  }
  if (isNum(snap.stoch?.k) && isNum(snap.stoch?.d)) s += snap.stoch.k > snap.stoch.d ? 0.1 : -0.1;
  if (isNum(snap.roc)) s += clamp(snap.roc / 8, -0.15, 0.15);
  if (isNum(snap.williamsR)) s += clamp((snap.williamsR + 50) / 100, -0.1, 0.1);
  return { score: clamp(s, -1, 1), label: s > 0.2 ? 'Improving' : s < -0.2 ? 'Weakening' : 'Neutral' };
}

function scoreStructure(pa, marks) {
  let s = 0;
  const paUp = pa?.bias === 'up' || pa?.bias === 'bullish';
  const paDown = pa?.bias === 'down' || pa?.bias === 'bearish';
  if (paUp) s += 0.4;
  if (paDown) s -= 0.4;
  if (pa?.state === 'confirmed') {
    if (paDown) s -= 0.2;
    else if (paUp) s += 0.2;
  }
  if (pa?.bos) s += pa.bos.dir === 'up' ? 0.2 : -0.2;
  if (pa?.choch) s += pa.choch.dir === 'up' ? 0.2 : -0.2;
  if (pa?.alignment === 'aligned') {
    if (paUp) s += 0.12;
    else if (paDown) s -= 0.12;
  } else if (pa?.alignment === 'counter') {
    if (paUp) s -= 0.1;
    else if (paDown) s += 0.1;
  }
  const recent = (marks || []).slice(-6);
  const hh = recent.filter(m => m.label === 'HH').length;
  const hl = recent.filter(m => m.label === 'HL').length;
  const lh = recent.filter(m => m.label === 'LH').length;
  const ll = recent.filter(m => m.label === 'LL').length;
  if (hh + hl > lh + ll) s += 0.2;
  if (lh + ll > hh + hl) s -= 0.2;
  return { score: clamp(s, -1, 1), label: s > 0.25 ? 'Bullish' : s < -0.25 ? 'Bearish' : 'Range' };
}

function scoreVolume(candles, snap) {
  const recent = candles.slice(-20);
  const vols = recent.map(c => Number(c.volume) || 0);
  const hasVariance = vols.some(v => v !== vols[0]) && vols.some(v => v > 0);
  if (!hasVariance) {
    return { score: 0, label: 'Flat', synthetic: true };
  }
  let s = 0;
  const obv = obvSeries(candles);
  const obvSlope = slope(obv, 8);
  if (isNum(obvSlope)) s += clamp(obvSlope / 10, -0.4, 0.4);
  if (isNum(snap.cmf)) s += clamp(snap.cmf * 2, -0.3, 0.3);
  if (isNum(snap.mfi)) s += clamp((snap.mfi - 50) / 80, -0.3, 0.3);
  return { score: clamp(s, -1, 1), label: s > 0.2 ? 'Accumulation' : s < -0.2 ? 'Distribution' : 'Balanced', synthetic: false };
}

function volatilityRegime(candles, snap) {
  const atrNow = snap.atr;
  if (!isNum(atrNow)) return { score: 0, label: 'Unknown', percentile: null, atrPct: null, squeeze: false };
  const atrS = atrSeries(candles, 14).filter(isNum);
  const recent = atrS.slice(-120);
  const rank = recent.length ? recent.filter(v => v <= atrNow).length / recent.length : 0.5;
  const atrPct = snap.price > 0 ? (atrNow / snap.price) * 100 : null;
  let squeeze = false;
  const bb = bollingerSeries(candles.map(c => c.close), 20, 2);
  const bbMid = bb.mid || bb.middle || [];
  const widths = bb.upper.map((u, i) => (isNum(u) && isNum(bb.lower[i]) && isNum(bbMid[i]) && bbMid[i] > 0
    ? (u - bb.lower[i]) / bbMid[i]
    : null)).filter(isNum).slice(-80);
  if (widths.length >= 20) {
    const wNow = widths[widths.length - 1];
    const wRank = widths.filter(w => w <= wNow).length / widths.length;
    squeeze = wRank < 0.2;
  }
  const label = rank > 0.72 ? 'Expanding' : rank < 0.3 ? 'Compressed' : 'Normal';
  return { score: 0, label, percentile: rank * 100, atrPct, squeeze };
}

export function confluenceScore(candles, snap, pa, marks) {
  const trend = scoreTrend(candles, snap);
  const momentum = scoreMomentum(candles, snap);
  const structure = scoreStructure(pa, marks);
  const volume = scoreVolume(candles, snap);
  const volatility = volatilityRegime(candles, snap);
  const adx = isNum(snap.adx?.adx) ? snap.adx.adx : null;
  const trendStrength = adx == null ? 'Unknown' : adx >= 28 ? 'Strong' : adx >= 20 ? 'Developing' : 'Weak';
  const rsi = isNum(snap.rsi) ? snap.rsi : null;
  const exhaustion = rsi == null ? null : rsi >= 76 ? 'overbought' : rsi <= 24 ? 'oversold' : null;
  const rawBase = volume.synthetic
    ? trend.score * 0.40 + momentum.score * 0.30 + structure.score * 0.30
    : trend.score * 0.34 + momentum.score * 0.26 + structure.score * 0.25 + volume.score * 0.15;
  const adxScale = adx != null && adx < 16 ? 0.8 : adx != null && adx >= 25 ? 1.08 : 1;
  const raw = clamp(rawBase * adxScale, -1, 1);
  const score = Math.round(clamp(50 + raw * 50, 0, 100));
  const bias = raw > 0.14 ? 'bullish' : raw < -0.14 ? 'bearish' : 'neutral';
  const grade = score >= 80 ? 'A+' : score >= 68 ? 'A' : score >= 55 ? 'B' : 'C';
  const reasons = [];
  if (trend.score > 0.2) reasons.push('Trend structure is aligned to the upside.');
  if (trend.score < -0.2) reasons.push('Trend structure is aligned to the downside.');
  if (momentum.score > 0.2) reasons.push('Momentum is improving across RSI and MACD.');
  if (momentum.score < -0.2) reasons.push('Momentum is fading across RSI and MACD.');
  if (structure.score > 0.2) reasons.push('Swing structure is making higher highs and higher lows.');
  if (structure.score < -0.2) reasons.push('Swing structure is making lower highs and lower lows.');
  if (adx != null && adx >= 25) reasons.push(`ADX ${adx.toFixed(0)} confirms active directional strength.`);
  if (adx != null && adx < 18) reasons.push(`ADX ${adx.toFixed(0)} signals a choppy, weak-trend regime.`);
  if (exhaustion === 'overbought') reasons.push(`RSI ${rsi.toFixed(0)} is extended — watch for pullback risk.`);
  if (exhaustion === 'oversold') reasons.push(`RSI ${rsi.toFixed(0)} is oversold — watch for bounce risk.`);
  if (volatility.squeeze) reasons.push('Bollinger squeeze detected; volatility expansion may follow.');
  else if (volatility.label === 'Compressed') reasons.push('Volatility is compressed; ranges may expand.');
  if (volatility.label === 'Expanding') reasons.push('Volatility is expanding; expect wider swings.');
  if (!volume.synthetic && volume.label === 'Accumulation') reasons.push('Flow is accumulating.');
  if (!volume.synthetic && volume.label === 'Distribution') reasons.push('Flow is distributing.');
  if (!reasons.length) reasons.push('Factors are mixed; wait for a cleaner alignment.');
  return { score, bias, grade, raw, trend, momentum, structure, volume, volatility, adx, trendStrength, exhaustion, reasons };
}

function clusterLevels(levels, tolerance) {
  const sorted = levels.slice().sort((a, b) => a.price - b.price);
  const out = [];
  for (const level of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.price - level.price) <= tolerance) {
      last.price = (last.price * last.touches + level.price) / (last.touches + 1);
      last.touches += 1;
      last.last = Math.max(last.last, level.last);
    } else {
      out.push({ ...level, touches: 1 });
    }
  }
  return out.sort((a, b) => b.touches - a.touches || b.last - a.last);
}

export function keyLevels(candles, swings, snap) {
  const px = candles[candles.length - 1]?.close;
  const atr = snap.atr || (px ? px * 0.001 : 0);
  const tolerance = Math.max(atr * 0.45, px ? px * 0.0005 : 0);
  const raw = [
    ...(swings.highs || []).map(s => ({ price: s.price, kind: 'resistance', last: s.i })),
    ...(swings.lows || []).map(s => ({ price: s.price, kind: 'support', last: s.i })),
  ];
  const clustered = clusterLevels(raw, tolerance);
  const support = clustered.filter(l => l.price < px).slice(0, 5);
  const resistance = clustered.filter(l => l.price > px).slice(0, 5);
  const vp = snap.volumeProfile || volumeProfile(candles, 24);
  let valueLow = vp.poc;
  let valueHigh = vp.poc;
  if (vp.bins?.length && vp.poc != null) {
    const total = vp.bins.reduce((a, b) => a + b.volume, 0);
    const target = total * 0.7;
    let acc = 0;
    const sorted = vp.bins.slice().sort((a, b) => b.volume - a.volume);
    for (const b of sorted) {
      acc += b.volume;
      valueLow = Math.min(valueLow, b.from);
      valueHigh = Math.max(valueHigh, b.to);
      if (acc >= target) break;
    }
  }
  const dayBars = candles.slice(-Math.min(candles.length, 288));
  const dayHigh = Math.max(...dayBars.map(b => b.high));
  const dayLow = Math.min(...dayBars.map(b => b.low));
  return {
    support,
    resistance,
    pivots: snap.pivots || pivotPoints(candles),
    vwap: snap.vwap,
    poc: vp.poc,
    valueArea: { low: valueLow, high: valueHigh },
    dayHigh,
    dayLow,
    atr,
  };
}

export function detectPatterns(candles) {
  const n = candles.length;
  const out = [];
  if (n < 4) return out;
  const shape = c => {
    const range = Math.max(1e-12, c.high - c.low);
    const body = Math.abs(c.close - c.open);
    return {
      range,
      body,
      upper: c.high - Math.max(c.open, c.close),
      lower: Math.min(c.open, c.close) - c.low,
      bull: c.close > c.open,
      bear: c.close < c.open,
      bodyRatio: body / range,
    };
  };
  for (let i = Math.max(3, n - 14); i < n; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const s = shape(c);
    const ps = shape(p);
    const at = c.timestamp;
    if (ps.bear && s.bull && c.close > p.open && c.open < p.close) {
      out.push({ name: 'Bullish engulfing', direction: 'bullish', index: i, price: c.close, strength: 78, at });
    }
    if (ps.bull && s.bear && c.close < p.open && c.open > p.close) {
      out.push({ name: 'Bearish engulfing', direction: 'bearish', index: i, price: c.close, strength: 78, at });
    }
    if (s.lower > s.body * 2 && s.upper < s.body * 1.2 && s.bodyRatio < 0.45) {
      out.push({ name: 'Hammer', direction: 'bullish', index: i, price: c.low, strength: 68, at });
    }
    if (s.upper > s.body * 2 && s.lower < s.body * 1.2 && s.bodyRatio < 0.45) {
      out.push({ name: 'Shooting star', direction: 'bearish', index: i, price: c.high, strength: 68, at });
    }
    if (s.bodyRatio < 0.08) out.push({ name: 'Doji', direction: 'neutral', index: i, price: c.close, strength: 42, at });
    if (c.high < p.high && c.low > p.low) out.push({ name: 'Inside bar', direction: 'neutral', index: i, price: c.close, strength: 50, at });
    const a = candles[i - 2];
    const as = shape(a);
    if (as.bear && ps.bodyRatio < 0.35 && s.bull && c.close > (a.open + a.close) / 2) {
      out.push({ name: 'Morning star', direction: 'bullish', index: i, price: c.close, strength: 82, at });
    }
    if (as.bull && ps.bodyRatio < 0.35 && s.bear && c.close < (a.open + a.close) / 2) {
      out.push({ name: 'Evening star', direction: 'bearish', index: i, price: c.close, strength: 82, at });
    }
    if (i >= 20) {
      const priorHigh = Math.max(...candles.slice(i - 20, i).map(b => b.high));
      const priorLow = Math.min(...candles.slice(i - 20, i).map(b => b.low));
      if (c.close > priorHigh) out.push({ name: '20-bar breakout', direction: 'bullish', index: i, price: c.close, strength: 80, at });
      if (c.close < priorLow) out.push({ name: '20-bar breakdown', direction: 'bearish', index: i, price: c.close, strength: 80, at });
    }
  }
  const seen = new Set();
  return out
    .map(p => ({ ...p, ageBars: n - 1 - p.index }))
    .filter(p => {
      const key = `${p.name}:${p.index}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.ageBars - b.ageBars || b.strength - a.strength)
    .slice(0, 6);
}

export function detectDivergences(candles, snap) {
  if (candles.length < 60) return [];
  const { highs, lows } = findSwings(candles, 3, 140);
  const closes = candles.map(c => c.close);
  const rsi = rsiSeries(closes, 14);
  const macd = macdSeries(closes).hist;
  const out = [];
  const check = (swings, series, kind, indicator) => {
    if (swings.length < 2) return;
    const b = swings[swings.length - 1];
    const a = swings[swings.length - 2];
    if (b.i - a.i < 5) return;
    const va = series[a.i];
    const vb = series[b.i];
    if (!isNum(va) || !isNum(vb)) return;
    if (kind === 'high' && b.price > a.price && vb < va) {
      out.push({ kind: 'bearish', indicator, price1: a.price, price2: b.price, value1: va, value2: vb, ageBars: candles.length - 1 - b.i, at: candles[b.i].timestamp });
    }
    if (kind === 'low' && b.price < a.price && vb > va) {
      out.push({ kind: 'bullish', indicator, price1: a.price, price2: b.price, value1: va, value2: vb, ageBars: candles.length - 1 - b.i, at: candles[b.i].timestamp });
    }
  };
  check(highs, rsi, 'high', 'RSI');
  check(lows, rsi, 'low', 'RSI');
  check(highs, macd, 'high', 'MACD');
  check(lows, macd, 'low', 'MACD');
  return out.sort((a, b) => a.ageBars - b.ageBars).slice(0, 4);
}

export function analyze(candles, opts = {}) {
  if (!candles?.length) return null;
  const snap = indicatorSnapshot(candles);
  const closes = candles.map(c => c.close);
  snap.ema20 = last(emaSeries(closes, 20));
  snap.ema50 = last(emaSeries(closes, 50));
  snap.ema200 = last(emaSeries(closes, 200));
  const pa = analyzePriceAction(candles, { pip: opts.pip ?? 2 });
  const smc = analyzeSmartSMC(candles, { pip: opts.pip ?? 2, pa });
  const swings = findSwings(candles, 3, 180);
  const marks = labelSwings(swings.highs, swings.lows);
  const levels = keyLevels(candles, swings, snap);
  const patterns = detectPatterns(candles);
  const divergences = detectDivergences(candles, snap);
  const confluence = confluenceScore(candles, snap, pa, marks);
  const stats = rangeStats(candles);
  return { snap, pa, smc, swings, marks, levels, patterns, divergences, confluence, stats };
}

const TF_WEIGHTS = { '1m': 0.1, '5m': 0.15, '15m': 0.2, '1h': 0.2, '4h': 0.2, '1d': 0.15 };

export function multiTimeframe(rows) {
  const valid = (rows || []).filter(r => r?.analysis?.confluence);
  if (!valid.length) return null;
  let weighted = 0;
  let weight = 0;
  let bull = 0;
  let bear = 0;
  const out = valid.map(r => {
    const c = r.analysis.confluence;
    const w = TF_WEIGHTS[r.id] ?? 1 / valid.length;
    weighted += c.score * w;
    weight += w;
    if (c.bias === 'bullish') bull += 1;
    if (c.bias === 'bearish') bear += 1;
    return {
      id: r.id,
      label: r.label,
      score: c.score,
      bias: c.bias,
      grade: c.grade,
      trend: c.trend.label,
      momentum: c.momentum.label,
      rsi: r.analysis.snap.rsi,
      macd: r.analysis.snap.macd?.hist,
      close: r.analysis.snap.price,
      change: r.analysis.stats?.change,
      pattern: r.analysis.patterns?.[0]?.name || null,
    };
  });
  const score = Math.round(weighted / (weight || 1));
  const bias = bull > bear ? 'bullish' : bear > bull ? 'bearish' : 'neutral';
  const alignment = Math.round((Math.max(bull, bear) / valid.length) * 100);
  return { rows: out, score, bias, alignment, bull, bear };
}

export function indicatorMatrix(analysis) {
  if (!analysis?.snap) return [];
  const s = analysis.snap;
  const rows = [
    ['RSI (14)', s.rsi, s.rsi > 70 ? 'Overbought' : s.rsi < 30 ? 'Oversold' : 'Neutral'],
    ['MACD hist', s.macd?.hist, s.macd?.hist > 0 ? 'Bullish' : 'Bearish'],
    ['Stoch %K', s.stoch?.k, s.stoch?.k > 80 ? 'Overbought' : s.stoch?.k < 20 ? 'Oversold' : 'Neutral'],
    ['ADX (14)', s.adx?.adx, s.adx?.adx > 25 ? 'Trending' : 'Range'],
    ['ATR (14)', s.atr, s.atr],
    ['CCI (20)', s.cci, s.cci > 100 ? 'Overbought' : s.cci < -100 ? 'Oversold' : 'Neutral'],
    ['Williams %R', s.williamsR, s.williamsR > -20 ? 'Overbought' : s.williamsR < -80 ? 'Oversold' : 'Neutral'],
    ['MFI (14)', s.mfi, s.mfi > 80 ? 'Overbought' : s.mfi < 20 ? 'Oversold' : 'Neutral'],
    ['CMF (20)', s.cmf, s.cmf > 0 ? 'Accumulation' : 'Distribution'],
    ['Supertrend', s.superTrend?.value, s.superTrend?.dir === 1 ? 'Bullish' : 'Bearish'],
    ['Ichimoku base', s.ichimoku?.kijun, s.price > s.ichimoku?.kijun ? 'Above' : 'Below'],
    ['VWAP', s.vwap, s.price > s.vwap ? 'Above' : 'Below'],
  ];
  return rows.map(([name, value, state]) => ({ name, value, state }));
}

export { lastOf };
