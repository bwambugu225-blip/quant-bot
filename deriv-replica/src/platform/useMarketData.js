import React from 'react';
import { marketFeed } from './marketFeed.js';
import { analyze, multiTimeframe } from './analysis.js';
import { buildAiOverlays, AI_TOOLS } from './aiDrawings.js';
import { DEFAULT_INDICATORS, indicatorMeta } from './indicatorCatalog.js';
import { MTF_IDS, tfLabel } from './periods.js';
import { marketLabel, marketOrder } from './format.js';

const LS = {
  symbol: 'apex_symbol',
  tf: 'apex_tf',
  theme: 'apex_theme',
  chartType: 'apex_chart_type',
  layout: 'apex_layout',
  indicators: 'apex_indicators_v1',
  drawings: 'apex_drawings_v1',
  alerts: 'apex_alerts_v1',
};

const FEATURED = [
  'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
  '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V', '1HZ100V',
  'frxEURUSD', 'frxGBPUSD', 'frxUSDJPY',
  'frxXAUUSD', 'frxXAGUSD',
  'OTC_SPC', 'OTC_NDX', 'OTC_DJI',
  'cryBTCUSD', 'cryETHUSD',
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

function read(key, fallback) {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage can be blocked */ }
}
function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch { return fallback; }
}
function writeJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage can be blocked */ }
}

function validIndicators(list) {
  if (!Array.isArray(list) || !list.length) return DEFAULT_INDICATORS.map(i => ({ ...i, params: i.params.slice() }));
  return list.filter(i => i && indicatorMeta(i.id)).map(i => ({
    key: i.key || `${i.id}-${Math.random().toString(36).slice(2)}`,
    id: i.id,
    pane: i.pane || indicatorMeta(i.id)?.pane || 'separate',
    params: Array.isArray(i.params) ? i.params : (indicatorMeta(i.id)?.params || []).slice(),
    visible: i.visible !== false,
  }));
}

function validAlerts(list) {
  return Array.isArray(list) ? list.filter(a => a && a.symbol && Number.isFinite(Number(a.price))).map(a => ({
    id: a.id || `alert-${Math.random().toString(36).slice(2)}`,
    symbol: a.symbol,
    side: a.side === 'below' ? 'below' : 'above',
    price: Number(a.price),
    note: a.note || '',
    createdAt: a.createdAt || Date.now(),
    triggeredAt: a.triggeredAt || null,
  })) : [];
}

