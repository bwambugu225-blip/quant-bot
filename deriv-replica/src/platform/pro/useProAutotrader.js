import React from 'react';
import { ProAutotrader, PRO_AUTOTRADER_DEFAULTS } from './autotrader.js';

const EMPTY = {
  armed: false,
  config: { ...PRO_AUTOTRADER_DEFAULTS },
  logs: [],
  trades: [],
  lastDecision: null,
  lastTrade: null,
  error: '',
  summary: { settled: 0, wins: 0, losses: 0, pnl: 0, winRate: null, open: 0 },
};

export function useProAutotrader(broker, input) {
  const ref = React.useRef(null);
  if (!ref.current) ref.current = new ProAutotrader(broker);
  const [state, setState] = React.useState(EMPTY);
  const inputRef = React.useRef(input);
  inputRef.current = input;
  const lastBarKey = React.useRef('');
  const timerRef = React.useRef(null);
  const accountRef = React.useRef(broker?.state?.accountId || null);

  const sync = React.useCallback(() => {
    const a = ref.current;
    setState({
      armed: a.armed,
      config: a.config,
      logs: a.logs,
      trades: a.trades,
      lastDecision: a.lastDecision,
      lastTrade: a.lastTrade,
      error: a._lastError || '',
      summary: a.summary(),
    });
  }, []);

  const arm = React.useCallback(config => {
    try {
      const result = ref.current.arm(config);
      lastBarKey.current = '';
      sync();
      return result;
    } catch (err) {
      setState(prev => ({ ...prev, error: err.message }));
      return { ok: false, error: err.message };
    }
  }, [sync]);

  const disarm = React.useCallback(() => {
    ref.current.disarm();
    sync();
  }, [sync]);

  const reset = React.useCallback(() => {
    ref.current.reset();
    sync();
  }, [sync]);

  const setConfig = React.useCallback(config => {
    ref.current.setConfig(config);
    sync();
  }, [sync]);

  const scanNow = React.useCallback(() => {
    const latest = inputRef.current;
    const closed = latest.candles.length > 1 ? latest.candles.slice(0, -1) : latest.candles;
    const result = ref.current.scan({ ...latest, candles: closed });
    sync();
    return result;
  }, [sync]);

  React.useEffect(() => {
    if (!state.armed) return;
    const closed = input.candles.length > 1 ? input.candles.slice(0, -1) : input.candles;
    const key = closed.length
      ? `${input.symbol}:${input.timeframeId}:${closed.length}:${closed[closed.length - 1]?.timestamp}`
      : '';
    if (!key || key === lastBarKey.current) return;
    lastBarKey.current = key;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const latest = inputRef.current;
      const latestClosed = latest.candles.length > 1 ? latest.candles.slice(0, -1) : latest.candles;
      ref.current.scan({ ...latest, candles: latestClosed });
      sync();
    }, 700);
  }, [state.armed, input.candles, input.symbol, input.timeframeId, sync]);

  React.useEffect(() => {
    if (!state.armed) return;
    if (!broker?.state?.auth) {
      ref.current.disarm('Broker disconnected — autotrader halted');
      sync();
    }
  }, [broker?.state?.auth, state.armed, sync]);

  React.useEffect(() => {
    const next = broker?.state?.accountId || null;
    if (state.armed && accountRef.current && next && next !== accountRef.current) {
      ref.current.disarm('Account changed — autotrader halted');
      sync();
    }
    accountRef.current = next;
  }, [broker?.state?.accountId, state.armed, sync]);

  React.useEffect(() => {
    if (!state.armed) return;
    sync();
  }, [broker?.state?.positions, state.armed, sync]);

  React.useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  return {
    ...state,
    arm,
    disarm,
    reset,
    scanNow,
    setConfig,
  };
}
