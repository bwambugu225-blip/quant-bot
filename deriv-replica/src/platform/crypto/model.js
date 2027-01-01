// ORACLE — deterministic crypto math model.
//
// The model never draws a candle chart. It reads three layers:
//   1. price maths: trend, momentum, realised volatility and structure;
//   2. dealer maths: funding, open interest, long/short crowding and taker flow;
//   3. market maths: volume profile, swing liquidity, round numbers and
//      estimated leverage clusters.
// The output is a set of levels where the market is likely to react, a reversal
// probability and a scenario with an invalidation price.

export const MODEL_VERSION = 'oracle-1';

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const safe = value => (Number.isFinite(value) ? value : 0);

export function mean(values) {
  if (!values?.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function stdev(values) {
  if (!values || values.length < 2) return 0;
  const avg = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1));
}

export function zscore(value, values) {
  if (!Number.isFinite(value) || !values || values.length < 3) return 0;
  const sd = stdev(values);
  if (!sd) return 0;
  return (value - mean(values)) / sd;
}

export function percentileRank(value, values) {
  if (!Number.isFinite(value) || !values?.length) return 50;
  const below = values.filter(item => item <= value).length;
  return (below / values.length) * 100;
}

export function ema(values, period) {
  if (!values?.length || period <= 0) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function rsi(values, period = 14) {
  if (!values || values.length < period + 1) return [];
  const out = new Array(values.length).fill(null);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    if (change >= 0) gain += change;
    else loss -= change;
  }
  gain /= period;
  loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(change, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export function trueRanges(bars) {
  if (!bars?.length) return [];
  return bars.map((bar, index) => {
    if (index === 0) return bar.h - bar.l;
    const previous = bars[index - 1].c;
    return Math.max(bar.h - bar.l, Math.abs(bar.h - previous), Math.abs(bar.l - previous));
  });
}

export function atrSeries(bars, period = 14) {
  const tr = trueRanges(bars);
  const out = new Array(bars.length).fill(null);
  if (bars.length < period) return out;
  let value = mean(tr.slice(0, period));
  out[period - 1] = value;
  for (let i = period; i < bars.length; i += 1) {
    value = (value * (period - 1) + tr[i]) / period;
    out[i] = value;
  }
  return out;
}

export function linregSlope(values) {
  const n = values?.length || 0;
  if (n < 2) return 0;
  const xMean = (n - 1) / 2;
  const yMean = mean(values);
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i += 1) {
    numerator += (i - xMean) * (values[i] - yMean);
    denominator += (i - xMean) ** 2;
  }
  return denominator ? numerator / denominator : 0;
}

export function logReturns(values) {
  const out = [];
  for (let i = 1; i < (values?.length || 0); i += 1) {
    if (values[i - 1] > 0 && values[i] > 0) out.push(Math.log(values[i] / values[i - 1]));
  }
  return out;
}

export function vwap(bars) {
  let pv = 0;
  let volume = 0;
  for (const bar of bars) {
    const vol = Math.max(bar.v || 0, 1e-9);
    pv += ((bar.h + bar.l + bar.c) / 3) * vol;
    volume += vol;
  }
  return volume ? pv / volume : bars.at(-1)?.c || 0;
}

export function logistic(value) {
  return 1 / (1 + Math.exp(-value));
}

export function pivots(bars, width = 3) {
  const highs = [];
  const lows = [];
  for (let i = width; i < bars.length - width; i += 1) {
    const bar = bars[i];
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= width; j += 1) {
      if (bars[i - j].h >= bar.h || bars[i + j].h >= bar.h) isHigh = false;
      if (bars[i - j].l <= bar.l || bars[i + j].l <= bar.l) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: bar.h, t: bar.t });
    if (isLow) lows.push({ index: i, price: bar.l, t: bar.t });
  }
  return { highs, lows };
}

