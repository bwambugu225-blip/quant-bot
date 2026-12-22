import React from 'react';
import { PineAutomation } from './automation.js';

const EMPTY = {
  armed: false,
  config: { name: 'Pine strategy', mode: 'touch', stake: 1, maxTrades: 5, allowReal: false },
  logs: [],
  lastSignal: null,
  lastTrade: null,
  trades: [],
  error: '',
};

export function usePineAutomation(broker, input) {
  const automationRef = React.useRef(null);
  if (!automationRef.current) automationRef.current = new PineAutomation(broker);
  const [state, setState] = React.useState(EMPTY);
  const lastBarKey = React.useRef('');
  const timerRef = React.useRef(null);
  const inputRef = React.useRef(input);
  inputRef.current = input;

  const sync = React.useCallback(() => {
    const a = automationRef.current;
    setState({
      armed: a.armed,
      config: a.config,
      logs: a.logs,
      lastSignal: a.lastSignal,
      lastTrade: a.lastTrade,
      trades: a.trades,
      error: a._lastError || '',
    });
  }, []);

  const arm = React.useCallback(({ script, config }) => {
    try {
      automationRef.current.arm({ script, config });
      lastBarKey.current = '';
      sync();
      return { ok: true };
    } catch (err) {
      setState(prev => ({ ...prev, error: err.message }));
      return { ok: false, error: err.message };
    }
  }, [sync]);

  const disarm = React.useCallback(() => {
    automationRef.current.disarm();
    sync();
  }, [sync]);

  const reset = React.useCallback(() => {
    automationRef.current.reset();
    sync();
  }, [sync]);

  const scanNow = React.useCallback(() => {
    const result = automationRef.current.scan(input);
    sync();
    return result;
  }, [input, sync]);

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
      automationRef.current.scan({ ...latest, candles: latestClosed });
      sync();
    }, 800);
  }, [state.armed, input.candles, input.symbol, input.timeframeId, sync]);

  React.useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  React.useEffect(() => {
    if (!automationRef.current.armed) return;
    if (!broker?.state?.auth) {
      automationRef.current.disarm();
      sync();
    }
  }, [broker?.state?.auth, sync]);

  React.useEffect(() => {
    if (!automationRef.current.armed) return;
    automationRef.current.disarm();
    sync();
  }, [broker?.state?.accountId, sync]);

  return {
    ...state,
    arm,
    disarm,
    reset,
    scanNow,
    setScript: script => { automationRef.current.script = script; },
    setConfig: config => { automationRef.current.config = { ...automationRef.current.config, ...config }; sync(); },
  };
}
