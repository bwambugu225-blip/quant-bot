// Smart Money Concepts read.
//
// This is a deterministic structure engine, not a forecast. It only uses
// confirmed swing pivots and closed candles: market structure (BOS / CHoCH),
// the last order block, unfilled fair-value gaps, equal-high/low liquidity and
// the premium/discount location inside the current dealing range.
import { atrSeries } from './indicators.js';
import { findSwings } from './priceAction.js';

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lastNum = arr => {
  for (let i = arr.length - 1; i >= 0; i--) if (isNum(arr[i])) return arr[i];
  return null;
};

function emptySMC(reason = 'Warming up — waiting for enough closed bars.') {
  return {
    ready: false,
    bias: 'neutral',
    score: 50,
    grade: 'D',
    structure: 'range',
    event: null,
    bos: null,
    choch: null,
    orderBlock: null,
    orderBlocks: [],
    fvgs: [],
    liquidity: { buySide: [], sellSide: [], nearestAbove: null, nearestBelow: null, sweep: null },
    range: null,
    location: null,
    plan: { side: 'wait', direction: null, reason, confidence: 0, entry: null, invalidation: null, target: null, rr: null },
    reasons: [reason],
    narrative: reason,
  };
}

function gradeFor(score) {
  if (score >= 82) return 'A+';
  if (score >= 72) return 'A';
  if (score >= 60) return 'B';
  return 'C';
}

function structureFromSwings(highs, lows) {
  const sh = highs.at(-1);
  const shPrev = highs.at(-2);
  const sl = lows.at(-1);
  const slPrev = lows.at(-2);
  if (!sh || !sl) return { trend: 'range', sh, shPrev, sl, slPrev };
  if (shPrev && slPrev && sh.price > shPrev.price && sl.price > slPrev.price) {
    return { trend: 'bullish', sh, shPrev, sl, slPrev };
  }
  if (shPrev && slPrev && sh.price < shPrev.price && sl.price < slPrev.price) {
    return { trend: 'bearish', sh, shPrev, sl, slPrev };
  }
  return { trend: 'range', sh, shPrev, sl, slPrev };
}

function orderBlocksFrom(candles, atr, n) {
  const out = [];
  const from = Math.max(5, n - 140);
  for (let i = n - 1; i >= from; i--) {
    const c = candles[i];
    const body = Math.abs(c.close - c.open);
    const range = c.high - c.low;
    const impulse = body >= atr * 1.05 || range >= atr * 1.45;
    if (!impulse) continue;

    const bull = c.close > c.open && c.close > candles[i - 1].high;
    const bear = c.close < c.open && c.close < candles[i - 1].low;
    if (!bull && !bear) continue;

    let j = i - 1;
    while (j >= i - 3 && !(bull ? candles[j].close < candles[j].open : candles[j].close > candles[j].open)) j--;
    if (j < 0) continue;

    const origin = candles[j];
    const after = candles.slice(i + 1);
    const lo = Math.min(origin.low, origin.open, origin.close);
    const hi = Math.max(origin.high, origin.open, origin.close);
    const touched = after.some(k => k.low <= hi && k.high >= lo);
    const broken = bull ? after.some(k => k.close < lo) : after.some(k => k.close > hi);
    const state = broken ? 'broken' : touched ? 'tested' : 'fresh';
    const strength = Math.round(clamp(45 + (body / atr) * 22 + (state === 'fresh' ? 15 : state === 'tested' ? 4 : -20), 0, 98));

    out.push({
      kind: bull ? 'demand' : 'supply',
      dir: bull ? 'up' : 'down',
      lo: +lo.toFixed(8),
      hi: +hi.toFixed(8),
      mid: +((lo + hi) / 2).toFixed(8),
      at: i,
      origin: j,
      state,
      strength,
    });
    if (out.length >= 6) break;
  }
  return out;
}

function fvgsFrom(candles, n) {
  const out = [];
  const from = Math.max(2, n - 110);
  for (let i = n - 1; i >= from; i--) {
    const a = candles[i - 2];
    const c = candles[i];
    const up = c.low > a.high;
    const down = c.high < a.low;
    if (!up && !down) continue;
    const lo = up ? a.high : c.high;
    const hi = up ? c.low : a.low;
    const after = candles.slice(i + 1);
    const filled = after.some(k => k.low <= lo && k.high >= hi);
    const broken = up ? after.some(k => k.close < lo) : after.some(k => k.close > hi);
    out.push({
      dir: up ? 'up' : 'down',
      kind: up ? 'demand' : 'supply',
      lo: +lo.toFixed(8),
      hi: +hi.toFixed(8),
      mid: +((lo + hi) / 2).toFixed(8),
      at: i,
      state: broken ? 'broken' : filled ? 'filled' : 'open',
    });
    if (out.length >= 4) break;
  }
  return out;
}

