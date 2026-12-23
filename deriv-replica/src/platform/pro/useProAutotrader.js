import React from 'react';
import { ProAutotrader, PRO_AUTOTRADER_DEFAULTS } from './autotrader.js';
import { PRO_SCAN_DEFAULTS, scanMarkets, scanUniverse } from './scanner.js';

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

const EMPTY_SCAN = {
  at: 0,
  timeframeId: '5m',
  total: 0,
  scanned: 0,
  attempted: 0,
  skipped: 0,
  qualified: 0,
  rows: [],
  ranked: [],
  first: null,
  best: null,
  errors: [],
  scanning: false,
  error: '',
};

export function useProAutotrader(broker, input) {
  const ref = React.useRef(null);
  if (!ref.current) ref.current = new ProAutotrader(broker);
  const [state, setState] = React.useState(EMPTY);
  const [scan, setScan] = React.useState(EMPTY_SCAN);
  const inputRef = React.useRef(input);
  inputRef.current = input;
  const scanningRef = React.useRef(false);
  const mountedRef = React.useRef(true);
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

  const runScan = React.useCallback(async () => {
    const latest = inputRef.current;
    if (!latest.feed || !latest.symbols?.length) return null;
    if (scanningRef.current) return null;
    scanningRef.current = true;
    const universe = scanUniverse(latest.symbols);
    setScan(prev => ({
      ...prev,
      scanning: true,
      error: '',
      timeframeId: latest.timeframeId,
      total: universe.length,
      scanned: 0,
      attempted: 0,
      skipped: 0,
      errors: [],
    }));
    try {
      const result = await scanMarkets({
        feed: latest.feed,
        symbols: universe,
        timeframeId: latest.timeframeId,
        count: PRO_SCAN_DEFAULTS.count,
        mode: ref.current.config.mode,
        minConfidence: Math.min(65, Number(ref.current.config.minConfidence) || 65),
        minEdge: Math.min(0.03, Number(ref.current.config.minEdge) || 0.03),
        gapMs: PRO_SCAN_DEFAULTS.gapMs,
        shouldStop: () => !mountedRef.current || (!ref.current.armed && !inputRef.current.enabled),
        onProgress: progress => {
          if (!mountedRef.current) return;
          setScan(prev => ({ ...prev, ...progress, error: '', timeframeId: latest.timeframeId }));
        },
        onQualified: row => {
          if (!ref.current.armed) return;
          const minConfidence = Number(ref.current.config.minConfidence) || 0;
          const minEdge = Number(ref.current.config.minEdge) || 0;
          if (row.decision.confidence < minConfidence || (row.decision.ev != null && row.decision.ev < minEdge)) return;
          ref.current.considerEdge(row);
          sync();
        },
      });
      if (!mountedRef.current) return result;
      setScan(result);
      if (ref.current.armed) {
        ref.current.considerScan(result);
        sync();
      }
      return result;
    } catch (err) {
      if (mountedRef.current) {
        setScan(prev => ({ ...prev, scanning: false, error: err.message || 'All-market scan failed' }));
      }
      return null;
    } finally {
      scanningRef.current = false;
    }
  }, [sync]);

  const arm = React.useCallback(config => {
    try {
      const result = ref.current.arm(config);
      sync();
      if (result.ok) runScan();
      return result;
    } catch (err) {
      setState(prev => ({ ...prev, error: err.message }));
      return { ok: false, error: err.message };
    }
  }, [runScan, sync]);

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

  const scanNow = React.useCallback(() => runScan(), [runScan]);

  const symbolsReady = input.symbols?.length || 0;
  const active = !!input.enabled || state.armed;

  React.useEffect(() => {
    if (!active || !symbolsReady) return undefined;
    runScan();
    const id = setInterval(runScan, 15000);
    return () => clearInterval(id);
  }, [active, symbolsReady, input.timeframeId, runScan]);

  React.useEffect(() => {
    if (state.armed) runScan();
  }, [state.armed, runScan]);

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

  React.useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  return {
    ...state,
    scan,
    arm,
    disarm,
    reset,
    scanNow,
    setConfig,
  };
}
