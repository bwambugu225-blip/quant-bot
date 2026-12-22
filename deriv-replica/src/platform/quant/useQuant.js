import React from 'react';
import { buildProDecision } from '../pro/decision.js';
import { buildAppContext, executeQuantTool } from './quantTools.js';

const STORAGE_KEY = 'apex_quant_config_v1';
const MAX_TOOL_ROUNDS = 3;

export const QUANT_DEFAULT_CONFIG = Object.freeze({
  mode: 'watch', // 'watch' | 'trade'
  stake: 1,
  minConfidence: 76,
  minEdge: 0.04,
  maxTrades: 5,
  maxSessionLoss: 5,
  cooldownSec: 60,
  intervalSec: 20,
  allowReal: false,
});

function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...QUANT_DEFAULT_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      ...QUANT_DEFAULT_CONFIG,
      ...parsed,
      // Always require session-explicit confirmation for real money
      allowReal: false,
    };
  } catch {
    return { ...QUANT_DEFAULT_CONFIG };
  }
}

function saveConfig(cfg) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...cfg, allowReal: false }));
  } catch { /* storage may be blocked */ }
}

function makeMsg(role, text, extra = {}) {
  return {
    id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    role,
    text,
    at: Date.now(),
    ...extra,
  };
}

export function useQuant(app) {
  const [open, setOpen] = React.useState(false);
  const [tab, setTab] = React.useState('chat');
  const [config, setConfigState] = React.useState(loadConfig);
  const [armed, setArmed] = React.useState(false);
  const [armedAt, setArmedAt] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [unread, setUnread] = React.useState(0);
  const [checksRun, setChecksRun] = React.useState(0);
  const [lastCheckAt, setLastCheckAt] = React.useState(0);
  const [lastDecision, setLastDecision] = React.useState(null);
  const [trades, setTrades] = React.useState([]);
  const [actions, setActions] = React.useState([]);
  const [messages, setMessages] = React.useState(() => [
    makeMsg(
      'assistant',
      'I’m Quant. I can inspect the live chart, market structure microanalysis, indicators, multi-timeframe alignment, and broker positions—and operate any control in the workspace. Ask me anything or arm Watch mode to monitor the market.',
    ),
  ]);

  const appRef = React.useRef(app);
  appRef.current = app;
  const configRef = React.useRef(config);
  configRef.current = config;
  const openRef = React.useRef(open);
  openRef.current = open;
  const armedRef = React.useRef(armed);
  armedRef.current = armed;
  const armedAtRef = React.useRef(armedAt);
  armedAtRef.current = armedAt;
  const busyRef = React.useRef(false);
  const lastTradeAtRef = React.useRef(0);
  const lastSignatureRef = React.useRef('');
  const tradesRef = React.useRef(trades);
  tradesRef.current = trades;
  const messagesRef = React.useRef(messages);
  messagesRef.current = messages;

  const pushAction = React.useCallback((name, args, result, source = 'chat') => {
    const entry = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      args,
      ok: Boolean(result?.ok),
      message: result?.message || '',
      source,
      at: Date.now(),
    };
    setActions(prev => [entry, ...prev].slice(0, 80));
  }, []);

  const pushMessage = React.useCallback((msg) => {
    setMessages(prev => [...prev.slice(-49), msg]);
    if (!openRef.current && msg.role === 'assistant') {
      setUnread(u => u + 1);
    }
  }, []);

  const setConfig = React.useCallback(patch => {
    setConfigState(prev => {
      const next = { ...prev, ...patch };
      saveConfig(next);
      return next;
    });
  }, []);

  const disarm = React.useCallback((reason = '') => {
    setArmed(false);
    armedRef.current = false;
    if (reason) {
      pushAction('quant_watch', { armed: false }, { ok: true, message: reason }, 'watch');
    }
  }, [pushAction]);

  const arm = React.useCallback((patch = {}) => {
    const nextCfg = { ...configRef.current, ...patch };
    const brokerState = appRef.current?.broker?.state;
    if (nextCfg.mode === 'trade') {
      if (!brokerState?.auth) {
        return { ok: false, message: 'Connect and authorize a Deriv account in the Broker panel before arming Auto-Trade.' };
      }
      if (brokerState.accountType === 'real' && !nextCfg.allowReal) {
        return { ok: false, message: 'Confirm real-money trading before arming Quant Auto-Trade on a real account.' };
      }
    }
    setConfigState(nextCfg);
    saveConfig(nextCfg);
    const now = Date.now();
    setArmed(true);
    setArmedAt(now);
    armedRef.current = true;
    armedAtRef.current = now;
    lastSignatureRef.current = '';
    setError('');
    const label = nextCfg.mode === 'trade'
      ? `Armed Quant Auto-Trade (${nextCfg.stake} ${brokerState?.currency || 'USD'} · ≥${nextCfg.minConfidence}% conf · ≥${Math.round(nextCfg.minEdge * 100)}% EV)`
      : `Armed Quant Watch mode (checking every ${nextCfg.intervalSec}s)`;
    pushAction('quant_watch', { armed: true, mode: nextCfg.mode }, { ok: true, message: label }, 'watch');
    return { ok: true, message: label };
  }, [pushAction]);

  const quantApi = React.useMemo(() => ({
    get armed() { return armedRef.current; },
    get config() { return configRef.current; },
    get trades() { return tradesRef.current; },
    checksRun,
    arm,
    disarm,
  }), [arm, checksRun, disarm]);

  // Roll back pending trade counters when broker rejects a Quant proposal asynchronously.
  React.useEffect(() => {
    const b = app?.broker?.broker;
    if (!b?.subscribe) return undefined;
    return b.subscribe((_state, event, payload) => {
      if ((event === 'proposal-error' || event === 'buy-error') && payload?.order?.source === 'quant') {
        lastTradeAtRef.current = 0;
        setTrades(prev => prev.slice(1));
        pushAction('broker_reject', { symbol: payload.order.symbol }, { ok: false, message: payload.message || 'Order rejected' }, 'broker');
      }
    });
  }, [app?.broker?.broker, pushAction]);

  // Auto-disarm on logout or account change for safety.
  const accountId = app?.broker?.state?.accountId || null;
  const prevAccountRef = React.useRef(accountId);
  React.useEffect(() => {
    if (prevAccountRef.current !== accountId) {
      prevAccountRef.current = accountId;
      if (armedRef.current) disarm('Disarmed automatically after account switch.');
    }
  }, [accountId, disarm]);

  React.useEffect(() => {
    if (armed && config.mode === 'trade' && !app?.broker?.state?.auth) {
      disarm('Disarmed because the trading socket disconnected.');
    }
  }, [armed, config.mode, app?.broker?.state?.auth, disarm]);

  const callServer = React.useCallback(async payload => {
    const resp = await fetch('/api/quant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    let data = null;
    try { data = await resp.json(); } catch { data = null; }
    if (!resp.ok || !data?.ok) {
      throw new Error(data?.error || `Quant request failed (${resp.status}).`);
    }
    return data;
  }, []);

  const runTurn = React.useCallback(async ({ text, mode = 'chat', prob = null, minEdge = null }) => {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    setError('');
    const executed = [];

    try {
      const fullApp = { ...appRef.current, quant: quantApi };
      const context = buildAppContext(fullApp);
      const history = mode === 'chat'
        ? messagesRef.current.filter(m => m.role === 'user' || m.role === 'assistant').slice(-10).map(m => ({ role: m.role, text: m.text }))
        : [];

      let res = await callServer({ mode, message: text, history, context });
      let round = 0;

      while (res.functionCalls?.length && round < MAX_TOOL_ROUNDS) {
        round += 1;
        const resultSteps = [];
        for (const call of res.functionCalls) {
          const outcome = await executeQuantTool(call, { ...appRef.current, quant: quantApi }, {
            source: mode,
            prob,
            minEdge,
            onTradePlaced: trade => {
              lastTradeAtRef.current = Date.now();
              setTrades(prev => [trade, ...prev].slice(0, 40));
            },
          });
          executed.push({ name: call.name, ok: outcome.ok, message: outcome.message });
          pushAction(call.name, call.arguments, outcome, mode);
          resultSteps.push({
            call_id: call.id,
            name: call.name,
            result: outcome,
          });
        }

        const nextContext = buildAppContext({ ...appRef.current, quant: quantApi });
        res = await callServer({
          mode: 'tool_result',
          userTurnInput: res.userTurnInput,
          priorSteps: res.steps,
          toolResults: resultSteps,
          context: nextContext,
        });
      }

      const replyText = (res.text || '').trim() || (executed.length ? executed.map(e => e.message).join(' ') : 'Done.');
      pushMessage(makeMsg('assistant', replyText, { actions: executed, source: mode }));
      return { ok: true, text: replyText, actions: executed };
    } catch (err) {
      const msg = err?.message || 'Quant encountered an error.';
      setError(msg);
      if (mode === 'chat') {
        pushMessage(makeMsg('assistant', `Error: ${msg}`, { isError: true }));
      }
      pushAction('quant_error', { mode }, { ok: false, message: msg }, mode);
      return { ok: false, error: msg };
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [callServer, pushAction, pushMessage, quantApi]);

  const sendMessage = React.useCallback(async text => {
    const clean = String(text || '').trim();
    if (!clean) return;
    pushMessage(makeMsg('user', clean));
    await runTurn({ text: clean, mode: 'chat' });
  }, [pushMessage, runTurn]);

  const runWatchCheck = React.useCallback(async () => {
    if (!armedRef.current || busyRef.current) return;
    const latest = appRef.current;
    const cfg = configRef.current;
    const d = latest?.d;
    const broker = latest?.broker;
    setChecksRun(c => c + 1);
    setLastCheckAt(Date.now());

    // Enforce session trade cap & loss cap before consulting the model.
    if (cfg.mode === 'trade') {
      const settled = (broker?.state?.positions || []).filter(p => p.source === 'quant' && p.closedAt && p.closedAt >= armedAtRef.current);
      const pnl = settled.reduce((s, p) => s + Number(p.profit || 0), 0);
      if (settled.length && pnl <= -Math.abs(cfg.maxSessionLoss)) {
        disarm(`Session loss cap reached (${pnl.toFixed(2)}).`);
        pushMessage(makeMsg('assistant', `Quant Watch disarmed: session loss cap reached (${pnl.toFixed(2)}).`, { source: 'watch' }));
        return;
      }
      if (tradesRef.current.length >= cfg.maxTrades) {
        disarm(`Session trade cap reached (${cfg.maxTrades}).`);
        pushMessage(makeMsg('assistant', `Quant Watch disarmed: trade cap reached (${cfg.maxTrades}).`, { source: 'watch' }));
        return;
      }
      if (broker?.broker?.openPositions?.().length) {
        setLastDecision({ state: 'waiting', reason: 'Open position active — waiting for settlement.' });
        return;
      }
      if (Date.now() - lastTradeAtRef.current < (Number(cfg.cooldownSec) || 60) * 1000) {
        setLastDecision({ state: 'cooldown', reason: 'Respecting post-trade cooldown.' });
        return;
      }
    }

    if (!d?.analysis?.confluence || !(Number(d?.lastPrice) > 0)) {
      setLastDecision({ state: 'warming', reason: 'Waiting for chart bars & analysis.' });
      return;
    }

    // Fast local deterministic pre-screen so we only invoke Gemini on meaningful setups.
    const decision = buildProDecision({
      analysis: d.analysis,
      multi: d.multi,
      symbolInfo: d.symbolInfo,
      lastPrice: d.lastPrice,
      decimals: d.decimals,
      timeframeId: d.timeframeId,
      minConfidence: cfg.minConfidence,
      minEdge: cfg.minEdge,
      bounds: broker?.cachedTouchBounds?.(d.symbol) || null,
    });

    const pa = d.analysis.pa;
    const notableEvent = Boolean(pa?.bos?.fresh || pa?.choch?.fresh || pa?.liquidityPools?.recentSweep);
    const actionable = decision.action === 'trade';
    const sig = `${d.symbol}:${d.timeframeId}:${decision.action}:${decision.label || ''}:${decision.confidence}:${pa?.bos?.level || ''}:${pa?.liquidityPools?.recentSweep?.kind || ''}`;

    if (!actionable && !(cfg.mode === 'watch' && notableEvent)) {
      setLastDecision({
        state: 'standing_aside',
        symbol: d.symbol,
        confidence: decision.confidence,
        reason: `Standing aside on ${d.symbol} (${decision.confidence}% conf, ${decision.reason}).`,
      });
      return;
    }

    if (sig === lastSignatureRef.current) return;
    lastSignatureRef.current = sig;

    setLastDecision({
      state: 'evaluating',
      symbol: d.symbol,
      confidence: decision.confidence,
      reason: actionable
        ? `Evaluating ${decision.label} on ${d.symbol} (${decision.confidence}% conf, ${(decision.ev * 100).toFixed(1)}% EV)…`
        : `Reviewing fresh structure event on ${d.symbol}…`,
    });

    const prompt = actionable
      ? `Watch mode (${cfg.mode}) detected a qualifying candidate on ${d.symbol} (${d.timeframeId}): ${decision.label}, barrierPct=${decision.barrierPct}, duration=${decision.duration}, unit=${decision.unit}, confidence=${decision.confidence}%, modelledProb=${(decision.prob * 100).toFixed(1)}%, EV=${(decision.ev * 100).toFixed(1)}%, stake=${cfg.stake}. Verify microstructure, dealing range, S/R clearance, and warnings. ${cfg.mode === 'trade' ? 'Only call place_touch_trade if everything checks out.' : 'Do NOT call place_touch_trade in watch mode; summarize the setup or add an alert if helpful.'}`
      : `Watch mode noticed a fresh structure event on ${d.symbol} (${d.timeframeId}): BOS=${pa?.bos?.fresh ? pa.bos.dir : 'none'}, CHOCH=${pa?.choch?.fresh ? pa.choch.dir : 'none'}, sweep=${pa?.liquidityPools?.recentSweep?.kind || 'none'}. Give a 2-sentence heads-up (do not trade).`;

    const result = await runTurn({
      text: prompt,
      mode: 'watch',
      prob: actionable ? decision.prob : null,
      minEdge: actionable ? cfg.minEdge : null,
    });

    if (result?.ok) {
      setLastDecision({
        state: result.actions?.some(a => a.name === 'place_touch_trade' && a.ok) ? 'traded' : 'alerted',
        symbol: d.symbol,
        confidence: decision.confidence,
        reason: result.text,
      });
    } else if (result?.error) {
      setLastDecision({ state: 'error', symbol: d.symbol, reason: result.error });
    }
  }, [disarm, pushMessage, runTurn]);

  React.useEffect(() => {
    if (!armed) return undefined;
    const ms = Math.max(15, Number(config.intervalSec) || 20) * 1000;
    const kickoff = setTimeout(runWatchCheck, 1500);
    const id = setInterval(runWatchCheck, ms);
    return () => {
      clearTimeout(kickoff);
      clearInterval(id);
    };
  }, [armed, config.intervalSec, runWatchCheck]);

  const toggleOpen = React.useCallback(() => {
    setOpen(prev => {
      const next = !prev;
      if (next) setUnread(0);
      return next;
    });
  }, []);

  const clearChat = React.useCallback(() => {
    setMessages([makeMsg('assistant', 'Chat cleared. I can still see the live workspace and execute any action you ask for.')]);
    setError('');
  }, []);

  return {
    open,
    setOpen: v => {
      setOpen(Boolean(v));
      if (v) setUnread(0);
    },
    toggleOpen,
    tab,
    setTab,
    config,
    setConfig,
    armed,
    arm,
    disarm,
    busy,
    error,
    unread,
    checksRun,
    lastCheckAt,
    lastDecision,
    trades,
    actions,
    messages,
    sendMessage,
    clearChat,
    runWatchCheck,
    quantApi,
  };
}