export function volumeProfile(bars, bins = 28) {
  if (!bars?.length) return { bins: [], poc: null, vah: null, val: null, low: null, high: null, total: 0 };
  const sample = bars.slice(-120);
  const low = Math.min(...sample.map(bar => bar.l));
  const high = Math.max(...sample.map(bar => bar.h));
  const span = high - low || 1;
  const width = span / bins;
  const buckets = Array.from({ length: bins }, (_, index) => ({
    low: low + index * width,
    high: low + (index + 1) * width,
    mid: low + (index + 0.5) * width,
    vol: 0,
  }));
  for (const bar of sample) {
    const barLow = clamp(bar.l, low, high);
    const barHigh = clamp(bar.h, low, high);
    const first = clamp(Math.floor((barLow - low) / width), 0, bins - 1);
    const last = clamp(Math.floor((barHigh - low) / width), 0, bins - 1);
    const count = last - first + 1;
    const share = Math.max(bar.v || 0, 1) / count;
    for (let index = first; index <= last; index += 1) buckets[index].vol += share;
  }
  const total = buckets.reduce((sum, bucket) => sum + bucket.vol, 0);
  const pocIndex = buckets.reduce((best, bucket, index) => (bucket.vol > buckets[best].vol ? index : best), 0);
  let lower = pocIndex;
  let upper = pocIndex;
  let captured = buckets[pocIndex].vol;
  const target = total * 0.7;
  while (captured < target && (lower > 0 || upper < bins - 1)) {
    const down = lower > 0 ? buckets[lower - 1].vol : -1;
    const up = upper < bins - 1 ? buckets[upper + 1].vol : -1;
    if (up >= down) {
      upper += 1;
      captured += Math.max(up, 0);
    } else {
      lower -= 1;
      captured += Math.max(down, 0);
    }
  }
  return {
    bins: buckets.map(bucket => ({ ...bucket, pct: total ? (bucket.vol / total) * 100 : 0 })),
    poc: buckets[pocIndex].mid,
    vah: buckets[upper].high,
    val: buckets[lower].low,
    low,
    high,
    total,
  };
}

export function roundLevels(price, spread = 0.06) {
  if (!(price > 0)) return [];
  const magnitude = 10 ** Math.floor(Math.log10(price));
  const steps = [magnitude / 20, magnitude / 10, magnitude / 5, magnitude / 2];
  const out = [];
  for (const step of steps) {
    if (!(step > 0)) continue;
    const start = Math.floor((price * (1 - spread)) / step) * step;
    for (let level = start; level <= price * (1 + spread); level += step) {
      if (level > 0) out.push({ price: level, step });
    }
  }
  return out;
}

function touchCount(bars, price, tolerance) {
  return bars.reduce((count, bar) => (
    bar.l - tolerance <= price && price <= bar.h + tolerance ? count + 1 : count
  ), 0);
}

function mergeLevels(levels, tolerance, spot) {
  const sorted = levels
    .filter(level => Number.isFinite(level.price) && level.price > 0)
    .sort((a, b) => a.price - b.price);
  const merged = [];
  for (const level of sorted) {
    const last = merged.at(-1);
    if (last && Math.abs(level.price - last.price) <= tolerance) {
      const totalWeight = last.weight + level.weight;
      last.price = totalWeight ? ((last.price * last.weight) + (level.price * level.weight)) / totalWeight : level.price;
      last.weight = totalWeight;
      last.sources.push(...level.sources);
      last.strength = clamp(last.strength + 6, 0, 100);
      if (level.kind === 'poc') last.kind = 'poc';
      continue;
    }
    merged.push({ ...level, sources: [...level.sources] });
  }
  return merged
    .map(level => ({
      ...level,
      side: level.price >= spot ? 'above' : 'below',
      distancePct: spot ? ((level.price / spot) - 1) * 100 : 0,
    }))
    .sort((a, b) => b.strength - a.strength);
}

function levelNote(kind, side) {
  const above = side === 'above';
  switch (kind) {
    case 'poc': return 'Volume point of control — the price the market has accepted most.';
    case 'vah': return 'Value-area high — acceptance opens the next range; rejection fades.';
    case 'val': return 'Value-area low — first mean-reversion bid; a close below opens the range.';
    case 'pivot': return above ? 'Swing high — buy stops rest just beyond it.' : 'Swing low — sell stops rest just beyond it.';
    case 'ema': return above ? 'Dynamic resistance from the trend average.' : 'Dynamic support from the trend average.';
    case 'round': return 'Psychological round number where resting orders cluster.';
    case 'liquidation': return above ? 'Estimated short-leverage cluster. A sweep can squeeze price up.' : 'Estimated long-leverage cluster. A sweep can force selling.';
    default: return 'Model reaction level.';
  }
}

