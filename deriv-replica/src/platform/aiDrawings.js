// Algorithmic drawing assistants. These are deterministic pattern detectors,
// not a language model and not a forecast: pivots are confirmed, levels are
// clustered and every overlay is explainable from the candles on screen.
import { findSwings } from '../lib/priceAction.js';

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const COLORS = {
  trend: '#2563eb',
  channel: '#0d9488',
  level: '#d97706',
  fib: '#7c3aed',
  regression: '#0891b2',
  pattern: '#db2777',
  liquidity: '#64748b',
  demand: '#16a34a',
  supply: '#dc2626',
  fvg: '#7c3aed',
};

function point(candles, i, value) {
  const c = candles[Math.max(0, Math.min(candles.length - 1, i))];
  if (!c) return null;
  return { timestamp: c.timestamp, value: isNum(value) ? value : c.close };
}

function lineStyle(color, style = 'solid', size = 2) {
  return { line: { color, size, style } };
}

function chooseSwings(candles, look = 3, span = 160) {
  const { highs, lows } = findSwings(candles, look, span);
  return { highs, lows };
}

function regression(points) {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = i;
    const y = points[i];
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const denom = n * sxx - sx * sx;
  if (!denom) return null;
  const slope = (n * sxy - sx * sy) / denom;
  const intercept = (sy - slope * sx) / n;
  const fitted = points.map((_, i) => intercept + slope * i);
  const mean = sy / n;
  const variance = points.reduce((a, y, i) => a + (y - fitted[i]) ** 2, 0) / n;
  const sigma = Math.sqrt(variance);
  return { slope, intercept, fitted, sigma };
}

export function aiTrendline(candles, analysis) {
  if (!candles?.length) return [];
  const { highs, lows } = chooseSwings(candles);
  const bias = analysis?.confluence?.bias || analysis?.pa?.bias;
  const useLows = bias !== 'bearish';
  const list = useLows ? lows : highs;
  if (list.length < 2) return [];
  const b = list[list.length - 1];
  const a = list[list.length - 2];
  const p1 = point(candles, a.i, a.price);
  const p2 = point(candles, b.i, b.price);
  if (!p1 || !p2) return [];
  const color = useLows ? COLORS.trend : COLORS.channel;
  return [{
    name: 'rayLine',
    points: [p1, p2],
    styles: lineStyle(color, 'solid', 2),
    extendData: { ai: true, label: useLows ? 'AI demand trendline' : 'AI supply trendline' },
  }];
}

export function aiChannel(candles, analysis) {
  if (!candles?.length) return [];
  const { highs, lows } = chooseSwings(candles);
  const bias = analysis?.confluence?.bias || analysis?.pa?.bias;
  const useLows = bias !== 'bearish';
  const base = useLows ? lows : highs;
  const other = useLows ? highs : lows;
  if (base.length < 2) return [];
  const b = base[base.length - 1];
  const a = base[base.length - 2];
  const from = Math.min(a.i, b.i);
  const to = Math.max(a.i, b.i);
  const opposite = other.filter(s => s.i >= from && s.i <= to + 6);
  const edge = opposite.length
    ? (useLows ? opposite.reduce((m, s) => (s.price > m.price ? s : m), opposite[0]) : opposite.reduce((m, s) => (s.price < m.price ? s : m), opposite[0]))
    : null;
  const p1 = point(candles, a.i, a.price);
  const p2 = point(candles, b.i, b.price);
  const p3 = edge ? point(candles, edge.i, edge.price) : point(candles, candles.length - 1, candles[candles.length - 1].close);
  if (!p1 || !p2 || !p3) return [];
  return [{
    name: 'priceChannelLine',
    points: [p1, p2, p3],
    styles: lineStyle(COLORS.channel, 'solid', 2),
    extendData: { ai: true, label: 'AI volatility channel' },
  }];
}

export function aiSupportResistance(candles, analysis) {
  if (!candles?.length || !analysis?.levels) return [];
  const out = [];
  const levels = [
    ...analysis.levels.resistance.slice(0, 3).map((l, i) => ({ ...l, tag: `R${i + 1}`, color: '#dc2626' })),
    ...analysis.levels.support.slice(0, 3).map((l, i) => ({ ...l, tag: `S${i + 1}`, color: '#16a34a' })),
  ];
  for (const l of levels) {
    const idx = Number.isFinite(l.last) ? l.last : candles.length - 1;
    const at = candles[Math.max(0, Math.min(candles.length - 1, idx))]?.timestamp || candles[candles.length - 1].timestamp;
    out.push({
      name: 'simpleTag',
      points: [{ timestamp: at, value: l.price }],
      styles: { line: { color: l.color, size: 1, style: 'dashed' }, text: { color: l.color, size: 10 } },
      extendData: `${l.tag} ${l.price.toFixed(analysis?.snap?.price >= 100 ? 2 : 4)}`,
    });
  }
  return out;
}

export function aiFibonacci(candles, analysis) {
  if (!candles?.length) return [];
  const { highs, lows } = chooseSwings(candles);
  if (!highs.length || !lows.length) return [];
  const hi = highs[highs.length - 1];
  const lo = lows[lows.length - 1];
  if (!hi || !lo) return [];
  const bullish = hi.i > lo.i;
  const p1 = point(candles, bullish ? lo.i : hi.i, bullish ? lo.price : hi.price);
  const p2 = point(candles, bullish ? hi.i : lo.i, bullish ? hi.price : lo.price);
  if (!p1 || !p2) return [];
  return [{
    name: 'fibonacciLine',
    points: [p1, p2],
    styles: { line: { color: COLORS.fib, size: 1, style: 'solid' } },
    extendData: { ai: true, label: 'AI fibonacci retracement' },
  }];
}

