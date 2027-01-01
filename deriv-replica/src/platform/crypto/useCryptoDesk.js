import React from 'react';
import { CRYPTO_ASSETS, cryptoAsset } from './assets.js';
import { fetchDealer, fetchTickers, mapLimit, scanMarketData } from './provider.js';
import { computeCryptoModel, logReturns, marketBreadth } from './model.js';
import { buildSniperPlan, replaySniper } from './sniper.js';

function buildModelSet(bundles) {
  const btcBundle = bundles.btc;
  const btcModel = btcBundle
    ? computeCryptoModel({
      asset: btcBundle.asset,
      ticker: btcBundle.ticker,
      candles: btcBundle.candles,
      dealer: btcBundle.dealer,
    })
    : null;
  const btcReturns = btcBundle?.candles?.length
    ? logReturns(btcBundle.candles.map(bar => bar.c)).slice(-48)
    : [];
  const models = {};
  for (const asset of CRYPTO_ASSETS) {
    const bundle = bundles[asset.id];
    if (!bundle) continue;
    models[asset.id] = computeCryptoModel({
      asset,
      ticker: bundle.ticker,
      candles: bundle.candles,
      dealer: bundle.dealer,
      btc: {
        change24h: btcModel?.change24h ?? null,
        returns: btcReturns,
      },
    });
  }
  const breadth = marketBreadth(Object.values(models));
  const snipers = [];
  for (const model of Object.values(models)) {
    model.breadth = breadth;
    const plan = buildSniperPlan(model);
    model.sniper = plan;
    if (plan?.qualifies) snipers.push(plan);
  }
  snipers.sort((a, b) => b.score - a.score || b.rr - a.rr);
  return { models, btc: btcModel, breadth, snipers };
}