function buildLevels({ bars, spot, atr, ema21, ema50, ema200, profile, pivotsData, dealer }) {
  const levels = [];
  const push = (price, kind, weight, source) => {
    if (!(price > 0)) return;
    levels.push({
      price,
      kind,
      weight,
      strength: clamp(weight, 0, 100),
      sources: [source],
    });
  };

  if (profile.poc) push(profile.poc, 'poc', 92, 'volume profile');
  if (profile.vah) push(profile.vah, 'vah', 78, 'value area');
  if (profile.val) push(profile.val, 'val', 78, 'value area');

  for (const pivot of pivotsData.highs.slice(-6)) {
    const touches = touchCount(bars, pivot.price, atr * 0.25);
    push(pivot.price, 'pivot', clamp(48 + touches * 9, 40, 90), 'swing high');
  }
  for (const pivot of pivotsData.lows.slice(-6)) {
    const touches = touchCount(bars, pivot.price, atr * 0.25);
    push(pivot.price, 'pivot', clamp(48 + touches * 9, 40, 90), 'swing low');
  }

  for (const [price, weight, name] of [
    [ema21, 60, 'EMA 21'],
    [ema50, 54, 'EMA 50'],
    [ema200, 50, 'EMA 200'],
  ]) {
    if (price) push(price, 'ema', weight, name);
  }

  for (const level of roundLevels(spot, 0.06)) {
    const distance = Math.abs(level.price / spot - 1);
    const weight = clamp(70 - distance * 900, 32, 70);
    push(level.price, 'round', weight, 'round number');
  }

  const oiWeight = dealer?.available && dealer.openInterest?.length
    ? clamp(45 + Math.abs(dealer.oiChangePct || 0) * 1.4, 45, 82)
    : 42;
  for (const pct of [0.015, 0.035, 0.06]) {
    push(spot * (1 - pct), 'liquidation', oiWeight, `est. ${Math.round(1 / pct)}x long cluster`);
    push(spot * (1 + pct), 'liquidation', oiWeight, `est. ${Math.round(1 / pct)}x short cluster`);
  }

  const tolerance = Math.max(atr * 0.25, spot * 0.0015);
  return mergeLevels(levels, tolerance, spot)
    .filter(level => Math.abs(level.distancePct) <= 9)
    .slice(0, 14)
    .map(level => ({ ...level, note: levelNote(level.kind, level.side) }));
}

function detectDivergence(bars, rsiValues) {
  if (bars.length < 40) return null;
  const window = 30;
  const recent = bars.slice(-window);
  const offset = bars.length - window;
  const highs = pivots(recent, 3).highs.slice(-2);
  const lows = pivots(recent, 3).lows.slice(-2);
  if (highs.length === 2 && highs[1].price > highs[0].price) {
    const a = rsiValues[offset + highs[0].index];
    const b = rsiValues[offset + highs[1].index];
    if (a != null && b != null && b < a - 2) return 'bearish';
  }
  if (lows.length === 2 && lows[1].price < lows[0].price) {
    const a = rsiValues[offset + lows[0].index];
    const b = rsiValues[offset + lows[1].index];
    if (a != null && b != null && b > a + 2) return 'bullish';
  }
  return null;
}

function rejectionWick(bar) {
  const range = bar.h - bar.l;
  if (!(range > 0)) return 0;
  const bodyHigh = Math.max(bar.o, bar.c);
  const bodyLow = Math.min(bar.o, bar.c);
  const upper = (bar.h - bodyHigh) / range;
  const lower = (bodyLow - bar.l) / range;
  if (upper > 0.45 && bar.c < bar.o) return -1;
  if (lower > 0.45 && bar.c > bar.o) return 1;
  return 0;
}

