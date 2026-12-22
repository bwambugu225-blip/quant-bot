import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveSymbol,
  resolveIndicatorId,
  buildAppContext,
  executeQuantTool,
} from '../src/platform/quant/quantTools.js';

const SAMPLE_SYMBOLS = [
  { symbol: 'R_75', name: 'Volatility 75 Index', market: 'synthetic_index', decimals: 4 },
  { symbol: 'R_100', name: 'Volatility 100 Index', market: 'synthetic_index', decimals: 2 },
  { symbol: 'frxEURUSD', name: 'EUR/USD', market: 'forex', decimals: 5 },
];

function makeApp(overrides = {}) {
  const calls = [];
  const d = {
    symbol: 'R_75',
    symbolInfo: SAMPLE_SYMBOLS[0],
    decimals: 4,
    timeframeId: '5m',
    chartType: 'candle_solid',
    layout: 'single',
    theme: 'light',
    bars: new Array(120).fill({ close: 100 }),
    lastPrice: 12345.6789,
    dayChange: 1.24,
    dayHigh: 12400,
    dayLow: 12200,
    status: { connected: true, state: 'live' },
    symbols: SAMPLE_SYMBOLS,
    indicators: [{ key: 'k1', id: 'EMA', visible: true }],
    alerts: [{ symbol: 'R_75', side: 'above', price: 12500, note: 'break' }],
    drawings: [{ id: 'd1' }],
    watch: new Map([['R_75', { price: 12345.6789 }]]),
    analysis: {
      snap: { atr: 12.5, rsi: 61.2, macd: { hist: 1.1 }, ema20: 12310, ema50: 12260 },
      confluence: {
        score: 78,
        grade: 'A',
        bias: 'bullish',
        trend: { label: 'Strong up' },
        momentum: { label: 'Bullish' },
        structure: { label: 'BOS up' },
        volume: { label: 'Normal' },
        volatility: { label: 'Normal', atrPct: 0.12, squeeze: false },
        adx: 28.4,
        trendStrength: 'strong',
        exhaustion: 'normal',
        reasons: ['EMA aligned'],
      },
      pa: {
        state: 'confirmed',
        bias: 'up',
        quality: 80,
        phase: 'impulse',
        regime: 'trend',
        extension: 0.7,
        structure: 'bullish',
        internalStructure: 'bullish',
        alignment: 'aligned',
        reason: 'Clean BOS with displacement',
        bos: { dir: 'up', level: 12320, kind: 'close', fresh: true, displacementAtr: 1.4 },
        choch: null,
        wickBreak: null,
        dealingRange: { zone: 'discount', positionPct: 38, eq: 12330, inOte: true, biasFit: 'good' },
        orderBlock: { kind: 'bull', lo: 12300, hi: 12315, tapped: true, recentlyTapped: true, displacementAtr: 1.3 },
        fvg: { kind: 'bull', lo: 12316, hi: 12324, fillPct: 25, recentlyTapped: false },
        liquidityPools: { recentSweep: { kind: 'low', level: 12295 }, nearestPool: { label: 'EQH', level: 12410, touches: 2, swept: false } },
        micro: { inOb: false, inFvg: true, candle: { pressure: 'buyers' } },
        confirmations: ['BOS up'],
      },
      levels: { support: [{ price: 12250 }], resistance: [{ price: 12420 }], pivots: { p: 12300 }, vwap: 12312 },
      patterns: [],
      divergences: [],
    },
    multi: {
      aggregate: { score: 68, bias: 'bullish', alignment: 'aligned', bull: 4, bear: 1 },
      rows: [{ id: '5m', analysis: { confluence: { bias: 'bullish', score: 78 }, snap: { rsi: 61.2 } } }],
    },
    selectSymbol: sym => calls.push(['selectSymbol', sym]),
    selectTimeframe: tf => calls.push(['selectTimeframe', tf]),
    setChartType: ct => calls.push(['setChartType', ct]),
    setLayout: l => calls.push(['setLayout', l]),
    setTheme: t => calls.push(['setTheme', t]),
    addIndicator: id => calls.push(['addIndicator', id]),
    removeIndicator: key => calls.push(['removeIndicator', key]),
    resetIndicators: () => calls.push(['resetIndicators']),
    addAiDrawing: tool => calls.push(['addAiDrawing', tool]),
    clearDrawings: () => calls.push(['clearDrawings']),
    undoDrawing: () => calls.push(['undoDrawing']),
    addAlert: al => calls.push(['addAlert', al]),
    clearAlerts: () => calls.push(['clearAlerts']),
  };
  const broker = {
    state: {
      status: 'connected',
      loggedIn: true,
      auth: true,
      accountType: 'demo',
      currency: 'USD',
      balance: 10000,
      protocol: 'v4',
      token: 'SECRET_TOKEN_SHOULD_NOT_LEAK',
      apiKey: 'SECRET_KEY',
      positions: [],
    },
    broker: {
      openPositions: () => [],
    },
    placeTouch: fields => {
      calls.push(['placeTouch', fields]);
      return { id: 'ord-1', ...fields };
    },
    quoteTouch: async fields => ({
      ask_price: fields.amount || 1,
      payout: (fields.amount || 1) * 1.85,
    }),
  };
  const panels = {
    setBottomOpen: v => calls.push(['setBottomOpen', v]),
    setBottomTab: t => calls.push(['setBottomTab', t]),
    openPanel: p => calls.push(['openPanel', p]),
  };
  const quant = {
    armed: false,
    config: { mode: 'watch', stake: 1, minConfidence: 76, minEdge: 0.04, allowReal: false },
    trades: [],
    checksRun: 0,
    arm: patch => { calls.push(['quant.arm', patch]); return { ok: true, message: 'Armed' }; },
    disarm: () => calls.push(['quant.disarm']),
  };
  const pro = {
    armed: false,
    scan: { scanning: false, scanned: 10, total: 12, qualified: 1, ranked: [] },
    scanNow: () => calls.push(['pro.scanNow']),
    arm: cfg => { calls.push(['pro.arm', cfg]); return { ok: true }; },
    disarm: () => calls.push(['pro.disarm']),
  };
  const automation = {
    armed: false,
    disarm: () => calls.push(['pine.disarm']),
  };
  return { app: { d, broker, panels, quant, pro, automation, ...overrides }, calls };
}

