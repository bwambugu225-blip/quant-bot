import React from 'react';
import { indicatorSnapshot } from '../lib/indicators.js';
import { digitStats, marketReadout, marketStats } from '../lib/analytics.js';
import { decimalsFor } from '../lib/symbols.js';

// Pro analysis column: a blended signal readout, a grouped indicator matrix over
// the selected bars, the live digit distribution and tape statistics. Every
// number is derived from the imported tape; nothing here is a prediction.
const f = (v, d = 2) => {
  if (v == null || Number.isNaN(v)) return '—';
  const n = (+v).toFixed(d);
  return Number(n) === 0 ? (0).toFixed(d) : n;
};
const sign = v => (v == null ? '' : v > 0 ? 'is-up' : v < 0 ? 'is-down' : '');

const GROUPS = [
  { id: 'trend', label: 'Trend' },
  { id: 'momentum', label: 'Mom' },
  { id: 'volatility', label: 'Vol' },
  { id: 'volume', label: 'Volume' },
  { id: 'levels', label: 'Levels' },
  { id: 'quant', label: 'Quant' },
];

function cardsFor(group, s, price) {
  const above = v => (price != null && v != null ? (price >= v ? 'is-up' : 'is-down') : '');
  if (group === 'trend') {
    return [
      { name: 'EMA 9', value: f(s.emaFast, 4), cls: above(s.emaFast) },
      { name: 'EMA 21', value: f(s.emaSlow, 4), cls: above(s.emaSlow) },
      { name: 'SMA 20', value: f(s.sma, 4), cls: above(s.sma) },
      { name: 'Hull MA', value: f(s.hma, 4), cls: above(s.hma) },
      { name: 'DEMA', value: f(s.dema, 4), cls: above(s.dema) },
      { name: 'TEMA', value: f(s.tema, 4), cls: above(s.tema) },
      { name: 'SuperTrend', value: s.superTrend?.dir === 1 ? 'BULL' : 'BEAR', cls: s.superTrend?.dir === 1 ? 'is-up' : 'is-down' },
      { name: 'Parabolic SAR', value: f(s.psar, 4), cls: price != null && s.psar != null ? (price >= s.psar ? 'is-up' : 'is-down') : '' },
      { name: 'Vortex +', value: f(s.vortex?.plus, 3), cls: s.vortex?.plus > s.vortex?.minus ? 'is-up' : 'is-down' },
      { name: 'Aroon', value: f(s.aroon?.up, 0), cls: s.aroon?.up > s.aroon?.down ? 'is-up' : 'is-down' },
      { name: 'Ichimoku', value: f(s.ichimoku?.tenkan, 4), cls: above(s.ichimoku?.tenkan) },
      { name: 'Kalman', value: f(s.kalman, 4), cls: above(s.kalman) },
    ];
  }
  if (group === 'momentum') {
    return [
      { name: 'RSI 14', value: f(s.rsi, 1), cls: s.rsi > 70 ? 'is-down' : s.rsi < 30 ? 'is-up' : '' },
      { name: 'MACD', value: f(s.macd?.macd, 4), cls: sign(s.macd?.hist) },
      { name: 'Stoch %K', value: f(s.stoch?.k, 1), cls: s.stoch?.k > 80 ? 'is-down' : s.stoch?.k < 20 ? 'is-up' : '' },
      { name: 'Stoch RSI', value: f(s.stochRsi, 1) },
      { name: 'CCI 20', value: f(s.cci, 1), cls: s.cci > 100 ? 'is-down' : s.cci < -100 ? 'is-up' : '' },
      { name: 'Williams %R', value: f(s.williamsR, 1), cls: s.williamsRanges?.state === 'overbought' ? 'is-down' : s.williamsRanges?.state === 'oversold' ? 'is-up' : '' },
      { name: 'ROC 12', value: `${f(s.roc, 3)}%`, cls: sign(s.roc) },
      { name: 'Fisher', value: f(s.fisher, 3), cls: sign(s.fisher) },
      { name: 'Awesome', value: f(s.awesome, 4), cls: sign(s.awesome) },
      { name: 'Ultimate', value: f(s.ultimate, 1), cls: s.ultimate > 70 ? 'is-down' : s.ultimate < 30 ? 'is-up' : '' },
      { name: 'TRIX', value: f(s.trix, 4), cls: sign(s.trix) },
      { name: 'Momentum', value: f(s.momentum, 4), cls: sign(s.momentum) },
    ];
  }
  if (group === 'volatility') {
    return [
      { name: 'ATR 14', value: f(s.atr, 4) },
      { name: 'ATR %', value: price ? `${f((s.atr / price) * 100, 3)}%` : '—' },
      { name: 'ADX 14', value: f(s.adx?.adx, 1), cls: s.adx?.adx >= 25 ? 'is-up' : '' },
      { name: 'BB mid', value: f(s.bb?.mid, 4) },
      { name: 'Bandwidth', value: s.bb?.mid ? `${f(((s.bb.upper - s.bb.lower) / s.bb.mid) * 100, 3)}%` : '—' },
      { name: 'Keltner', value: f(s.keltner?.mid, 4) },
      { name: 'Donchian', value: f(s.donchian?.mid, 4) },
      { name: 'Choppiness', value: f(s.choppiness, 1), cls: s.choppiness > 61.8 ? 'is-down' : s.choppiness < 38.2 ? 'is-up' : '' },
    ];
  }
  if (group === 'volume') {
    return [
      { name: 'Calc vol', value: f(s.volumeProfile?.total ?? s.obv, 0) },
      { name: 'MFI 14', value: f(s.mfi, 1) },
      { name: 'OBV', value: f(s.obv, 0) },
      { name: 'Chaikin MF', value: f(s.cmf, 3), cls: sign(s.cmf) },
      { name: 'Klinger', value: f(s.klinger?.kvo, 0), cls: sign(s.klinger?.kvo) },
      { name: 'Force Index', value: f(s.forceIndex, 1), cls: sign(s.forceIndex) },
      { name: 'Ease of Move', value: f(s.eom, 3), cls: sign(s.eom) },
      { name: 'Volume POC', value: f(s.volumeProfile?.poc, 4) },
    ];
  }
  if (group === 'quant') {
    return [
      { name: 'Z-Score 20', value: f(s.zscore, 2), cls: s.zscore > 2 ? 'is-down' : s.zscore < -2 ? 'is-up' : '' },
      { name: 'Efficiency', value: f(s.efficiencyRatio, 3), cls: s.efficiencyRatio > 0.5 ? 'is-up' : '' },
      { name: 'Hurst', value: f(s.hurst, 3), cls: s.hurst > 0.55 ? 'is-up' : s.hurst < 0.45 ? 'is-down' : '' },
      { name: 'Fractal Dim', value: f(s.fractalDimension, 3) },
      { name: 'Entropy', value: f(s.entropy, 3) },
      { name: 'Skew', value: f(s.skew, 3), cls: sign(s.skew) },
      { name: 'Kurtosis', value: f(s.kurtosis, 3) },
      { name: 'CUSUM', value: f(s.cusum, 2), cls: sign(s.cusum) },
    ];
  }
  return [
    { name: 'VWAP', value: f(s.vwap, 4), cls: price != null && s.vwap != null ? (price >= s.vwap ? 'is-up' : 'is-down') : '' },
    { name: 'Pivot P', value: f(s.pivots?.p, 4) },
    { name: 'Resistance R1', value: f(s.pivots?.r1, 4), cls: 'is-down' },
    { name: 'Support S1', value: f(s.pivots?.s1, 4), cls: 'is-up' },
    { name: 'Ichimoku K', value: f(s.ichimoku?.kijun, 4) },
    { name: 'PSAR', value: f(s.psar, 4), cls: price != null && s.psar != null ? (price >= s.psar ? 'is-up' : 'is-down') : '' },
  ];
}