function liquidityFrom(candles, swings, atr, price, n) {
  const tolerance = Math.max(atr * 0.14, price * 0.0005);
  const cluster = (list, kind) => {
    const out = [];
    for (const pivot of list) {
      const found = out.find(p => Math.abs(p.price - pivot.price) <= tolerance);
      if (found) {
        found.price = (found.price * found.touches + pivot.price) / (found.touches + 1);
        found.touches += 1;
        found.last = Math.max(found.last, pivot.i);
      } else {
        out.push({ price: pivot.price, touches: 1, last: pivot.i, kind });
      }
    }
    return out.map(pool => {
      const later = candles.slice(pool.last + 1);
      const swept = kind === 'buy'
        ? later.some(k => k.high > pool.price && k.close < pool.price)
        : later.some(k => k.low < pool.price && k.close > pool.price);
      return { ...pool, price: +pool.price.toFixed(8), swept };
    }).filter(pool => pool.touches >= 2);
  };

  const buySide = cluster(swings.highs, 'buy').filter(p => p.price >= price).sort((a, b) => a.price - b.price);
  const sellSide = cluster(swings.lows, 'sell').filter(p => p.price <= price).sort((a, b) => b.price - a.price);
  const c = candles[n - 1];
  const above = buySide[0];
  const below = sellSide[0];
  const bullSweep = below && c.low < below.price && c.close > below.price;
  const bearSweep = above && c.high > above.price && c.close < above.price;
  return {
    buySide,
    sellSide,
    nearestAbove: above || null,
    nearestBelow: below || null,
    sweep: bullSweep ? { dir: 'up', price: below.price, kind: 'sell-side' } : bearSweep ? { dir: 'down', price: above.price, kind: 'buy-side' } : null,
  };
}

function locationFrom(price, rangeHigh, rangeLow) {
  if (!(rangeHigh > rangeLow) || !(price > 0)) return null;
  const width = rangeHigh - rangeLow;
  const position = clamp((price - rangeLow) / width, 0, 1);
  const equilibrium = rangeLow + width * 0.5;
  const zone = position >= 0.62 ? 'premium' : position <= 0.38 ? 'discount' : 'equilibrium';
  const bullOte = { lo: rangeLow + width * 0.21, hi: rangeLow + width * 0.38 };
  const bearOte = { lo: rangeLow + width * 0.62, hi: rangeLow + width * 0.79 };
  return {
    position: +position.toFixed(3),
    zone,
    equilibrium: +equilibrium.toFixed(8),
    ote: { lo: +bullOte.lo.toFixed(8), hi: +bullOte.hi.toFixed(8) },
    bearOte: { lo: +bearOte.lo.toFixed(8), hi: +bearOte.hi.toFixed(8) },
    rangeHigh: +rangeHigh.toFixed(8),
    rangeLow: +rangeLow.toFixed(8),
  };
}

