// Indicator registry.
//
// Every indicator is declared once: a label, the parameters the UI renders, the
// named output series it produces, and a `series(candles, params)` factory that
// returns aligned arrays (null before warm-up). The chart's studies, the
// indicator picker and the analysis panel all resolve values through this same
// registry, so a line on the chart and a reading in the panel are the same
// number.
import * as TA from './indicators.js';

const num = (key, label, def, min = 1, max = 400) => ({ key, label, def, min, max, type: 'number' });

export const INDICATORS = {
  price: {
    label: 'Price', params: [], outputs: ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4'],
    series: c => ({
      open: c.map(x => x.open), high: c.map(x => x.high), low: c.map(x => x.low),
      close: TA.closes(c), hl2: TA.hl2(c), hlc3: TA.hlc3(c), ohlc4: TA.ohlc4(c),
    }),
  },
  sma: { label: 'SMA', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.smaSeries(TA.closes(c), p.period) }) },
  ema: { label: 'EMA', params: [num('period', 'Period', 21)], outputs: ['value'], series: (c, p) => ({ value: TA.emaSeries(TA.closes(c), p.period) }) },
  wma: { label: 'WMA', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.wmaSeries(TA.closes(c), p.period) }) },
  rsi: { label: 'RSI', params: [num('period', 'Period', 14)], outputs: ['value'], series: (c, p) => ({ value: TA.rsiSeries(TA.closes(c), p.period) }) },
  macd: {
    label: 'MACD', params: [num('fast', 'Fast', 12), num('slow', 'Slow', 26), num('signal', 'Signal', 9)],
    outputs: ['macd', 'signal', 'hist'],
    series: (c, p) => TA.macdSeries(TA.closes(c), p.fast, p.slow, p.signal),
  },
  bb: {
    label: 'Bollinger Bands', params: [num('period', 'Period', 20), num('mult', 'StdDev', 2, 0.1, 10)],
    outputs: ['upper', 'mid', 'lower'],
    series: (c, p) => TA.bollingerSeries(TA.closes(c), p.period, p.mult),
  },
  keltner: {
    label: 'Keltner Channel', params: [num('period', 'Period', 20), num('mult', 'Mult', 1.5, 0.1, 10)],
    outputs: ['upper', 'mid', 'lower'],
    series: (c, p) => TA.keltnerSeries(c, p.period, p.mult),
  },
  donchian: {
    label: 'Donchian Channel', params: [num('period', 'Period', 20)],
    outputs: ['upper', 'mid', 'lower'],
    series: (c, p) => TA.donchianSeries(c, p.period),
  },
  atr: { label: 'ATR', params: [num('period', 'Period', 14)], outputs: ['value'], series: (c, p) => ({ value: TA.atrSeries(c, p.period) }) },
  adx: { label: 'ADX', params: [num('period', 'Period', 14)], outputs: ['adx', 'pdi', 'ndi'], series: (c, p) => TA.adxSeries(c, p.period) },
  stoch: { label: 'Stochastic', params: [num('period', 'Period', 14), num('smooth', 'Smooth', 3)], outputs: ['k', 'd'], series: (c, p) => TA.stochSeries(c, p.period, p.smooth) },
  stochRsi: { label: 'Stoch RSI', params: [num('period', 'RSI', 14), num('smooth', 'Smooth', 3)], outputs: ['value'], series: (c, p) => ({ value: TA.stochRsiSeries(TA.closes(c), p.period, p.smooth) }) },
  williamsR: { label: 'Williams %R', params: [num('period', 'Period', 14)], outputs: ['value'], series: (c, p) => ({ value: TA.williamsRSeries(c, p.period) }) },
  cci: { label: 'CCI', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.cciSeries(c, p.period) }) },
  roc: { label: 'Rate of Change', params: [num('period', 'Period', 12)], outputs: ['value'], series: (c, p) => ({ value: TA.rocSeries(TA.closes(c), p.period) }) },
  momentum: { label: 'Momentum', params: [num('period', 'Period', 10)], outputs: ['value'], series: (c, p) => ({ value: TA.momentumSeries(TA.closes(c), p.period) }) },
  aroon: { label: 'Aroon', params: [num('period', 'Period', 25)], outputs: ['up', 'down'], series: (c, p) => TA.aroonSeries(c, p.period) },
  ichimoku: { label: 'Ichimoku', params: [num('conv', 'Conversion', 9), num('base', 'Base', 26), num('spanB', 'Span B', 52)], outputs: ['tenkan', 'kijun', 'senkouA', 'senkouB'], series: (c, p) => TA.ichimokuSeries(c, p.conv, p.base, p.spanB) },
  superTrend: { label: 'SuperTrend', params: [num('period', 'Period', 10), num('mult', 'Mult', 3, 0.1, 10)], outputs: ['up', 'dn', 'dir'], series: (c, p) => TA.superTrendSeries(c, p.period, p.mult) },
  vwap: { label: 'VWAP', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.vwapSeries(c, p.period) }) },
  obv: { label: 'OBV', params: [], outputs: ['value'], series: c => ({ value: TA.obvSeries(c) }) },
  mfi: { label: 'MFI', params: [num('period', 'Period', 14)], outputs: ['value'], series: (c, p) => ({ value: TA.mfiSeries(c, p.period) }) },
  volume: { label: 'Move volume', params: [], outputs: ['value'], series: c => ({ value: TA.volumes(c) }) },
  dema: { label: 'DEMA', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.demaSeries(TA.closes(c), p.period) }) },
  tema: { label: 'TEMA', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.temaSeries(TA.closes(c), p.period) }) },
  hma: { label: 'Hull MA', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.hmaSeries(TA.closes(c), p.period) }) },
  trix: { label: 'TRIX', params: [num('period', 'Period', 15)], outputs: ['value'], series: (c, p) => ({ value: TA.trixSeries(TA.closes(c), p.period) }) },
  alligator: {
    label: 'Alligator', params: [num('jaw', 'Jaw', 13), num('teeth', 'Teeth', 8), num('lips', 'Lips', 5)],
    outputs: ['jaw', 'teeth', 'lips'],
    series: (c, p) => TA.alligatorSeries(c, p.jaw, p.teeth, p.lips),
  },
  awesome: { label: 'Awesome Osc', params: [], outputs: ['value'], series: c => ({ value: TA.awesomeSeries(c) }) },
  cmf: { label: 'Chaikin MF', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.cmfSeries(c, p.period) }) },
  klinger: {
    label: 'Klinger Osc', params: [num('fast', 'Fast', 34), num('slow', 'Slow', 55), num('signal', 'Signal', 13)],
    outputs: ['kvo', 'signal'],
    series: (c, p) => TA.klingerSeries(c, p.fast, p.slow, p.signal),
  },
  fisher: { label: 'Fisher', params: [num('period', 'Period', 10)], outputs: ['value'], series: (c, p) => ({ value: TA.fisherSeries(c, p.period) }) },
  vortex: { label: 'Vortex', params: [num('period', 'Period', 14)], outputs: ['plus', 'minus'], series: (c, p) => TA.vortexSeries(c, p.period) },
  dpo: { label: 'DPO', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.dpoSeries(c, p.period) }) },
  eom: { label: 'Ease of Move', params: [num('period', 'Period', 14)], outputs: ['value'], series: (c, p) => ({ value: TA.eomSeries(c, p.period) }) },
  forceIndex: { label: 'Force Index', params: [num('period', 'Period', 13)], outputs: ['value'], series: (c, p) => ({ value: TA.forceIndexSeries(c, p.period) }) },
  ultimate: { label: 'Ultimate Osc', params: [], outputs: ['value'], series: c => ({ value: TA.ultimateSeries(c) }) },
  psar: { label: 'Parabolic SAR', params: [num('step', 'Step', 0.02, 0.001, 1), num('max', 'Max AF', 0.2, 0.01, 1)], outputs: ['value'], series: (c, p) => ({ value: TA.psarSeries(c, p.step, p.max) }) },
  zscore: { label: 'Z-Score', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.zscoreSeries(TA.closes(c), p.period) }) },
  efficiencyRatio: { label: 'Efficiency Ratio', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.efficiencyRatioSeries(c, p.period) }) },
  choppiness: { label: 'Choppiness Index', params: [num('period', 'Period', 14)], outputs: ['value'], series: (c, p) => ({ value: TA.choppinessSeries(c, p.period) }) },
  hurst: { label: 'Hurst Exponent', params: [num('period', 'Period', 64)], outputs: ['value'], series: (c, p) => ({ value: TA.hurstSeries(TA.closes(c), p.period) }) },
  fractalDimension: { label: 'Fractal Dimension', params: [num('period', 'Period', 32)], outputs: ['value'], series: (c, p) => ({ value: TA.fractalDimensionSeries(TA.closes(c), p.period) }) },
  entropy: { label: 'Entropy', params: [num('period', 'Period', 32), num('bins', 'Bins', 6, 2, 20)], outputs: ['value'], series: (c, p) => ({ value: TA.entropySeries(TA.closes(c), p.period, p.bins) }) },
  skew: { label: 'Skew', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.skewSeries(TA.closes(c), p.period) }) },
  kurtosis: { label: 'Kurtosis', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.kurtosisSeries(TA.closes(c), p.period) }) },
  cusum: { label: 'CUSUM', params: [num('period', 'Period', 20)], outputs: ['value'], series: (c, p) => ({ value: TA.cusumSeries(TA.closes(c), p.period) }) },
  kalman: { label: 'Kalman Filter', params: [num('process', 'Process', 0.01, 0.00001, 1), num('measure', 'Measure', 0.1, 0.00001, 1)], outputs: ['value'], series: (c, p) => ({ value: TA.kalmanSeries(TA.closes(c), p.process, p.measure) }) },
};

