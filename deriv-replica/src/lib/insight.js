// Live market read for the chart overlay.
//
// This is deliberately rule-based and transparent: every line the card shows is
// a measured value from the same indicator series the chart draws, and the score
// is a weighted vote across trend, momentum, location and impulse. No promise is
// made about the next tick — the output describes the sample in front of you.
import {
  emaSeries, rsiSeries, macdSeries, adxSeries, atrSeries, vwapSeries,
} from './indicators.js';

const isNum = v => v != null && Number.isFinite(v);
const last = series => {
  for (let i = series.length - 1; i >= 0; i--) if (isNum(series[i])) return series[i];
  return null;
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Swing highs above spot and swing lows below it, nearest first. A pivot is a
// bar whose high (or low) is not exceeded by `look` bars on either side.
export function swingLevels(candles, look = 3, span = 180, livePrice = null) {
  if (!Array.isArray(candles) || candles.length === 0) return { support: null, resistance: null };
  const n = candles.length;
  const from = Math.max(look, n - span);
  const highs = [];
  const lows = [];
  for (let i = from; i < n - look; i++) {
    const c = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - look; j <= i + look; j++) {
      if (j === i) continue;
      const o = candles[j];
      if (!o) continue;
      if (o.high >= c.high) isHigh = false;
      if (o.low <= c.low) isLow = false;
    }
    if (isHigh) highs.push(c.high);
    if (isLow) lows.push(c.low);
  }
  const price = isNum(livePrice) ? livePrice : candles[n - 1].close;
  const window = candles.slice(from);
  const above = highs.filter(v => v > price).sort((a, b) => a - b);
  const below = lows.filter(v => v < price).sort((a, b) => b - a);
  // A live tick can run past the last closed high. Never label a level that is
  // already behind spot as resistance (or ahead of it as support): with no
  // pivot on that side the honest answer is "no level overhead".
  const maxHigh = window.reduce((m, c) => Math.max(m, c.high), -Infinity);
  const minLow = window.reduce((m, c) => Math.min(m, c.low), Infinity);
  const resistance = above.length ? above[0] : maxHigh > price ? maxHigh : null;
  const support = below.length ? below[0] : minLow < price ? minLow : null;
  return {
    support: isNum(support) ? support : null,
    resistance: isNum(resistance) ? resistance : null,
  };
}

const roundTo = (v, pip) => {
  if (!isNum(v)) return v;
  const p = clamp(Number(pip) || 2, 0, 8);
  return +v.toFixed(p);
};