export default function AnalysisPanel({ candles, digits, sym, price }) {
  const [group, setGroup] = React.useState('trend');
  const dp = decimalsFor(sym);
  const snap = React.useMemo(() => (candles.length > 30 ? indicatorSnapshot(candles) : null), [candles]);
  const read = React.useMemo(() => (snap ? marketReadout(snap, price) : null), [snap, price]);
  const stats = React.useMemo(() => (candles.length > 5 ? marketStats(candles) : null), [candles]);
  const dd = React.useMemo(() => (digits && digits.length > 30 ? digitStats(digits) : null), [digits]);
  const cards = snap ? cardsFor(group, snap, price) : [];

  return (
    <div className="analysis">
      {read ? (
        <div className="signal">
          <div className="signal__top">
            <span className={`signal__bias ${read.bias === 'bullish' ? 'is-up' : read.bias === 'bearish' ? 'is-down' : ''}`}>{read.bias}</span>
            <span className="signal__meta">{read.strength}% agreement · {read.regime} · vol {read.vol}</span>
          </div>
          <div className="signal__bar"><div className={`signal__fill ${read.bias === 'bullish' ? 'is-up' : read.bias === 'bearish' ? 'is-down' : ''}`} style={{ width: `${Math.max(6, read.strength)}%` }} /></div>
          <div className="signal__grid">
            <div className="mini"><span className="mini__k">ADX</span><span className="mini__v">{f(snap.adx?.adx, 1)}</span></div>
            <div className="mini"><span className="mini__k">Momentum</span><span className="mini__v">{read.momentum}</span></div>
            <div className="mini"><span className="mini__k">RSI</span><span className="mini__v">{f(read.rsi, 1)}</span></div>
            <div className="mini"><span className="mini__k">BB position</span><span className="mini__v">{read.bbPos == null ? '—' : `${Math.round(read.bbPos * 100)}%`}</span></div>
          </div>
        </div>
      ) : <div className="notice">Warming up — need more bars for a full read.</div>}

      <div className="segbar">
        {GROUPS.map(g => (
          <button key={g.id} className={`tf${group === g.id ? ' is-active' : ''}`} onClick={() => setGroup(g.id)} type="button">{g.label}</button>
        ))}
      </div>
      <div className="ind-grid">
        {cards.map(c => (
          <div className="ind-card" key={c.name}>
            <div className="ind-card__name">{c.name}</div>
            <div className={`ind-card__val ${c.cls || ''}`}>{c.value}</div>
          </div>
        ))}
      </div>

      {dd && (
        <div className="analysis__block">
          <div className="analysis__title">Digit distribution <span>{dd.total} ticks · χ² {f(dd.chi2, 0)}</span></div>
          <div className="digits">
            {dd.dist.map((p, d) => {
              const max = Math.max(...dd.dist) || 1;
              return (
                <div className="digit" key={d} title={`${d}: ${f(p, 1)}%`}>
                  <div className={`digit__bar${d === dd.now ? ' is-now' : d === dd.hot ? ' is-hot' : d === dd.cold ? ' is-cold' : ''}`} style={{ height: `${Math.max(4, (p / max) * 100)}%` }} />
                  <span className="digit__lbl">{d}</span>
                </div>
              );
            })}
          </div>
          <div className="rows" style={{ marginTop: 8 }}>
            <div className="row"><span className="row__k">Even / Odd</span><span className="row__v">{f(dd.even, 1)}% / {f(dd.odd, 1)}%</span></div>
            <div className="row"><span className="row__k">Hot / Cold</span><span className="row__v">{dd.hot} / {dd.cold}</span></div>
            <div className="row"><span className="row__k">Streak</span><span className="row__v">{dd.streak} × {dd.streakDigit}</span></div>
          </div>
        </div>
      )}

      {stats && (
        <div className="analysis__block">
          <div className="analysis__title">Tape <span>{stats.bars} bars</span></div>
          <div className="rows">
            <div className="row"><span className="row__k">Range high</span><span className="row__v">{stats.rangeHigh.toFixed(dp)}</span></div>
            <div className="row"><span className="row__k">Range low</span><span className="row__v">{stats.rangeLow.toFixed(dp)}</span></div>
            <div className="row"><span className="row__k">Realised σ</span><span className="row__v">{f(stats.vol * 100, 4)}%</span></div>
            <div className="row"><span className="row__k">Up / Down bars</span><span className="row__v"><span className="is-up">{stats.upBars}</span> / <span className="is-down">{stats.downBars}</span></span></div>
            <div className="row"><span className="row__k">Longest run</span><span className="row__v">{stats.maxRunUp} up · {stats.maxRunDown} down</span></div>
            <div className="row"><span className="row__k">Slope</span><span className={`row__v ${sign(stats.slope)}`}>{f(stats.slope * 10000, 3)} bp/bar</span></div>
            <div className="row"><span className="row__k">Calculated volume</span><span className="row__v">{f(stats.volume, 0)}</span></div>
          </div>
        </div>
      )}
    </div>
  );
}