export function defaultParamsFor(name) {
  const ind = INDICATORS[name];
  const out = {};
  (ind?.params || []).forEach(p => { out[p.key] = p.def; });
  return out;
}

// Resolve an operand to a series aligned to the candle array. Only indicator
// operands are used by the chart, but price/const are kept so a caller can
// resolve any reference the same way.
export function operandSeries(candles, operand) {
  const n = candles.length;
  if (!operand) return new Array(n).fill(null);
  if (operand.kind === 'const') return new Array(n).fill(+operand.value || 0);
  if (operand.kind === 'price') {
    const field = operand.field || 'close';
    return candles.map(k => (field === 'hl2' ? (k.high + k.low) / 2
      : field === 'hlc3' ? (k.high + k.low + k.close) / 3
      : field === 'ohlc4' ? (k.open + k.high + k.low + k.close) / 4
      : k[field]));
  }
  const ind = INDICATORS[operand.name];
  if (!ind) return new Array(n).fill(null);
  const params = { ...defaultParamsFor(operand.name), ...(operand.params || {}) };
  const series = ind.series(candles, params);
  const key = operand.output || ind.outputs[0];
  let out = series[key] || new Array(n).fill(null);
  const offset = +operand.offset || 0;
  if (offset) out = out.map((_, i) => (i - offset >= 0 ? out[i - offset] : null));
  return out;
}