test('resolveSymbol matches exact code, name, and fuzzy query', () => {
  assert.equal(resolveSymbol('R_75', SAMPLE_SYMBOLS)?.symbol, 'R_75');
  assert.equal(resolveSymbol('r_100', SAMPLE_SYMBOLS)?.symbol, 'R_100');
  assert.equal(resolveSymbol('Volatility 75 Index', SAMPLE_SYMBOLS)?.symbol, 'R_75');
  assert.equal(resolveSymbol('eurusd', SAMPLE_SYMBOLS)?.symbol, 'frxEURUSD');
  assert.equal(resolveSymbol('NO_SUCH_MARKET', SAMPLE_SYMBOLS), null);
});

test('resolveIndicatorId matches exact, label, and partial names', () => {
  assert.equal(resolveIndicatorId('macd'), 'MACD');
  assert.equal(resolveIndicatorId('RSI'), 'RSI');
  assert.equal(resolveIndicatorId('bollinger'), 'BOLL');
  assert.equal(resolveIndicatorId('nonexistent_xyz'), null);
});

test('buildAppContext includes full microstructure and excludes secrets', () => {
  const { app } = makeApp();
  const ctx = buildAppContext(app);
  assert.equal(ctx.workspace.symbol, 'R_75');
  assert.equal(ctx.microstructure.alignment, 'aligned');
  assert.equal(ctx.microstructure.bos.kind, 'close');
  assert.equal(ctx.microstructure.dealingRange.inOte, true);
  assert.equal(ctx.microstructure.orderBlock.recentlyTapped, true);
  assert.equal(ctx.microstructure.fvg.fillPct, 25);
  assert.equal(ctx.microstructure.liquidity.recentSweep.kind, 'low');
  const serialized = JSON.stringify(ctx);
  assert.equal(serialized.includes('SECRET_TOKEN_SHOULD_NOT_LEAK'), false);
  assert.equal(serialized.includes('SECRET_KEY'), false);
});