export function buildInsight(candles, price, opts = {}) {
  if (!Array.isArray(candles) || candles.length < 30) return null;
  const closes = candles.map(c => c.close);
  const px = isNum(price) ? price : closes[closes.length - 1];
  const e9 = last(emaSeries(closes, 9));
  const e21 = last(emaSeries(closes, 21));
  const e50 = last(emaSeries(closes, 50));
  const rsiS = rsiSeries(closes, 14);
  const rsi = last(rsiS);
  const rsiPrev = rsiS[rsiS.length - 4] ?? rsi;
  const adxS = adxSeries(candles, 14);
  const adx = last(adxS.adx);
  const pdi = last(adxS.pdi);
  const ndi = last(adxS.ndi);
  const hist = last(macdSeries(closes).hist);
  const atrS = atrSeries(candles, 14);
  const atr = last(atrS);
  const atrPrev = atrS[atrS.length - 21] ?? atr;
  const vwap = last(vwapSeries(candles, 50));

  if (!isNum(e21) || !isNum(e9)) return null;

  // Compare every distance in ATR units. Raw price differences would make the
  // read scale-dependent: a 0.4 move is noise on R_75 and a breakout on JD100.
  const atrUnit = isNum(atr) && atr > 0 ? atr : px * 0.001;
  const norm = v => clamp(v / atrUnit, -1, 1);

  const votes = [];
  const vote = (value, weight = 1) => {
    if (!isNum(value)) return;
    votes.push({ value: clamp(value, -1, 1), weight });
  };
  vote(norm(px - e21), 1.3);
  vote(norm(e9 - e21), 1.1);
  vote(isNum(e50) ? norm(px - e50) : 0, 0.8);
  vote(norm(hist ?? 0), 0.9);
  vote(isNum(rsi) ? (rsi - 50) / 25 : 0, 1.1);
  vote(isNum(vwap) ? norm(px - vwap) : 0, 0.8);
  vote(isNum(pdi) && isNum(ndi) ? clamp((pdi - ndi) / 30, -1, 1) : 0, 0.7);

  const total = votes.reduce((s, v) => s + v.weight, 0) || 1;
  const score = votes.reduce((s, v) => s + v.value * v.weight, 0) / total;
  const dir = Math.sign(score);
  const agreeing = votes.filter(v => dir !== 0 && Math.sign(v.value) === dir && v.value !== 0).reduce((s, v) => s + v.weight, 0);
  const agreement = Math.round((agreeing / total) * 100);
  const trendQuality = !isNum(adx) ? 0 : adx >= 25 ? 10 : adx <= 18 ? -8 : 0;
  // A range-bound tape can line the short-term factors up at a range edge; the
  // verdict is still a read about the sample, so it is not allowed to claim
  // trend-grade conviction while ADX says there is no trend.
  const cap = isNum(adx) && adx <= 18 ? 70 : 93;
  const confidence = Math.round(clamp(48 + Math.abs(score) * 30 + (agreement - 50) * 0.3 + trendQuality, 35, cap));

  const bias = score > 0.16 ? 'bullish' : score < -0.16 ? 'bearish' : 'neutral';
  const verdict = bias === 'bullish' ? 'BULLISH' : bias === 'bearish' ? 'BEARISH' : 'NEUTRAL';
  const strength = confidence >= 75 ? 'strong' : confidence >= 60 ? 'moderate' : 'fragile';

  const trendRegime = !isNum(adx) ? 'No trend read' : adx >= 25 ? 'Trending' : adx <= 18 ? 'Ranging' : 'Transition';
  const atrPct = isNum(atr) ? (atr / px) * 100 : null;
  const volState = !isNum(atr) || !isNum(atrPrev) ? 'Stable'
    : atr > atrPrev * 1.12 ? 'Expanding' : atr < atrPrev * 0.88 ? 'Compressing' : 'Stable';

  const levels = swingLevels(candles, 3, 180, px);
  const support = roundTo(levels.support, opts.pip);
  const resistance = roundTo(levels.resistance, opts.pip);

  const emaTone = e9 >= e21 ? 'up' : 'down';
  const macdTone = hist == null ? 'flat' : hist >= 0 ? 'up' : 'down';
  const rsiTone = rsi == null ? 'flat' : rsi >= 55 ? 'up' : rsi <= 45 ? 'down' : 'flat';
  const rsiMove = rsi != null && rsiPrev != null && rsi > rsiPrev + 0.5 ? 'rising' : rsi != null && rsiPrev != null && rsi < rsiPrev - 0.5 ? 'falling' : 'flat';
  const location = vwap == null ? null : px >= vwap ? 'Above VWAP' : 'Below VWAP';

  const bullets = [
    { key: 'Trend', value: e9 >= e21 ? 'EMA 9 above 21' : 'EMA 9 below 21', tone: emaTone },
    { key: 'Momentum', value: rsi == null ? '—' : `RSI ${rsi.toFixed(0)} · ${rsiMove}${macdTone === 'flat' ? '' : ` · hist ${macdTone}`}`, tone: rsiTone },
    { key: 'Volatility', value: atrPct == null ? '—' : `ATR ${atrPct < 0.01 ? '<0.01' : atrPct.toFixed(2)}% · ${volState.toLowerCase()}`, tone: volState === 'Expanding' ? 'hot' : 'flat' },
    { key: 'Location', value: location || trendRegime, tone: location ? (px >= vwap ? 'up' : 'down') : 'flat' },
  ];

  const noteBits = [];
  noteBits.push(bias === 'bullish' ? 'Buyers hold the higher ground' : bias === 'bearish' ? 'Sellers hold the lower ground' : 'No clean directional edge');
  if (isNum(adx)) noteBits.push(`ADX ${adx.toFixed(0)} ${trendRegime.toLowerCase()}`);
  if (rsi != null && rsi >= 70) noteBits.push('RSI stretched');
  if (rsi != null && rsi <= 30) noteBits.push('RSI washed out');
  if (volState !== 'Stable') noteBits.push(`vol ${volState.toLowerCase()}`);
  const dRes = resistance != null ? (resistance - px) / px : Infinity;
  const dSup = support != null ? (px - support) / px : Infinity;
  if (dRes < 0.002 && dRes <= dSup) noteBits.push('price at resistance');
  else if (dSup < 0.002) noteBits.push('price at support');
  const note = `${noteBits.join(' · ')}.`;

  const play = bias === 'bullish'
    ? { side: 'touch', text: 'Touch above · barrier over spot' }
    : bias === 'bearish'
      ? { side: 'touch', text: 'Touch below · barrier under spot' }
      : { side: 'no_touch', text: 'No-touch · barrier away from spot' };

  return {
    bias, verdict, confidence, agreement, strength, score: +score.toFixed(3),
    regime: trendRegime, volState, atrPct: atrPct == null ? null : +atrPct.toFixed(3),
    rsi: rsi == null ? null : +rsi.toFixed(1),
    adx: adx == null ? null : +adx.toFixed(1),
    levels: { support, resistance },
    bullets, note, play,
  };
}
