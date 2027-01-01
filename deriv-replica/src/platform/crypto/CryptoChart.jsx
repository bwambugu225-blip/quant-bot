import React from 'react';
import { TIMEFRAMES } from './cryptoCandles.js';

const UP = '#38f5ff';
const DOWN = '#ff4d7d';
const GRID = 'rgba(120, 150, 180, .10)';
const TEXT = '#8fa3b8';
const DRAW_TOOLS = [
  ['cursor', 'CURSOR', '⌖'],
  ['trend', 'TREND', '╱'],
  ['horizontal', 'H-LINE', '─'],
  ['vertical', 'V-LINE', '│'],
  ['rectangle', 'ZONE', '▭'],
  ['fib', 'FIB', '≡'],
  ['measure', 'MEASURE', '↔'],
];

function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (!values.length) return out;
  const k = 2 / (period + 1);
  out[0] = values[0];
  for (let i = 1; i < values.length; i += 1) out[i] = values[i] * k + out[i - 1] * (1 - k);
  return out;
}

function rsi(values, period = 14) {
  const out = new Array(values.length).fill(null);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    if (change >= 0) gain += change;
    else loss -= change;
    if (i === period) {
      gain /= period;
      loss /= period;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    } else if (i > period) {
      gain = (gain * (period - 1) + Math.max(0, change)) / period;
      loss = (loss * (period - 1) + Math.max(0, -change)) / period;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
  }
  return out;
}

function macd(values) {
  const fast = ema(values, 12);
  const slow = ema(values, 26);
  const line = values.map((_, index) => (fast[index] != null && slow[index] != null ? fast[index] - slow[index] : null));
  const signal = ema(line.map(value => value || 0), 9);
  return { line, signal, hist: line.map((value, index) => (value != null ? value - signal[index] : null)) };
}

function vwap(candles) {
  let pv = 0;
  let volume = 0;
  return candles.map(bar => {
    const typical = (bar.h + bar.l + bar.c) / 3;
    pv += typical * bar.v;
    volume += bar.v;
    return volume > 0 ? pv / volume : null;
  });
}

function bollinger(values, period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i += 1) {
    const window = values.slice(i - period + 1, i + 1);
    const mean = window.reduce((sum, value) => sum + value, 0) / period;
    const variance = window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period;
    const sd = Math.sqrt(variance);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { mid, upper, lower };
}

function atrSeries(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  for (let i = 1; i < candles.length; i += 1) {
    const previous = candles[i - 1].c;
    out[i] = Math.max(candles[i].h - candles[i].l, Math.abs(candles[i].h - previous), Math.abs(candles[i].l - previous));
  }
  return out.map((value, index) => {
    if (index < period) return null;
    const window = out.slice(index - period + 1, index + 1);
    return window.reduce((sum, item) => sum + item, 0) / period;
  });
}

