import React from 'react';
import Chart, { OVERLAY_DEFS } from './components/Chart.jsx';
import Watchlist from './components/Watchlist.jsx';
import TradePanel from './components/TradePanel.jsx';
import QuickTrade from './components/QuickTrade.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import StatusBar from './components/StatusBar.jsx';
import { Modal, LoginModal, IndicatorPicker, Logs } from './components/Modals.jsx';
import { useTerminal } from './lib/useTerminal.js';
import {
  SYMBOLS, symbolInfo, pipSize, barrierDecimals, defaultTouchPct, modesFor,
  multiplierPresets, touchPresets,
} from './lib/symbols.js';
import { barrierFromPercent, multiplierLimitFromPrices } from './lib/contracts.js';
import { pendingSpec, pendingTriggerPrice, validatePendingOrder } from './lib/pendingOrders.js';
import { TIMEFRAMES, TICK_BAR_SIZES } from './lib/marketStore.js';
import { DEFAULT_RIGHT_PAD, RIGHT_PAD_PRESETS, normalizeRightPad } from './lib/chartView.js';
import { studyKey, defaultStudy } from './lib/studies.js';
import { analyzePriceAction } from './lib/priceAction.js';
import { CURRENCY, DEFAULT_STAKE, DISPLAY_CURRENCIES, money, venueMin } from './lib/format.js';
import { analyzeWithFallback } from './lib/aiEngine.js';
import { AI_AUTO_DEFAULTS, aiTouchPlan, normalizeAiAuto } from './lib/aiTrader.js';
import { rankSetups } from './lib/marketWatch.js';

const CHART_MODES = [['candles', 'Candles'], ['heiken', 'Heikin'], ['line', 'Line'], ['area', 'Area']];
const DRAW_TOOLS = [
  ['cursor', '↖', 'Cursor / pan'],
  ['hline', '─', 'Horizontal line'],
  ['trend', '╱', 'Trend line'],
  ['longbox', '▭', 'Long position box (TP above, SL below)'],
  ['shortbox', '▯', 'Short position box (TP below, SL above)'],
];
const DRAW_KEY = 'deriv_chart_drawings';
const WATCH_KEY = 'synth_watch_open';
const CURRENCY_KEY = 'synth_display_currency';
const AI_AUTO_KEY = 'synth_ai_auto';
const RIGHT_PAD_KEY = 'deriv_chart_right_pad';

function loadDrawings() {
  try { const raw = localStorage.getItem(DRAW_KEY); return raw ? JSON.parse(raw) : {}; } catch (e) { return {}; }
}
function loadWatch() {
  try { return localStorage.getItem(WATCH_KEY) === '1'; } catch (e) { return false; }
}
function loadCurrency() {
  try {
    const c = localStorage.getItem(CURRENCY_KEY);
    return DISPLAY_CURRENCIES.includes(c) ? c : CURRENCY;
  } catch (e) { return CURRENCY; }
}
function loadRightPad() {
  try {
    const raw = localStorage.getItem(RIGHT_PAD_KEY);
    return raw == null ? DEFAULT_RIGHT_PAD : normalizeRightPad(raw);
  } catch (e) { return DEFAULT_RIGHT_PAD; }
}
function loadAiAuto() {
  try {
    const raw = localStorage.getItem(AI_AUTO_KEY);
    return normalizeAiAuto(raw ? JSON.parse(raw) : AI_AUTO_DEFAULTS);
  } catch (e) { return normalizeAiAuto(AI_AUTO_DEFAULTS); }
}

