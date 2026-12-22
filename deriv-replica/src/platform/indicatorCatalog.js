// Indicator catalogue and the custom indicators that KLineChart does not ship
// with. The built-ins cover the classics; these add the trend/volatility tools
// the analysis panel talks about so the chart and the panel agree.
import { registerIndicator } from 'klinecharts';
import {
  atrSeries, donchianSeries, keltnerSeries, superTrendSeries, stochRsiSeries, smaSeries,
  adxSeries, aroonSeries, cmfSeries, mfiSeries, ichimokuSeries, hmaSeries,
} from '../lib/indicators.js';

let installed = false;

const line = (key, title, color) => ({
  key,
  title,
  type: 'line',
  styles: () => ({ color, size: 1.4 }),
});

export function installIndicators() {
  if (installed) return;
  installed = true;

  registerIndicator({
    name: 'ATR',
    shortName: 'ATR',
    series: 'price',
    calcParams: [14],
    figures: [line('atr', 'ATR: ', '#d97706')],
    calc: (dataList, indicator) => {
      const p = Number(indicator.calcParams[0]) || 14;
      const series = atrSeries(dataList, p);
      return dataList.map((_, i) => ({ atr: series[i] }));
    },
  });

  registerIndicator({
    name: 'VWAP',
    shortName: 'VWAP',
    series: 'price',
    calcParams: [],
    figures: [line('vwap', 'VWAP: ', '#0891b2')],
    calc: dataList => {
      let pv = 0;
      let vol = 0;
      return dataList.map(k => {
        const v = Number(k.volume) || 1;
        const typical = (k.high + k.low + k.close) / 3;
        pv += typical * v;
        vol += v;
        return { vwap: vol ? pv / vol : null };
      });
    },
  });

  registerIndicator({
    name: 'SUPERTREND',
    shortName: 'ST',
    series: 'price',
    calcParams: [10, 3],
    figures: [
      { key: 'up', title: 'ST up: ', type: 'line', styles: () => ({ color: '#16a34a', size: 1.8 }) },
      { key: 'down', title: 'ST down: ', type: 'line', styles: () => ({ color: '#dc2626', size: 1.8 }) },
    ],
    calc: (dataList, indicator) => {
      const [p, mult] = indicator.calcParams.map(Number);
      const s = superTrendSeries(dataList, p || 10, mult || 3);
      return dataList.map((_, i) => ({
        up: s.dir[i] === 1 ? s.dn[i] : null,
        down: s.dir[i] === -1 ? s.up[i] : null,
      }));
    },
  });

  registerIndicator({
    name: 'DONCHIAN',
    shortName: 'DC',
    series: 'price',
    calcParams: [20],
    figures: [
      line('upper', 'Upper: ', '#64748b'),
      line('mid', 'Mid: ', '#94a3b8'),
      line('lower', 'Lower: ', '#64748b'),
    ],
    calc: (dataList, indicator) => {
      const p = Number(indicator.calcParams[0]) || 20;
      const s = donchianSeries(dataList, p);
      return dataList.map((_, i) => ({ upper: s.upper[i], mid: s.mid[i], lower: s.lower[i] }));
    },
  });

  registerIndicator({
    name: 'KELTNER',
    shortName: 'KC',
    series: 'price',
    calcParams: [20, 1.5],
    figures: [
      line('upper', 'Upper: ', '#0d9488'),
      line('mid', 'Mid: ', '#14b8a6'),
      line('lower', 'Lower: ', '#0d9488'),
    ],
    calc: (dataList, indicator) => {
      const [p, mult] = indicator.calcParams.map(Number);
      const s = keltnerSeries(dataList, p || 20, mult || 1.5);
      return dataList.map((_, i) => ({ upper: s.upper[i], mid: s.mid[i], lower: s.lower[i] }));
    },
  });

  registerIndicator({
    name: 'STOCHRSI',
    shortName: 'StochRSI',
    series: 'normal',
    precision: 2,
    calcParams: [14, 14, 3, 3],
    figures: [
      line('k', 'K: ', '#2563eb'),
      line('d', 'D: ', '#d97706'),
    ],
    calc: (dataList, indicator) => {
      const [rsiP, , kP, dP] = indicator.calcParams.map(Number);
      const k = stochRsiSeries(dataList.map(c => c.close), rsiP || 14, kP || 3);
      const d = smaSeries(k.map(v => v ?? 0), dP || 3);
      return dataList.map((_, i) => ({ k: k[i], d: d[i] }));
    },
  });

  registerIndicator({
    name: 'ADX',
    shortName: 'ADX',
    series: 'normal',
    precision: 2,
    calcParams: [14],
    figures: [
      line('adx', 'ADX: ', '#7c3aed'),
      line('pdi', '+DI: ', '#16a34a'),
      line('mdi', '−DI: ', '#dc2626'),
    ],
    calc: (dataList, indicator) => {
      const p = Number(indicator.calcParams[0]) || 14;
      const s = adxSeries(dataList, p);
      return dataList.map((_, i) => ({ adx: s.adx[i], pdi: s.pdi[i], mdi: s.mdi[i] }));
    },
  });

  registerIndicator({
    name: 'AROON',
    shortName: 'Aroon',
    series: 'normal',
    precision: 2,
    calcParams: [25],
    figures: [
      line('up', 'Up: ', '#16a34a'),
      line('down', 'Down: ', '#dc2626'),
    ],
    calc: (dataList, indicator) => {
      const p = Number(indicator.calcParams[0]) || 25;
      const s = aroonSeries(dataList, p);
      return dataList.map((_, i) => ({ up: s.up[i], down: s.down[i] }));
    },
  });

  registerIndicator({
    name: 'CMF',
    shortName: 'CMF',
    series: 'normal',
    precision: 4,
    calcParams: [20],
    figures: [line('cmf', 'CMF: ', '#0891b2')],
    calc: (dataList, indicator) => {
      const p = Number(indicator.calcParams[0]) || 20;
      const s = cmfSeries(dataList, p);
      return dataList.map((_, i) => ({ cmf: s[i] }));
    },
  });

  registerIndicator({
    name: 'MFI',
    shortName: 'MFI',
    series: 'normal',
    precision: 2,
    calcParams: [14],
    figures: [line('mfi', 'MFI: ', '#d97706')],
    calc: (dataList, indicator) => {
      const p = Number(indicator.calcParams[0]) || 14;
      const s = mfiSeries(dataList, p);
      return dataList.map((_, i) => ({ mfi: s[i] }));
    },
  });

  registerIndicator({
    name: 'ICHIMOKU',
    shortName: 'Ichimoku',
    series: 'price',
    calcParams: [9, 26, 52],
    figures: [
      line('tenkan', 'Tenkan: ', '#2563eb'),
      line('kijun', 'Kijun: ', '#dc2626'),
      line('senkouA', 'Span A: ', '#16a34a'),
      line('senkouB', 'Span B: ', '#d97706'),
    ],
    calc: (dataList, indicator) => {
      const [conv, base, spanB] = indicator.calcParams.map(Number);
      const s = ichimokuSeries(dataList, conv || 9, base || 26, spanB || 52);
      return dataList.map((_, i) => ({
        tenkan: s.tenkan[i], kijun: s.kijun[i], senkouA: s.senkouA[i], senkouB: s.senkouB[i],
      }));
    },
  });

  registerIndicator({
    name: 'HMA',
    shortName: 'HMA',
    series: 'price',
    calcParams: [20],
    figures: [line('hma', 'HMA: ', '#db2777')],
    calc: (dataList, indicator) => {
      const p = Number(indicator.calcParams[0]) || 20;
      const s = hmaSeries(dataList, p);
      return dataList.map((_, i) => ({ hma: s[i] }));
    },
  });
}