function fmt(value, decimals = 2) {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function timeLabel(ts, timeframe) {
  const date = new Date(ts);
  if (timeframe === '1D') return date.toLocaleDateString('en-US', { month: 'short', day: '2-digit' });
  return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function CryptoChart({
  candles = [],
  spot = null,
  currency = 'BTC',
  timeframe = '1H',
  onTimeframe = () => {},
  signal = null,
}) {
  const wrapRef = React.useRef(null);
  const canvasRef = React.useRef(null);
  const [size, setSize] = React.useState({ width: 900, height: 560 });
  const [chartType, setChartType] = React.useState('candles');
  const [indicators, setIndicators] = React.useState({ ema: true, vwap: true, bb: false, volume: true, rsi: false, macd: false, atr: false });
  const [tool, setTool] = React.useState('cursor');
  const [visible, setVisible] = React.useState(90);
  const [offset, setOffset] = React.useState(0);
  const [drawings, setDrawings] = React.useState([]);
  const [draft, setDraft] = React.useState(null);
  const [hover, setHover] = React.useState(null);
  const dragRef = React.useRef(null);
  const [panel, setPanel] = React.useState('rsi');

  React.useEffect(() => {
    const node = wrapRef.current;
    if (!node) return undefined;
    const measure = () => {
      const width = Math.max(320, node.clientWidth);
      setSize({ width, height: width < 640 ? 420 : 560 });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const series = React.useMemo(() => {
    const closes = candles.map(bar => bar.c);
    const ema9 = ema(closes, 9);
    const ema21 = ema(closes, 21);
    const ema50 = ema(closes, 50);
    const ema200 = ema(closes, 200);
    const bb = bollinger(closes);
    const vw = vwap(candles);
    const rsiValues = rsi(closes);
    const macdValues = macd(closes);
    const atrValues = atrSeries(candles);
    return { closes, ema9, ema21, ema50, ema200, bb, vw, rsi: rsiValues, macd: macdValues, atr: atrValues };
  }, [candles]);

  const view = React.useMemo(() => {
    if (!candles.length) return { start: 0, end: 0, rows: [] };
    const end = Math.max(1, candles.length - offset);
    const start = Math.max(0, end - visible);
    return { start, end, rows: candles.slice(start, end) };
  }, [candles, offset, visible]);

  const geometry = React.useMemo(() => {
    const width = size.width;
    const height = size.height;
    const left = 12;
    const right = 74;
    const top = 16;
    const bottom = indicators.rsi || indicators.macd ? 128 : 62;
    const priceBottom = height - bottom;
    const volumeHeight = indicators.volume ? 64 : 0;
    const priceTop = top;
    const priceHeight = priceBottom - priceTop - volumeHeight - 8;
    const values = [];
    for (const bar of view.rows) values.push(bar.h, bar.l);
    const overlayValues = [
      ...(indicators.ema ? [series.ema9, series.ema21, series.ema50] : []),
      ...(indicators.bb ? [series.bb.upper, series.bb.lower] : []),
      ...(indicators.vwap ? [series.vw] : []),
    ].flatMap(line => line.slice(view.start, view.end).filter(value => value != null));
    values.push(...overlayValues);
    if (spot) values.push(spot);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const pad = (max - min) * 0.08 || max * 0.01;
    const low = min - pad;
    const high = max + pad;
    const x = index => left + ((index - view.start) / Math.max(1, view.end - view.start - 1)) * (width - left - right);
    const y = price => priceTop + ((high - price) / Math.max(high - low, 1e-9)) * priceHeight;
    const volumeTop = priceTop + priceHeight + 10;
    return { width, height, left, right, top, bottom, priceTop, priceBottom, priceHeight, volumeTop, volumeHeight, low, high, x, y };
  }, [size, view, series, indicators, spot]);

  const draw = React.useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, size.width, size.height);
    if (!view.rows.length) return;

    const { left, width, right, top, priceTop, priceBottom, priceHeight, volumeTop, volumeHeight, x, y, low, high } = geometry;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    for (let i = 0; i <= 5; i += 1) {
      const price = low + ((high - low) * i) / 5;
      const yy = y(price);
      ctx.strokeStyle = GRID;
      ctx.beginPath();
      ctx.moveTo(left, yy);
      ctx.lineTo(width - right, yy);
      ctx.stroke();
      ctx.fillStyle = TEXT;
      ctx.textAlign = 'left';
      ctx.fillText(fmt(price, price > 1000 ? 0 : 2), width - right + 8, yy);
    }

    const step = Math.max(1, Math.floor(view.rows.length / 7));
    ctx.textAlign = 'center';
    for (let i = 0; i < view.rows.length; i += step) {
      const xx = x(view.start + i);
      ctx.strokeStyle = GRID;
      ctx.beginPath();
      ctx.moveTo(xx, top);
      ctx.lineTo(xx, priceBottom);
      ctx.stroke();
      ctx.fillStyle = TEXT;
      ctx.fillText(timeLabel(view.rows[i].t, timeframe), xx, priceBottom + 16);
    }

    if (signal?.expectedMove && spot) {
      const upper = spot + signal.expectedMove;
      const lower = spot - signal.expectedMove;
      ctx.fillStyle = 'rgba(56, 245, 255, .055)';
      ctx.fillRect(left, y(upper), width - left - right, Math.max(1, y(lower) - y(upper)));
      ctx.strokeStyle = 'rgba(56, 245, 255, .18)';
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(left, y(upper));
      ctx.lineTo(width - right, y(upper));
      ctx.moveTo(left, y(lower));
      ctx.lineTo(width - right, y(lower));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (indicators.bb) {
      const drawLine = (line, color, dash = []) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.setLineDash(dash);
        ctx.beginPath();
        let started = false;
        for (let i = view.start; i < view.end; i += 1) {
          const value = line[i];
          if (value == null) continue;
          const xx = x(i);
          const yy = y(value);
          if (!started) { ctx.moveTo(xx, yy); started = true; } else ctx.lineTo(xx, yy);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      };
      drawLine(series.bb.upper, 'rgba(176, 107, 255, .55)');
      drawLine(series.bb.lower, 'rgba(176, 107, 255, .55)');
      drawLine(series.bb.mid, 'rgba(176, 107, 255, .25)', [3, 4]);
    }

    if (indicators.vwap) {
      ctx.strokeStyle = 'rgba(255, 209, 102, .65)';
      ctx.beginPath();
      let started = false;
      for (let i = view.start; i < view.end; i += 1) {
        const value = series.vw[i];
        if (value == null) continue;
        const xx = x(i);
        const yy = y(value);
        if (!started) { ctx.moveTo(xx, yy); started = true; } else ctx.lineTo(xx, yy);
      }
      ctx.stroke();
    }

    const drawEma = (line, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      let started = false;
      for (let i = view.start; i < view.end; i += 1) {
        const value = line[i];
        if (value == null) continue;
        const xx = x(i);
        const yy = y(value);
        if (!started) { ctx.moveTo(xx, yy); started = true; } else ctx.lineTo(xx, yy);
      }
      ctx.stroke();
    };
    if (indicators.ema) {
      drawEma(series.ema9, 'rgba(56, 245, 255, .8)');
      drawEma(series.ema21, 'rgba(255, 77, 125, .75)');
      drawEma(series.ema50, 'rgba(216, 255, 79, .55)');
    }

    const barWidth = Math.max(1, ((width - left - right) / Math.max(1, view.rows.length)) * 0.62);
    if (chartType === 'candles') {
      view.rows.forEach((bar, index) => {
        const absolute = view.start + index;
        const xx = x(absolute);
        const openY = y(bar.o);
        const closeY = y(bar.c);
        const highY = y(bar.h);
        const lowY = y(bar.l);
        const up = bar.c >= bar.o;
        ctx.strokeStyle = up ? UP : DOWN;
        ctx.fillStyle = up ? UP : DOWN;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(xx, highY);
        ctx.lineTo(xx, lowY);
        ctx.stroke();
        ctx.fillRect(xx - barWidth / 2, Math.min(openY, closeY), barWidth, Math.max(1, Math.abs(closeY - openY)));
      });
    } else {
      ctx.strokeStyle = UP;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      view.rows.forEach((bar, index) => {
        const xx = x(view.start + index);
        const yy = y(bar.c);
        if (index === 0) ctx.moveTo(xx, yy);
        else ctx.lineTo(xx, yy);
      });
      ctx.stroke();
    }

    if (indicators.atr) {
      const value = series.atr[view.end - 1];
      if (value != null) {
        ctx.fillStyle = 'rgba(216, 255, 79, .7)';
        ctx.textAlign = 'left';
        ctx.fillText(`ATR 14 ${fmt(value, value > 1000 ? 0 : 2)}`, left + 6, top + 12);
      }
    }

    if (spot) {
      const yy = y(spot);
      ctx.strokeStyle = 'rgba(255, 255, 255, .45)';
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(left, yy);
      ctx.lineTo(width - right, yy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#0b111b';
      ctx.fillRect(width - right + 4, yy - 9, right - 8, 18);
      ctx.fillStyle = '#eaf2ff';
      ctx.textAlign = 'left';
      ctx.fillText(fmt(spot, spot > 1000 ? 0 : 2), width - right + 8, yy);
    }

    if (signal?.best) {
      const levels = [
        ...signal.best.legs.map(leg => ({ price: leg.strike, label: `${leg.qty > 0 ? '+' : '−'}${leg.type.toUpperCase()} ${fmt(leg.strike, 0)}`, color: leg.qty > 0 ? 'rgba(216, 255, 79, .65)' : 'rgba(56, 245, 255, .7)' })),
        ...signal.best.breakevens.map(price => ({ price, label: `BE ${fmt(price, 0)}`, color: 'rgba(255, 209, 102, .55)' })),
      ];
      for (const level of levels) {
        if (!Number.isFinite(level.price)) continue;
        const yy = y(level.price);
        if (yy < priceTop || yy > priceBottom) continue;
        ctx.strokeStyle = level.color;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(left, yy);
        ctx.lineTo(width - right, yy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = level.color;
        ctx.textAlign = 'left';
        ctx.fillText(level.label, left + 6, yy - 7);
      }
    }

    if (indicators.volume) {
      const maxVolume = Math.max(...view.rows.map(bar => bar.v), 1);
      ctx.fillStyle = 'rgba(120, 150, 180, .16)';
      view.rows.forEach((bar, index) => {
        const xx = x(view.start + index);
        const height = (bar.v / maxVolume) * (volumeHeight - 8);
        ctx.fillStyle = bar.c >= bar.o ? 'rgba(56, 245, 255, .28)' : 'rgba(255, 77, 125, .28)';
        ctx.fillRect(xx - barWidth / 2, volumeTop + volumeHeight - height, barWidth, height);
      });
      ctx.fillStyle = TEXT;
      ctx.textAlign = 'left';
      ctx.fillText('VOLUME', left + 4, volumeTop + 10);
    }

    if (indicators.rsi || indicators.macd) {
      const panelTop = priceBottom + 30;
      const panelHeight = size.height - panelTop - 18;
      ctx.strokeStyle = GRID;
      ctx.beginPath();
      ctx.moveTo(left, panelTop);
      ctx.lineTo(width - right, panelTop);
      ctx.stroke();
      if (panel === 'rsi') {
        ctx.fillStyle = TEXT;
        ctx.textAlign = 'left';
        ctx.fillText('RSI 14', left + 4, panelTop + 12);
        for (const level of [30, 50, 70]) {
          const yy = panelTop + ((100 - level) / 100) * panelHeight;
          ctx.strokeStyle = level === 50 ? 'rgba(120,150,180,.15)' : 'rgba(255,209,102,.25)';
          ctx.beginPath();
          ctx.moveTo(left, yy);
          ctx.lineTo(width - right, yy);
          ctx.stroke();
        }
        ctx.strokeStyle = '#b06bff';
        ctx.beginPath();
        let started = false;
        for (let i = view.start; i < view.end; i += 1) {
          const value = series.rsi[i];
          if (value == null) continue;
          const xx = x(i);
          const yy = panelTop + ((100 - value) / 100) * panelHeight;
          if (!started) { ctx.moveTo(xx, yy); started = true; } else ctx.lineTo(xx, yy);
        }
        ctx.stroke();
      } else {
        ctx.fillStyle = TEXT;
        ctx.textAlign = 'left';
        ctx.fillText('MACD 12/26/9', left + 4, panelTop + 12);
        const values = view.rows.map((_, index) => series.macd.hist[view.start + index]).filter(value => value != null);
        const maxAbs = Math.max(...values.map(value => Math.abs(value)), 1e-9);
        view.rows.forEach((_, index) => {
          const absolute = view.start + index;
          const value = series.macd.hist[absolute];
          if (value == null) return;
          const xx = x(absolute);
          const zero = panelTop + panelHeight / 2;
          const yy = zero - (value / maxAbs) * (panelHeight / 2 - 6);
          ctx.fillStyle = value >= 0 ? 'rgba(56, 245, 255, .5)' : 'rgba(255, 77, 125, .5)';
          ctx.fillRect(xx - barWidth / 2, Math.min(zero, yy), barWidth, Math.max(1, Math.abs(yy - zero)));
        });
      }
    }

    const drawOne = drawing => {
      const points = drawing.points;
      if (!points.length) return;
      ctx.strokeStyle = drawing.color || 'rgba(216, 255, 79, .8)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash(drawing.type === 'measure' ? [4, 4] : []);
      if (drawing.type === 'horizontal') {
        const yy = y(points[0].price);
        ctx.beginPath();
        ctx.moveTo(left, yy);
        ctx.lineTo(width - right, yy);
        ctx.stroke();
      } else if (drawing.type === 'vertical') {
        const xx = x(points[0].i);
        ctx.beginPath();
        ctx.moveTo(xx, priceTop);
        ctx.lineTo(xx, priceBottom);
        ctx.stroke();
      } else if (drawing.type === 'trend' || drawing.type === 'measure') {
        if (points.length < 2) return;
        ctx.beginPath();
        ctx.moveTo(x(points[0].i), y(points[0].price));
        ctx.lineTo(x(points[1].i), y(points[1].price));
        ctx.stroke();
        if (drawing.type === 'measure') {
          const delta = points[1].price - points[0].price;
          ctx.fillStyle = '#d8ff4f';
          ctx.textAlign = 'left';
          ctx.fillText(`${delta >= 0 ? '+' : ''}${fmt(delta, 2)} (${((delta / points[0].price) * 100).toFixed(2)}%)`, x(points[1].i) + 6, y(points[1].price) - 8);
        }
      } else if (drawing.type === 'rectangle') {
        if (points.length < 2) return;
        const x1 = x(points[0].i);
        const x2 = x(points[1].i);
        const y1 = y(points[0].price);
        const y2 = y(points[1].price);
        ctx.fillStyle = 'rgba(176, 107, 255, .08)';
        ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      } else if (drawing.type === 'fib') {
        if (points.length < 2) return;
        const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
        const startPrice = points[0].price;
        const endPrice = points[1].price;
        const x1 = x(points[0].i);
        const x2 = x(points[1].i);
        levels.forEach(level => {
          const price = startPrice + (endPrice - startPrice) * level;
          const yy = y(price);
          ctx.strokeStyle = 'rgba(216, 255, 79, .35)';
          ctx.beginPath();
          ctx.moveTo(Math.min(x1, x2), yy);
          ctx.lineTo(Math.max(x1, x2), yy);
          ctx.stroke();
          ctx.fillStyle = 'rgba(216, 255, 79, .7)';
          ctx.textAlign = 'left';
          ctx.fillText(`${(level * 100).toFixed(1)}%  ${fmt(price, 2)}`, Math.max(x1, x2) + 5, yy);
        });
      }
      ctx.setLineDash([]);
    };
    drawings.forEach(drawOne);
    if (draft) drawOne(draft);

    if (hover) {
      const xx = x(hover.i);
      const yy = y(hover.price);
      ctx.strokeStyle = 'rgba(220, 235, 255, .25)';
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(xx, top);
      ctx.lineTo(xx, priceBottom);
      ctx.moveTo(left, yy);
      ctx.lineTo(width - right, yy);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [size, geometry, view, series, indicators, chartType, spot, signal, drawings, draft, hover, timeframe, panel]);

  React.useEffect(() => {
    draw();
  }, [draw]);

  const toPoint = event => {
    const rect = canvasRef.current.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const { left, width, right, y, low, high, priceTop, priceHeight } = geometry;
    const index = Math.round(view.start + ((px - left) / Math.max(1, width - left - right)) * Math.max(1, view.end - view.start - 1));
    const price = high - ((py - priceTop) / Math.max(1, priceHeight)) * (high - low);
    return { i: Math.max(0, Math.min(candles.length - 1, index)), price, px, py };
  };

  const onMouseDown = event => {
    const point = toPoint(event);
    if (tool === 'cursor') {
      dragRef.current = { x: event.clientX, offset, moved: false };
      return;
    }
    if (tool === 'horizontal' || tool === 'vertical') {
      setDrawings(previous => [...previous, { type: tool, points: [point], color: 'rgba(216, 255, 79, .8)' }]);
      return;
    }
    dragRef.current = { draw: true };
    setDraft({ type: tool, points: [point, point], color: 'rgba(216, 255, 79, .8)' });
  };

  const onMouseMove = event => {
    const point = toPoint(event);
    setHover(point);
    if (dragRef.current?.draw && draft) {
      setDraft({ ...draft, points: [draft.points[0], point] });
      return;
    }
    if (dragRef.current && dragRef.current.offset != null && tool === 'cursor') {
      const barWidth = (geometry.width - geometry.left - geometry.right) / Math.max(1, visible);
      const shift = Math.round((event.clientX - dragRef.current.x) / Math.max(1, barWidth));
      if (shift !== 0) {
        dragRef.current.moved = true;
        setOffset(Math.max(0, Math.min(candles.length - 10, dragRef.current.offset + shift)));
      }
    }
  };

  const onMouseUp = () => {
    if (draft) {
      setDrawings(previous => [...previous, draft]);
      setDraft(null);
    }
    dragRef.current = null;
  };

  const onWheel = event => {
    event.preventDefault();
    setVisible(value => Math.max(24, Math.min(candles.length, value + (event.deltaY > 0 ? 10 : -10))));
  };

  const toggle = key => setIndicators(previous => ({ ...previous, [key]: !previous[key] }));

  const last = view.rows[view.rows.length - 1];
  const decimals = spot > 1000 ? 2 : 2;

  return (
    <section className="chart-shell">
      <header className="chart-head">
        <div className="chart-head__title">
          <span className="chart-head__pair">{currency}/USD</span>
          <span className="chart-head__spot">{spot ? fmt(spot, decimals) : '—'}</span>
          {last ? <span className={last.c >= last.o ? 'is-up' : 'is-down'}>{(((last.c / last.o) - 1) * 100).toFixed(2)}%</span> : null}
        </div>
        <div className="chart-head__timeframes">
          {TIMEFRAMES.map(([id, label]) => (
            <button key={id} type="button" className={timeframe === id ? 'is-active' : ''} onClick={() => onTimeframe(id)}>{label}</button>
          ))}
        </div>
        <div className="chart-head__type">
          <button type="button" className={chartType === 'candles' ? 'is-active' : ''} onClick={() => setChartType('candles')}>CANDLES</button>
          <button type="button" className={chartType === 'line' ? 'is-active' : ''} onClick={() => setChartType('line')}>LINE</button>
        </div>
      </header>

      <div className="chart-toolbar">
        <div className="chart-toolbar__draw">
          {DRAW_TOOLS.map(([id, label, glyph]) => (
            <button key={id} type="button" className={tool === id ? 'is-active' : ''} onClick={() => setTool(id)} title={label}>
              <span>{glyph}</span>{label}
            </button>
          ))}
          <button type="button" className="chart-toolbar__clear" onClick={() => setDrawings([])}>CLEAR</button>
        </div>
        <div className="chart-toolbar__indicators">
          {[['ema', 'EMA'], ['vwap', 'VWAP'], ['bb', 'BB'], ['volume', 'VOL'], ['rsi', 'RSI'], ['macd', 'MACD'], ['atr', 'ATR']].map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={indicators[id] ? 'is-active' : ''}
              onClick={() => {
                if (id === 'rsi' || id === 'macd') setPanel(id);
                toggle(id);
              }}
            >{label}</button>
          ))}
        </div>
      </div>

      <div className="chart-wrap" ref={wrapRef} style={{ height: size.height }}>
        <canvas
          ref={canvasRef}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          onMouseLeave={() => { setHover(null); dragRef.current = null; setDraft(null); }}
          onWheel={onWheel}
        />
        {hover && view.rows[Math.max(0, hover.i - view.start)] ? (
          <div className="chart-tooltip" style={{ left: Math.min(size.width - 190, hover.px + 14), top: Math.max(12, hover.py - 72) }}>
            {(() => {
              const bar = view.rows[hover.i - view.start];
              return (
                <>
                  <span>{new Date(bar.t).toLocaleString('en-US', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                  <strong>O {fmt(bar.o, decimals)} · H {fmt(bar.h, decimals)}</strong>
                  <strong>L {fmt(bar.l, decimals)} · C {fmt(bar.c, decimals)}</strong>
                  <em>VOL {bar.v.toLocaleString('en-US', { maximumFractionDigits: 0 })}</em>
                </>
              );
            })()}
          </div>
        ) : null}
      </div>
      <footer className="chart-foot">
        <span>WHEEL ZOOM · DRAG PAN · {visible} BARS</span>
        <span>EMA 9/21/50 · VWAP · BB 20 · RSI 14 · MACD 12/26/9 · ATR 14</span>
      </footer>
    </section>
  );
}
