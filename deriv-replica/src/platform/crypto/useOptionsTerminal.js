import React from 'react';
import { fetchOptionChain } from './optionsProvider.js';
import { fetchMarketCandles } from './cryptoCandles.js';
import { marketById } from './marketCatalog.js';
import { analyzeSellOpportunities } from './optionsQuant.js';
import { fetchCryptoOrderflow, analyzeOrderFlow } from './orderflow.js';

const STORE_KEY = 'apex_options_terminal_v2';

function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
  } catch {
    return {};
  }
}

export function useOptionsTerminal() {
  const prefs = React.useMemo(readPrefs, []);
  const initialMicro = prefs.micro !== false;
  const initialMarket = marketById(prefs.currency)?.source === 'deribit' ? marketById(prefs.currency).id : 'BTC';
  const [currency, setCurrency] = React.useState(initialMarket);
  const [timeframe, setTimeframe] = React.useState(initialMicro && prefs.timeframe === '1D' ? '15m' : prefs.timeframe || '15m');
  const [micro, setMicro] = React.useState(initialMicro);
  const setSmallTimeframe = React.useCallback(value => {
    setMicro(Boolean(value));
    if (value && timeframe === '1D') setTimeframe('15m');
  }, [timeframe]);
  const [eventChecked, setEventChecked] = React.useState(Boolean(prefs.eventChecked));
  const [cashSecured, setCashSecured] = React.useState(prefs.cashSecured !== false);
  const [covered, setCovered] = React.useState(Boolean(prefs.covered));
  const [riskBudget, setRiskBudget] = React.useState(Number(prefs.riskBudget) || 5000);
  const [expiry, setExpiry] = React.useState(null);
  const [state, setState] = React.useState({
    phase: 'loading',
    chain: [],
    spot: null,
    dvol: [],
    trades: [],
    candles: [],
    modelCandles: [],
    dailyCandles: [],
    error: null,
    updatedAt: 0,
  });
  const abortRef = React.useRef(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  React.useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        currency, timeframe, eventChecked, cashSecured, covered, riskBudget, micro,
      }));
    } catch { /* storage can be blocked */ }
  }, [currency, timeframe, eventChecked, cashSecured, covered, riskBudget, micro]);

  const load = React.useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState(current => ({
      ...current,
      phase: current.chain.length ? 'refreshing' : 'loading',
      error: null,
    }));
    try {
      const [chain, candles, modelCandles, daily, tape] = await Promise.all([
        fetchOptionChain(currency, { signal: controller.signal }),
        fetchMarketCandles(currency, timeframe, { signal: controller.signal, limit: 300 }),
        fetchMarketCandles(currency, '1H', { signal: controller.signal, limit: 300 }),
        fetchMarketCandles(currency, '1D', { signal: controller.signal, limit: 120 }).catch(() => []),
        fetchCryptoOrderflow(currency, { signal: controller.signal }).catch(() => null),
      ]);
      if (!mountedRef.current || controller.signal.aborted) return;
      setState({
        phase: 'ready',
        chain: chain.rows,
        spot: chain.spot,
        dvol: chain.dvol || [],
        trades: tape?.trades || [],
        candles,
        modelCandles,
        dailyCandles: daily,
        error: null,
        updatedAt: Date.now(),
      });
    } catch (error) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setState(current => ({
        ...current,
        phase: current.chain.length ? 'ready' : 'error',
        error: error?.message || 'Options feed unavailable',
      }));
    }
  }, [currency, timeframe]);

  React.useEffect(() => {
    setExpiry(null);
  }, [currency, timeframe, micro]);

  React.useEffect(() => {
    setState({ phase: 'loading', chain: [], spot: null, dvol: [], trades: [], candles: [], modelCandles: [], dailyCandles: [], error: null, updatedAt: 0 });
    load();
    const timer = setInterval(load, 20000);
    return () => {
      clearInterval(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  const signal = React.useMemo(() => analyzeSellOpportunities({
    chain: state.chain,
    spot: state.spot,
    now: state.updatedAt || Date.now(),
    expiry,
    candles: state.modelCandles.length ? state.modelCandles : state.candles,
    marketCandles: state.candles,
    dailyCandles: state.dailyCandles,
    dvol: state.dvol,
    cashSecured,
    covered,
    eventChecked,
    riskBudget,
    timeframe,
    micro,
  }), [state.chain, state.spot, state.updatedAt, state.modelCandles, state.candles, state.dailyCandles, state.dvol, expiry, cashSecured, covered, eventChecked, riskBudget, timeframe, micro]);

  const orderflow = React.useMemo(() => analyzeOrderFlow({
    trades: state.trades,
    chain: state.chain,
    spot: state.spot,
    now: state.updatedAt || Date.now(),
  }), [state.trades, state.chain, state.spot, state.updatedAt]);

  const selectedExpiry = expiry && signal?.summary?.expiries?.some(row => row.expiry === expiry)
    ? expiry
    : signal?.expiry || signal?.summary?.defaultExpiry || null;

  return {
    ...state,
    currency,
    market: marketById(currency),
    setCurrency,
    timeframe,
    setTimeframe,
    micro,
    setMicro: setSmallTimeframe,
    expiry: selectedExpiry,
    setExpiry,
    eventChecked,
    setEventChecked,
    cashSecured,
    setCashSecured,
    covered,
    setCovered,
    riskBudget,
    setRiskBudget,
    signal,
    orderflow,
    refresh: load,
  };
}
