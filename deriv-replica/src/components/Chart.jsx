import React from 'react';
import {
  emaSeries, smaSeries, bollingerSeries, superTrendSeries, vwapSeries, psarSeries, heikenAshi,
} from '../lib/indicators.js';
import { DEFAULT_BARS, clamp, visibleWindow, zoomWindow, panWindow } from '../lib/chartView.js';
import { operandSeries, INDICATORS } from '../lib/indicatorRegistry.js';
import { STUDY_COLORS } from '../lib/studies.js';
import { decimalsFor, barrierDecimals } from '../lib/symbols.js';

// A dependency-free SVG chart: candles, Heikin Ashi, line or area, with optional
// EMA/SMA/Bollinger/SuperTrend/VWAP/PSAR overlays, a volume histogram, any number
// of indicator studies, drawing tools and a live trade-barrier marker.
//
// A "study" is an indicator added to the chart. Price-scale studies overlay the
// candles; the rest get their own pane below. Study values resolve through the
// same registry as the indicator picker, so a line and a reading never disagree.
//
// The view is a horizontal window over the candle buffer: drag to pan, scroll or
// pinch to zoom. While the window sits at the live edge it follows new candles;
// once panned back it holds its place until the user returns.
const OVERLAY_COLORS = { ema9: '#4c86e0', ema21: '#c8a250', sma50: '#8b7fd4', bb: '#3d4756', st: '#2bb673', vwap: '#d99a3a', psar: '#e0524f' };
export const OVERLAY_DEFS = [
  { key: 'ema9', label: 'EMA 9', color: OVERLAY_COLORS.ema9 },
  { key: 'ema21', label: 'EMA 21', color: OVERLAY_COLORS.ema21 },
  { key: 'sma50', label: 'SMA 50', color: OVERLAY_COLORS.sma50 },
  { key: 'bb', label: 'BB 20/2', color: OVERLAY_COLORS.bb },
  { key: 'st', label: 'SuperTrend', color: OVERLAY_COLORS.st },
  { key: 'vwap', label: 'VWAP', color: OVERLAY_COLORS.vwap },
  { key: 'psar', label: 'PSAR', color: OVERLAY_COLORS.psar },
];

// Oscillator studies whose range is fixed, so their pane does not jump as the
// window moves. Everything else auto-scales to the visible series.
const FIXED_RANGE = {
  rsi: [0, 100], stoch: [0, 100], stochRsi: [0, 100], mfi: [0, 100],
  ultimate: [0, 100], aroon: [0, 100], adx: [0, 100], williamsR: [-100, 0],
};
const BANDS = { rsi: [30, 70], stoch: [20, 80], stochRsi: [20, 80], williamsR: [-80, -20], mfi: [20, 80] };

function useSize(ref) {
  const [size, setSize] = React.useState({ w: 800, h: 460 });
  React.useEffect(() => {
    if (!ref.current) return undefined;
    const el = ref.current;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth || 800, h: el.clientHeight || 460 }));
    ro.observe(el);
    setSize({ w: el.clientWidth || 800, h: el.clientHeight || 460 });
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

const fmtT = epoch => {
  const d = new Date(epoch * 1000);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
};
const isNum = v => v != null && Number.isFinite(v);