export function aiRegression(candles) {
  if (!candles || candles.length < 24) return [];
  const window = candles.slice(-Math.min(140, candles.length));
  const closes = window.map(c => c.close);
  const reg = regression(closes);
  if (!reg) return [];
  const first = point(window, 0, reg.fitted[0]);
  const last = point(window, window.length - 1, reg.fitted[reg.fitted.length - 1]);
  if (!first || !last) return [];
  const upper = reg.fitted[reg.fitted.length - 1] + reg.sigma * 2;
  const lower = reg.fitted[reg.fitted.length - 1] - reg.sigma * 2;
  return [
    {
      name: 'priceChannelLine',
      points: [first, last, point(window, window.length - 1, upper)],
      styles: lineStyle(COLORS.regression, 'solid', 2),
      extendData: { ai: true, label: 'AI regression +2σ' },
    },
    {
      name: 'priceChannelLine',
      points: [first, last, point(window, window.length - 1, lower)],
      styles: lineStyle(COLORS.regression, 'dashed', 1),
      extendData: { ai: true, label: 'AI regression −2σ' },
    },
  ];
}

export function aiPatterns(candles, analysis) {
  if (!candles?.length || !analysis?.patterns?.length) return [];
  return analysis.patterns.slice(0, 4).map(p => ({
    name: 'simpleAnnotation',
    points: [{ timestamp: p.at, value: p.price }],
    styles: { line: { color: COLORS.pattern, size: 1, style: 'dashed' }, text: { color: COLORS.pattern, size: 10 } },
    extendData: `${p.name} · ${p.direction}`,
  }));
}

export function aiLiquidity(candles) {
  if (!candles || candles.length < 40) return [];
  const { highs, lows } = chooseSwings(candles);
  const out = [];
  const scan = (list, kind) => {
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1];
      const b = list[i];
      const tol = Math.abs(a.price) * 0.0006;
      if (Math.abs(a.price - b.price) <= tol) {
        const p1 = point(candles, a.i, a.price);
        const p2 = point(candles, b.i, b.price);
        if (!p1 || !p2) continue;
        out.push({
          name: 'horizontalSegment',
          points: [p1, p2],
          styles: lineStyle(COLORS.liquidity, 'dashed', 1),
          extendData: { ai: true, label: kind === 'high' ? 'Equal highs' : 'Equal lows' },
        });
        if (out.length >= 4) return;
      }
    }
  };
  scan(highs, 'high');
  scan(lows, 'low');
  return out;
}

export function aiSmartSMC(candles, analysis) {
  const smc = analysis?.smc;
  if (!smc?.ready || !candles?.length) return [];
  const n = candles.length - 1;
  const out = [];
  for (const block of (smc.orderBlocks || []).filter(b => b.state !== 'broken').slice(0, 2)) {
    const color = block.kind === 'demand' ? COLORS.demand : COLORS.supply;
    out.push({
      name: 'rect',
      points: [point(candles, block.origin, block.hi), point(candles, n, block.lo)],
      styles: lineStyle(color, block.state === 'fresh' ? 'solid' : 'dashed', 1),
      extendData: { ai: true, label: `${block.kind === 'demand' ? 'Demand' : 'Supply'} order block · ${block.state}` },
    });
  }
  for (const gap of (smc.fvgs || []).filter(g => g.state === 'open').slice(0, 2)) {
    out.push({
      name: 'rect',
      points: [point(candles, gap.at, gap.hi), point(candles, n, gap.lo)],
      styles: lineStyle(COLORS.fvg, 'dashed', 1),
      extendData: { ai: true, label: `${gap.dir === 'up' ? 'Bullish' : 'Bearish'} FVG` },
    });
  }
  for (const pool of [smc.liquidity?.nearestAbove, smc.liquidity?.nearestBelow].filter(Boolean)) {
    out.push({
      name: 'simpleTag',
      points: [{ timestamp: candles[n].timestamp, value: pool.price }],
      styles: { line: { color: COLORS.liquidity, size: 1, style: 'dashed' }, text: { color: COLORS.liquidity, size: 10 } },
      extendData: `${pool.kind === 'buy' ? 'Buy-side' : 'Sell-side'} liquidity${pool.swept ? ' (swept)' : ''}`,
    });
  }
  return out;
}

export const AI_TOOLS = Object.freeze([
  { id: 'trendline', label: 'AI trendline', hint: 'Confirmed swing pivots, extended as a ray.' },
  { id: 'channel', label: 'AI channel', hint: 'Pivot trendline plus the opposite swing.' },
  { id: 'sr', label: 'AI support / resistance', hint: 'Clustered pivot levels with price tags.' },
  { id: 'fib', label: 'AI fibonacci', hint: 'Last major swing high and low.' },
  { id: 'regression', label: 'AI regression', hint: 'Linear fit with ±2σ bands.' },
  { id: 'patterns', label: 'AI patterns', hint: 'Engulfing, stars, hammers and breakouts.' },
  { id: 'liquidity', label: 'AI liquidity', hint: 'Equal highs and lows.' },
  { id: 'smc', label: 'Smart SMC', hint: 'Order blocks, open FVGs and liquidity pools.' },
]);

export function buildAiOverlays(id, candles, analysis) {
  switch (id) {
    case 'trendline': return aiTrendline(candles, analysis);
    case 'channel': return aiChannel(candles, analysis);
    case 'sr': return aiSupportResistance(candles, analysis);
    case 'fib': return aiFibonacci(candles, analysis);
    case 'regression': return aiRegression(candles);
    case 'patterns': return aiPatterns(candles, analysis);
    case 'liquidity': return aiLiquidity(candles);
    case 'smc': return aiSmartSMC(candles, analysis);
    default: return [];
  }
}