export default function App() {
  const { terminal, client, state, tick, logs, toast, health, login, loginWithOAuth, logout, switchAccount } = useTerminal();

  const [barSource, setBarSource] = React.useState('time');    // time | tickbar | tick
  const [tickSize, setTickSize] = React.useState(10);
  const [chartMode, setChartMode] = React.useState('candles');
  const [overlays, setOverlays] = React.useState(['ema9', 'ema21']);
  const [studies, setStudies] = React.useState([]);
  const [tool, setTool] = React.useState('cursor');
  const [drawingsBySym, setDrawingsBySym] = React.useState(loadDrawings);
  const [watchOpen, setWatchOpen] = React.useState(loadWatch);
  const [displayCurrency, setDisplayCurrency] = React.useState(loadCurrency);
  const [rightPad, setRightPad] = React.useState(loadRightPad);
  const [pendingConfirm, setPendingConfirm] = React.useState(null);
  const [showInsight, setShowInsight] = React.useState(true);
  const [barrier, setBarrier] = React.useState(null);
  const [barrierLocked, setBarrierLocked] = React.useState(false);
  const [pickBarrier, setPickBarrier] = React.useState(false);
  const [indOpen, setIndOpen] = React.useState(false);
  const [loginOpen, setLoginOpen] = React.useState(false);
  const [logOpen, setLogOpen] = React.useState(false);
  const [chartFull, setChartFull] = React.useState(false);
  const [stakeQuote, setStakeQuote] = React.useState(DEFAULT_STAKE);
  const [tradeMode, setTradeMode] = React.useState('touch');
  const [multiplier, setMultiplier] = React.useState(100);
  const [touchDuration, setTouchDuration] = React.useState(2);
  const [touchUnit, setTouchUnit] = React.useState('m');
  const [autoBox, setAutoBox] = React.useState(true);
  const [aiAuto, setAiAuto] = React.useState(loadAiAuto);
  const [aiTrades, setAiTrades] = React.useState(0);
  const [aiLastTradeAt, setAiLastTradeAt] = React.useState(0);
  const [aiWatch, setAiWatch] = React.useState([]);
  const aiLastInsightRef = React.useRef(null);
  const [chatOpen, setChatOpen] = React.useState(false);
  const [mobileTab, setMobileTab] = React.useState('chart'); // chart | trade | markets | ai
  const [isOnline, setIsOnline] = React.useState(() => (typeof navigator !== 'undefined' ? navigator.onLine !== false : true));
  const [ai, setAi] = React.useState({
    status: 'idle',
    insight: null,
    error: null,
    at: null,
    provider: 'gemini',
  });

  const symbol = state?.selectedSymbol || 'R_75';
  const info = symbolInfo(symbol);
  const tf = state?.selectedTf || '5s';
  const assistantMarketRef = React.useRef(symbol);
  React.useEffect(() => { assistantMarketRef.current = symbol; }, [symbol]);

  const drawings = drawingsBySym[symbol] || [];
  React.useEffect(() => {
    try { localStorage.setItem(DRAW_KEY, JSON.stringify(drawingsBySym)); } catch (e) { /* storage may be blocked */ }
  }, [drawingsBySym]);
  React.useEffect(() => {
    try { localStorage.setItem(WATCH_KEY, watchOpen ? '1' : '0'); } catch (e) { /* storage may be blocked */ }
  }, [watchOpen]);
  React.useEffect(() => {
    try { localStorage.setItem(CURRENCY_KEY, displayCurrency); } catch (e) { /* storage may be blocked */ }
  }, [displayCurrency]);
  React.useEffect(() => {
    try { localStorage.setItem(AI_AUTO_KEY, JSON.stringify({ ...aiAuto, enabled: false })); } catch (e) { /* storage may be blocked */ }
  }, [aiAuto]);
  React.useEffect(() => {
    try { localStorage.setItem(RIGHT_PAD_KEY, String(rightPad)); } catch (e) { /* storage may be blocked */ }
  }, [rightPad]);
  React.useEffect(() => {
    const onNet = () => {
      const online = navigator.onLine !== false;
      setIsOnline(online);
      aiSigRef.current = '';
    };
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    return () => {
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
    };
  }, []);

  // A barrier belongs to the market it was placed against.
  React.useEffect(() => { setBarrier(null); setBarrierLocked(false); setPickBarrier(false); }, [symbol]);
  React.useEffect(() => {
    const first = touchPresets(symbol)[0];
    setTouchDuration(first[0]);
    setTouchUnit(first[1]);
  }, [symbol]);

  React.useEffect(() => {
    if (!chartFull) return undefined;
    const onKey = e => { if (e.key === 'Escape') setChartFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chartFull]);

  const candles = React.useMemo(() => {
    if (barSource === 'tick') {
      const { times, prices } = terminal.store.ticks(symbol);
      const n = Math.min(times.length, prices.length);
      const from = Math.max(0, n - 600);
      const out = [];
      for (let i = from; i < n; i++) {
        const p = prices[i];
        out.push({ epoch: times[i], open: p, high: p, low: p, close: p, ticks: 1, volume: 1 });
      }
      return out;
    }
    if (barSource === 'tickbar') return terminal.store.tickBars(symbol, tickSize);
    return terminal.store.candles(symbol, tf);
  }, [terminal, symbol, tf, tick, barSource, tickSize]);

  const price = tick?.sym === symbol ? tick.price : (terminal.store.lastPrice(symbol) ?? null);

  const prev = React.useRef(price);
  const up = price != null && prev.current != null ? price >= prev.current : true;
  React.useEffect(() => { if (price != null) prev.current = price; }, [price]);
  const open = terminal.store.openPrice(symbol);
  const chg = open && price ? ((price - open) / open) * 100 : null;

  const dp = pipSize(symbol);
  const barrierPip = barrierDecimals(symbol);
  const insight = ai.insight;
  const setup = React.useMemo(() => analyzePriceAction(candles.slice(0, -1), { pip: dp }), [candles, dp]);
  const lastEpoch = candles.length ? candles[candles.length - 1].epoch : null;
  const aiPlan = React.useMemo(() => aiTouchPlan({
    insight: ai.insight, price, config: aiAuto, modes: tradeMode === 'touch' ? modesFor(symbol) : [],
    loggedIn: !!state?.loggedIn && !!state?.auth,
    feedLive: !!health?.connected && (health?.age == null || health.age < 5000),
    openCount: state?.openCount ?? 0, inFlight: state?.inFlight ?? 0,
    trades: aiTrades, lastTradeAt: aiLastTradeAt, processedInsightAt: aiLastInsightRef.current || 0, now: Date.now(),
    barrierPip, defaultPct: defaultTouchPct(symbol),
    stake: stakeQuote, minStake: venueMin(state?.currency || 'USD', 'touch', info.group),
    duration: touchDuration, unit: touchUnit,
  }), [ai.insight, price, aiAuto, symbol, tradeMode, state?.loggedIn, state?.auth, state?.openCount, state?.inFlight, state?.currency, aiTrades, aiLastTradeAt, barrierPip, stakeQuote, info.group, touchDuration, touchUnit, health?.connected, health?.age]);
  const aiSigRef = React.useRef('');
  const aiReqRef = React.useRef(0);

  React.useEffect(() => {
    aiSigRef.current = '';
    aiReqRef.current += 1;
    setAi(prev => ({
      ...prev,
      status: 'idle',
      insight: null,
      error: null,
      at: null,
      provider: !isOnline ? 'local' : 'gemini',
    }));
  }, [symbol, tf, barSource, tickSize, isOnline]);

  React.useEffect(() => {
    if (lastEpoch == null || candles.length < 25) return undefined;
    const sig = `${symbol}|${tf}|${barSource}|${tickSize}|${lastEpoch}|${isOnline ? '1' : '0'}`;
    if (aiSigRef.current === sig) return undefined;
    const delay = isOnline ? 1400 : 250;
    const timer = setTimeout(async () => {
      aiSigRef.current = sig;
      const reqId = ++aiReqRef.current;
      setAi(prev => ({ ...prev, status: 'loading', error: null }));
      try {
        const res = await analyzeWithFallback({
          symbol, info, timeframe: barSource === 'time' ? tf : `${barSource}:${tickSize}`,
          candles, price, setup,
        });
        if (reqId !== aiReqRef.current) return;
        if (res.skipped) {
          setAi(prev => ({ ...prev, status: prev.insight ? 'ok' : prev.status === 'error' ? 'error' : 'idle' }));
        } else {
          setAi({
            status: 'ok',
            insight: res.insight,
            error: null,
            at: res.insight.at,
            provider: res.provider || res.insight.source || 'local',
          });
        }
      } catch (e) {
        if (reqId !== aiReqRef.current) return;
        setAi(prev => ({ ...prev, status: 'error', error: e.message || 'AI read failed.' }));
      }
    }, delay);
    return () => clearTimeout(timer);
    // setup is intentionally read at request time; only a new closed bar schedules a call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, tf, barSource, tickSize, lastEpoch, isOnline]);

  const refreshAi = async () => {
    const reqId = ++aiReqRef.current;
    setAi(prev => ({ ...prev, status: 'loading', error: null }));
    try {
      const res = await analyzeWithFallback({
        symbol, info, timeframe: barSource === 'time' ? tf : `${barSource}:${tickSize}`,
        candles, price, setup, force: true,
      });
      if (reqId !== aiReqRef.current) return;
      if (res.skipped) {
        setAi(prev => ({ ...prev, status: prev.insight ? 'ok' : prev.status === 'error' ? 'error' : 'idle' }));
      } else {
        setAi({
          status: 'ok',
          insight: res.insight,
          error: null,
          at: res.insight.at,
          provider: res.provider || res.insight.source || 'local',
        });
      }
    } catch (e) {
      if (reqId !== aiReqRef.current) return;
      setAi(prev => ({ ...prev, status: 'error', error: e.message || 'AI read failed.' }));
    }
  };

  React.useEffect(() => {
    if (!aiPlan.ok || aiPlan.insightAt == null) return;
    if (aiLastInsightRef.current === aiPlan.insightAt) return;
    const placed = terminal.placeTouch({
      side: aiPlan.side, barrier: aiPlan.barrier, stake: aiPlan.stake,
      duration: aiPlan.duration, unit: aiPlan.unit,
    });
    if (!placed) return;
    aiLastInsightRef.current = aiPlan.insightAt;
    setBarrier(aiPlan.barrier);
    setBarrierLocked(true);
    setAiTrades(n => n + 1);
    setAiLastTradeAt(Date.now());
    terminal.log(`[AI] ${aiPlan.side} ${symbol} @ ${aiPlan.barrier} · ${aiPlan.confidence}%`, 's');
    terminal.toast(`AI AUTO · ${aiPlan.side === 'touch' ? 'Touch' : 'No Touch'} ${aiPlan.direction} · ${aiPlan.confidence}%`, 'info');
  }, [aiPlan.ok, aiPlan.insightAt, aiPlan.side, aiPlan.barrier, aiPlan.stake, aiPlan.duration, aiPlan.unit, aiPlan.direction, aiPlan.confidence, symbol, terminal]);

  React.useEffect(() => {
    if (!watchOpen) { setAiWatch([]); return undefined; }
    let alive = true;
    const scan = () => {
      const rows = [];
      for (const s of SYMBOLS) {
        try {
          const cs = terminal.store.candles(s.sym, tf);
          if (cs.length < 46) continue;
          const setup = analyzePriceAction(cs.slice(0, -1), { pip: pipSize(s.sym) });
          if (!['confirmed', 'armed'].includes(setup.state) || !setup.bias) continue;
          rows.push({ ...setup, sym: s.sym, name: s.name });
        } catch { /* one market must not stop the scan */ }
      }
      if (alive) setAiWatch(rankSetups(rows, 5));
    };
    scan();
    const id = setInterval(scan, 12000);
    return () => { alive = false; clearInterval(id); };
  }, [terminal, tf, watchOpen]);

  const addDrawing = d => setDrawingsBySym(p => ({
    ...p,
    [symbol]: [...(p[symbol] || []), { ...d, id: `${Date.now()}-${Math.round(Math.random() * 1e6)}` }],
  }));
  const clearDrawings = () => setDrawingsBySym(p => ({ ...p, [symbol]: [] }));
  const lockBarrier = p => { setBarrier(p); setBarrierLocked(true); };
  const pickFromChart = p => { lockBarrier(p); setPickBarrier(false); };
  const applyPlay = () => {
    if (!insight || price == null) return;
    const play = String(insight.play?.side || '').toLowerCase();
    const bearish = insight.bias === 'bearish';
    const dir = play === 'no_touch'
      ? (bearish ? 'above' : 'below')
      : (bearish ? 'below' : 'above');
    const pct = insight.recommendedPct || (insight.bias === 'neutral' ? 1 : defaultTouchPct(symbol));
    lockBarrier(barrierFromPercent(price, dir, pct, barrierPip));
    setPickBarrier(false);
  };

  const toggleAiAuto = () => {
    if (aiAuto.enabled) { setAiAuto(prev => ({ ...prev, enabled: false })); return; }
    if (!state?.loggedIn) { terminal.toast('Log in to arm AI auto', 'w'); return; }
    if (!modesFor(symbol).includes('touch')) { terminal.toast('AI auto needs a Touch / No Touch market', 'w'); return; }
    if (tradeMode !== 'touch') setTradeMode('touch');
    aiLastInsightRef.current = ai.insight?.at ?? null;
    setAiTrades(0);
    setAiLastTradeAt(0);
    setAiAuto(prev => ({ ...prev, enabled: true }));
    terminal.toast('AI auto armed — it will trade a fresh high-confidence read', 'info');
  };
  const resetAiAuto = () => {
    aiLastInsightRef.current = ai.insight?.at ?? null;
    setAiTrades(0);
    setAiLastTradeAt(0);
    terminal.toast('AI auto counters reset', 'info');
  };

  const addStudy = study => {
    setStudies(prevList => (prevList.some(s => studyKey(s) === studyKey(study)) ? prevList : [...prevList, study]));
    setIndOpen(false);
  };
  const removeStudy = study => setStudies(prevList => prevList.filter(s => studyKey(s) !== studyKey(study)));
  const toggleOverlay = key => setOverlays(prevList => (prevList.includes(key) ? prevList.filter(k => k !== key) : [...prevList, key]));
  const positionBoxes = drawings.filter(d => d.kind === 'position');
  const latestBox = positionBoxes[positionBoxes.length - 1] || null;

  const handlePositionBox = box => {
    if (!box || !Number.isFinite(box.entry) || !Number.isFinite(box.stop) || !Number.isFinite(box.target)) return;
    const valid = box.side === 'long'
      ? box.stop < box.entry && box.entry < box.target
      : box.target < box.entry && box.entry < box.stop;
    if (!valid) {
      terminal.toast('Draw the box around the current price: TP above, SL below for long', 'w');
      return;
    }
    addDrawing(box);
    if (!modesFor(symbol).includes('multiplier')) {
      terminal.toast('Multipliers are not offered on this market — box saved only', 'w');
      return;
    }
    if (!state?.loggedIn) {
      terminal.toast('Position box saved — log in to execute it', 'w');
      return;
    }
    if (!autoBox) {
      terminal.toast('Position box saved — auto-execute is off', 'i');
      return;
    }
    const quoteCur = state.currency || 'USD';
    const stake = Math.max(stakeQuote, venueMin(quoteCur, 'multiplier', info.group));
    const limit = multiplierLimitFromPrices({ ...box, stake, multiplier });
    if (!limit) {
      terminal.toast('Box too tight for a valid Deriv stop/target', 'w');
      return;
    }
    setTradeMode('multiplier');
    terminal.placeMultiplier({
      side: box.side === 'long' ? 'up' : 'down',
      stake, multiplier,
      stopLoss: limit.stopLoss, takeProfit: limit.takeProfit,
    });
    terminal.toast(`${box.side === 'long' ? 'Long' : 'Short'} box sent · TP ${limit.takeProfit} / SL ${limit.stopLoss}`, 'i');
  };

  const runAssistantAction = async (name, args = {}) => {
    const quoteCur = state?.currency || 'USD';
    const activeSym = assistantMarketRef.current || symbol;
    const activeInfo = symbolInfo(activeSym);
    const fail = message => ({ ok: false, message });
    const done = message => ({ ok: true, message });
    try {
      switch (name) {
        case 'set_market': {
          const q = String(args.symbol || '').toLowerCase().trim();
          if (!q) return fail('No market given.');
          const hit = SYMBOLS.find(s => s.sym.toLowerCase() === q || s.name.toLowerCase() === q)
            || SYMBOLS.find(s => s.sym.toLowerCase().includes(q) || s.name.toLowerCase().includes(q));
          if (!hit) return fail(`Unknown market ${args.symbol}`);
          assistantMarketRef.current = hit.sym;
          terminal.setSymbol(hit.sym);
          const first = touchPresets(hit.sym)[0];
          setTouchDuration(first[0]); setTouchUnit(first[1]);
          return done(`Market set to ${hit.name} (${hit.sym}).`);
        }
        case 'set_timeframe': {
          const tfHit = TIMEFRAMES.find(t => t.id === args.timeframe || t.label === args.timeframe);
          if (!tfHit) return fail(`Unknown timeframe ${args.timeframe}`);
          terminal.setTimeframe(tfHit.id);
          return done(`Timeframe set to ${tfHit.label}.`);
        }
        case 'set_bar_source': {
          if (!['time', 'tickbar', 'tick'].includes(args.source)) return fail('Unknown bar source.');
          setBarSource(args.source);
          if (args.tick_size && TICK_BAR_SIZES.includes(+args.tick_size)) setTickSize(+args.tick_size);
          return done(`Bar source set to ${args.source}.`);
        }
        case 'set_trade_mode': {
          if (!modesFor(activeSym).includes(args.mode)) return fail(`${args.mode} is not offered on ${activeInfo.name}.`);
          setTradeMode(args.mode);
          return done(`Trade mode set to ${args.mode}.`);
        }
        case 'set_ai_auto': {
          const enabled = !!args.enabled;
          if (enabled) {
            if (!state?.loggedIn) return fail('Log in first.');
            if (!modesFor(activeSym).includes('touch')) return fail('AI auto needs a Touch / No Touch market.');
            if (tradeMode !== 'touch') setTradeMode('touch');
            aiLastInsightRef.current = ai.insight?.at ?? null;
            setAiTrades(0);
            setAiLastTradeAt(0);
          }
          setAiAuto(prev => ({
            ...prev, enabled,
            minConfidence: Number.isFinite(+args.min_confidence)
              ? Math.max(50, Math.min(95, Math.round(+args.min_confidence)))
              : prev.minConfidence,
          }));
          return done(enabled ? 'AI auto armed. It will trade a fresh high-confidence Touch / No Touch read.' : 'AI auto disarmed.');
        }
        case 'propose_pending_order': {
          if (!state?.loggedIn) return fail('Log in to propose a pending order.');
          if (!modesFor(activeSym).includes('multiplier')) return fail('Pending stop/limit orders need a Multipliers market.');
          const type = String(args.type || '').toLowerCase();
          const spec = pendingSpec(type);
          if (!spec) return fail('Unknown order type. Use buy_stop, sell_stop, buy_limit or sell_limit.');
          const spot = Number(price);
          let trigger = Number(args.trigger);
          if (!Number.isFinite(trigger) && Number.isFinite(+args.percent)) {
            trigger = pendingTriggerPrice(type, spot, +args.percent, pipSize(activeSym));
          }
          const check = validatePendingOrder({ type, trigger, price: spot, pip: pipSize(activeSym) });
          if (!check.ok) return fail(check.reason);
          const stake = Math.max(venueMin(quoteCur, 'multiplier', activeInfo.group), Number(args.stake) || stakeQuote);
          const mult = Number.isFinite(+args.multiplier) ? Math.max(1, Math.round(+args.multiplier)) : multiplier;
          setPendingConfirm({
            type, trigger: check.trigger, side: check.side, stake, multiplier: mult,
            symbol: activeSym, source: 'ai',
            reason: String(args.reason || '').slice(0, 160),
          });
          return {
            ok: true, needsConfirmation: true,
            message: `Proposed ${spec.label} on ${activeSym} at ${check.trigger}. Confirm to arm it — nothing is placed until you do.`,
          };
        }
        case 'set_stake': {
          const min = venueMin(quoteCur, tradeMode, activeInfo.group);
          const amount = Math.max(min, Number(args.amount) || min);
          setStakeQuote(amount);
          return done(`Stake set to ${amount} ${quoteCur}.`);
        }
        case 'set_multiplier': {
          const list = multiplierPresets(activeSym);
          const value = Number(args.value);
          if (!Number.isFinite(value)) return fail('Invalid multiplier.');
          const nearest = list.reduce((a, b) => Math.abs(b - value) < Math.abs(a - value) ? b : a, list[0]);
          setMultiplier(nearest);
          return done(`Multiplier set to x${nearest}.`);
        }
        case 'set_barrier': {
          const v = Number(args.price);
          if (!Number.isFinite(v)) return fail('Invalid barrier.');
          lockBarrier(v);
          setPickBarrier(false);
          return done(`Barrier set to ${v}.`);
        }
        case 'set_barrier_percent': {
          if (!Number.isFinite(price)) return fail('No live price yet.');
          const dir = args.direction === 'below' ? 'below' : 'above';
          const pct = Math.max(0.01, Number(args.percent) || 1);
          lockBarrier(barrierFromPercent(price, dir, pct, barrierDecimals(activeSym)));
          setPickBarrier(false);
          return done(`Barrier set ${pct}% ${dir} of spot.`);
        }
        case 'toggle_overlay': {
          if (!OVERLAY_DEFS.some(o => o.key === args.overlay)) return fail('Unknown overlay.');
          toggleOverlay(args.overlay);
          return done(`Toggled ${args.overlay}.`);
        }
        case 'add_study': {
          const study = defaultStudy(String(args.name || ''));
          if (!study) return fail(`Unknown study ${args.name}`);
          addStudy(study);
          return done(`Added ${study.name} to the chart.`);
        }
        case 'set_drawing_tool': {
          if (!DRAW_TOOLS.some(t => t[0] === args.tool)) return fail('Unknown drawing tool.');
          setTool(args.tool);
          return done(`Drawing tool set to ${args.tool}.`);
        }
        case 'clear_drawings':
          clearDrawings();
          return done('Drawings cleared.');
        case 'toggle_watchlist':
          setWatchOpen(v => !v);
          return done('Watchlist toggled.');
        case 'toggle_fullscreen':
          setChartFull(v => !v);
          return done('Full-screen chart toggled.');
        case 'analyze_chart':
          await refreshAi();
          return done('Chart analysis refreshed.');
        default:
          return fail(`Unknown action ${name}.`);
      }
    } catch (e) {
      return fail(e.message || 'Action failed.');
    }
  };

  const marketLive = !!health?.connected && (health?.age == null || health.age < 5000);
  const feedState = !isOnline ? 'OFFLINE' : marketLive ? 'LIVE' : health?.connected ? 'FEED' : 'LINKING';
  const aiProvider = ai.provider || (isOnline ? 'gemini' : 'local');
  const aiTag = aiProvider === 'gemini' ? 'GEMINI' : 'LOCAL AI';

  const selectMobileTab = tab => {
    setMobileTab(tab);
    if (tab === 'markets') setWatchOpen(true);
    if (tab === 'ai') setChatOpen(true);
  };

  return (
    <div className={`app${chartFull ? ' app--fullchart' : ''} mtab-${mobileTab}`}>
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark">S</span>
          <span className="brand__name">SYNTH DESK</span>
          <span className="brand__sub">DERIV MULTI-ASSET</span>
        </div>

        <button className={`topbtn topbtn--markets${watchOpen ? ' is-on' : ''}`} onClick={() => setWatchOpen(v => !v)} type="button" title="Toggle markets">
          <span className="topbtn__grid" aria-hidden="true"><i /><i /><i /><i /></span>
          Markets
          <span className="topbtn__count">{SYMBOLS.length}</span>
        </button>

        <div className="topbar__spacer" />

        <div className="feed">
          <span className={`dot ${!isOnline ? 'is-err' : marketLive ? 'is-live is-pulse' : health?.connected ? 'is-warn' : ''}`} />
          <span className="feed__state">{feedState}</span>
          <span className="feed__meta">{health?.ticks ?? 0} ticks</span>
          {health?.rate != null && <span className="feed__meta">{health.rate.toFixed(1)} t/s</span>}
        </div>

        <div className="curs" role="group" aria-label="Display currency">
          {DISPLAY_CURRENCIES.map(c => (
            <button key={c} className={`curs__btn${displayCurrency === c ? ' is-on' : ''}`} onClick={() => setDisplayCurrency(c)} type="button">{c}</button>
          ))}
        </div>
        <span className={`topbtn topbtn--ai${aiProvider !== 'local' ? ' is-on' : ''}`} title="Active AI engine">
          {aiTag}<span className={`topbtn__dot${aiProvider === 'gemini' ? ' is-fb' : ''}`} />
        </span>
        <button className="topbtn topbtn--quiet topbtn--log" onClick={() => setLogOpen(true)} type="button">Log</button>
        {state?.loggedIn ? (
          <div className="acct">
            <span className="acct__bal" title={`Account ${state.currency}`}>{money(state.balance, state.currency, displayCurrency)}</span>
            <span className="acct__cur">{displayCurrency}</span>
            <span className={`acct__type ${state.accountType === 'real' ? 'is-real' : ''}`}>{state.accountType}</span>
            {state.accounts?.length > 1 && (
              <select className="sel" value={state.accountId || ''} onChange={e => switchAccount(e.target.value)} style={{ maxWidth: 118 }}>
                {state.accounts.map(a => <option key={a.account} value={a.account}>{a.account} ({a.currency})</option>)}
              </select>
            )}
            <button className="topbtn topbtn--quiet" onClick={logout} type="button">Log out</button>
          </div>
        ) : (
          <button className="btn btn--primary" onClick={() => setLoginOpen(true)} type="button">Log in</button>
        )}
      </header>

      <div className={`body${watchOpen ? '' : ' watch-closed'}`}>
        {(watchOpen || mobileTab === 'markets') && (
          <Watchlist
            store={terminal.store}
            tick={tick}
            selected={symbol}
            aiWatch={aiWatch}
            onSelect={s => {
              terminal.setSymbol(s);
              if (window.innerWidth <= 1080) setWatchOpen(false);
              if (window.innerWidth <= 900) setMobileTab('chart');
            }}
            onCollapse={() => { setWatchOpen(false); if (mobileTab === 'markets') setMobileTab('chart'); }}
          />
        )}

        <div className="main">
          <div className="workspace">
            <div className="ctool">
              <button
                className="symblock"
                onClick={() => {
                  if (window.innerWidth <= 900) setMobileTab('markets');
                  else setWatchOpen(v => !v);
                }}
                type="button"
                title="Toggle markets"
              >
                <div className="symblock__name">{info.name}</div>
                <div className="symblock__row">
                  <span className={`symblock__price ${up ? 'is-up' : 'is-down'}`}>{price != null ? price.toFixed(dp) : '—'}</span>
                  <span className={`symblock__chg ${chg == null ? 'is-flat' : chg > 0 ? 'is-up' : chg < 0 ? 'is-down' : 'is-flat'}`}>
                    {chg == null ? '—' : `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`}
                  </span>
                  <span className="symblock__sym">{symbol}</span>
                  <span className="symblock__caret">⌄</span>
                </div>
              </button>

              <div className="tool-sep" />

              <div className="tfbar tfbar--scroll">
                {TIMEFRAMES.map(t => (
                  <button key={t.id} className={`tf${tf === t.id ? ' is-active' : ''}`} onClick={() => terminal.setTimeframe(t.id)} type="button">{t.label}</button>
                ))}
              </div>

              <div className="tool-sep" />

              <div className="tfbar">
                {CHART_MODES.map(([id, label]) => (
                  <button key={id} className={`tf${chartMode === id ? ' is-active' : ''}`} onClick={() => setChartMode(id)} type="button">{label}</button>
                ))}
              </div>

              <div className="topbar__spacer" />
              <button className="btn btn--primary btn--sm" onClick={() => setIndOpen(true)} type="button">+ Indicator</button>
            </div>

            <div className="overlaybar">
              <span className="overlaybar__label">Bars</span>
              <div className="tfbar">
                <button className={`tf${barSource === 'time' ? ' is-active' : ''}`} onClick={() => setBarSource('time')} type="button" title="Clock-based candles">Time</button>
                <button className={`tf${barSource === 'tickbar' ? ' is-active' : ''}`} onClick={() => setBarSource('tickbar')} type="button" title="Fixed tick-count bars">Tick bars</button>
                <button className={`tf${barSource === 'tick' ? ' is-active' : ''}`} onClick={() => setBarSource('tick')} type="button" title="Every tick as a line">Tick</button>
              </div>
              {barSource === 'tickbar' && (
                <div className="tfbar">
                  {TICK_BAR_SIZES.map(n => (
                    <button key={n} className={`tf${tickSize === n ? ' is-active' : ''}`} onClick={() => setTickSize(n)} type="button">{n}t</button>
                  ))}
                </div>
              )}
              {barSource === 'tick' && <span className="chip is-on">Per-tick</span>}

              <span className="overlaybar__sep" />

              <span className="overlaybar__label">Space</span>
              <div className="tfbar">
                {RIGHT_PAD_PRESETS.map(v => (
                  <button
                    key={v}
                    className={`tf${Math.abs(rightPad - v) < 0.005 ? ' is-active' : ''}`}
                    onClick={() => setRightPad(v)}
                    type="button"
                    title={`Free space after the newest candle: ${Math.round(v * 100)}% of the plot`}
                  >{v === 0 ? 'Off' : `${Math.round(v * 100)}%`}</button>
                ))}
              </div>

              <span className="overlaybar__sep" />

              <span className="overlaybar__label">Draw</span>
              <div className="tfbar drawbar">
                {DRAW_TOOLS.map(([id, glyph, title]) => (
                  <button key={id} className={`tf${tool === id ? ' is-active' : ''}`} onClick={() => setTool(id)} title={title} type="button">{glyph}</button>
                ))}
              </div>
              <button className={`chip${autoBox ? ' is-on' : ''}`} onClick={() => setAutoBox(v => !v)} type="button" title="Execute a drawn long/short box immediately with Multipliers">AUTO</button>

              <span className="overlaybar__sep" />

              <span className="overlaybar__label">Layers</span>
              {OVERLAY_DEFS.map(o => (
                <button key={o.key} className={`chip${overlays.includes(o.key) ? ' is-on' : ''}`} onClick={() => toggleOverlay(o.key)} type="button">
                  <span className="chip__dot" style={{ background: o.color }} />
                  {o.label}
                </button>
              ))}

              <div className="topbar__spacer" />
              {studies.length > 0 && <span className="overlaybar__hint">{studies.length} study{studies.length > 1 ? 'ies' : ''}</span>}
              <button className={`chip chip--ai${showInsight ? ' is-on' : ''}`} onClick={() => setShowInsight(v => !v)} type="button" title="Toggle chart AI read">
                AI READ
              </button>
            </div>

            <Chart
              candles={candles}
              symbol={symbol}
              price={price}
              rightPad={rightPad}
              mode={barSource === 'tick' ? 'line' : chartMode}
              overlays={overlays}
              studies={studies}
              onRemoveStudy={removeStudy}
              onRemoveOverlay={toggleOverlay}
              drawings={drawings}
              onAddDrawing={addDrawing}
              onClearDrawings={clearDrawings}
              tool={tool}
              barrier={barrier}
              pickBarrier={pickBarrier}
              onPickPrice={pickFromChart}
              insight={insight}
              setup={setup}
              showInsight={showInsight}
              onApplyPlay={applyPlay}
              onBarrierChange={lockBarrier}
              fullscreen={chartFull}
              onToggleFullscreen={() => setChartFull(v => !v)}
              onAddPositionBox={handlePositionBox}
              onToolChange={setTool}
              aiStatus={ai.status}
              aiAutoArmed={aiAuto.enabled}
              aiError={ai.error}
              onRefreshAi={refreshAi}
            />
            {chartFull && (
              <QuickTrade
                auth={!!state?.loggedIn}
                ready={!!state?.auth}
                onLogin={() => setLoginOpen(true)}
                onTrade={order => terminal.placeTouch(order)}
                client={client}
                symbol={symbol}
                price={price}
                accountCurrency={state?.currency}
                displayCurrency={displayCurrency}
                barrier={barrier}
                stakeQuote={stakeQuote}
                mode={tradeMode}
                onMode={setTradeMode}
                onMultiplier={order => terminal.placeMultiplier(order)}
                multiplier={multiplier}
                onMultiplierChange={setMultiplier}
                pendingOrders={state?.pendingOrders ?? []}
                onPending={order => terminal.armPendingOrder(order)}
                onCancelPending={id => terminal.cancelPendingOrder(id)}
                duration={touchDuration}
                unit={touchUnit}
                onDurationChange={(d, u) => { setTouchDuration(d); setTouchUnit(u); }}
                aiAuto={aiAuto}
                aiPlan={aiPlan}
                aiTrades={aiTrades}
                onAiAutoToggle={toggleAiAuto}
                onAiConfidence={v => setAiAuto(prev => ({ ...prev, minConfidence: Math.max(50, Math.min(95, Math.round(+v || prev.minConfidence))) }))}
                onAiDistance={v => setAiAuto(prev => ({ ...prev, distancePct: Number.isFinite(+v) && +v > 0 ? +v : null }))}
                onAiReset={resetAiAuto}
                aiProvider={aiProvider}
                onExit={() => setChartFull(false)}
              />
            )}
          </div>

          <aside className="dock">
            <div className="dock__head">
              <div>
                <div className="dock__eyebrow">TRADE DESK</div>
                <div className="dock__title">{tradeMode === 'multiplier' ? 'Multipliers' : 'Touch / No Touch'}</div>
              </div>
              <div className="dock__market">
                <span className={`dot ${health?.connected ? 'is-live is-pulse' : 'is-err'}`} />
                {symbol}
              </div>
            </div>
            <div className="dock__scroll">
              <TradePanel
                auth={!!state?.loggedIn}
                ready={!!state?.auth}
                onLogin={() => setLoginOpen(true)}
                onTrade={order => terminal.placeTouch(order)}
                client={client}
                symbol={symbol}
                price={price}
                accountCurrency={state?.currency}
                displayCurrency={displayCurrency}
                barrier={barrier}
                setBarrier={setBarrier}
                locked={barrierLocked}
                onLock={setBarrierLocked}
                pickBarrier={pickBarrier}
                setPickBarrier={setPickBarrier}
                stakeQuote={stakeQuote}
                onStakeChange={setStakeQuote}
                mode={tradeMode}
                onMode={setTradeMode}
                onMultiplier={order => terminal.placeMultiplier(order)}
                onClose={id => terminal.closePosition(id)}
                multiplier={multiplier}
                onMultiplierChange={setMultiplier}
                pendingOrders={state?.pendingOrders ?? []}
                onPending={order => terminal.armPendingOrder(order)}
                onCancelPending={id => terminal.cancelPendingOrder(id)}
                duration={touchDuration}
                unit={touchUnit}
                onDurationChange={(d, u) => { setTouchDuration(d); setTouchUnit(u); }}
                aiAuto={aiAuto}
                aiPlan={aiPlan}
                aiTrades={aiTrades}
                onAiAutoToggle={toggleAiAuto}
                onAiConfidence={v => setAiAuto(prev => ({ ...prev, minConfidence: Math.max(50, Math.min(95, Math.round(+v || prev.minConfidence))) }))}
                onAiDistance={v => setAiAuto(prev => ({ ...prev, distancePct: Number.isFinite(+v) && +v > 0 ? +v : null }))}
                onAiReset={resetAiAuto}
                aiProvider={aiProvider}
                setup={setup}
                positionBox={latestBox}
                onClearPositionBox={() => setDrawingsBySym(p => ({ ...p, [symbol]: (p[symbol] || []).filter(d => d.kind !== 'position') }))}
                positions={state?.positions ?? []}
                reports={state?.reports ?? []}
                pnl={state?.pnl ?? 0}
                wins={state?.wins ?? 0}
                losses={state?.losses ?? 0}
              />
            </div>
          </aside>
        </div>
      </div>

      <StatusBar state={state} health={health} symbol={symbol} displayCurrency={displayCurrency} />

      <nav className="mobile-nav" aria-label="Mobile workspace navigation">
        <button type="button" className={mobileTab === 'chart' ? 'is-active' : ''} onClick={() => selectMobileTab('chart')}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/></svg>
          <span>Chart</span>
        </button>
        <button type="button" className={mobileTab === 'trade' ? 'is-active' : ''} onClick={() => selectMobileTab('trade')}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 10h10M7 14h6"/></svg>
          <span>Trade{(state?.openCount ?? 0) > 0 ? ` (${state.openCount})` : ''}</span>
        </button>
        <button type="button" className={mobileTab === 'markets' ? 'is-active' : ''} onClick={() => selectMobileTab('markets')}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 6h16M4 12h16M4 18h10"/></svg>
          <span>Markets</span>
        </button>
        <button type="button" className={mobileTab === 'ai' ? 'is-active' : ''} onClick={() => selectMobileTab('ai')}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3l2.2 4.8L19 10l-4.8 2.2L12 17l-2.2-4.8L5 10l4.8-2.2z"/></svg>
          <span>AI</span>
        </button>
      </nav>

      {indOpen && <IndicatorPicker existing={studies} onAdd={addStudy} onClose={() => setIndOpen(false)} />}
      {loginOpen && <LoginModal onToken={login} onOAuth={loginWithOAuth} onClose={() => setLoginOpen(false)} />}
      <ChatPanel
        open={chatOpen || mobileTab === 'ai'}
        mobileDocked={mobileTab === 'ai'}
        onClose={() => { setChatOpen(false); if (mobileTab === 'ai') setMobileTab('chart'); }}
        onAction={runAssistantAction}
        candles={candles}
        setup={setup}
        context={{
          symbol, name: info.name, timeframe: tf, price,
          tradeMode, stake: stakeQuote, multiplier, loggedIn: !!state?.loggedIn,
          modes: modesFor(symbol), positions: (state?.positions ?? []).map(p => ({ id: p.id, symbol: p.symbol, kind: p.kind, side: p.side })),
          ai: insight ? { verdict: insight.verdict, confidence: insight.confidence, bias: insight.bias, play: insight.play?.side, source: insight.source } : null,
          aiAuto: { enabled: aiAuto.enabled, minConfidence: aiAuto.minConfidence, trades: aiTrades, status: aiPlan.reason },
        }}
      />
      {!chatOpen && <button className="chat-fab" onClick={() => setChatOpen(true)} type="button" title="Open AI trading assistant">AI</button>}
      {pendingConfirm && (
        <Modal title="Confirm AI pending order" onClose={() => setPendingConfirm(null)} width={430}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12 }}>
            <p style={{ margin: 0, color: 'var(--text-dim)' }}>
              The assistant proposed an entry. Nothing is placed until you confirm.
            </p>
            <div style={{ fontFamily: 'var(--mono)', display: 'grid', gap: 4 }}>
              <div>{pendingSpec(pendingConfirm.type)?.label} · {pendingConfirm.symbol}</div>
              <div>trigger {Number(pendingConfirm.trigger).toFixed(pipSize(pendingConfirm.symbol))}</div>
              <div>stake {money(pendingConfirm.stake, state?.currency || 'USD', displayCurrency)} · x{pendingConfirm.multiplier} · {pendingConfirm.side === 'up' ? 'LONG' : 'SHORT'}</div>
              {pendingConfirm.reason && <div style={{ color: 'var(--text-mute)' }}>{pendingConfirm.reason}</div>}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="btn btn--primary"
                type="button"
                onClick={() => {
                  if (pendingConfirm.symbol && pendingConfirm.symbol !== symbol) terminal.setSymbol(pendingConfirm.symbol);
                  if (tradeMode !== 'multiplier') setTradeMode('multiplier');
                  const res = terminal.armPendingOrder(pendingConfirm);
                  setPendingConfirm(null);
                  if (res && res.ok === false) terminal.toast(res.reason || 'Could not arm the order', 'w');
                }}
              >ARM ORDER</button>
              <button className="btn" type="button" onClick={() => setPendingConfirm(null)}>Cancel</button>
            </div>
          </div>
        </Modal>
      )}
      {logOpen && (
        <Modal title="Connection & trade log" onClose={() => setLogOpen(false)} width={720}>
          <div style={{ maxHeight: '62vh', overflow: 'auto' }}><Logs logs={logs} /></div>
        </Modal>
      )}
      {toast && <div className={`toast toast--${toast.kind || 'info'}`}>{toast.msg}</div>}
    </div>
  );
}
