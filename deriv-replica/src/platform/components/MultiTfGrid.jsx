import React from 'react';
import Icon from './Icon.jsx';
import { emaSeries } from '../../lib/indicators.js';
import { fmtPrice, fmtPct, pctClass } from '../format.js';

const W = 320;
const H = 150;
const PAD = 10;

function MiniChart({ row, active, onSelect, decimals }) {
  const candles = (row.candles || []).slice(-52);
  if (candles.length < 2) {
    return (
      <button type="button" className="mini-chart mini-chart--empty" onClick={onSelect}>
        <span>{row.label}</span>
        <em>Loading…</em>
      </button>
    );
  }
  let hi = -Infinity;
  let lo = Infinity;
  for (const c of candles) { hi = Math.max(hi, c.high); lo = Math.min(lo, c.low); }
  const span = hi - lo || 1;
  const top = hi + span * 0.06;
  const bottom = lo - span * 0.06;
  const y = v => PAD + ((top - v) / (top - bottom)) * (H - PAD * 2);
  const step = (W - PAD * 2) / candles.length;
  const bw = Math.max(1.2, step * 0.58);
  const closes = candles.map(c => c.close);
  const e20 = emaSeries(closes, 20);
  const e50 = emaSeries(closes, 50);
  const path = series => series.map((v, i) => {
    if (v == null) return null;
    const x = PAD + i * step + step / 2;
    return `${x.toFixed(1)},${y(v).toFixed(1)}`;
  }).filter(Boolean).join(' ');
  const last = candles[candles.length - 1];
  const first = candles[0];
  const change = first.open > 0 ? ((last.close - first.open) / first.open) * 100 : null;
  const conf = row.analysis?.confluence;

  return (
    <button type="button" className={`mini-chart ${active ? 'is-active' : ''}`} onClick={onSelect} title={`Open ${row.label}`}>
      <div className="mini-chart__head">
        <span className="mini-chart__tf">{row.label}</span>
        <span className={`mini-chart__bias ${conf?.bias || 'neutral'}`}>{conf?.bias || '—'}</span>
        <span className="mini-chart__score">{conf?.score ?? '—'}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="mini-chart__svg">
        <line x1={PAD} y1={y(last.close)} x2={W - PAD} y2={y(last.close)} className="mini-chart__last" />
        {candles.map((c, i) => {
          const x = PAD + i * step + step / 2;
          const up = c.close >= c.open;
          const bodyTop = y(Math.max(c.open, c.close));
          const bodyBottom = y(Math.min(c.open, c.close));
          return (
            <g key={c.timestamp} className={up ? 'mini-up' : 'mini-down'}>
              <line x1={x} y1={y(c.high)} x2={x} y2={y(c.low)} />
              <rect x={x - bw / 2} y={bodyTop} width={bw} height={Math.max(1, bodyBottom - bodyTop)} />
            </g>
          );
        })}
        <polyline points={path(e20)} className="mini-chart__ema mini-chart__ema--fast" />
        <polyline points={path(e50)} className="mini-chart__ema mini-chart__ema--slow" />
      </svg>
      <div className="mini-chart__foot">
        <span>{fmtPrice(last.close, decimals)}</span>
        <span className={pctClass(change)}>{fmtPct(change)}</span>
        <span className="muted">{row.analysis?.patterns?.[0]?.name || ''}</span>
      </div>
    </button>
  );
}

export default function MultiTfGrid({ rows, activeTf, onSelect, decimals }) {
  const wanted = ['5m', '15m', '1h', '4h'];
  const byId = new Map((rows || []).map(r => [r.id, r]));
  const shown = wanted.map(id => byId.get(id)).filter(Boolean);
  return (
    <div className="grid-workspace">
      <div className="grid-workspace__head">
        <div>
          <h2>Multi-timeframe workspace</h2>
          <p>Four contexts, one symbol. Click a panel to open that timeframe on the main chart.</p>
        </div>
        <span className="pill pill--neutral"><Icon name="layers" size={13} /> 2 × 2</span>
      </div>
      <div className="grid-workspace__grid">
        {shown.map(row => (
          <MiniChart key={row.id} row={row} active={activeTf === row.id} onSelect={() => onSelect(row.id)} decimals={decimals} />
        ))}
        {!shown.length ? <div className="empty-line">Waiting for timeframe data…</div> : null}
      </div>
    </div>
  );
}