function dealerModel({ dealer, rsiValue, change24h, bars }) {
  const proxy = {
    available: false,
    source: 'price-proxy',
    fundingRate: null,
    fundingAnnualized: null,
    fundingZ: 0,
    fundingBias: 'proxy',
    openInterestUsd: null,
    oiChangePct: 0,
    oiRegime: 'unknown',
    oiSignal: 'unknown',
    longShort: null,
    longShortZ: 0,
    longShortBias: 'proxy',
    takerRatio: null,
    takerBias: 'proxy',
    positioning: 'balanced',
    squeezeRisk: 0,
    score: 0,
    summary: 'Venue dealer feed unavailable — using price-derived crowding proxy.',
    errors: ['dealer feed'],
  };

  if (!dealer?.available) {
    const lastBars = bars.slice(-24);
    const clv = mean(lastBars.map(bar => {
      const range = bar.h - bar.l;
      return range ? ((bar.c - bar.l) - (bar.h - bar.c)) / range : 0;
    }));
    const volumeTrend = lastBars.length > 12
      ? (mean(lastBars.slice(-6).map(b => b.v)) / Math.max(mean(lastBars.slice(0, 6).map(b => b.v)), 1e-9) - 1)
      : 0;
    const crowd = clamp((rsiValue - 50) / 50, -1, 1);
    const score = clamp(-crowd * 26 + clv * 34 + clamp(change24h / 8, -1, 1) * 10, -100, 100);
    return {
      ...proxy,
      fundingZ: crowd * 1.5,
      fundingBias: crowd > 0.3 ? 'long proxy' : crowd < -0.3 ? 'short proxy' : 'balanced',
      oiChangePct: volumeTrend * 100,
      oiSignal: volumeTrend > 0.05 ? 'rising interest' : volumeTrend < -0.05 ? 'falling interest' : 'flat',
      longShort: 1 + crowd * 0.8,
      longShortZ: crowd * 1.4,
      longShortBias: crowd > 0.3 ? 'long proxy' : crowd < -0.3 ? 'short proxy' : 'balanced',
      takerRatio: 0.5 + clv * 0.2,
      takerBias: clv > 0.1 ? 'buyers' : clv < -0.1 ? 'sellers' : 'balanced',
      positioning: crowd > 0.45 ? 'long-crowded' : crowd < -0.45 ? 'short-crowded' : 'balanced',
      squeezeRisk: clamp(Math.abs(crowd) * 70, 0, 100),
      score,
      summary: crowd > 0.3
        ? 'Price-derived crowd is long; upside follow-through needs fresh buyers.'
        : crowd < -0.3
          ? 'Price-derived crowd is short; downside follow-through needs fresh sellers.'
          : 'Price-derived flow is balanced; no dealer extreme.',
    };
  }

  const fundingRate = dealer.funding?.current ?? null;
  const history = dealer.funding?.history || [];
  const fundingZ = fundingRate != null
    ? (history.length >= 5 ? zscore(fundingRate, history) : clamp(fundingRate / 0.0003, -3, 3))
    : 0;
  const fundingAnnualized = fundingRate != null ? fundingRate * 3 * 365 * 100 : null;
  const fundingScore = clamp(-fundingZ * 18, -55, 55);

  const oiHistory = dealer.openInterest || [];
  const oiNow = oiHistory.at(-1)?.oi ?? null;
  const oiThen = oiHistory.length > 24 ? oiHistory.at(-25).oi : oiHistory[0]?.oi ?? null;
  const oiChangePct = oiNow && oiThen && oiHistory.length > 1 ? ((oiNow / oiThen) - 1) * 100 : null;
  const priceChange = Number.isFinite(change24h) ? change24h : null;
  let oiSignal = 'unknown';
  let oiScore = 0;
  if (oiChangePct != null && priceChange != null) {
    if (priceChange >= 0 && oiChangePct >= 0) { oiSignal = 'new longs'; oiScore = 30; }
    else if (priceChange >= 0 && oiChangePct < 0) { oiSignal = 'short covering'; oiScore = 12; }
    else if (priceChange < 0 && oiChangePct >= 0) { oiSignal = 'new shorts'; oiScore = -30; }
    else { oiSignal = 'long liquidation'; oiScore = -12; }
  }

  const lsHistory = dealer.longShort || [];
  const longShort = lsHistory.at(-1)?.ratio ?? null;
  const longShortZ = longShort != null && lsHistory.length >= 5
    ? zscore(longShort, lsHistory.map(row => row.ratio))
    : 0;
  const longShortScore = longShort != null ? clamp(-(longShort - 1.5) * 24 - longShortZ * 6, -45, 45) : 0;

  const takerHistory = dealer.taker || [];
  const takerRatio = takerHistory.length
    ? mean(takerHistory.slice(-6).map(row => row.ratio).filter(Number.isFinite))
    : null;
  const takerScore = takerRatio != null ? clamp((takerRatio - 0.5) * 120, -35, 35) : 0;

  const positioning = (fundingZ > 1.2 && (longShort ?? 1.5) > 1.7)
    ? 'long-crowded'
    : (fundingZ < -1.2 && (longShort ?? 1.5) < 1.0)
      ? 'short-crowded'
      : 'balanced';
  const squeezeRisk = clamp(
    Math.abs(fundingZ) * 28
    + Math.max(0, (longShort ?? 1.5) - 1.8) * 32
    + Math.max(0, 0.9 - (longShort ?? 1.5)) * 32
    + Math.min(Math.abs(oiChangePct ?? 0), 30) * 0.8,
    0,
    100,
  );

  const score = clamp(fundingScore + oiScore + longShortScore + takerScore, -100, 100);
  const fundingText = fundingAnnualized != null ? `${fundingAnnualized.toFixed(1)}%` : 'n/a';
  const partial = Boolean(dealer.partial);
  const summary = partial
    ? `Partial dealer feed: funding ${fundingText} annualised; ${dealer.errors?.join(', ') || 'some positioning data'} unavailable. Price maths carries the read.`
    : positioning === 'long-crowded'
      ? `Crowded longs: funding ${fundingText} annualised, ${oiSignal}. A downside flush has fuel.`
      : positioning === 'short-crowded'
        ? `Crowded shorts: funding ${fundingText} annualised, ${oiSignal}. An upside squeeze has fuel.`
        : `Balanced positioning: funding ${fundingText} annualised, ${oiSignal}.`;

  return {
    available: true,
    partial,
    source: dealer.source || 'okx',
    fundingRate,
    fundingAnnualized,
    fundingZ,
    fundingBias: fundingRate == null ? 'unknown' : fundingZ > 1 ? 'longs pay' : fundingZ < -1 ? 'shorts pay' : 'neutral',
    openInterestUsd: oiNow,
    oiChangePct,
    oiRegime: oiChangePct == null ? 'unknown' : oiChangePct > 2 ? 'expanding' : oiChangePct < -2 ? 'contracting' : 'flat',
    oiSignal,
    longShort,
    longShortZ,
    longShortBias: longShort == null ? 'unknown' : longShort > 2.2 ? 'long-crowded' : longShort > 1.8 ? 'long tilt' : longShort < 0.8 ? 'short-crowded' : longShort < 1.1 ? 'short tilt' : 'balanced',
    takerRatio,
    takerBias: takerRatio == null ? 'unknown' : takerRatio > 0.55 ? 'buyers' : takerRatio < 0.45 ? 'sellers' : 'balanced',
    positioning,
    squeezeRisk,
    score,
    summary,
    errors: dealer.errors || [],
  };
}

