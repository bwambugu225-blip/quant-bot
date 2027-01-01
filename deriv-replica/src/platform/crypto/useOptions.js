import React from 'react';
import { fetchOptionChain } from './optionsProvider.js';
import { buildVolatilityStrategies, realizedVolatility, summarizeChain } from './optionsMath.js';

export function useOptions({ currency = 'BTC', candles = [] } = {}) {
  const [chainState, setChainState] = React.useState({
    phase: 'loading',
    chain: [],
    spot: null,
    summary: null,
    error: null,
    updatedAt: 0,
  });
  const [expiry, setExpiry] = React.useState(null);
  const abortRef = React.useRef(null);
  const mountedRef = React.useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const load = React.useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setChainState(current => ({
      ...current,
      phase: current.chain.length ? 'refreshing' : 'loading',
      error: null,
    }));
    try {
      const result = await fetchOptionChain(currency, { signal: controller.signal });
      if (!mountedRef.current || controller.signal.aborted) return;
      const summary = summarizeChain(result.rows, result.spot, Date.now());
      setChainState({
        phase: 'ready',
        chain: result.rows,
        spot: result.spot,
        summary,
        error: null,
        updatedAt: Date.now(),
      });
    } catch (error) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setChainState(current => ({
        ...current,
        phase: current.chain.length ? 'ready' : 'error',
        error: error?.message || 'Option chain unavailable',
      }));
    }
  }, [currency]);

  React.useEffect(() => {
    setExpiry(null);
    setChainState({ phase: 'loading', chain: [], spot: null, summary: null, error: null, updatedAt: 0 });
    load();
    const timer = setInterval(load, 30000);
    return () => {
      clearInterval(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  const summary = chainState.summary;
  const selectedExpiry = expiry && summary?.expiries.some(row => row.expiry === expiry)
    ? expiry
    : summary?.defaultExpiry || null;
  const realized = realizedVolatility(candles, { window: 168 });
  const model = React.useMemo(() => {
    if (!summary || !(chainState.spot > 0)) return null;
    return buildVolatilityStrategies({
      chain: chainState.chain,
      spot: chainState.spot,
      now: Date.now(),
      expiry: selectedExpiry,
      realizedVol: realized,
    });
  }, [chainState.chain, chainState.spot, summary, selectedExpiry, realized]);

  return {
    ...chainState,
    expiry: selectedExpiry,
    setExpiry,
    model,
    realizedVol: realized,
    refresh: load,
  };
}
