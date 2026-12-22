// PULSE — the desk's confluence engine.
//
// One score, built from the three things a 15-tick chart can actually measure:
// trend (EMA stack + slope), momentum (RSI + MACD histogram) and market
// structure (confirmed swings and the price-action state). Volatility decides
// whether the tape is expanding or compressing, which changes the Touch plan.
// The digit read is a separate, purely statistical frequency test.
//
// PULSE is a filter, not a forecast. It never promises a tick; it refuses to
// name a direction when the components disagree.
import { emaSeries, atrSeries, rsiSeries, macdSeries } from './indicators.js';
import { analyzePriceAction } from './priceAction.js';
import { digitSignal } from './digits.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function lastNum(arr) {
  if (!Array.isArray(arr)) return null;
  for (let i = arr.length - 1; i >= 0; i--) {
    if (Number.isFinite(arr[i])) return arr[i];
  }
  return null;
}

function median(arr) {
  const a = arr.filter(Number.isFinite).slice().sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export const PULSE_WEIGHTS = { trend: 0.45, momentum: 0.3, structure: 0.25 };

const EMPTY = {
  ok: false, score: 0, bias: 'neutral', confidence: 0, grade: '—',
  components: [], reason: 'Warming up — waiting for enough closed bars.',
  atr: null, atrPct: null, rsi: null, macdHist: null, ema9: null, ema21: null,
  regime: 'unknown', setup: null, digit: null, riseFall: null, touch: null,
};

export function computePulse({ candles, prices = [], pip = 2, digitWindow = 300 } = {}) {
  if (!Array.isArray(candles) || candles.length < 60) {
    return { ...EMPTY, reason: `Need 60 bars for PULSE (${candles?.length || 0} held).` };
  }
  const closed = candles.slice(0, -1);
  const closes = closed.map(c => c.close);
  const n = closes.length;
  const px = closes[n - 1];
  const e9S = emaSeries(closes, 9);
  const e21S = emaSeries(closes, 21);
  const e9 = lastNum(e9S);
  const e21 = lastNum(e21S);
  const atrS = atrSeries(closed, 14);
  const atr = lastNum(atrS) || px * 0.001;
  if (![px, e9, e21, atr].every(Number.isFinite) || atr <= 0) {
    return { ...EMPTY, reason: 'Price and volatility are not measurable yet.' };
  }

  const e21Prev = e21S[Math.max(0, n - 11)] ?? e21;
  const trendRaw = clamp(((e9 - e21) / atr) * 0.9 + ((e21 - e21Prev) / atr) * 0.9, -1, 1);

  const rsiVal = lastNum(rsiSeries(closes, 14)) ?? 50;
  const macd = macdSeries(closes);
  const hist = lastNum(macd.hist) ?? 0;
  const momentumRaw = clamp(((rsiVal - 50) / 22) * 0.65 + (hist / atr) * 1.4, -1, 1);

  const setup = analyzePriceAction(closed, { pip });
  const dir = setup.bias === 'up' || setup.bias === 'bullish' ? 1
    : setup.bias === 'down' || setup.bias === 'bearish' ? -1 : 0;
  const quality = clamp((setup.quality || 0) / 100, 0, 1);
  const stateWeight = setup.state === 'confirmed' ? 1 : setup.state === 'armed' ? 0.7 : 0.35;
  const structureRaw = dir * (0.45 + 0.55 * quality) * stateWeight;

  const atrHist = atrS.filter(Number.isFinite).slice(-120);
  const atrMed = median(atrHist);
  const ratio = atrMed ? atr / atrMed : 1;
  const regime = ratio > 1.3 ? 'expansion' : ratio < 0.78 ? 'compression' : 'normal';

  const raw = PULSE_WEIGHTS.trend * trendRaw
    + PULSE_WEIGHTS.momentum * momentumRaw
    + PULSE_WEIGHTS.structure * structureRaw;
  const score = Math.round(clamp(raw * 100, -100, 100));
  const components = [
    { key: 'trend', label: 'TREND', value: +trendRaw.toFixed(3), weight: PULSE_WEIGHTS.trend },
    { key: 'momentum', label: 'MOMENTUM', value: +momentumRaw.toFixed(3), weight: PULSE_WEIGHTS.momentum },
    { key: 'structure', label: 'STRUCTURE', value: +structureRaw.toFixed(3), weight: PULSE_WEIGHTS.structure },
  ];
  const sign = Math.sign(score);
  const active = components.filter(c => Math.abs(c.value) > 0.08);
  const agree = active.length ? active.filter(c => Math.sign(c.value) === sign).length / active.length : 0;
  const confidence = Math.round(clamp(Math.abs(score) * 0.72 + agree * 26 + (setup.state === 'confirmed' ? 4 : 0), 0, 97));
  const bias = score >= 12 ? 'bullish' : score <= -12 ? 'bearish' : 'neutral';
  const grade = bias === 'neutral' ? 'C'
    : Math.abs(score) >= 60 && confidence >= 72 ? 'A+'
      : Math.abs(score) >= 40 && confidence >= 58 ? 'A'
        : Math.abs(score) >= 22 ? 'B' : 'C';

  const atrPct = (atr / px) * 100;
  const digit = digitSignal(prices, pip, { window: digitWindow });
  const riseFall = riseFallPlan({ bias, score, confidence, setup });
  const touch = touchPlan({ bias, score, atrPct, regime, setup, px, e21 });

  return {
    ok: true,
    score,
    bias,
    confidence,
    grade,
    components,
    reason: bias === 'neutral'
      ? 'Components disagree — PULSE refuses a direction.'
      : `${bias === 'bullish' ? 'Buyers' : 'Sellers'} control ${Math.round(agree * 100)}% of the active components.`,
    atr,
    atrPct: +atrPct.toFixed(3),
    rsi: rsiVal == null ? null : +rsiVal.toFixed(1),
    macdHist: +hist.toFixed(5),
    ema9: e9,
    ema21: e21,
    regime,
    setup,
    digit,
    riseFall,
    touch,
  };
}

function riseFallPlan({ bias, score, confidence, setup }) {
  const side = bias === 'bullish' ? 'rise' : bias === 'bearish' ? 'fall' : null;
  const rf = Math.round(clamp(52 + Math.abs(score) * 0.46 + (setup?.state === 'confirmed' ? 4 : 0), 0, 95));
  const ok = !!side && confidence >= 55 && Math.abs(score) >= 12;
  return {
    ok,
    side,
    confidence: rf,
    reason: ok
      ? `${side === 'rise' ? 'CALL' : 'PUT'} aligns with PULSE at ${rf}% confluence.`
      : 'No directional confluence — stay out of Rise/Fall.',
  };
}

function touchPlan({ bias, score, atrPct, regime, setup, px, e21 }) {
  const direction = bias === 'bullish' ? 'below' : bias === 'bearish' ? 'above' : (px >= e21 ? 'below' : 'above');
  // Touch needs both a direction and a live structural trigger. Without one,
  // the safer contract is No Touch with the barrier against the bias.
  const structured = setup?.state === 'confirmed' || setup?.state === 'armed';
  let side = bias === 'neutral' || !structured ? 'no_touch' : 'touch';
  let factor = 0.85;
  if (regime === 'expansion') factor = 0.6;
  if (regime === 'compression') { side = 'no_touch'; factor = 1.25; }
  if (setup?.state === 'late') side = 'no_touch';
  // No Touch needs a barrier far enough that a normal 5m drift does not reach
  // it; the venue also quotes the side poorly below roughly 0.5%.
  if (side === 'no_touch') factor = Math.max(factor, 2.2);
  const rawPct = atrPct * factor;
  const pct = +clamp(
    side === 'no_touch' ? Math.max(rawPct, 0.5) : rawPct,
    side === 'no_touch' ? 0.5 : 0.1,
    side === 'no_touch' ? 2 : 1.5,
  ).toFixed(2);
  const expiry = regime === 'expansion'
    ? { duration: 2, unit: 'm' }
    : { duration: 5, unit: 'm' };
  const confidence = Math.round(clamp(42 + Math.abs(score) * 0.36 + (setup?.quality || 0) * 0.18, 0, 94));
  return {
    ok: confidence >= 55,
    side,
    direction,
    pct,
    expiry,
    confidence,
    reason: side === 'touch'
      ? `Touch ${direction} spot at ${pct}% (${regime} volatility, ${setup?.state || 'wait'}).`
      : `No Touch ${direction} spot at ${pct}% — volatility offers no clean directional entry.`,
  };
}