function buildScenario({ bias, trend, momentum, volatility, dealer, reversal, levels, spot, atr, vwap: vwapValue }) {
  const above = levels.filter(level => level.side === 'above').sort((a, b) => a.price - b.price);
  const below = levels.filter(level => level.side === 'below').sort((a, b) => b.price - a.price);
  const target = bias === 'long' ? above[0] : below[0];
  const invalidation = bias === 'long'
    ? (below[0]?.price ?? spot - atr * 2)
    : (above[0]?.price ?? spot + atr * 2);

  if (dealer.positioning === 'long-crowded' && trend.direction !== 'bullish') {
    return {
      id: 'long-squeeze',
      label: 'Long squeeze',
      narrative: `Crowded longs sit on a ${dealer.fundingAnnualized != null ? `${dealer.fundingAnnualized.toFixed(1)}%` : 'positive'} annualised funding bill. ${target ? `Lose ${target.price.toFixed(4)} and deleveraging accelerates toward the next pool.` : 'A break of the nearest swing low starts the flush.'}`,
      invalidation: invalidation,
      targets: below.slice(0, 2).map(level => level.price),
    };
  }
  if (dealer.positioning === 'short-crowded' && trend.direction !== 'bearish') {
    return {
      id: 'short-squeeze',
      label: 'Short squeeze',
      narrative: `Crowded shorts are paying ${dealer.fundingAnnualized != null ? `${dealer.fundingAnnualized.toFixed(1)}%` : 'negative'} annualised. ${target ? `Reclaim ${target.price.toFixed(4)} and the move feeds on stop buying.` : 'A break of the nearest swing high starts the squeeze.'}`,
      invalidation: invalidation,
      targets: above.slice(0, 2).map(level => level.price),
    };
  }
  if (volatility.regime === 'compression') {
    return {
      id: 'expansion-breakout',
      label: 'Compression breakout',
      narrative: `Volatility is in the ${volatility.percentile.toFixed(0)}th percentile. The market is coiling around value; expansion is the next effect, not a slow drift.`,
      invalidation,
      targets: above.slice(0, 2).map(level => level.price),
    };
  }
  if (bias !== 'neutral' && reversal.probability < 58) {
    return {
      id: 'trend-continuation',
      label: `${bias === 'long' ? 'Bullish' : 'Bearish'} continuation`,
      narrative: `Trend, momentum and flow agree. ${target ? `The next reaction level is ${target.price.toFixed(4)}; the model stays with the trend until it fails.` : 'The model stays with the trend until structure fails.'}`,
      invalidation,
      targets: bias === 'long' ? above.slice(0, 2).map(level => level.price) : below.slice(0, 2).map(level => level.price),
    };
  }
  if (reversal.probability >= 58) {
    return {
      id: 'range-fade',
      label: 'Range fade',
      narrative: `The move is stretched against ${reversal.direction === 'down' ? 'upside' : 'downside'} liquidity. The higher-probability effect is a fade back toward value, not a fresh breakout.`,
      invalidation,
      targets: [vwapValue ?? spot],
    };
  }
  return {
    id: 'wait',
    label: 'No clean effect',
    narrative: 'Layers disagree. The model sees no high-conviction reaction level and prefers to wait for a sweep or a value-area break.',
    invalidation,
    targets: [],
  };
}