test('executeQuantTool operates workspace controls safely', async () => {
  const { app, calls } = makeApp();

  let res = await executeQuantTool({ name: 'select_symbol', arguments: { symbol: 'eurusd' } }, app);
  assert.equal(res.ok, true);
  assert.deepEqual(calls.at(-1), ['selectSymbol', 'frxEURUSD']);

  res = await executeQuantTool({ name: 'select_timeframe', arguments: { timeframe: '15m' } }, app);
  assert.equal(res.ok, true);
  assert.ok(calls.some(c => c[0] === 'selectTimeframe' && c[1] === '15m'));

  res = await executeQuantTool({ name: 'select_timeframe', arguments: { timeframe: '99x' } }, app);
  assert.equal(res.ok, false);

  res = await executeQuantTool({ name: 'set_theme', arguments: { theme: 'dark' } }, app);
  assert.equal(res.ok, true);
  assert.deepEqual(calls.at(-1), ['setTheme', 'dark']);

  res = await executeQuantTool({ name: 'add_indicator', arguments: { id: 'bollinger' } }, app);
  assert.equal(res.ok, true);
  assert.deepEqual(calls.at(-1), ['addIndicator', 'BOLL']);

  res = await executeQuantTool({ name: 'run_ai_drawing', arguments: { tool: 'liquidity' } }, app);
  assert.equal(res.ok, true);
  assert.deepEqual(calls.at(-1), ['addAiDrawing', 'liquidity']);

  res = await executeQuantTool({ name: 'add_alert', arguments: { side: 'above', price: 12555, note: 'test' } }, app);
  assert.equal(res.ok, true);
  assert.equal(calls.at(-1)[0], 'addAlert');

  res = await executeQuantTool({ name: 'set_bottom_panel', arguments: { open: true, tab: 'alerts' } }, app);
  assert.equal(res.ok, true);

  res = await executeQuantTool({ name: 'open_panel', arguments: { panel: 'pro' } }, app);
  assert.equal(res.ok, true);
  assert.deepEqual(calls.at(-1), ['openPanel', 'pro']);
});

test('executeQuantTool enforces real-account guard and executes demo Touch orders', async () => {
  const { app, calls } = makeApp();
  app.broker.state.accountType = 'real';

  const blocked = await executeQuantTool({
    name: 'place_touch_trade',
    arguments: { side: 'touch', direction: 'above', barrierPct: 0.4, duration: 5, unit: 'm', stake: 1 },
  }, app, { source: 'watch' });
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /Refused real-money trade/i);

  app.broker.state.accountType = 'demo';
  const placed = await executeQuantTool({
    name: 'place_touch_trade',
    arguments: { side: 'touch', direction: 'above', barrierPct: 0.4, duration: 5, unit: 'm', stake: 1.5, reason: 'BOS aligned' },
  }, app, { source: 'chat' });
  assert.equal(placed.ok, true);
  const tradeCall = calls.find(c => c[0] === 'placeTouch');
  assert.ok(tradeCall);
  assert.equal(tradeCall[1].source, 'quant');
  assert.equal(tradeCall[1].stake, 1.5);
  assert.equal(tradeCall[1].symbol, 'R_75');
});

test('executeQuantTool supports arming and disarming Quant watch mode', async () => {
  const { app, calls } = makeApp();
  const armRes = await executeQuantTool({
    name: 'set_quant_watch',
    arguments: { armed: true, mode: 'watch', intervalSec: 30 },
  }, app);
  assert.equal(armRes.ok, true);
  assert.deepEqual(calls.at(-1), ['quant.arm', { mode: 'watch', intervalSec: 30 }]);

  const disarmRes = await executeQuantTool({
    name: 'set_quant_watch',
    arguments: { armed: false },
  }, app);
  assert.equal(disarmRes.ok, true);
  assert.deepEqual(calls.at(-1), ['quant.disarm']);
});

test('executeQuantTool pre-quotes and skips thin-edge trades before calling placeTouch', async () => {
  const { app, calls } = makeApp();
  app.broker.quoteTouch = async fields => ({
    ask_price: fields.amount || 1,
    payout: (fields.amount || 1) * 1.22,
  });

  const qRes = await executeQuantTool({
    name: 'quote_touch',
    arguments: { side: 'no_touch', direction: 'below', barrierPct: 0.5, duration: 5, unit: 'm', stake: 1 },
  }, app);
  assert.equal(qRes.ok, true);
  assert.equal(qRes.data.multiple, 1.22);

  const skipped = await executeQuantTool({
    name: 'place_touch_trade',
    arguments: { side: 'no_touch', direction: 'below', barrierPct: 0.5, duration: 5, unit: 'm', stake: 1 },
  }, app, { source: 'watch', prob: 0.8195, minEdge: 0.03 });
  assert.equal(skipped.ok, false);
  assert.match(skipped.message, /0\.0% EV/);
  assert.equal(skipped.message.includes('-0.0%'), false);
  assert.equal(calls.some(c => c[0] === 'placeTouch'), false);
});