export default function Chart({
  candles, symbol, price = null, mode = 'candles', overlays = [], studies = [],
  onRemoveStudy, onRemoveOverlay, drawings = [], onAddDrawing, onClearDrawings,
  tool = 'cursor', barrier = null, pickBarrier = false, onPickPrice,
  insight = null, setup = null, showInsight = true, onApplyPlay, onBarrierChange = null,
  fullscreen = false, onToggleFullscreen = null, onAddPositionBox = null, onToolChange = null,
  aiStatus = 'off', aiError = null, aiAutoArmed = false, onOpenAi = null, onRefreshAi = null,
}) {
  const wrapRef = React.useRef(null);
  const { w, h } = useSize(wrapRef);
  const [hover, setHover] = React.useState(null);
  const [cursor, setCursor] = React.useState(null);
  const [aiOpen, setAiOpen] = React.useState(() => (typeof window !== 'undefined' ? window.innerWidth > 640 : true));
  const [bars, setBars] = React.useState(DEFAULT_BARS);
  const [follow, setFollow] = React.useState(true);
  const [endIdx, setEndIdx] = React.useState(0);
  const [panning, setPanning] = React.useState(false);
  const [barrierDragging, setBarrierDragging] = React.useState(false);
  const barrierDragRef = React.useRef(false);
  const [pendingTrend, setPendingTrend] = React.useState(null);
  const [boxDraft, setBoxDraft] = React.useState(null);
  const boxRef = React.useRef(null);
  const scrollDragRef = React.useRef(false);
  const scrollTrackRef = React.useRef(null);
  const dragRef = React.useRef(null);
  const pinchRef = React.useRef(null);
  const geomRef = React.useRef(null);
  const dp = decimalsFor(symbol);
  const barrierPip = barrierDecimals(symbol);

  const total = candles.length;
  const win = visibleWindow({ total, bars, endIdx, follow });
  const visBars = win.bars;
  const start = win.start;
  const end = win.end;
  const view = React.useMemo(() => candles.slice(start, end), [candles, start, end]);
  const haCandles = React.useMemo(() => (mode === 'heiken' ? heikenAshi(candles) : null), [candles, mode]);
  const drawCandles = React.useMemo(() => (haCandles ? haCandles.slice(start, end) : view), [haCandles, view, start, end]);

  const mainStudies = React.useMemo(() => studies.filter(s => s.panel === 'main'), [studies]);
  const subStudies = React.useMemo(() => studies.filter(s => s.panel !== 'main'), [studies]);
  const resolveStudy = (study) => ({
    study,
    outputs: INDICATORS[study.name].outputs.map(output => ({
      output,
      full: operandSeries(candles, { kind: 'indicator', name: study.name, params: study.params, output }),
    })),
  });
  const mainStudySeries = React.useMemo(() => mainStudies.map(resolveStudy), [mainStudies, candles]);
  const subStudySeries = React.useMemo(() => subStudies.map(resolveStudy), [subStudies, candles]);

  const geom = React.useMemo(() => {
    const padL = 18, padR = 78, padT = 28, padB = 22;
    const totalPlot = h - padT - padB;
    const gap = 8;
    const [lo, hi] = (() => {
      let l = Infinity, u = -Infinity;
      view.forEach(k => { l = Math.min(l, k.low); u = Math.max(u, k.high); });
      drawCandles.forEach(k => { l = Math.min(l, k.low); u = Math.max(u, k.high); });
      const c = view.map(k => k.close);
      const bb = overlays.includes('bb') ? bollingerSeries(c, 20, 2) : null;
      if (bb) { bb.upper.forEach(v => { if (v != null) u = Math.max(u, v); }); bb.lower.forEach(v => { if (v != null) l = Math.min(l, v); }); }
      if (overlays.includes('psar')) psarSeries(view, 0.02, 0.2).forEach(v => { if (v != null) { u = Math.max(u, v); l = Math.min(l, v); } });
      mainStudySeries.forEach(s => s.outputs.forEach(o => {
        for (let i = start; i < end; i++) { const v = o.full[i]; if (isNum(v)) { u = Math.max(u, v); l = Math.min(l, v); } }
      }));
      // Include the barrier and AI levels when they are near the visible range,
      // but never let a far barrier squash the candles into the margin. A far
      // barrier is pinned to the edge with an arrow in the tag instead.
      const marks = [];
      if (isNum(+barrier) && barrier != null) marks.push(+barrier);
      if (showInsight && insight?.levels) {
        if (isNum(insight.levels.support)) marks.push(insight.levels.support);
        if (isNum(insight.levels.resistance)) marks.push(insight.levels.resistance);
      }
      const range = u - l || 1;
      marks.forEach(v => {
        if (v >= l - range * 0.3 && v <= u + range * 0.3) { l = Math.min(l, v); u = Math.max(u, v); }
      });
      if (Number.isFinite(l) && Number.isFinite(u)) { const p = (u - l) * 0.06 || 1; return [l - p, u + p]; }
      return [0, 1];
    })();

    const paneCount = subStudySeries.length;
    const paneH = paneCount ? clamp(Math.round((totalPlot - 150 - paneCount * gap) / paneCount), 40, 110) : 0;
    const mainH = Math.max(120, totalPlot - (paneCount ? paneCount * (paneH + gap) : 0));
    const plotW = Math.max(10, w - padL - padR);
    if (view.length < 2) return null;
    // Keep the newest candle clear of the price axis. The axis stays at
    // w - padR; candles and series stop one gutter short of it.
    const edgeGap = Math.min(44, Math.max(24, plotW * 0.055));
    const drawW = Math.max(10, plotW - edgeGap);

    const x = i => padL + (i / (view.length - 1)) * drawW;
    const y = v => padT + (1 - (v - lo) / ((hi - lo) || 1)) * mainH;
    const pathOf = (series) => {
      let d = '';
      series.forEach((v, i) => { if (v == null) return; d += (d ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); });
      return d;
    };
    const slicedPath = (full) => {
      let d = '';
      for (let i = start; i < end; i++) {
        const v = full[i];
        if (!isNum(v)) continue;
        d += (d ? 'L' : 'M') + x(i - start).toFixed(1) + ' ' + y(v).toFixed(1);
      }
      return d;
    };
    // Epoch → x, so drawings survive panning and zooming. Linear in time across
    // the visible window; exact for clock bars, a close approximation for tick bars.
    const eFirst = view[0]?.epoch ?? 0;
    const eLast = view[view.length - 1]?.epoch ?? 1;
    const xEpoch = e => (eLast === eFirst ? padL : padL + clamp((e - eFirst) / (eLast - eFirst), 0, 1) * drawW);

    const maxVol = Math.max(1, ...view.map(k => k.volume ?? k.ticks ?? 0));
    const volH = Math.max(18, mainH * 0.14);
    const volY = v => padT + mainH - (v / maxVol) * volH;

    const panes = subStudySeries.map((s, idx) => {
      const top = padT + mainH + gap + idx * (paneH + gap);
      const fixed = FIXED_RANGE[s.study.name];
      let plo, phi;
      if (fixed) { [plo, phi] = fixed; }
      else {
        let mn = Infinity, mx = -Infinity;
        s.outputs.forEach(o => { for (let i = start; i < end; i++) { const v = o.full[i]; if (isNum(v)) { mn = Math.min(mn, v); mx = Math.max(mx, v); } } });
        if (!Number.isFinite(mn)) { mn = -1; mx = 1; }
        const p = (mx - mn) * 0.08 || 1; plo = mn - p; phi = mx + p;
      }
      const py = v => top + (1 - (v - plo) / ((phi - plo) || 1)) * paneH;
      const paths = s.outputs.map((o, oi) => {
        let d = '';
        for (let i = start; i < end; i++) {
          const v = o.full[i];
          if (!isNum(v)) continue;
          d += (d ? 'L' : 'M') + x(i - start).toFixed(1) + ' ' + py(v).toFixed(1);
        }
        return { color: STUDY_COLORS[oi % STUDY_COLORS.length], d };
      }).filter(p => p.d);
      const bands = BANDS[s.study.name];
      return { kind: 'study', study: s.study, top, height: paneH, lo: plo, hi: phi, py, paths, bands, label: INDICATORS[s.study.name].label };
    });

    return { padL, padR, padT, padB, plotW, drawW, mainH, lo, hi, x, y, pathOf, slicedPath, xEpoch, volY, volH, panes };
  }, [view, drawCandles, w, h, overlays, mainStudySeries, subStudySeries, start, end, subStudySeries.length, barrier, insight, showInsight]);
  geomRef.current = geom;

  const cl = React.useMemo(() => view.map(k => k.close), [view]);
  const overlaySeries = React.useMemo(() => ({
    ema9: overlays.includes('ema9') ? emaSeries(cl, 9) : null,
    ema21: overlays.includes('ema21') ? emaSeries(cl, 21) : null,
    sma50: overlays.includes('sma50') ? smaSeries(cl, 50) : null,
    bb: overlays.includes('bb') ? bollingerSeries(cl, 20, 2) : null,
    st: overlays.includes('st') ? superTrendSeries(view, 10, 3) : null,
    vwap: overlays.includes('vwap') ? vwapSeries(view, 20) : null,
    psar: overlays.includes('psar') ? psarSeries(view, 0.02, 0.2) : null,
  }), [cl, view, overlays]);

  const last = view[view.length - 1];
  const shown = hover != null && view[hover] ? view[hover] : last;
  const priceY = geom && last ? geom.y(last.close) : null;
  const barWidth = geom ? geom.drawW / Math.max(1, view.length - 1) : 10;
  const upColor = last && last.close >= last.open ? 'var(--up)' : 'var(--down)';

  const applyWindow = (nb, ne) => { setBars(nb); setEndIdx(ne); setFollow(ne >= total); };

  const idxAt = clientX => {
    if (!geom || !wrapRef.current) return null;
    const rect = wrapRef.current.getBoundingClientRect();
    const frac = (clientX - rect.left - geom.padL) / geom.drawW;
    const i = Math.round(frac * (view.length - 1));
    return i >= 0 && i < view.length ? i : null;
  };
  const priceAt = clientY => {
    if (!geom || !wrapRef.current) return null;
    const rect = wrapRef.current.getBoundingClientRect();
    const frac = clamp((clientY - rect.top - geom.padT) / geom.mainH, 0, 1);
    return +(geom.hi - frac * (geom.hi - geom.lo)).toFixed(barrierPip);
  };
  const epochAt = clientX => {
    if (!geom || !wrapRef.current) return null;
    const rect = wrapRef.current.getBoundingClientRect();
    const frac = clamp((clientX - rect.left - geom.padL) / geom.drawW, 0, 1);
    const eFirst = view[0]?.epoch ?? 0;
    const eLast = view[view.length - 1]?.epoch ?? 1;
    return Math.round(eFirst + frac * (eLast - eFirst));
  };

  const boxMode = tool === 'longbox' || tool === 'shortbox';
  const drawingMode = tool === 'hline' || tool === 'trend' || boxMode;

  const startBarrierDrag = e => {
    if (!onBarrierChange) return;
    e.stopPropagation();
    e.preventDefault();
    barrierDragRef.current = true;
    setBarrierDragging(true);
    if (e.currentTarget.setPointerCapture && e.pointerId != null) {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    }
  };
  const moveBarrierDrag = e => {
    if (!barrierDragRef.current) return;
    e.stopPropagation();
    const p = priceAt(e.clientY);
    if (p != null) onBarrierChange?.(p);
  };
  const endBarrierDrag = e => {
    if (!barrierDragRef.current) return;
    e.stopPropagation();
    barrierDragRef.current = false;
    setBarrierDragging(false);
    if (e.currentTarget.releasePointerCapture && e.pointerId != null) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    }
  };

  const onDown = e => {
    if (!geom || (e.button != null && e.button !== 0)) return;
    if (e.target && e.target.closest && e.target.closest('.chart-tools, .chart-legend, .ai-card, .chart-scrollbar')) return;
    if (boxMode) {
      const pt = { epoch: epochAt(e.clientX), price: priceAt(e.clientY) };
      if (pt.epoch == null || pt.price == null) return;
      const draft = { side: tool === 'longbox' ? 'long' : 'short', from: pt, to: pt, moved: false, originX: e.clientX, originY: e.clientY };
      boxRef.current = draft;
      setBoxDraft(draft);
      setPanning(false);
      if (e.currentTarget.setPointerCapture && e.pointerId != null) {
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      }
      return;
    }
    dragRef.current = { x: e.clientX, y: e.clientY, end, follow, barWidth, moved: false };
    if (e.currentTarget.setPointerCapture && e.pointerId != null) {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    }
    setPanning(!drawingMode && !pickBarrier);
  };

  const onMove = e => {
    const draft = boxRef.current;
    if (draft) {
      const pt = { epoch: epochAt(e.clientX), price: priceAt(e.clientY) };
      if (pt.epoch != null && pt.price != null) {
        const moved = draft.moved || Math.abs(e.clientX - (draft.originX ?? e.clientX)) > 4 || Math.abs(e.clientY - (draft.originY ?? e.clientY)) > 4;
        const next = { ...draft, to: pt, moved };
        if (draft.originX == null) { next.originX = e.clientX; next.originY = e.clientY; }
        boxRef.current = next;
        setBoxDraft(next);
      }
    }
    const d = dragRef.current;
    if (d) {
      if (Math.abs(e.clientX - d.x) > 4 || Math.abs(e.clientY - d.y) > 4) d.moved = true;
      if (!drawingMode && !pickBarrier) {
        const { end: ne } = panWindow({ total, bars: visBars, end: d.end, dxPx: e.clientX - d.x, barWidth: d.barWidth });
        applyWindow(visBars, ne);
      }
    }
    setHover(idxAt(e.clientX));
    setCursor({ x: e.clientX, y: e.clientY });
  };

  const onUp = e => {
    const d = dragRef.current;
    dragRef.current = null;
    setPanning(false);
    if (e && e.currentTarget.releasePointerCapture && e.pointerId != null) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    }
    const draft = boxRef.current;
    if (draft) {
      boxRef.current = null;
      setBoxDraft(null);
      if (!draft.moved || !geom) return;
      const high = Math.max(draft.from.price, draft.to.price);
      const low = Math.min(draft.from.price, draft.to.price);
      const entry = Number.isFinite(price) ? price : (view[view.length - 1]?.close ?? null);
      const target = draft.side === 'long' ? high : low;
      const stop = draft.side === 'long' ? low : high;
      const fromEpoch = Math.min(draft.from.epoch, draft.to.epoch);
      const toEpoch = Math.max(draft.from.epoch, draft.to.epoch);
      onAddPositionBox?.({ kind: 'position', side: draft.side, entry, stop, target, fromEpoch, toEpoch });
      onToolChange?.('cursor');
      return;
    }
    if (!d || d.moved || !geom) return;
    // A click (not a drag) with a drawing tool or the barrier picker active.
    if (pickBarrier) {
      const p = priceAt(e.clientY);
      if (p != null) onPickPrice?.(p);
      return;
    }
    if (tool === 'hline') {
      const price = priceAt(e.clientY);
      if (price != null) onAddDrawing?.({ kind: 'hline', price });
      return;
    }
    if (tool === 'trend') {
      const pt = { epoch: epochAt(e.clientX), price: priceAt(e.clientY) };
      if (pt.epoch == null || pt.price == null) return;
      if (!pendingTrend) setPendingTrend(pt);
      else { onAddDrawing?.({ kind: 'trend', from: pendingTrend, to: pt }); setPendingTrend(null); }
    }
  };

  const wheelRef = React.useRef(null);
  wheelRef.current = e => {
    const g = geomRef.current;
    if (!g || view.length < 2) return;
    e.preventDefault();
    const rect = wrapRef.current.getBoundingClientRect();
    const anchor = clamp((e.clientX - rect.left - g.padL) / g.drawW, 0, 1);
    const factor = e.deltaY > 0 ? 1.18 : 1 / 1.18;
    const next = zoomWindow({ total, bars: visBars, end, follow, anchor, factor });
    if (next.bars === visBars && next.end === end) return;
    applyWindow(next.bars, next.end);
  };
  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const fn = e => wheelRef.current(e);
    el.addEventListener('wheel', fn, { passive: false });
    return () => el.removeEventListener('wheel', fn);
  }, []);

  const onTouchStart = e => {
    if (e.touches.length !== 2) return;
    dragRef.current = null;
    setPanning(false);
    const [a, b] = e.touches;
    pinchRef.current = { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), bars: visBars, end, follow };
  };
  const onTouchMove = e => {
    const p = pinchRef.current;
    if (!p || e.touches.length !== 2 || p.dist < 1) return;
    const [a, b] = e.touches;
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    if (dist < 1) return;
    const next = zoomWindow({ total, bars: p.bars, end: p.end, follow: p.follow, anchor: 1, factor: p.dist / dist });
    applyWindow(next.bars, next.end);
  };
  const onTouchEnd = e => { if (e.touches.length < 2) pinchRef.current = null; };

  const zoom = dir => {
    const next = zoomWindow({ total, bars: visBars, end, follow, anchor: 1, factor: dir > 0 ? 1 / 1.4 : 1.4 });
    applyWindow(next.bars, next.end);
  };
  const reset = () => { setBars(DEFAULT_BARS); setFollow(true); setHover(null); setPendingTrend(null); };

  const hoverX = geom && hover != null ? geom.x(hover) : null;
  const cursorPrice = geom && cursor ? priceAt(cursor.y) : null;
  const st = overlaySeries.st;
  const stLine = st ? st.dir.map((d, i) => (d == null ? null : d === 1 ? st.dn[i] : st.up[i])) : null;
  const trendCursor = pendingTrend && geom && cursor
    ? { x1: geom.xEpoch(pendingTrend.epoch), y1: geom.y(pendingTrend.price), x2: cursor.x - wrapRef.current.getBoundingClientRect().left, y2: cursor.y - wrapRef.current.getBoundingClientRect().top }
    : null;

  const maxStart = Math.max(0, total - visBars);
  const scrollToX = clientX => {
    const r = scrollTrackRef.current?.getBoundingClientRect();
    if (!r || maxStart <= 0) return;
    const frac = clamp((clientX - r.left) / r.width, 0, 1);
    const s = Math.round(frac * maxStart);
    applyWindow(visBars, Math.min(total, s + visBars));
  };
  const startScroll = e => {
    e.stopPropagation();
    e.preventDefault();
    scrollDragRef.current = true;
    if (e.currentTarget.setPointerCapture && e.pointerId != null) {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* already released */ }
    }
    scrollToX(e.clientX);
  };
  const moveScroll = e => { if (scrollDragRef.current) { e.stopPropagation(); scrollToX(e.clientX); } };
  const endScroll = e => {
    if (!scrollDragRef.current) return;
    e.stopPropagation();
    scrollDragRef.current = false;
    if (e.currentTarget.releasePointerCapture && e.pointerId != null) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    }
  };

  const wrapperClass = `chartwrap${panning ? ' is-panning' : ''}${drawingMode ? ' is-drawing' : ''}${pickBarrier ? ' is-picking' : ''}${barrierDragging ? ' is-barrier-drag' : ''}`;
  const showBarrier = barrier != null && geom && Number.isFinite(+barrier);

  return (
    <div
      className={wrapperClass}
      ref={wrapRef}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => { if (!dragRef.current) { setHover(null); setCursor(null); } }}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onDoubleClick={reset}
    >
      {geom && (
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
          <defs>
            <clipPath id="plotclip"><rect x={geom.padL} y={geom.padT - 4} width={geom.plotW} height={geom.mainH + 8} /></clipPath>
          </defs>

          {[0, 0.2, 0.4, 0.6, 0.8, 1].map(f => {
            const gy = geom.padT + f * geom.mainH;
            const price = geom.hi - f * (geom.hi - geom.lo);
            return (
              <g key={f}>
                <line x1={geom.padL} x2={w - geom.padR} y1={gy} y2={gy} stroke="var(--line)" strokeWidth="1" />
                <text x={w - geom.padR + 6} y={gy + 3} fill="var(--text-mute)" fontSize="9.5" fontFamily="var(--mono)">{price.toFixed(dp)}</text>
              </g>
            );
          })}
          {[0, 0.2, 0.4, 0.6, 0.8].map(f => {
            const i = Math.round(f * (view.length - 1));
            const gx = geom.x(i);
            const c = view[i];
            return (
              <g key={`v${f}`}>
                <line x1={gx} x2={gx} y1={geom.padT} y2={h - geom.padB} stroke="var(--line)" strokeWidth="1" strokeDasharray="2 4" />
                {c && <text x={gx} y={h - geom.padB + 13} fill="var(--text-mute)" fontSize="9.5" fontFamily="var(--mono)" textAnchor="middle">{fmtT(c.epoch)}</text>}
              </g>
            );
          })}

          <g clipPath="url(#plotclip)">
            {view.map((k, i) => {
              const v = k.volume ?? k.ticks ?? 0;
              const bw = Math.max(1, (geom.drawW / view.length) * 0.6);
              return <rect key={`vol${i}`} x={geom.x(i) - bw / 2} y={geom.volY(v)} width={bw} height={geom.padT + geom.mainH - geom.volY(v)} fill={k.close >= k.open ? 'var(--up)' : 'var(--down)'} opacity="0.28" />;
            })}

            {mode === 'line' || mode === 'area' ? (
              <>
                {mode === 'area' && <path d={`${view.map((k, i) => `${i ? 'L' : 'M'}${geom.x(i).toFixed(1)} ${geom.y(k.close).toFixed(1)}`).join(' ')}L${geom.x(view.length - 1).toFixed(1)} ${geom.padT + geom.mainH}L${geom.x(0).toFixed(1)} ${geom.padT + geom.mainH}Z`} fill="var(--accent)" opacity="0.10" />}
                <path d={view.map((k, i) => `${i ? 'L' : 'M'}${geom.x(i).toFixed(1)} ${geom.y(k.close).toFixed(1)}`).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="1.5" />
              </>
            ) : drawCandles.map((k, i) => {
              const bull = k.close >= k.open;
              const color = bull ? 'var(--up)' : 'var(--down)';
              const bw = Math.max(1.5, (geom.drawW / view.length) * 0.62);
              const cx = geom.x(i);
              const yo = geom.y(k.open), yc = geom.y(k.close);
              return (
                <g key={`c${i}`}>
                  <line x1={cx} x2={cx} y1={geom.y(k.high)} y2={geom.y(k.low)} stroke={color} strokeWidth="1" />
                  <rect x={cx - bw / 2} y={Math.min(yo, yc)} width={bw} height={Math.max(1, Math.abs(yc - yo))} fill={color} />
                </g>
              );
            })}

            {overlaySeries.bb && <>
              <path d={geom.pathOf(overlaySeries.bb.upper)} fill="none" stroke={OVERLAY_COLORS.bb} strokeWidth="1" />
              <path d={geom.pathOf(overlaySeries.bb.lower)} fill="none" stroke={OVERLAY_COLORS.bb} strokeWidth="1" />
            </>}
            {overlaySeries.ema9 && <path d={geom.pathOf(overlaySeries.ema9)} fill="none" stroke={OVERLAY_COLORS.ema9} strokeWidth="1.3" />}
            {overlaySeries.ema21 && <path d={geom.pathOf(overlaySeries.ema21)} fill="none" stroke={OVERLAY_COLORS.ema21} strokeWidth="1.3" />}
            {overlaySeries.sma50 && <path d={geom.pathOf(overlaySeries.sma50)} fill="none" stroke={OVERLAY_COLORS.sma50} strokeWidth="1.3" />}
            {stLine && <path d={geom.pathOf(stLine)} fill="none" stroke={OVERLAY_COLORS.st} strokeWidth="1.4" opacity="0.9" />}
            {overlaySeries.vwap && <path d={geom.pathOf(overlaySeries.vwap)} fill="none" stroke={OVERLAY_COLORS.vwap} strokeWidth="1.2" strokeDasharray="5 3" />}
            {overlaySeries.psar && overlaySeries.psar.map((v, i) => (v == null ? null : (
              <circle key={`psar${i}`} cx={geom.x(i)} cy={geom.y(v)} r="1.6" fill={OVERLAY_COLORS.psar} />
            )))}

            {mainStudySeries.map((s, si) => s.outputs.map((o, oi) => (
              <path key={`ms${si}-${oi}`} d={geom.slicedPath(o.full)} fill="none" stroke={STUDY_COLORS[(si * 2 + oi) % STUDY_COLORS.length]} strokeWidth="1.2" opacity="0.92" />
            )))}

            {showInsight && setup?.zone && setup.state !== 'wait' && (() => {
              const z = setup.zone;
              if (!isNum(z.hi) || !isNum(z.lo)) return null;
              const y1 = geom.y(z.hi);
              const y2 = geom.y(z.lo);
              const top = Math.max(geom.padT, Math.min(y1, y2));
              const bottom = Math.min(geom.padT + geom.mainH, Math.max(y1, y2));
              if (bottom - top < 1) return null;
              const x0 = geom.x(Math.max(0, view.length - 42));
              const supply = z.kind === 'supply';
              return (
                <g>
                  <rect x={x0} y={top} width={w - geom.padR - x0} height={bottom - top} fill={supply ? 'var(--down)' : 'var(--up)'} opacity="0.07" />
                  <line x1={x0} x2={w - geom.padR} y1={top} y2={top} stroke={supply ? 'var(--down)' : 'var(--up)'} strokeWidth="0.8" strokeDasharray="2 5" opacity="0.4" />
                  <text x={x0 + 4} y={top + 9} fill={supply ? 'var(--down)' : 'var(--up)'} fontSize="8" fontWeight="700" fontFamily="var(--mono)" opacity="0.55">{supply ? 'SUPPLY' : 'DEMAND'}</text>
                </g>
              );
            })()}

            {showInsight && setup?.state === 'confirmed' && isNum(setup.target) && (() => {
              const ty = geom.y(setup.target);
              if (ty < geom.padT || ty > geom.padT + geom.mainH) return null;
              return (
                <g>
                  <line x1={geom.padL} x2={w - geom.padR} y1={ty} y2={ty} stroke="var(--accent)" strokeWidth="1" strokeDasharray="5 4" opacity="0.6" />
                  <text x={w - geom.padR - 6} y={ty - 4} textAnchor="end" fill="var(--accent)" fontSize="8.5" fontWeight="700" fontFamily="var(--mono)" opacity="0.85">TGT {Number(setup.target).toFixed(dp)}</text>
                </g>
              );
            })()}

            {showInsight && setup?.swings?.map((m, mi) => {
              const vi = m.i - start;
              if (vi < 0 || vi >= view.length || !isNum(m.price)) return null;
              const xx = geom.x(vi);
              const yy = geom.y(m.price);
              if (yy < geom.padT || yy > geom.padT + geom.mainH) return null;
              const high = m.kind === 'high';
              return (
                <g key={`swing${mi}`}>
                  <circle cx={xx} cy={yy} r="2.1" fill={high ? 'var(--down)' : 'var(--up)'} opacity="0.9" />
                  <text x={xx} y={high ? yy - 6 : yy + 12} textAnchor="middle" fill={high ? 'var(--down)' : 'var(--up)'} fontSize="8" fontWeight="700" fontFamily="var(--mono)" opacity="0.9">{m.label}</text>
                </g>
              );
            })}

            {showInsight && setup?.bos && isNum(setup.bos.level) && (() => {
              const by = geom.y(setup.bos.level);
              if (by < geom.padT || by > geom.padT + geom.mainH) return null;
              const up = setup.bos.dir === 'up';
              return (
                <g>
                  <line x1={geom.padL} x2={w - geom.padR} y1={by} y2={by} stroke="var(--accent)" strokeWidth="1" strokeDasharray="8 4" opacity="0.65" />
                  <text x={geom.padL + geom.plotW * 0.72} y={up ? by - 5 : by + 12} textAnchor="middle" fill="var(--accent)" fontSize="8.5" fontWeight="800" fontFamily="var(--mono)">BOS {up ? '↑' : '↓'} {Number(setup.bos.level).toFixed(dp)}</text>
                </g>
              );
            })()}

            {showInsight && setup?.choch && isNum(setup.choch.level) && (() => {
              const cy = geom.y(setup.choch.level);
              if (cy < geom.padT || cy > geom.padT + geom.mainH) return null;
              const up = setup.choch.dir === 'up';
              return (
                <g>
                  <line x1={geom.padL} x2={w - geom.padR} y1={cy} y2={cy} stroke="var(--gold)" strokeWidth="1.1" strokeDasharray="2 4" opacity="0.8" />
                  <text x={geom.padL + 4} y={up ? cy - 5 : cy + 12} fill="var(--gold)" fontSize="8.5" fontWeight="800" fontFamily="var(--mono)">CHoCH {up ? '↑' : '↓'} {Number(setup.choch.level).toFixed(dp)}</text>
                </g>
              );
            })()}

            {showInsight && insight?.levels && [['resistance', 'RES', 'var(--down)'], ['support', 'SUP', 'var(--up)']].map(([side, tag, color]) => {
              const v = insight.levels[side];
              if (!isNum(v) || v < geom.lo || v > geom.hi) return null;
              const yy = geom.y(v);
              return (
                <g key={`ai-${side}`}>
                  <line x1={geom.padL} x2={w - geom.padR} y1={yy} y2={yy} stroke={color} strokeWidth="1" strokeDasharray="1 4" opacity="0.62" />
                  <rect x={geom.padL} y={yy - 7} width={18} height={14} rx={2} fill={color} opacity="0.18" />
                  <text x={geom.padL + 5} y={yy + 3} fill={color} fontSize="8" fontWeight="800" fontFamily="var(--mono)">{side === 'resistance' ? 'R' : 'S'}</text>
                  <text x={geom.padL + 23} y={yy + 3} fill={color} fontSize="9" fontWeight="700" fontFamily="var(--mono)" opacity="0.9">{tag} {v.toFixed(dp)}</text>
                </g>
              );
            })}

            {drawings.map((d, i) => {
              if (d.kind === 'hline') {
                const y = geom.y(d.price);
                return (
                  <g key={`d${i}`}>
                    <line x1={geom.padL} x2={w - geom.padR} y1={y} y2={y} stroke={d.color || 'var(--gold)'} strokeWidth="1" strokeDasharray="6 3" />
                    <text x={geom.padL + 3} y={y - 3} fill={d.color || 'var(--gold)'} fontSize="9.5" fontFamily="var(--mono)">{Number(d.price).toFixed(dp)}</text>
                  </g>
                );
              }
              if (d.kind === 'position') {
                const long = d.side === 'long';
                const x1 = clamp(geom.xEpoch(Math.min(d.fromEpoch, d.toEpoch)), geom.padL, w - geom.padR);
                const x2 = clamp(geom.xEpoch(Math.max(d.fromEpoch, d.toEpoch)), geom.padL, w - geom.padR);
                const yT = clamp(geom.y(d.target), geom.padT, geom.padT + geom.mainH);
                const yS = clamp(geom.y(d.stop), geom.padT, geom.padT + geom.mainH);
                const yE = clamp(geom.y(d.entry), geom.padT, geom.padT + geom.mainH);
                const color = long ? 'var(--up)' : 'var(--down)';
                const left = Math.min(x1, x2);
                const width = Math.max(2, Math.abs(x2 - x1));
                const top = Math.min(yT, yS);
                const height = Math.max(2, Math.abs(yT - yS));
                const rr = Math.abs(d.target - d.entry) / Math.max(1e-9, Math.abs(d.entry - d.stop));
                return (
                  <g key={`d${i}`} opacity="0.95">
                    <rect x={left} y={top} width={width} height={height} fill={color} opacity="0.08" stroke={color} strokeWidth="0.8" strokeDasharray="3 3" />
                    <line x1={left} x2={left + width} y1={yE} y2={yE} stroke={color} strokeWidth="1.4" />
                    <line x1={left} x2={left + width} y1={yT} y2={yT} stroke="var(--up)" strokeWidth="1" />
                    <line x1={left} x2={left + width} y1={yS} y2={yS} stroke="var(--down)" strokeWidth="1" />
                    <text x={left + 4} y={top + 11} fill={color} fontSize="8" fontWeight="800" fontFamily="var(--mono)">{long ? 'LONG' : 'SHORT'} · R:R {rr.toFixed(1)}</text>
                    <text x={left + 4} y={yT - 4} fill="var(--up)" fontSize="8" fontFamily="var(--mono)">TP {Number(d.target).toFixed(dp)}</text>
                    <text x={left + 4} y={yS + 10} fill="var(--down)" fontSize="8" fontFamily="var(--mono)">SL {Number(d.stop).toFixed(dp)}</text>
                    <text x={left + 4} y={yE - 4} fill={color} fontSize="8" fontFamily="var(--mono)">ENTRY {Number(d.entry).toFixed(dp)}</text>
                  </g>
                );
              }
              const x1 = geom.xEpoch(d.from.epoch), y1 = geom.y(d.from.price);
              const x2 = geom.xEpoch(d.to.epoch), y2 = geom.y(d.to.price);
              return <line key={`d${i}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={d.color || 'var(--accent)'} strokeWidth="1.2" />;
            })}
            {boxDraft && (() => {
              const long = boxDraft.side === 'long';
              const x1 = clamp(geom.xEpoch(boxDraft.from.epoch), geom.padL, w - geom.padR);
              const x2 = clamp(geom.xEpoch(boxDraft.to.epoch), geom.padL, w - geom.padR);
              const y1 = clamp(geom.y(boxDraft.from.price), geom.padT, geom.padT + geom.mainH);
              const y2 = clamp(geom.y(boxDraft.to.price), geom.padT, geom.padT + geom.mainH);
              const color = long ? 'var(--up)' : 'var(--down)';
              return <rect x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={Math.max(2, Math.abs(x2 - x1))} height={Math.max(2, Math.abs(y2 - y1))} fill={color} opacity="0.13" stroke={color} strokeWidth="1" strokeDasharray="4 3" />;
            })()}
            {trendCursor && <line x1={trendCursor.x1} y1={trendCursor.y1} x2={trendCursor.x2} y2={trendCursor.y2} stroke="var(--accent)" strokeWidth="1" strokeDasharray="4 3" />}
          </g>

          {showBarrier && (() => {
            const off = +barrier < geom.lo ? -1 : +barrier > geom.hi ? 1 : 0;
            const y = clamp(geom.y(+barrier), geom.padT, geom.padT + geom.mainH);
            const tag = `BARRIER ${Number(barrier).toFixed(dp)}${off > 0 ? ' ↑' : off < 0 ? ' ↓' : ''}`;
            // Pin the tag inside the plot on the right so the AI card cannot
            // cover it when the barrier is far outside the candle range.
            const tagY = off > 0 ? geom.padT + 46 : off < 0 ? geom.padT + geom.mainH - 8 : y;
            const tagX = w - geom.padR - 120;
            return (
              <g>
                <line x1={geom.padL} x2={w - geom.padR} y1={y} y2={y} stroke="var(--gold)" strokeWidth="1.2" strokeDasharray="2 3" />
                <rect
                  x={geom.padL} y={y - 7} width={geom.plotW} height={14} fill="transparent"
                  style={{ cursor: 'ns-resize' }} pointerEvents="all"
                  onPointerDown={startBarrierDrag} onPointerMove={moveBarrierDrag}
                  onPointerUp={endBarrierDrag} onPointerCancel={endBarrierDrag}
                >
                  <title>Drag to move the barrier and lock a target</title>
                </rect>
                <rect
                  x={tagX} y={tagY - 8} width={120} height={15} rx={2} fill="var(--gold)"
                  style={{ cursor: 'ns-resize' }}
                  onPointerDown={startBarrierDrag} onPointerMove={moveBarrierDrag}
                  onPointerUp={endBarrierDrag} onPointerCancel={endBarrierDrag}
                >
                  <title>Drag to move the barrier and lock a target</title>
                </rect>
                <text x={tagX + 6} y={tagY + 3} fill="#1a1405" fontSize="9" fontWeight="700" fontFamily="var(--mono)" pointerEvents="none">{tag}</text>
                <text x={tagX + 108} y={tagY + 3} fill="#1a1405" fontSize="9" fontWeight="700" fontFamily="var(--mono)" pointerEvents="none">⇕</text>
              </g>
            );
          })()}

          {priceY != null && <>
            <line x1={geom.padL} x2={w - geom.padR} y1={priceY} y2={priceY} stroke={upColor} strokeWidth="1" strokeDasharray="2 3" opacity="0.75" />
            <rect x={w - geom.padR + 2} y={priceY - 8} width={geom.padR - 4} height={16} rx="2" fill={upColor} />
            <text x={w - geom.padR + 5} y={priceY + 3.5} fill="#04150d" fontSize="10" fontWeight="700" fontFamily="var(--mono)">{last.close.toFixed(dp)}</text>
          </>}

          {geom.panes.map((p, pi) => (
            <g key={`pane${pi}`}>
              <line x1={geom.padL} x2={w - geom.padR} y1={p.top} y2={p.top} stroke="var(--line-2)" strokeWidth="1" />
              {p.bands && p.bands.map((bv, bi) => {
                const by = p.py(bv);
                return <line key={`b${bi}`} x1={geom.padL} x2={w - geom.padR} y1={by} y2={by} stroke="var(--line-2)" strokeWidth="1" strokeDasharray="3 3" />;
              })}
              {p.paths.map((path, i) => <path key={`pp${i}`} d={path.d} fill="none" stroke={path.color} strokeWidth="1.2" />)}
              <text x={geom.padL + 2} y={p.top + 10} fill="var(--text-mute)" fontSize="9.5" fontFamily="var(--mono)">{p.label}</text>
              <text x={w - geom.padR + 6} y={p.top + 10} fill="var(--text-mute)" fontSize="9" fontFamily="var(--mono)">{p.hi.toFixed(2)}</text>
              <text x={w - geom.padR + 6} y={p.top + p.height} fill="var(--text-mute)" fontSize="9" fontFamily="var(--mono)">{p.lo.toFixed(2)}</text>
            </g>
          ))}

          {hoverX != null && !panning && shown && <>
            <line x1={hoverX} x2={hoverX} y1={geom.padT} y2={h - geom.padB} stroke="var(--text-mute)" strokeWidth="1" strokeDasharray="3 3" />
            <line x1={geom.padL} x2={w - geom.padR} y1={geom.y(shown.close)} y2={geom.y(shown.close)} stroke="var(--text-mute)" strokeWidth="1" strokeDasharray="3 3" />
            <rect x={w - geom.padR + 2} y={geom.y(shown.close) - 8} width={geom.padR - 4} height={16} rx="2" fill="var(--bg-4)" />
            <text x={w - geom.padR + 5} y={geom.y(shown.close) + 3.5} fill="var(--text)" fontSize="10" fontFamily="var(--mono)">{shown.close.toFixed(dp)}</text>
          </>}

          {(pickBarrier || drawingMode) && cursorPrice != null && cursor && (
            <g>
              <line x1={geom.padL} x2={w - geom.padR} y1={cursor.y - wrapRef.current.getBoundingClientRect().top} y2={cursor.y - wrapRef.current.getBoundingClientRect().top} stroke="var(--gold)" strokeWidth="1" strokeDasharray="4 3" />
              <rect x={geom.padL} y={cursor.y - wrapRef.current.getBoundingClientRect().top - 8} width={64} height={15} rx="2" fill="var(--bg-4)" stroke="var(--gold)" />
              <text x={geom.padL + 4} y={cursor.y - wrapRef.current.getBoundingClientRect().top + 3} fill="var(--gold)" fontSize="9.5" fontFamily="var(--mono)">{cursorPrice.toFixed(dp)}</text>
            </g>
          )}
        </svg>
      )}

      <div className="chart-scrollbar" title="Drag to scroll through history">
        <div
          className="chart-scrollbar__track"
          ref={scrollTrackRef}
          onPointerDown={startScroll}
          onPointerMove={moveScroll}
          onPointerUp={endScroll}
          onPointerCancel={endScroll}
        >
          <div
            className={`chart-scrollbar__thumb${follow ? ' is-live' : ''}`}
            style={{ left: `${total ? (start / total) * 100 : 0}%`, width: `${total ? Math.min(100, (visBars / total) * 100) : 100}%` }}
          />
        </div>
        <span>{start + 1}–{end} / {total}</span>
      </div>

      {shown && (
        <div className="chart-ohlc">
          <span className="chart-ohlc__sym">{symbol}</span>
          <span>O <b>{shown.open.toFixed(dp)}</b></span>
          <span>H <b>{shown.high.toFixed(dp)}</b></span>
          <span>L <b>{shown.low.toFixed(dp)}</b></span>
          <span>C <b className={shown.close >= shown.open ? 'is-up' : 'is-down'}>{shown.close.toFixed(dp)}</b></span>
          <span className="chart-ohlc__meta">{view.length} bars · {fmtT(shown.epoch)}</span>
        </div>
      )}

      {showInsight && !insight && (
        <div className={`ai-card ai-card--neutral${aiOpen ? '' : ' is-collapsed'}`}>
          <button className="ai-card__head" onClick={() => setAiOpen(v => !v)} type="button" title="Toggle AI read">
            <span className="ai-card__tag">AI READ</span>
            {aiAutoArmed && <span className="ai-card__auto">AUTO</span>}
            <span className="ai-card__verdict" style={{ color: 'var(--text-mute)' }}>
              {aiStatus === 'loading' ? 'ANALYZING' : aiStatus === 'error' ? 'FALLBACK' : 'WARMING UP'}
            </span>
            <span className="ai-card__chev">{aiOpen ? '▾' : '▸'}</span>
          </button>
          {aiOpen && (
            <div className="ai-card__note">
              {aiStatus === 'error'
                ? (aiError || 'Remote AI unavailable. Local AI will activate once 25 bars are loaded.')
                : 'Reading incoming bars (Groq primary · Gemini rate-limit fallback · Local AI offline).'}
              {onRefreshAi && <button className="ai-card__use" onClick={onRefreshAi} type="button">ANALYZE NOW</button>}
            </div>
          )}
        </div>
      )}

      {showInsight && insight && (() => {
        const src = insight.source || 'groq';
        const srcLabel = src === 'gemini' ? 'GEMINI AI' : src === 'local' ? 'LOCAL AI' : 'GROQ AI';
        const srcTitle = src === 'gemini'
          ? 'Gemini 4 Hydrogen fallback'
          : src === 'local'
            ? 'Offline deterministic quant AI'
            : 'Groq primary AI';
        return (
          <div className={`ai-card ai-card--${insight.bias}${aiOpen ? '' : ' is-collapsed'}`}>
            <button className="ai-card__head" onClick={() => setAiOpen(v => !v)} type="button" title={srcTitle}>
              <span className="ai-card__tag">{srcLabel}</span>
              {aiAutoArmed && <span className="ai-card__auto">AUTO</span>}
              <span className="ai-card__verdict">{insight.verdict}</span>
              <span className="ai-card__conf">{insight.confidence}<i>%</i></span>
              <span className="ai-card__chev">{aiOpen ? '▾' : '▸'}</span>
            </button>
            <div className="ai-card__meter"><span style={{ width: `${insight.confidence}%` }} /></div>
            {aiOpen && (
              <>
                {insight.fallbackReason && (
                  <div className="ai-card__fallback">{insight.fallbackReason}</div>
                )}
                <div className="ai-card__rows">
                  {insight.bullets.map(b => (
                    <div className="ai-row" key={b.key}>
                      <span className="ai-row__k">{b.key}</span>
                      <span className={`ai-row__v is-${b.tone}`}>{b.value}</span>
                    </div>
                  ))}
                </div>
                <div className="ai-card__note">
                  {insight.note}
                  {onRefreshAi && <button className="ai-card__use" onClick={onRefreshAi} type="button">REFRESH</button>}
                </div>
                <div className="ai-card__play">
                  <span>PLAY</span>{insight.play.text}
                  {onApplyPlay && (
                    <button className="ai-card__use" onClick={onApplyPlay} type="button" title="Set the barrier to this play">Use</button>
                  )}
                </div>
              </>
            )}
          </div>
        );
      })()}

      <div className="chart-legend">
        {OVERLAY_DEFS.filter(o => overlays.includes(o.key)).map(o => (
          <div className="legend" key={o.key}>
            <span className="legend__swatch" style={{ background: o.color }} />{o.label}
            {onRemoveOverlay && <button className="legend__x" onClick={() => onRemoveOverlay(o.key)} type="button" title="Remove">×</button>}
          </div>
        ))}
        {mainStudies.map((s, si) => (
          <div className="legend" key={`lg${si}`} title={JSON.stringify(s.params)}>
            <span className="legend__swatch" style={{ background: STUDY_COLORS[(si * 2) % STUDY_COLORS.length] }} />
            {INDICATORS[s.name].label}
            {onRemoveStudy && <button className="legend__x" onClick={() => onRemoveStudy(s)} type="button" title="Remove">×</button>}
          </div>
        ))}
        {subStudies.map((s, si) => (
          <div className="legend" key={`lgs${si}`} title={JSON.stringify(s.params)}>
            <span className="legend__swatch" style={{ background: STUDY_COLORS[si % STUDY_COLORS.length] }} />
            {INDICATORS[s.name].label}
            {onRemoveStudy && <button className="legend__x" onClick={() => onRemoveStudy(s)} type="button" title="Remove">×</button>}
          </div>
        ))}
        {mode === 'heiken' && <div className="legend"><span className="legend__swatch" style={{ background: 'var(--text-dim)' }} />Heikin Ashi</div>}
      </div>

      <div className="chart-tools">
        <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1)}>+</button>
        <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => zoom(-1)}>−</button>
        <button type="button" title="Reset view" aria-label="Reset view" onClick={reset}>⟲</button>
        {onToggleFullscreen && <button type="button" title={fullscreen ? 'Exit full screen' : 'Full screen chart'} aria-label={fullscreen ? 'Exit full screen' : 'Full screen chart'} onClick={onToggleFullscreen}>{fullscreen ? '⤡' : '⛶'}</button>}
        {onClearDrawings && drawings.length > 0 && <button type="button" title="Clear drawings" aria-label="Clear drawings" onClick={onClearDrawings}>⌫</button>}
      </div>

      <div className="chart-note">{view.length} bars · {follow ? 'live' : 'history'} · {pickBarrier ? 'click to set barrier' : drawingMode ? 'click to draw' : 'move volume Σ|Δ|'}</div>
      <div className="chart-hint">drag · wheel · dbl-click reset</div>
    </div>
  );
}