export const INDICATOR_CATEGORIES = Object.freeze([
  'Trend', 'Momentum', 'Volatility', 'Volume', 'Bill Williams', 'Ichimoku',
]);

export const INDICATOR_CATALOG = Object.freeze([
  { id: 'EMA', label: 'EMA', category: 'Trend', pane: 'candle', params: [20, 50, 200], hint: 'Exponential moving averages.' },
  { id: 'MA', label: 'MA', category: 'Trend', pane: 'candle', params: [5, 10, 30, 60], hint: 'Simple moving averages.' },
  { id: 'SMA', label: 'SMA', category: 'Trend', pane: 'candle', params: [12, 2], hint: 'Smoothed moving average.' },
  { id: 'BBI', label: 'BBI', category: 'Trend', pane: 'candle', params: [3, 6, 12, 24], hint: 'Bull and bear index.' },
  { id: 'SAR', label: 'Parabolic SAR', category: 'Trend', pane: 'candle', params: [2, 2, 20], hint: 'Stop and reverse dots.' },
  { id: 'HMA', label: 'HMA', category: 'Trend', pane: 'candle', params: [20], hint: 'Hull moving average.' },
  { id: 'SUPERTREND', label: 'Supertrend', category: 'Trend', pane: 'candle', params: [10, 3], hint: 'ATR trend stop.' },
  { id: 'DONCHIAN', label: 'Donchian channel', category: 'Volatility', pane: 'candle', params: [20], hint: 'N-bar high/low channel.' },
  { id: 'KELTNER', label: 'Keltner channel', category: 'Volatility', pane: 'candle', params: [20, 1.5], hint: 'EMA plus ATR bands.' },
  { id: 'BOLL', label: 'Bollinger bands', category: 'Volatility', pane: 'candle', params: [20, 2], hint: 'Standard deviation bands.' },
  { id: 'VWAP', label: 'VWAP', category: 'Volume', pane: 'candle', params: [], hint: 'Volume-weighted average price.' },
  { id: 'ICHIMOKU', label: 'Ichimoku cloud', category: 'Ichimoku', pane: 'candle', params: [9, 26, 52], hint: 'Tenkan, kijun and spans.' },
  { id: 'RSI', label: 'RSI', category: 'Momentum', pane: 'separate', params: [6, 12, 24], hint: 'Relative strength index.' },
  { id: 'MACD', label: 'MACD', category: 'Momentum', pane: 'separate', params: [12, 26, 9], hint: 'Moving average convergence/divergence.' },
  { id: 'KDJ', label: 'KDJ', category: 'Momentum', pane: 'separate', params: [9, 3, 3], hint: 'Stochastic oscillator with J line.' },
  { id: 'STOCHRSI', label: 'Stoch RSI', category: 'Momentum', pane: 'separate', params: [14, 14, 3, 3], hint: 'Stochastic RSI.' },
  { id: 'CCI', label: 'CCI', category: 'Momentum', pane: 'separate', params: [20], hint: 'Commodity channel index.' },
  { id: 'WR', label: 'Williams %R', category: 'Momentum', pane: 'separate', params: [6, 10, 14], hint: 'Williams percent range.' },
  { id: 'ROC', label: 'ROC', category: 'Momentum', pane: 'separate', params: [12, 6], hint: 'Rate of change.' },
  { id: 'MTM', label: 'Momentum', category: 'Momentum', pane: 'separate', params: [12, 6], hint: 'Price momentum.' },
  { id: 'PSY', label: 'PSY', category: 'Momentum', pane: 'separate', params: [12, 6], hint: 'Psychological line.' },
  { id: 'BIAS', label: 'BIAS', category: 'Momentum', pane: 'separate', params: [6, 12, 24], hint: 'Deviation from moving average.' },
  { id: 'TRIX', label: 'TRIX', category: 'Momentum', pane: 'separate', params: [12, 9], hint: 'Triple exponential average.' },
  { id: 'DMI', label: 'DMI', category: 'Trend', pane: 'separate', params: [14, 6], hint: 'Directional movement.' },
  { id: 'ADX', label: 'ADX', category: 'Trend', pane: 'separate', params: [14], hint: 'Trend strength with DI lines.' },
  { id: 'AROON', label: 'Aroon', category: 'Trend', pane: 'separate', params: [25], hint: 'Time since the last extreme.' },
  { id: 'ATR', label: 'ATR', category: 'Volatility', pane: 'separate', params: [14], hint: 'Average true range.' },
  { id: 'DMA', label: 'DMA', category: 'Trend', pane: 'separate', params: [10, 50, 10], hint: 'Different of moving averages.' },
  { id: 'EMV', label: 'EMV', category: 'Volatility', pane: 'separate', params: [14, 9], hint: 'Ease of movement.' },
  { id: 'VOL', label: 'Volume', category: 'Volume', pane: 'separate', params: [5, 10, 20], hint: 'Activity proxy moving averages.' },
  { id: 'OBV', label: 'OBV', category: 'Volume', pane: 'separate', params: [30], hint: 'On-balance activity.' },
  { id: 'PVT', label: 'PVT', category: 'Volume', pane: 'separate', params: [], hint: 'Price-volume trend.' },
  { id: 'CMF', label: 'CMF', category: 'Volume', pane: 'separate', params: [20], hint: 'Chaikin money flow.' },
  { id: 'MFI', label: 'MFI', category: 'Volume', pane: 'separate', params: [14], hint: 'Money flow index.' },
  { id: 'VR', label: 'VR', category: 'Volume', pane: 'separate', params: [26, 6], hint: 'Volume ratio.' },
  { id: 'BRAR', label: 'BRAR', category: 'Volume', pane: 'separate', params: [26], hint: 'Buy/sell pressure.' },
  { id: 'AO', label: 'Awesome oscillator', category: 'Bill Williams', pane: 'separate', params: [5, 34], hint: 'Five/fourteen bar momentum.' },
  { id: 'CR', label: 'CR', category: 'Momentum', pane: 'separate', params: [26, 10, 20, 40, 60], hint: 'Energy index.' },
  { id: 'AVP', label: 'AVP', category: 'Volume', pane: 'separate', params: [], hint: 'Average volume price.' },
]);

export const DEFAULT_INDICATORS = Object.freeze([
  { key: 'ema', id: 'EMA', pane: 'candle', params: [20, 50, 200], visible: true },
  { key: 'vol', id: 'VOL', pane: 'separate', params: [5, 10, 20], visible: true },
  { key: 'rsi', id: 'RSI', pane: 'separate', params: [14], visible: true },
]);

export function indicatorMeta(id) {
  return INDICATOR_CATALOG.find(i => i.id === id) || null;
}