export function analyzeSmartSMC(candles, { pip = 2, pa = null } = {}) {
  if (!Array.isArray(candles) || candles.length < 45) return emptySMC();
  const n = candles.length;
  const price = candles[n - 1].close;
  const atr = lastNum(atrSeries(candles, 14));
  if (!(price > 0) || !(atr > 0)) return emptySMC('ATR is still warming up.');

  const swings = findSwings(candles, 3, 180);
  const { trend, sh, sl, shPrev, slPrev } = structureFromSwings(swings.highs, swings.lows);
  const bosUp = sh && price > sh.price;
  const bosDown = sl && price < sl.price;
  let event = null;
  if (bosUp) event = { type: trend === 'bearish' ? 'choch' : 'bos', dir: 'up', level: +sh.price.toFixed(8), at: n - 1 };
  else if (bosDown) event = { type: trend === 'bullish' ? 'choch' : 'bos', dir: 'down', level: +sl.price.toFixed(8), at: n - 1 };
  const bos = event?.type === 'bos' ? event : null;
  const choch = event?.type === 'choch' ? event : null;
  const structure = event?.dir === 'up' ? 'bullish' : event?.dir === 'down' ? 'bearish' : trend;

  const orderBlocks = orderBlocksFrom(candles, atr, n);
  const fvgs = fvgsFrom(candles, n);
  const liquidity = liquidityFrom(candles, swings, atr, price, n);

  const recentHigh = Math.max(...candles.slice(-50).map(c => c.high));
  const recentLow = Math.min(...candles.slice(-50).map(c => c.low));
  const rangeHigh = Math.max(sh?.price ?? recentHigh, recentHigh);
  const rangeLow = Math.min(sl?.price ?? recentLow, recentLow);
  const location = locationFrom(price, rangeHigh, rangeLow);

  const activeBlocks = orderBlocks.filter(b => b.state !== 'broken');
  const alignedBlocks = activeBlocks.filter(b => (structure === 'bullish' ? b.dir === 'up' : structure === 'bearish' ? b.dir === 'down' : false));
  const orderBlock = alignedBlocks[0] || activeBlocks[0] || orderBlocks[0] || null;
  const alignedFvgs = fvgs.filter(g => g.state !== 'broken' && (structure === 'bullish' ? g.dir === 'up' : structure === 'bearish' ? g.dir === 'down' : false));
  const fvg = alignedFvgs[0] || fvgs.find(g => g.state === 'open') || null;

  let score = 50;
  if (structure === 'bullish') score += 10;
  if (structure === 'bearish') score -= 10;
  if (bos) score += bos.dir === 'up' ? 10 : -10;
  if (choch) score += choch.dir === 'up' ? 12 : -12;
  if (orderBlock && orderBlock.state !== 'broken') score += orderBlock.dir === 'up' ? 9 : -9;
  if (orderBlock?.state === 'fresh') score += orderBlock.dir === 'up' ? 5 : -5;
  if (fvg?.state === 'open') score += fvg.dir === 'up' ? 7 : -7;
  if (liquidity.sweep?.dir === 'up') score += 9;
  if (liquidity.sweep?.dir === 'down') score -= 9;
  if (location?.zone === 'discount' && structure === 'bullish') score += 8;
  if (location?.zone === 'premium' && structure === 'bearish') score += 8;
  if (location?.zone === 'premium' && structure === 'bullish') score -= 6;
  if (location?.zone === 'discount' && structure === 'bearish') score -= 6;
  if (pa?.state === 'late') score -= 8;
  if (pa?.state === 'confirmed') score += 4;
  score = Math.round(clamp(score, 0, 99));

  const bias = score >= 58 && structure !== 'bearish' ? 'bullish'
    : score <= 42 && structure !== 'bullish' ? 'bearish'
      : structure === 'bullish' && score > 52 ? 'bullish'
        : structure === 'bearish' && score < 48 ? 'bearish'
          : 'neutral';

  const plan = { side: 'wait', direction: null, reason: 'No clean SMC location yet.', confidence: 0, entry: null, invalidation: null, target: null, rr: null };
  const poi = bias === 'bullish' ? activeBlocks.find(b => b.dir === 'up') || fvg : bias === 'bearish' ? activeBlocks.find(b => b.dir === 'down') || fvg : null;
  const target = bias === 'bullish' ? liquidity.nearestAbove : bias === 'bearish' ? liquidity.nearestBelow : null;
  const invalidation = poi
    ? (bias === 'bullish' ? poi.lo : poi.hi)
    : (bias === 'bullish' ? sl?.price ?? null : sh?.price ?? null);
  const locationOk = !location || (bias === 'bullish' ? location.zone !== 'premium' : location.zone !== 'discount');
  if (bias !== 'neutral' && score >= 58 && locationOk) {
    const entry = poi?.mid ?? price;
    const risk = Math.abs(entry - invalidation);
    const reward = target ? Math.abs(target.price - entry) : 0;
    const rr = risk > 0 && reward > 0 ? +(reward / risk).toFixed(2) : null;
    plan.side = 'touch';
    plan.direction = bias === 'bullish' ? 'above' : 'below';
    plan.confidence = Math.round(clamp(score + (location?.zone === (bias === 'bullish' ? 'discount' : 'premium') ? 5 : 0), 0, 99));
    plan.entry = +entry.toFixed(8);
    plan.invalidation = isNum(invalidation) ? +invalidation.toFixed(8) : null;
    plan.target = target?.price ?? null;
    plan.rr = rr;
    plan.reason = `${bias === 'bullish' ? 'Bullish' : 'Bearish'} ${choch ? 'CHoCH' : bos ? 'BOS' : 'structure'} · ${poi ? `${poi.kind} ${poi.state === 'fresh' ? 'order block' : 'POI'}` : 'structure'} · ${location?.zone || 'range'} location${rr != null ? ` · ${rr}R to liquidity` : ''}.`;
  } else if (location?.zone === 'premium' || location?.zone === 'discount') {
    plan.reason = `${location.zone === 'premium' ? 'Premium' : 'Discount'} location without a confirmed structure break — wait for a POI test.`;
  }

  const reasons = [];
  if (choch) reasons.push(`CHoCH ${choch.dir} at ${choch.level.toFixed(pip)}.`);
  else if (bos) reasons.push(`BOS ${bos.dir} at ${bos.level.toFixed(pip)}.`);
  else reasons.push(`Structure is ${structure}; no confirmed break yet.`);
  if (orderBlock) reasons.push(`${orderBlock.kind === 'demand' ? 'Demand' : 'Supply'} order block ${orderBlock.state} at ${orderBlock.lo.toFixed(pip)}–${orderBlock.hi.toFixed(pip)}.`);
  if (fvg) reasons.push(`${fvg.dir === 'up' ? 'Bullish' : 'Bearish'} FVG ${fvg.state} at ${fvg.lo.toFixed(pip)}–${fvg.hi.toFixed(pip)}.`);
  if (liquidity.sweep) reasons.push(`${liquidity.sweep.kind} liquidity swept at ${liquidity.sweep.price.toFixed(pip)}.`);
  if (location) reasons.push(`${location.zone} at ${(location.position * 100).toFixed(0)}% of the dealing range.`);

  return {
    ready: true,
    bias,
    score,
    grade: gradeFor(score),
    structure,
    event,
    bos,
    choch,
    orderBlock,
    orderBlocks,
    fvgs,
    liquidity,
    range: { high: +rangeHigh.toFixed(8), low: +rangeLow.toFixed(8), equilibrium: location?.equilibrium ?? null },
    location,
    plan,
    reasons,
    narrative: plan.reason,
  };
}