export function useMarketData() {
  const feed = React.useMemo(() => marketFeed(), []);
  const [symbols, setSymbols] = React.useState([]);
  const [contracts, setContracts] = React.useState(null);
  const [status, setStatus] = React.useState(feed.status());
  const [symbol, setSymbolState] = React.useState(() => read(LS.symbol, 'R_75'));
  const [timeframeId, setTimeframeState] = React.useState(() => read(LS.tf, '5m'));
  const [theme, setThemeState] = React.useState(() => read(LS.theme, 'light'));
  const [chartType, setChartTypeState] = React.useState(() => read(LS.chartType, 'candle_solid'));
  const [layout, setLayoutState] = React.useState(() => read(LS.layout, 'single'));
  const [bars, setBars] = React.useState([]);
  const [analysis, setAnalysis] = React.useState(null);
  const [multi, setMulti] = React.useState({ rows: [], byTf: {}, aggregate: null, loading: true, error: '' });
  const [watch, setWatch] = React.useState(() => new Map());
  const [indicators, setIndicators] = React.useState(() => validIndicators(readJSON(LS.indicators, DEFAULT_INDICATORS)));
  const [drawingsByKey, setDrawingsByKey] = React.useState(() => {
    const parsed = readJSON(LS.drawings, {});
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  });
  const [alerts, setAlerts] = React.useState(() => validAlerts(readJSON(LS.alerts, [])));
  const [logs, setLogs] = React.useState([]);
  const [toast, setToast] = React.useState(null);

  const watchRef = React.useRef(watch);
  const alertsRef = React.useRef(alerts);
  const barsRef = React.useRef([]);
  const tickUnsubs = React.useRef(new Map());
  const lastAnalysisAt = React.useRef(0);
  const multiSeq = React.useRef(0);
  const watchFlush = React.useRef(null);
  const toastTimer = React.useRef(null);
  const logSeq = React.useRef(0);

  React.useEffect(() => {
    let cancelled = false;
    setContracts(null);
    if (!symbol || !feed.contractsFor) return undefined;
    feed.contractsFor(symbol)
      .then(next => { if (!cancelled) setContracts(next); })
      .catch(() => { if (!cancelled) setContracts(null); });
    return () => { cancelled = true; };
  }, [feed, symbol, status]);

  React.useEffect(() => { watchRef.current = watch; }, [watch]);
  React.useEffect(() => { alertsRef.current = alerts; }, [alerts]);
  React.useEffect(() => {
    document.documentElement.dataset.theme = theme;
    write(LS.theme, theme);
  }, [theme]);

  React.useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    if (watchFlush.current) clearTimeout(watchFlush.current);
    for (const unsub of tickUnsubs.current.values()) unsub();
    tickUnsubs.current.clear();
  }, []);

  const log = React.useCallback((level, message) => {
    const entry = { id: ++logSeq.current, at: Date.now(), level, message };
    setLogs(prev => [entry, ...prev].slice(0, 120));
  }, []);

  const showToast = React.useCallback((text, kind = 'ok') => {
    setToast({ id: Date.now(), text, kind });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const scheduleWatchFlush = React.useCallback(() => {
    if (watchFlush.current) return;
    watchFlush.current = setTimeout(() => {
      watchFlush.current = null;
      setWatch(new Map(watchRef.current));
    }, 260);
  }, []);

  const checkAlerts = React.useCallback((sym, price) => {
    const due = alertsRef.current.filter(a => !a.triggeredAt && a.symbol === sym && (a.side === 'above' ? price >= a.price : price <= a.price));
    if (!due.length) return;
    const ids = new Set(due.map(a => a.id));
    const now = Date.now();
    const next = alertsRef.current.map(a => (ids.has(a.id) ? { ...a, triggeredAt: now } : a));
    alertsRef.current = next;
    setAlerts(next);
    writeJSON(LS.alerts, next);
    due.forEach(a => {
      showToast(`${a.symbol} crossed ${a.side} ${a.price}`, 'alert');
      log('alert', `${a.symbol} ${a.side} ${a.price} triggered`);
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try { new Notification('Apex alert', { body: `${a.symbol} is ${a.side} ${a.price}` }); } catch { /* notification can fail */ }
      }
    });
  }, [log, showToast]);

  const onTick = React.useCallback((sym, tick) => {
    const prev = watchRef.current.get(sym);
    const price = Number(tick.price);
    if (!Number.isFinite(price)) return;
    const spark = prev?.spark?.length ? [...prev.spark.slice(-23), price] : [price];
    const first = spark[0];
    const next = {
      ...(prev || { symbol: sym }),
      symbol: sym,
      price,
      change: first > 0 ? ((price - first) / first) * 100 : prev?.change ?? null,
      spark,
      at: Date.now(),
    };
    const map = new Map(watchRef.current);
    map.set(sym, next);
    watchRef.current = map;
    scheduleWatchFlush();
    checkAlerts(sym, price);
  }, [checkAlerts, scheduleWatchFlush]);

  const ensureTicks = React.useCallback(sym => {
    if (!sym || tickUnsubs.current.has(sym)) return;
    const unsub = feed.subscribeTicks(sym, tick => onTick(sym, tick));
    tickUnsubs.current.set(sym, unsub);
  }, [feed, onTick]);

  const selectSymbol = React.useCallback(sym => {
    if (!sym) return;
    setSymbolState(sym);
    write(LS.symbol, sym);
    ensureTicks(sym);
    log('info', `Selected ${sym}`);
    if (!watchRef.current.has(sym)) {
      feed.getWatchSnapshot(sym, '5m', 24).then(snap => {
        if (!snap) return;
        const map = new Map(watchRef.current);
        map.set(sym, snap);
        watchRef.current = map;
        setWatch(new Map(map));
      }).catch(() => { /* unavailable market */ });
    }
  }, [ensureTicks, feed, log]);

  const selectTimeframe = React.useCallback(id => {
    setTimeframeState(id);
    write(LS.tf, id);
    log('info', `Timeframe ${tfLabel(id)}`);
  }, [log]);

  const setTheme = React.useCallback(next => {
    setThemeState(next);
    write(LS.theme, next);
  }, []);
  const setChartType = React.useCallback(next => {
    setChartTypeState(next);
    write(LS.chartType, next);
  }, []);
  const setLayout = React.useCallback(next => {
    setLayoutState(next);
    write(LS.layout, next);
  }, []);

  React.useEffect(() => {
    const offState = feed.on('state', s => setStatus(s));
    const offError = feed.on('error', e => log('error', e.error?.message || 'Market feed error'));
    const statusTimer = setInterval(() => setStatus(feed.status()), 2000);
    feed.connect();
    feed.getActiveSymbols()
      .then(list => {
        setSymbols(list);
        log('info', `${list.length} markets online`);
        const featured = FEATURED.filter(s => list.some(x => x.symbol === s));
        return feed.primeWatchlist(featured, '5m', 24).then(map => {
          log('info', `Watchlist primed ${map.size}/${featured.length}`);
          if (!map.size) return;
          const merged = new Map(watchRef.current);
          for (const [k, v] of map) merged.set(k, v);
          watchRef.current = merged;
          setWatch(new Map(merged));
          featured.forEach(ensureTicks);
        });
      })
      .catch(e => log('error', e.message || 'Could not load markets'));
    return () => { clearInterval(statusTimer); offState(); offError(); };
  }, [ensureTicks, feed, log]);

  React.useEffect(() => {
    if (!symbols.length) return;
    const info = symbols.find(s => s.symbol === symbol);
    if (!info) {
      const fallback = symbols.find(s => s.symbol === 'R_75') || symbols[0];
      if (fallback) selectSymbol(fallback.symbol);
      return;
    }
    ensureTicks(symbol);
  }, [symbol, symbols, ensureTicks, selectSymbol]);

  const decimals = symbols.find(s => s.symbol === symbol)?.decimals ?? 2;
  const symbolInfo = symbols.find(s => s.symbol === symbol) || { symbol, name: symbol, decimals, market: 'synthetic_index', open: true };

  React.useEffect(() => {
    setBars([]);
    setAnalysis(null);
    barsRef.current = [];
    lastAnalysisAt.current = 0;
  }, [symbol, timeframeId]);

  const handleBars = React.useCallback(next => {
    barsRef.current = next;
    setBars(next);
    const now = Date.now();
    if (now - lastAnalysisAt.current > 1200) {
      lastAnalysisAt.current = now;
      setAnalysis(analyze(next, { pip: decimals }));
    }
  }, [decimals]);

  React.useEffect(() => {
    const id = setInterval(() => {
      if (barsRef.current.length) setAnalysis(analyze(barsRef.current, { pip: decimals }));
    }, 6000);
    return () => clearInterval(id);
  }, [decimals]);

  React.useEffect(() => {
    if (!symbols.length) return undefined;
    let cancelled = false;
    const seq = ++multiSeq.current;
    setMulti({ rows: [], byTf: {}, aggregate: null, loading: true, error: '' });
    (async () => {
      const rows = [];
      const byTf = {};
      for (const id of MTF_IDS) {
        try {
          const candles = await feed.getCandles(symbol, id, 300);
          if (cancelled || seq !== multiSeq.current) return;
          const a = analyze(candles, { pip: decimals });
          byTf[id] = a;
          rows.push({ id, label: tfLabel(id), candles, analysis: a });
        } catch { /* one timeframe can fail without breaking the scan */ }
        await sleep(90);
      }
      if (cancelled || seq !== multiSeq.current) return;
      setMulti({ rows, byTf, aggregate: multiTimeframe(rows), loading: false, error: rows.length ? '' : 'No timeframe data available' });
      log('info', `Multi-TF scan ready for ${symbol}`);
    })();
    return () => { cancelled = true; };
  }, [symbol, symbols.length, decimals, feed, log]);

  const addIndicator = React.useCallback(id => {
    const meta = indicatorMeta(id);
    if (!meta) return;
    setIndicators(prev => {
      if (prev.some(i => i.id === id)) return prev;
      const next = [...prev, { key: `${id}-${Date.now()}`, id, pane: meta.pane, params: meta.params.slice(), visible: true }];
      writeJSON(LS.indicators, next);
      return next;
    });
    log('info', `Added ${id} indicator`);
  }, [log]);

  const removeIndicator = React.useCallback(key => {
    setIndicators(prev => {
      const next = prev.filter(i => i.key !== key);
      writeJSON(LS.indicators, next);
      return next;
    });
  }, []);

  const updateIndicator = React.useCallback((key, patch) => {
    setIndicators(prev => {
      const next = prev.map(i => (i.key === key ? { ...i, ...patch } : i));
      writeJSON(LS.indicators, next);
      return next;
    });
  }, []);

  const resetIndicators = React.useCallback(() => {
    const next = DEFAULT_INDICATORS.map(i => ({ ...i, params: i.params.slice() }));
    setIndicators(next);
    writeJSON(LS.indicators, next);
    log('info', 'Indicators reset');
  }, [log]);

  const drawingKey = `${symbol}:${timeframeId}`;
  const drawings = drawingsByKey[drawingKey] || [];

  const addDrawings = React.useCallback(specs => {
    const list = Array.isArray(specs) ? specs.filter(Boolean) : [specs].filter(Boolean);
    if (!list.length) return;
    setDrawingsByKey(prev => {
      const next = { ...prev, [drawingKey]: [...(prev[drawingKey] || []), ...list] };
      writeJSON(LS.drawings, next);
      return next;
    });
  }, [drawingKey]);

  const clearDrawings = React.useCallback(() => {
    setDrawingsByKey(prev => {
      const next = { ...prev, [drawingKey]: [] };
      writeJSON(LS.drawings, next);
      return next;
    });
    log('info', 'Drawings cleared');
  }, [drawingKey, log]);

  const undoDrawing = React.useCallback(() => {
    setDrawingsByKey(prev => {
      const list = prev[drawingKey] || [];
      const next = { ...prev, [drawingKey]: list.slice(0, -1) };
      writeJSON(LS.drawings, next);
      return next;
    });
  }, [drawingKey]);

  const addAiDrawing = React.useCallback(id => {
    const specs = buildAiOverlays(id, barsRef.current, analysis);
    if (!specs.length) {
      showToast('Not enough confirmed pivots for that tool', 'warn');
      return;
    }
    addDrawings(specs);
    const label = AI_TOOLS.find(t => t.id === id)?.label || id;
    log('ai', `${label}: ${specs.length} overlay(s)`);
    showToast(`${label} added`, 'ok');
  }, [addDrawings, analysis, log, showToast]);

  const addAlert = React.useCallback(({ side, price, note }) => {
    const alert = {
      id: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      symbol,
      side: side === 'below' ? 'below' : 'above',
      price: Number(price),
      note: note || '',
      createdAt: Date.now(),
      triggeredAt: null,
    };
    if (!Number.isFinite(alert.price)) return;
    const next = [alert, ...alertsRef.current];
    alertsRef.current = next;
    setAlerts(next);
    writeJSON(LS.alerts, next);
    log('alert', `Alert ${alert.side} ${alert.price} on ${symbol}`);
    showToast('Alert armed', 'ok');
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try { Notification.requestPermission(); } catch { /* optional */ }
    }
  }, [log, showToast, symbol]);

  const removeAlert = React.useCallback(id => {
    const next = alertsRef.current.filter(a => a.id !== id);
    alertsRef.current = next;
    setAlerts(next);
    writeJSON(LS.alerts, next);
  }, []);

  const clearAlerts = React.useCallback(() => {
    alertsRef.current = [];
    setAlerts([]);
    writeJSON(LS.alerts, []);
    log('info', 'Alerts cleared');
  }, [log]);

  const groups = React.useMemo(() => {
    const by = new Map();
    for (const s of symbols) {
      const key = s.market || 'other';
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(s);
    }
    return [...by.entries()]
      .sort((a, b) => marketOrder(a[0]) - marketOrder(b[0]))
      .map(([market, list]) => ({
        market,
        label: marketLabel(market),
        items: list.slice().sort((a, b) => {
          const aw = watch.has(a.symbol) ? 1 : 0;
          const bw = watch.has(b.symbol) ? 1 : 0;
          return bw - aw || b.tradeCount - a.tradeCount;
        }),
      }));
  }, [symbols, watch]);

  const selectedWatch = watch.get(symbol) || null;
  const lastPrice = selectedWatch?.price ?? bars[bars.length - 1]?.close ?? null;
  const change = selectedWatch?.change ?? analysis?.stats?.change ?? null;
  const dailyRow = multi.rows.find(r => r.id === '1d');
  const dailyBars = dailyRow?.candles || [];
  const prevDaily = dailyBars[dailyBars.length - 2];
  const dayChange = prevDaily && lastPrice ? ((lastPrice - prevDaily.close) / prevDaily.close) * 100 : change;
  const dayHigh = dailyBars[dailyBars.length - 1]?.high ?? analysis?.levels?.dayHigh ?? null;
  const dayLow = dailyBars[dailyBars.length - 1]?.low ?? analysis?.levels?.dayLow ?? null;

  return {
    feed,
    status,
    symbols,
    symbol,
    symbolInfo,
    contracts,
    decimals,
    timeframeId,
    theme,
    chartType,
    layout,
    bars,
    analysis,
    multi,
    watch,
    groups,
    lastPrice,
    change,
    dayChange,
    dayHigh,
    dayLow,
    indicators,
    drawings,
    drawingsByKey,
    alerts,
    logs,
    toast,
    selectSymbol,
    selectTimeframe,
    setTheme,
    setChartType,
    setLayout,
    handleBars,
    addIndicator,
    removeIndicator,
    updateIndicator,
    resetIndicators,
    addDrawings,
    clearDrawings,
    undoDrawing,
    addAiDrawing,
    addAlert,
    removeAlert,
    clearAlerts,
    log,
    showToast,
  };
}