export function useCryptoDesk() {
  const [bundles, setBundles] = React.useState({});
  const bundlesRef = React.useRef({});
  const [selectedId, setSelectedId] = React.useState('btc');
  const [phase, setPhase] = React.useState('idle');
  const [error, setError] = React.useState('');
  const [progress, setProgress] = React.useState({ done: 0, total: CRYPTO_ASSETS.length });
  const [deepProgress, setDeepProgress] = React.useState({ done: 0, total: CRYPTO_ASSETS.length });
  const [deepScanning, setDeepScanning] = React.useState(false);
  const [lastUpdate, setLastUpdate] = React.useState(0);
  const [auto, setAuto] = React.useState(true);
  const [alerts, setAlerts] = React.useState([]);
  const [notificationsEnabled, setNotificationsEnabled] = React.useState(
    () => typeof Notification !== 'undefined' && Notification.permission === 'granted',
  );
  const seenAlertsRef = React.useRef(new Set());
  const abortRef = React.useRef(null);
  const mountedRef = React.useRef(true);
  const deepRunRef = React.useRef(0);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const commit = React.useCallback(next => {
    bundlesRef.current = next;
    if (mountedRef.current) setBundles(next);
  }, []);

  const runDeepScan = React.useCallback(async (signal) => {
    const run = deepRunRef.current + 1;
    deepRunRef.current = run;
    if (mountedRef.current) {
      setDeepScanning(true);
      setDeepProgress({ done: 0, total: CRYPTO_ASSETS.length });
    }
    try {
      await mapLimit(CRYPTO_ASSETS, 2, async asset => {
        if (signal?.aborted || run !== deepRunRef.current) return;
        const previous = bundlesRef.current[asset.id];
        if (!previous) return;
        const dealer = await fetchDealer(asset, { signal });
        if (signal?.aborted || run !== deepRunRef.current) return;
        const current = bundlesRef.current[asset.id] || previous;
        commit({ ...bundlesRef.current, [asset.id]: { ...current, dealer } });
        if (mountedRef.current) {
          setDeepProgress(current => ({ ...current, done: current.done + 1 }));
        }
      }, signal);
    } catch {
      /* one market failing must not stop the dealer sweep */
    } finally {
      if (run === deepRunRef.current && mountedRef.current) setDeepScanning(false);
    }
  }, [commit]);

  const refresh = React.useCallback(async ({ deep = true } = {}) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    if (mountedRef.current) {
      setPhase(current => (Object.keys(bundlesRef.current).length ? current : 'loading'));
      setError('');
      setProgress({ done: 0, total: CRYPTO_ASSETS.length });
    }
    try {
      const base = await scanMarketData(CRYPTO_ASSETS, {
        deep: false,
        signal: controller.signal,
        onProgress: p => {
          if (mountedRef.current) setProgress({ done: p.done, total: p.total });
        },
      });
      if (controller.signal.aborted || !mountedRef.current) return;
      const next = {};
      for (const bundle of base) next[bundle.asset.id] = bundle;
      commit(next);
      setPhase('ready');
      setLastUpdate(Date.now());
      if (deep) runDeepScan(controller.signal);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (mountedRef.current) {
        setError(err.message || 'Crypto market feed unavailable');
        setPhase(current => (Object.keys(bundlesRef.current).length ? current : 'error'));
      }
    }
  }, [commit, runDeepScan]);

  const refreshPrices = React.useCallback(async () => {
    try {
      const tickers = await fetchTickers();
      if (!tickers.size) return;
      let changed = false;
      const next = { ...bundlesRef.current };
      for (const asset of CRYPTO_ASSETS) {
        const ticker = tickers.get(asset.instId);
        const previous = next[asset.id];
        if (ticker && previous) {
          next[asset.id] = { ...previous, ticker };
          changed = true;
        }
      }
      if (changed) {
        commit(next);
        if (mountedRef.current) setLastUpdate(Date.now());
      }
    } catch {
      /* a quiet price poll must not clear the desk */
    }
  }, [commit]);

  React.useEffect(() => {
    refresh({ deep: true });
    return () => abortRef.current?.abort();
  }, [refresh]);

  React.useEffect(() => {
    if (!auto) return undefined;
    const priceTimer = setInterval(() => { refreshPrices(); }, 20000);
    const candleTimer = setInterval(() => { refresh({ deep: false }); }, 5 * 60 * 1000);
    const dealerTimer = setInterval(() => { runDeepScan(abortRef.current?.signal); }, 3 * 60 * 1000);
    return () => {
      clearInterval(priceTimer);
      clearInterval(candleTimer);
      clearInterval(dealerTimer);
    };
  }, [auto, refresh, refreshPrices, runDeepScan]);

  const { models, btc, breadth, snipers } = React.useMemo(() => buildModelSet(bundles), [bundles]);
  const selected = React.useMemo(() => cryptoAsset(selectedId), [selectedId]);
  const selectedModel = models[selected.id] || null;
  const selectedBundle = bundles[selected.id] || null;
  const selectedSniper = selectedModel?.sniper || null;
  const ranked = React.useMemo(() => (
    Object.values(models)
      .filter(model => model.ready)
      .sort((a, b) => (b.confidence + Math.abs(b.score) * 0.35) - (a.confidence + Math.abs(a.score) * 0.35))
  ), [models]);
  const signalHistory = React.useMemo(() => {
    if (!selectedBundle?.candles?.length) return null;
    return replaySniper(selectedBundle.candles, { asset: selected, horizon: 24, step: 2, minScore: 64, lookback: 200 });
  }, [selectedBundle?.candles, selected]);

  React.useEffect(() => {
    const fresh = [];
    for (const plan of snipers) {
      if (plan.status === 'INVALID' || plan.status === 'LATE') continue;
      const levelKey = Number(plan.level?.price ?? plan.entry).toPrecision(6);
      const alertId = `${plan.id}:${plan.direction}:${plan.mode}:${levelKey}:${plan.status === 'LIVE' ? 'LIVE' : 'ARMED'}`;
      if (seenAlertsRef.current.has(alertId)) continue;
      seenAlertsRef.current.add(alertId);
      fresh.push({ ...plan, alertId, at: Date.now(), read: false });
    }
    if (!fresh.length) return;
    const batch = fresh.slice(0, 6);
    setAlerts(current => [...batch, ...current].slice(0, 40));
    if (notificationsEnabled && typeof Notification !== 'undefined') {
      for (const alert of batch.slice(0, 3)) {
        try {
          new Notification(`SNIPER ${alert.sym} ${alert.direction.toUpperCase()}`, {
            body: `Entry ${alert.entry} · stop ${alert.stop} · target ${alert.target} · score ${alert.score}`,
            tag: alert.alertId,
          });
        } catch {
          /* notifications can be blocked inside an iframe */
        }
      }
    }
  }, [snipers, notificationsEnabled]);

  const enableNotifications = React.useCallback(async () => {
    if (typeof Notification === 'undefined') return false;
    try {
      const permission = await Notification.requestPermission();
      const granted = permission === 'granted';
      setNotificationsEnabled(granted);
      return granted;
    } catch {
      return false;
    }
  }, []);

  const markAlertsRead = React.useCallback(() => {
    setAlerts(current => current.map(alert => ({ ...alert, read: true })));
  }, []);

  const clearAlerts = React.useCallback(() => {
    setAlerts([]);
  }, []);

  const select = React.useCallback(id => {
    setSelectedId(cryptoAsset(id).id);
  }, []);

  return {
    assets: CRYPTO_ASSETS,
    bundles,
    models,
    ranked,
    selected,
    selectedModel,
    selectedSniper,
    signalHistory,
    snipers,
    select,
    btc,
    breadth,
    phase,
    error,
    progress,
    deepProgress,
    deepScanning,
    lastUpdate,
    auto,
    setAuto,
    alerts,
    notificationsEnabled,
    notificationsSupported: typeof Notification !== 'undefined',
    enableNotifications,
    markAlertsRead,
    clearAlerts,
    refresh,
    refreshPrices,
    deepScan: () => runDeepScan(abortRef.current?.signal),
  };
}
