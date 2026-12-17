import React from 'react';
import { emaSeries } from '../lib/indicators.js';
import { digitWins, OVER_DIGITS, UNDER_DIGITS } from '../lib/digits.js';

// The desk chart: 15-tick candles, a PULSE confluence card, the live digit rail
// and a draggable Touch barrier. Everything else is deliberately absent.
const PAD = { l: 12, r: 74, t: 30, b: 12 };
const MAX_BARS = 96;
const isNum = v => v != null && Number.isFinite(+v);
const fmtTime = epoch => new Date(epoch * 1000)
  .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

function useSize(ref) {
  const [size, setSize] = React.useState({ w: 900, h: 460 });
  React.useEffect(() => {
    if (!ref.current) return undefined;
    const el = ref.current;
    const measure = () => setSize({ w: el.clientWidth || 900, h: el.clientHeight || 460 });
    if (typeof ResizeObserver === 'undefined') {
      measure();
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function DigitRail({ digits = [], stats = null, rule = null, pip = 2 }) {
  const tape = digits.slice(-42);
  const counts = stats?.counts || Array(10).fill(0);
  const maxCount = Math.max(1, ...counts);
  const last = tape.length ? tape[tape.length - 1] : null;
  const lastWin = rule && last != null ? digitWins(rule.side, rule.digit, last) : null;
  return (
    <div className="digit-rail">
      <div className={`digit-rail__last${lastWin === true ? ' is-win' : lastWin === false ? ' is-loss' : ''}`}>
        <span className="digit-rail__label">LAST DIGIT</span>
        <strong>{last == null ? '–' : last}</strong>
        {rule && (
          <span className={`digit-rail__rule${rule.side === 'under' ? ' is-under' : ''}`}>
            {rule.side === 'over' ? 'OVER' : 'UNDER'} {rule.digit}
          </span>
        )}
        <span className="digit-rail__pip">.{String(pip)}</span>
      </div>
      <div className="digit-rail__tape" aria-label="Recent last digits">
        {tape.map((d, i) => {
          const win = rule ? digitWins(rule.side, rule.digit, d) : null;
          const tone = win === true ? 'is-win' : win === false ? 'is-loss' : d >= 5 ? 'is-hi' : 'is-lo';
          return <span key={i} className={`digit-chip ${tone}${i === tape.length - 1 ? ' is-last' : ''}`}>{d}</span>;
        })}
        {!tape.length && <span className="digit-rail__empty">waiting for ticks…</span>}
      </div>
      <div className="digit-hist" aria-label="Digit frequency">
        {counts.map((c, d) => {
          const over = OVER_DIGITS.includes(d);
          const under = UNDER_DIGITS.includes(d);
          return (
            <div key={d} className={`digit-hist__col${over ? ' is-over' : under ? ' is-under' : ''}`}>
              <i style={{ height: `${Math.max(3, (c / maxCount) * 100)}%` }} />
              <span>{d}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function Chart({
  candles = [], price = null, pip = 2, pulse = null, digits = [], stats = null,
  digitRule = null, barrier = null, onBarrierChange = null, tickSize = 15,
}) {
  const wrapRef = React.useRef(null);
  const { w, h } = useSize(wrapRef);
  const [dragging, setDragging] = React.useState(false);
  const dragRef = React.useRef(false);
  const geomRef = React.useRef(null);

  const visible = React.useMemo(() => candles.slice(-MAX_BARS), [candles]);
  const closedCount = Math.max(0, visible.length);

  const geom = React.useMemo(() => {
    if (visible.length < 2) return null;
    const plotW = Math.max(40, w - PAD.l - PAD.r);
    const plotH = Math.max(80, h - PAD.t - PAD.b);
    let lo = Infinity;
    let hi = -Infinity;
    for (const k of visible) { lo = Math.min(lo, k.low); hi = Math.max(hi, k.high); }
    const closes = candles.map(k => k.close);
    const e9 = emaSeries(closes, 9).slice(-visible.length);
    const e21 = emaSeries(closes, 21).slice(-visible.length);
    for (const v of [...e9, ...e21]) { if (isNum(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    const range0 = hi - lo || Math.max(1e-6, Math.abs(hi) * 0.0004);
    const marks = [];
    if (isNum(price)) marks.push(+price);
    if (isNum(barrier)) marks.push(+barrier);
    for (const m of marks) {
      if (m >= lo - range0 * 0.3 && m <= hi + range0 * 0.3) { lo = Math.min(lo, m); hi = Math.max(hi, m); }
    }
    const pad = (hi - lo) * 0.07 || 0.01;
    lo -= pad;
    hi += pad;
    const barW = plotW / visible.length;
    const x = i => PAD.l + (i + 0.5) * barW;
    const y = v => PAD.t + (1 - (v - lo) / ((hi - lo) || 1)) * plotH;
    const line = series => series.reduce((d, v, i) => (
      isNum(v) ? `${d}${d ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}` : d
    ), '');
    const bIn = isNum(barrier) && +barrier >= lo && +barrier <= hi;
    const levels = [0, 1, 2, 3].map(i => lo + ((hi - lo) * (i + 0.5)) / 4);
    return { plotW, plotH, lo, hi, barW, x, y, e9, e21, line, bIn, levels };
  }, [visible, candles, w, h, price, barrier]);

  geomRef.current = geom;
  const dragBarrier = e => {
    if (!dragRef.current || !onBarrierChange || !geomRef.current) return;
    const g = geomRef.current;
    const svg = e.currentTarget.ownerSVGElement;
    const box = svg.getBoundingClientRect();
    const y = e.clientY - box.top;
    const value = g.hi - ((y - PAD.t) / g.plotH) * (g.hi - g.lo);
    const clamped = Math.min(g.hi, Math.max(g.lo, value));
    onBarrierChange(+clamped.toFixed(pip));
  };
  const startDrag = e => {
    if (!onBarrierChange) return;
    dragRef.current = true;
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };
  const endDrag = e => {
    dragRef.current = false;
    setDragging(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const bias = pulse?.bias || 'neutral';
  const score = pulse?.score ?? 0;
  const lastBar = visible[visible.length - 1];
  const progress = lastBar ? Math.min(1, (lastBar.ticks || 0) / Math.max(1, tickSize)) : 0;

  return (
    <div className="chart">
      <div className="chart__plot" ref={wrapRef}>
      <div className="chart__hud">
        <div className={`pulse-card pulse-card--${bias}`}>
          <div className="pulse-card__top">
            <span className="pulse-card__name">PULSE</span>
            <span className="pulse-card__grade">{pulse?.grade || '–'}</span>
          </div>
          <div className="pulse-card__score">{score > 0 ? '+' : ''}{score}</div>
          <div className="pulse-card__meta">
            <span>{String(bias).toUpperCase()}</span>
            <span>{pulse?.confidence ?? 0}%</span>
            <span>{pulse?.regime || '—'}</span>
          </div>
          <div className="pulse-card__meter"><i style={{ left: `${(score + 100) / 2}%` }} /></div>
        </div>
        <div className="chart__bar-progress">
          <span>{tickSize}T BAR</span>
          <div className="chart__bar-progress-track"><i style={{ width: `${progress * 100}%` }} /></div>
          <span>{lastBar?.ticks ?? 0}/{tickSize}</span>
        </div>
      </div>

      <svg className="chart__svg" width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
        <defs>
          <filter id="pulse-glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <linearGradient id="chart-fade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(56,245,255,0.07)" />
            <stop offset="100%" stopColor="rgba(56,245,255,0)" />
          </linearGradient>
        </defs>

        {geom && geom.levels.map((v, i) => (
          <g key={i}>
            <line x1={PAD.l} x2={w - PAD.r} y1={geom.y(v)} y2={geom.y(v)} className="chart__grid" />
            <text x={w - PAD.r + 8} y={geom.y(v) + 3} className="chart__axis">{Number(v).toFixed(pip)}</text>
          </g>
        ))}

        {geom && (
          <>
            <path d={geom.line(geom.e21)} className="chart__ema chart__ema--slow" />
            <path d={geom.line(geom.e9)} className="chart__ema chart__ema--fast" filter="url(#pulse-glow)" />

            {visible.map((k, i) => {
              const up = k.close >= k.open;
              const x = geom.x(i);
              const bodyTop = geom.y(Math.max(k.open, k.close));
              const bodyH = Math.max(1.2, Math.abs(geom.y(k.open) - geom.y(k.close)));
              const bw = Math.max(2, Math.min(9, geom.barW * 0.62));
              return (
                <g key={k.epoch ?? i} className={up ? 'chart__candle is-up' : 'chart__candle is-down'}>
                  <line x1={x} x2={x} y1={geom.y(k.high)} y2={geom.y(k.low)} className="chart__wick" />
                  <rect
                    x={x - bw / 2} y={bodyTop} width={bw} height={bodyH} rx="0.8"
                    className={`chart__body${i === visible.length - 1 ? ' is-live' : ''}`}
                  />
                </g>
              );
            })}

            {isNum(price) && (
              <g className="chart__price">
                <line x1={PAD.l} x2={w - PAD.r} y1={geom.y(+price)} y2={geom.y(+price)} />
                <rect x={w - PAD.r + 2} y={geom.y(+price) - 9} width={PAD.r - 6} height={18} rx="4" />
                <text x={w - PAD.r + 8} y={geom.y(+price) + 4}>{Number(price).toFixed(pip)}</text>
              </g>
            )}

            {geom.bIn && (
              <g className={`chart__barrier${dragging ? ' is-dragging' : ''}`}>
                <line x1={PAD.l} x2={w - PAD.r} y1={geom.y(+barrier)} y2={geom.y(+barrier)} />
                <rect
                  x={w - PAD.r + 2} y={geom.y(+barrier) - 9} width={PAD.r - 6} height={18} rx="4"
                  className="chart__barrier-tag"
                />
                <text x={w - PAD.r + 8} y={geom.y(+barrier) + 4}>{Number(barrier).toFixed(pip)}</text>
                <rect
                  x={PAD.l} y={geom.y(+barrier) - 9} width={geom.plotW} height={18}
                  className="chart__barrier-hit"
                  onPointerDown={startDrag}
                  onPointerMove={dragBarrier}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
              </g>
            )}

            {isNum(barrier) && !geom.bIn && (
              <g className="chart__barrier-edge">
                <rect x={PAD.l} y={+barrier > geom.hi ? PAD.t + 2 : PAD.t + geom.plotH - 18} width={104} height={16} rx="4" />
                <text x={PAD.l + 8} y={+barrier > geom.hi ? PAD.t + 13 : PAD.t + geom.plotH - 7}>
                  {+barrier > geom.hi ? '▲' : '▼'} {Number(barrier).toFixed(pip)}
                </text>
              </g>
            )}

            {[0, Math.floor(visible.length / 2), visible.length - 1].map((i, idx) => (
              visible[i] && (
                <text key={idx} x={geom.x(i)} y={h - 2} className="chart__time" textAnchor={idx === 0 ? 'start' : idx === 2 ? 'end' : 'middle'}>
                  {fmtTime(visible[i].epoch)}
                </text>
              )
            ))}
          </>
        )}

        {!geom && (
          <text x="50%" y="50%" textAnchor="middle" className="chart__empty">SYNCING 15-TICK TAPE…</text>
        )}
      </svg>
      </div>

      <DigitRail digits={digits} stats={stats} rule={digitRule} pip={pip} />
      {closedCount > 0 && (
        <div className="chart__foot">
          <span>{closedCount} × 15t bars</span>
          <span>EMA 9 / 21</span>
          <span>{pulse?.setup?.state ? `structure: ${pulse.setup.state}` : 'structure: warming'}</span>
          <span className="chart__foot-glow">LIVE</span>
        </div>
      )}
    </div>
  );
}