export function computeCryptoModel({ asset, ticker, candles, dealer = null, btc = null }) {
  const bars = (candles || []).filter(bar => bar && bar.c > 0);
  if (bars.length < 40) {
    return {
      ready: false,
      id: asset?.id,
      sym: asset?.sym || '—',
      name: asset?.name || '—',
      sector: asset?.sector || '',
      color: asset?.color || '#7c8ca6',
      price: ticker?.price ?? bars.at(-1)?.c ?? null,
      change24h: ticker?.change24h ?? null,
      score: 0,
      confidence: 0,
      grade: 'D',
      bias: 'neutral',
      verdict: 'WARMING UP',
      headline: 'Collecting candles',
      reason: `Need 40 hourly bars; have ${bars.length}.`,
      levels: [],
      effects: [],
      reversal: { probability: 0, direction: 'none', label: 'unknown', drivers: [] },
      scenario: { id: 'wait', label: 'Warming up', narrative: 'Not enough data yet.', invalidation: null, targets: [] },
      dealer: dealerModel({ dealer, rsiValue: 50, change24h: 0, bars }),
      dataQuality: { dealer: dealer?.available ? 'live' : 'proxy', bars: bars.length, sources: [] },
    };
  }

  const closes = bars.map(bar => bar.c);
  const spot = ticker?.price ?? closes.at(-1);
  const change24h = Number.isFinite(ticker?.change24h)
    ? ticker.change24h
    : (closes.length > 24 ? ((spot / closes.at(-25)) - 1) * 100 : 0);

  const atr = atrSeries(bars, 14);
  const atrPctSeries = atr.map((value, index) => (value && closes[index] ? (value / closes[index]) * 100 : null)).filter(Number.isFinite);
  const atrNow = atr.at(-1) || spot * 0.01;
  const atrPct = (atrNow / spot) * 100;
  const atrPercentile = percentileRank(atrPct, atrPctSeries);
  const realized = stdev(logReturns(closes.slice(-48))) * Math.sqrt(24 * 365) * 100;
  const volRegime = atrPercentile < 25 ? 'compression' : atrPercentile > 75 ? 'expansion' : 'normal';

  const ema9 = ema(closes, 9);
  const ema21 = ema(closes, 21);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const emaGap = (ema9.at(-1) - ema21.at(-1)) / Math.max(atrNow, 1e-9);
  const slopeBps = (linregSlope(ema21.slice(-24)) / spot) * 10000;
  const trendScore = clamp(50 * Math.tanh(emaGap * 1.2) + 50 * Math.tanh((slopeBps / Math.max(atrPct * 100, 1)) * 0.8), -100, 100);
  const trendDirection = trendScore > 10 ? 'bullish' : trendScore < -10 ? 'bearish' : 'neutral';

  const rsiValues = rsi(closes, 14);
  const rsiNow = rsiValues.at(-1) ?? 50;
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const macdLine = closes.map((_, index) => (ema12[index] ?? 0) - (ema26[index] ?? 0));
  const macdSignal = ema(macdLine, 9);
  const macdHist = (macdLine.at(-1) ?? 0) - (macdSignal.at(-1) ?? 0);
  const momentumScore = clamp(((rsiNow - 50) / 50) * 55 + Math.tanh((macdHist / Math.max(atrNow, 1e-9)) * 2) * 45, -100, 100);
  const divergence = detectDivergence(bars, rsiValues);

  const recent = bars.slice(-60);
  const rangeHigh = Math.max(...recent.map(bar => bar.h));
  const rangeLow = Math.min(...recent.map(bar => bar.l));
  const rangeSpan = rangeHigh - rangeLow || 1;
  const rangePos = clamp((spot - rangeLow) / rangeSpan, 0, 1);
  const pivotData = pivots(bars.slice(-120), 3);
  const lastHigh = pivotData.highs.at(-1)?.price ?? rangeHigh;
  const lastLow = pivotData.lows.at(-1)?.price ?? rangeLow;
  const bos = spot > lastHigh ? 'bullish' : spot < lastLow ? 'bearish' : 'none';
  const structureScore = clamp((rangePos - 0.5) * 80 + (bos === 'bullish' ? 20 : bos === 'bearish' ? -20 : 0), -100, 100);
  const structureLabel = rangePos > 0.8 ? 'premium' : rangePos < 0.2 ? 'discount' : 'equilibrium';

  const profile = volumeProfile(bars, 28);
  const dealerStats = dealerModel({ dealer, rsiValue: rsiNow, change24h, bars });

  const vwapValue = vwap(bars.slice(-48));
  const priceSd = stdev(closes.slice(-48));
  const zPrice = priceSd ? (spot - vwapValue) / priceSd : 0;
  const overextension = clamp(Math.abs(zPrice) / 2.5, 0, 1);
  const rsiExtreme = clamp((Math.abs(rsiNow - 50) - 15) / 25, 0, 1);
  const fundingExtreme = clamp((Math.abs(dealerStats.fundingZ) - 1.5) / 2.5, 0, 1);
  const oiDivergence = (
    (change24h > 0 && dealerStats.oiChangePct < -1)
    || (change24h < 0 && dealerStats.oiChangePct > 1)
  ) ? 1 : 0.25;
  const rejection = rejectionWick(bars.at(-1));
  const rejectionStrength = Math.abs(rejection);
  const compression = volRegime === 'compression' ? 1 : 0;
  const reversalProbability = clamp(
    logistic(-1.55 + 2.6 * overextension + 1.9 * rsiExtreme + 1.5 * fundingExtreme + 0.7 * oiDivergence + 0.8 * rejectionStrength + 0.35 * compression) * 100,
    0,
    100,
  );
  let reversalDirection = 'none';
  if (reversalProbability >= 50) {
    if (rsiNow > 65 || dealerStats.positioning === 'long-crowded' || rejection < 0) reversalDirection = 'down';
    else if (rsiNow < 35 || dealerStats.positioning === 'short-crowded' || rejection > 0) reversalDirection = 'up';
    else reversalDirection = dealerStats.score < 0 ? 'down' : 'up';
  }
  const drivers = [];
  if (overextension > 0.55) drivers.push(`Price is ${zPrice.toFixed(1)}σ from VWAP`);
  if (rsiExtreme > 0.5) drivers.push(`RSI ${rsiNow.toFixed(0)} is stretched`);
  if (fundingExtreme > 0.5) drivers.push(`Funding is ${dealerStats.fundingZ.toFixed(1)}σ from normal`);
  if (oiDivergence > 0.5) drivers.push(`Price and open interest diverge (${dealerStats.oiSignal})`);
  if (rejectionStrength > 0.5) drivers.push(rejection > 0 ? 'Lower wick shows demand' : 'Upper wick shows supply');
  if (compression) drivers.push('Volatility compression is coiling');

  const levels = buildLevels({
    bars,
    spot,
    atr: atrNow,
    ema21: ema21.at(-1),
    ema50: ema50.at(-1),
    ema200: ema200.at(-1),
    profile,
    pivotsData: pivotData,
    dealer: dealerStats,
  });

  const reversalContribution = reversalProbability >= 50
    ? (reversalDirection === 'down' ? -1 : 1) * reversalProbability * 0.8
    : 0;
  const score = clamp(
    trendScore * 0.28
    + momentumScore * 0.18
    + structureScore * 0.16
    + dealerStats.score * 0.3
    + reversalContribution * 0.08,
    -100,
    100,
  );
  const bias = score > 12 ? 'long' : score < -12 ? 'short' : 'neutral';
  const signAgreement = Math.abs(
    Math.sign(trendScore) + Math.sign(momentumScore) + Math.sign(structureScore) + Math.sign(dealerStats.score),
  ) / 4;
  const conviction = Math.abs(score) / 100;
  const quality = dealerStats.available ? 1 : 0.72;
  const confidence = Math.round(clamp((0.48 * conviction + 0.34 * signAgreement + 0.18 * quality) * 100, 0, 100));
  const grade = confidence >= 85 ? 'A+' : confidence >= 75 ? 'A' : confidence >= 65 ? 'B' : confidence >= 50 ? 'C' : 'D';

  const scenario = buildScenario({
    bias,
    trend: { direction: trendDirection, score: trendScore },
    momentum: { score: momentumScore },
    volatility: { regime: volRegime, percentile: atrPercentile },
    dealer: dealerStats,
    reversal: { probability: reversalProbability, direction: reversalDirection },
    levels,
    spot,
    atr: atrNow,
    vwap: vwapValue,
  });

  const effects = levels.slice(0, 5).map(level => {
    const isMagnet = level.kind === 'liquidation';
    const isValue = level.kind === 'vah' || level.kind === 'val' || level.kind === 'poc';
    return {
      price: level.price,
      side: level.side,
      kind: level.kind,
      strength: level.strength,
      distancePct: level.distancePct,
      title: isMagnet ? 'Liquidity magnet' : isValue ? 'Value reaction' : level.kind === 'pivot' ? 'Swing liquidity' : 'Reaction level',
      note: level.note,
    };
  });

  const btcChange = Number.isFinite(btc?.change24h) ? btc.change24h : null;
  const cross = {
    btcChange24h: btcChange,
    relativeStrength: btcChange == null ? null : change24h - btcChange,
    beta: null,
    breadth: btc?.breadth ?? null,
  };
  if (btc?.returns?.length && bars.length > 30) {
    const assetReturns = logReturns(closes.slice(-48));
    const length = Math.min(assetReturns.length, btc.returns.length);
    if (length > 10) {
      const a = assetReturns.slice(-length);
      const b = btc.returns.slice(-length);
      const variance = stdev(b) ** 2;
      if (variance > 0) {
        const avgA = mean(a);
        const avgB = mean(b);
        let covariance = 0;
        for (let i = 0; i < length; i += 1) covariance += (a[i] - avgA) * (b[i] - avgB);
        cross.beta = covariance / ((length - 1) * variance);
      }
    }
  }

  const verdict = bias === 'neutral'
    ? `WAIT · ${scenario.label}`
    : `${bias === 'long' ? 'LONG' : 'SHORT'} · ${scenario.label}`;

  return {
    ready: true,
    version: MODEL_VERSION,
    id: asset?.id,
    sym: asset?.sym,
    name: asset?.name,
    sector: asset?.sector,
    color: asset?.color,
    price: spot,
    change24h,
    volume24h: ticker?.volume24h ?? null,
    updatedAt: Date.now(),
    trend: {
      score: trendScore,
      direction: trendDirection,
      ema9: ema9.at(-1),
      ema21: ema21.at(-1),
      ema50: ema50.at(-1),
      ema200: ema200.at(-1),
      slopeBps,
      strength: Math.abs(trendScore),
      label: trendDirection === 'bullish' ? 'Uptrend' : trendDirection === 'bearish' ? 'Downtrend' : 'Flat',
    },
    momentum: {
      score: momentumScore,
      rsi: rsiNow,
      macdHist,
      divergence,
      label: rsiNow > 70 ? 'Overbought' : rsiNow < 30 ? 'Oversold' : 'Neutral',
    },
    volatility: {
      atrPct,
      realizedPct: realized,
      percentile: atrPercentile,
      regime: volRegime,
      label: volRegime === 'compression' ? 'Compression' : volRegime === 'expansion' ? 'Expansion' : 'Normal',
      compression: volRegime === 'compression',
      band: { low: spot * (1 - atrPct / 100), high: spot * (1 + atrPct / 100) },
    },
    structure: {
      score: structureScore,
      rangeHigh,
      rangeLow,
      rangePos,
      bos,
      label: structureLabel,
    },
    dealer: dealerStats,
    profile,
    levels,
    effects,
    reversal: {
      probability: reversalProbability,
      direction: reversalDirection,
      label: reversalProbability >= 65 ? 'High reversal risk' : reversalProbability >= 50 ? 'Reversal watch' : 'Trend intact',
      drivers,
      overextension,
      rsiExtreme,
      fundingExtreme,
      oiDivergence,
      rejection,
    },
    scenario,
    cross,
    score,
    confidence,
    grade,
    bias,
    verdict,
    headline: `${scenario.label} · ${confidence}% confidence`,
    dataQuality: {
      dealer: dealerStats.available ? 'live' : 'proxy',
      bars: bars.length,
      sources: [dealerStats.available ? 'OKX dealer feed' : 'price proxy', 'OKX/Coinbase candles'],
    },
  };
}

export function rankModels(models) {
  return [...(models || [])]
    .filter(model => model?.ready)
    .sort((a, b) => (b.confidence + Math.abs(b.score) * 0.35) - (a.confidence + Math.abs(a.score) * 0.35));
}

export function marketBreadth(models) {
  const ready = (models || []).filter(model => model?.ready);
  if (!ready.length) return null;
  const bullish = ready.filter(model => model.bias === 'long').length;
  const bearish = ready.filter(model => model.bias === 'short').length;
  const compression = ready.filter(model => model.volatility.regime === 'compression').length;
  const avgScore = mean(ready.map(model => model.score));
  return {
    total: ready.length,
    bullish,
    bearish,
    neutral: ready.length - bullish - bearish,
    compression,
    avgScore,
    riskOn: avgScore > 8 ? 'risk-on' : avgScore < -8 ? 'risk-off' : 'mixed',
  };
}
