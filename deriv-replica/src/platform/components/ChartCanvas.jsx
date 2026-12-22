import React from 'react';
import { init, dispose } from 'klinecharts';
import { chartStyles } from '../chartStyles.js';
import { heikinAshi, mergeBar } from '../candles.js';
import { period, tfLabel } from '../periods.js';
import { indicatorMeta, installIndicators } from '../indicatorCatalog.js';
import { installOverlays, DRAW_TOOLS } from '../overlays.js';
import { fmtPrice, fmtPct, fmtCompact, pctClass } from '../format.js';

function hexToRgba(hex, alpha) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
  if (!m) return `rgba(37,99,235,${alpha})`;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${alpha})`;
}

function stylesForTool(name, color) {
  if (name === 'rect' || name === 'circle' || name === 'triangle') {
    return {
      rect: { color: hexToRgba(color, 0.08), borderColor: color, borderSize: 1, borderStyle: 'solid' },
      polygon: { color: hexToRgba(color, 0.08), borderColor: color, borderSize: 1, borderStyle: 'solid' },
      circle: { color: hexToRgba(color, 0.08), borderColor: color, borderSize: 1, borderStyle: 'solid' },
    };
  }
  if (name === 'text') return { text: { color, size: 12 } };
  if (name === 'simpleTag') return { line: { color, size: 1, style: 'dashed' }, text: { color, size: 10 } };
  if (name === 'simpleAnnotation') return { line: { color, size: 1, style: 'dashed' }, text: { color, size: 11 } };
  return { line: { color, size: 2, style: 'solid' } };
}

function specFromOverlay(overlay, raw) {
  const points = (overlay.points || []).map(p => ({
    timestamp: p.timestamp ?? raw[p.dataIndex]?.timestamp,
    value: p.value,
  })).filter(p => Number.isFinite(p.timestamp) && Number.isFinite(p.value));
  if (!points.length) return null;
  return {
    name: overlay.name,
    points,
    styles: overlay.styles,
    extendData: overlay.extendData,
    groupId: 'desk',
  };
}

export default function ChartCanvas({
  feed,
  symbol,
  symbolInfo,
  timeframeId,
  chartType,
  indicators,
  drawings,
  drawTool,
  drawColor,
  magnet,
  drawText,
  theme,
  onBars,
  onOverlayCreated,
  onToolDone,
  onChart,
}) {
  const hostRef = React.useRef(null);
  const chartRef = React.useRef(null);
  const rawRef = React.useRef([]);
  const unsubRef = React.useRef(null);
  const loadToken = React.useRef(0);
  const pendingRef = React.useRef(null);
  const onBarsRef = React.useRef(onBars);
  const onOverlayCreatedRef = React.useRef(onOverlayCreated);
  const onToolDoneRef = React.useRef(onToolDone);
  const onChartRef = React.useRef(onChart);
  const drawColorRef = React.useRef(drawColor);
  const magnetRef = React.useRef(magnet);
  const drawTextRef = React.useRef(drawText);
  const [lastBar, setLastBar] = React.useState(null);
  const [hover, setHover] = React.useState(null);
  const [dataReady, setDataReady] = React.useState(false);
  const [loadError, setLoadError] = React.useState('');
  const decimals = symbolInfo?.decimals ?? 2;

  React.useEffect(() => { onBarsRef.current = onBars; }, [onBars]);
  React.useEffect(() => { onOverlayCreatedRef.current = onOverlayCreated; }, [onOverlayCreated]);
  React.useEffect(() => { onToolDoneRef.current = onToolDone; }, [onToolDone]);
  React.useEffect(() => { onChartRef.current = onChart; }, [onChart]);
  React.useEffect(() => { drawColorRef.current = drawColor; }, [drawColor]);
  React.useEffect(() => { magnetRef.current = magnet; }, [magnet]);
  React.useEffect(() => { drawTextRef.current = drawText; }, [drawText]);

  React.useEffect(() => {
    installIndicators();
    installOverlays();
    const chart = init(hostRef.current, {
      locale: 'en-US',
      timezone: 'UTC',
      styles: chartStyles(theme, chartType),
    });
    if (!chart) return undefined;
    chartRef.current = chart;
    onChartRef.current?.(chart);
    const resize = () => chart.resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(hostRef.current);
    window.addEventListener('resize', resize);
    const crosshair = data => setHover(data?.kLineData || null);
    chart.subscribeAction('onCrosshairChange', crosshair);
    return () => {
      chart.unsubscribeAction('onCrosshairChange', crosshair);
      window.removeEventListener('resize', resize);
      ro.disconnect();
      onChartRef.current?.(null);
      chartRef.current = null;
      dispose(chart);
    };
  }, []);

  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setStyles(chartStyles(theme, chartType));
  }, [theme, chartType]);

  const loader = React.useMemo(() => ({
  getBars: async ({ type, timestamp, callback }) => {
    const token = loadToken.current;
    if (type === 'init') {
      setDataReady(false);
      setLoadError('');
      try {
        const bars = await feed.getCandles(symbol, timeframeId, 500);
        if (token !== loadToken.current) { callback([], false); return; }
        rawRef.current = bars;
        onBarsRef.current?.(bars);
        const display = chartType === 'heikin' ? heikinAshi(bars) : bars;
        setLastBar(display[display.length - 1] || null);
        setDataReady(true);
        callback(display, { backward: false, forward: chartType !== 'heikin' && bars.length >= 400 });
      } catch (e) {
        if (token !== loadToken.current) { callback([], false); return; }
        setLoadError(e.message || 'Could not load candles');
        setDataReady(true);
        callback([], false);
      }
      return;
    }
    if (type === 'forward') {
      if (chartType === 'heikin') { callback([], false); return; }
      try {
        const older = await feed.getCandlesBefore(symbol, timeframeId, timestamp, 400);
        if (token !== loadToken.current) { callback([], false); return; }
        if (!older.length) { callback([], false); return; }
        rawRef.current = [...older, ...rawRef.current];
        const display = chartType === 'heikin' ? heikinAshi(rawRef.current) : older;
        callback(display, { backward: false, forward: older.length >= 400 });
      } catch {
        if (token === loadToken.current) callback([], false);
      }
      return;
    }
    callback([], false);
  },
  subscribeBar: ({ callback }) => {
    const token = loadToken.current;
    unsubRef.current?.();
    unsubRef.current = feed.subscribeCandles(symbol, timeframeId, bar => {
      if (token !== loadToken.current) return;
      rawRef.current = mergeBar(rawRef.current, bar);
      onBarsRef.current?.(rawRef.current);
      setLastBar(bar);
      if (chartType === 'heikin') {
        const ha = heikinAshi(rawRef.current);
        callback(ha[ha.length - 1]);
      } else {
        callback(bar);
      }
    }, decimals);
  },
  unsubscribeBar: () => {
    unsubRef.current?.();
    unsubRef.current = null;
  },
  }), [feed, symbol, timeframeId, chartType, decimals]);

  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    loadToken.current += 1;
    rawRef.current = [];
    setLastBar(null);
    setDataReady(false);
    setLoadError('');
    try {
      chart.setDataLoader(loader);
      chart.setSymbol({ ticker: symbol, pricePrecision: decimals, volumePrecision: 0 });
      chart.setPeriod(period(timeframeId));
      chart.resetData();
    } catch (e) {
      setLoadError(e.message || 'Could not initialise chart');
    }
    return () => { loadToken.current += 1; loader.unsubscribeBar(); };
  }, [loader, symbol, timeframeId, decimals]);

  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.getIndicators().forEach(i => chart.removeIndicator({ id: i.id }));
    for (const ind of indicators || []) {
      if (ind.visible === false) continue;
      const meta = indicatorMeta(ind.id);
      const paneId = (ind.pane || meta?.pane) === 'candle' ? 'candle_pane' : undefined;
      chart.createIndicator({
        name: ind.id,
        calcParams: ind.params,
        ...(paneId ? { paneId } : {}),
      }, paneId === 'candle_pane');
    }
  }, [indicators, symbol, timeframeId]);

  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !dataReady) return;
    chart.removeOverlay({ groupId: 'desk' });
    for (const spec of drawings || []) {
      if (!spec?.name || !spec.points?.length) continue;
      chart.createOverlay({
        name: spec.name,
        points: spec.points,
        styles: spec.styles,
        extendData: spec.extendData,
        groupId: 'desk',
        lock: !!spec.lock,
        visible: spec.visible !== false,
        mode: spec.mode || 'normal',
      });
    }
  }, [drawings, dataReady, symbol, timeframeId]);

  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return undefined;
    const tool = DRAW_TOOLS.find(t => t.id === drawTool);
    if (!tool?.overlay) return undefined;
    const id = chart.createOverlay({
      name: tool.overlay,
      styles: stylesForTool(tool.overlay, drawColorRef.current),
      mode: magnetRef.current ? 'weak_magnet' : 'normal',
      groupId: 'desk',
      extendData: tool.overlay === 'text' ? { text: drawTextRef.current || 'Text' } : undefined,
      onDrawEnd: event => {
        const spec = specFromOverlay(event.overlay, rawRef.current);
        pendingRef.current = null;
        if (spec) onOverlayCreatedRef.current?.(spec);
        onToolDoneRef.current?.();
      },
    });
    pendingRef.current = id;
    return () => {
      if (id && chartRef.current) chartRef.current.removeOverlay({ id });
    };
  }, [drawTool]);

  const bar = hover || lastBar;
  const idx = bar ? rawRef.current.findIndex(b => b.timestamp === bar.timestamp) : -1;
  const prev = idx > 0 ? rawRef.current[idx - 1]?.close : bar?.open;
  const chg = bar && prev ? ((bar.close - prev) / prev) * 100 : null;

  return (
    <div className="chart-shell">
      <div className="chart-shell__legend">
        <div className="chart-shell__legend-title">
          <span className="symbol-dot" />
          {symbolInfo?.name || symbol}
          <span className="muted">· {tfLabel(timeframeId)} · UTC</span>
        </div>
        {bar ? (
          <div className="chart-shell__ohlc">
            <span><em>O</em>{fmtPrice(bar.open, decimals)}</span>
            <span><em>H</em>{fmtPrice(bar.high, decimals)}</span>
            <span><em>L</em>{fmtPrice(bar.low, decimals)}</span>
            <span><em>C</em>{fmtPrice(bar.close, decimals)}</span>
            <span className={pctClass(chg)}>{fmtPct(chg)}</span>
            <span className="muted">Activity {fmtCompact(bar.volume)}</span>
          </div>
        ) : (
          <div className="chart-shell__ohlc muted">Loading candles…</div>
        )}
      </div>
      <div ref={hostRef} className="chart-shell__host" />
      {loadError ? (
        <div className="chart-shell__error">
          <strong>Feed error</strong>
          <span>{loadError}</span>
        </div>
      ) : null}
      {!dataReady && !loadError ? (
        <div className="chart-shell__loading"><span /> Loading {symbol} candles…</div>
      ) : null}
    </div>
  );
}
