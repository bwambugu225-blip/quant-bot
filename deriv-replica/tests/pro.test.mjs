import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, multiTimeframe } from '../src/platform/analysis.js';
import {
  buildProDecision,
  buildProInsights,
  confidenceGrade,
  directionFor,
} from '../src/platform/pro/decision.js';
import { ProAutotrader } from '../src/platform/pro/autotrader.js';
import { DerivBroker } from '../src/platform/broker/derivBroker.js';
import { rankScans, scanMarkets, scanUniverse } from '../src/platform/pro/scanner.js';

function candles(n = 240, drift = 0.12) {
  return Array.from({ length: n }, (_, i) => {
    const close = 100 + i * drift + Math.sin(i / 8) * 0.6;
    return {
      timestamp: 1_700_000_000_000 + i * 300_000,
      open: close - 0.2,
      high: close + 0.5,
      low: close - 0.5,
      close,
      volume: 100 + i,
    };
  });
}

function dataset(drift = 0.12) {
  const data = candles(240, drift);
  const analysis = analyze(data, { pip: 2 });
  const rows = ['1m', '5m', '15m', '1h', '4h', '1d'].map(id => ({ id, label: id, analysis }));
  return {
    candles: data,
    analysis,
    multi: { rows, aggregate: multiTimeframe(rows), loading: false },
    lastPrice: data[data.length - 1].close,
  };
}

function brokerStub(extra = {}) {
  const calls = [];
  const broker = {
    state: { auth: true, accountType: 'demo', currency: 'USD', positions: [], ...extra.state },
    openPositions: () => extra.open || [],
    placeTouch: order => { calls.push(order); return order; },
  };
  return { broker, calls };
}

test('Pro insights turn a trending chart into a graded read', () => {
  const d = dataset(0.12);
  const insights = buildProInsights({
    analysis: d.analysis,
    multi: d.multi,
    lastPrice: d.lastPrice,
    decimals: 2,
  });
  assert.equal(insights.ready, true);
  assert.equal(insights.bias, 'bullish');
  assert.ok(insights.confidence > 50);
  assert.ok(['A+', 'A', 'B', 'C'].includes(insights.grade));
  assert.ok(insights.insights.some(i => i.id === 'trend'));
  assert.ok(insights.insights.some(i => i.id === 'mtf'));
  assert.ok(insights.narrative.includes('trend'));
  assert.ok(insights.invalidation.support != null || insights.invalidation.resistance != null);
});

test('Pro insights treat a loading multi-timeframe wrapper as unavailable', () => {
  const d = dataset(0.12);
  const insights = buildProInsights({
    analysis: d.analysis,
    multi: { rows: [], byTf: {}, aggregate: null, loading: true, error: '' },
    lastPrice: d.lastPrice,
    decimals: 2,
  });
  assert.equal(insights.ready, true);
  assert.equal(insights.mtf, null);
  assert.equal(insights.rows.length, 0);
  assert.equal(insights.insights.find(i => i.id === 'mtf').value, 'Scanning');
  assert.ok(insights.narrative.includes('still loading'));
});

test('Pro decision prices a Touch or No Touch ticket with a venue expiry', () => {
  const d = dataset(0.12);
  const decision = buildProDecision({
    ...d,
    symbolInfo: { symbol: 'R_75' },
    decimals: 2,
    timeframeId: '5m',
    minConfidence: 50,
    minEdge: 0.02,
  });
  assert.equal(decision.action, 'trade');
  assert.ok(['touch', 'no_touch'].includes(decision.side));
  assert.ok(['above', 'below'].includes(decision.direction));
  assert.ok(Number.isFinite(decision.barrier));
  assert.ok(decision.barrierPct > 0);
  assert.ok(['s', 'm'].includes(decision.unit));
  assert.ok(decision.duration > 0);
  assert.match(decision.expiryLabel, /^\d+[sm]$/);
  assert.ok(decision.prob > 0.5);
  assert.ok(decision.ev > 0);
  assert.ok(decision.confidence >= 50);
  assert.ok(decision.candidates.length >= 1);
  assert.ok(decision.rationale.length >= 3);
});

test('Pro decision mode filters the contract family', () => {
  const d = dataset(0.12);
  const base = { ...d, symbolInfo: { symbol: 'R_75' }, decimals: 2, timeframeId: '5m', minConfidence: 50, minEdge: 0.02 };
  const touch = buildProDecision({ ...base, mode: 'touch' });
  const noTouch = buildProDecision({ ...base, mode: 'no_touch' });
  assert.equal(touch.action, 'trade');
  assert.equal(touch.side, 'touch');
  assert.ok(touch.candidates.every(c => c.side === 'touch'));
  assert.equal(noTouch.action, 'trade');
  assert.equal(noTouch.side, 'no_touch');
  assert.ok(noTouch.candidates.every(c => c.side === 'no_touch'));
});

test('Pro decision refuses to force a trade without confidence or data', () => {
  const d = dataset(0.12);
  const strict = buildProDecision({
    ...d,
    symbolInfo: { symbol: 'R_75' },
    decimals: 2,
    timeframeId: '5m',
    minConfidence: 99,
    minEdge: 0.02,
  });
  assert.equal(strict.action, 'stand_aside');
  assert.equal(strict.reason, 'low-confidence');

  const empty = buildProDecision({ analysis: null, multi: null, lastPrice: null });
  assert.equal(empty.action, 'stand_aside');
  assert.equal(empty.reason, 'warming-up');
});

test('Pro direction mapping mirrors Touch and No Touch', () => {
  assert.equal(directionFor('touch', 'bullish'), 'above');
  assert.equal(directionFor('touch', 'bearish'), 'below');
  assert.equal(directionFor('no_touch', 'bullish'), 'below');
  assert.equal(directionFor('no_touch', 'bearish'), 'above');
  assert.equal(confidenceGrade(85), 'A+');
  assert.equal(confidenceGrade(75), 'A');
  assert.equal(confidenceGrade(65), 'B');
  assert.equal(confidenceGrade(55), 'C');
  assert.equal(confidenceGrade(40), 'D');
});

test('Pro autotrader places one Pro order and respects the throttle', () => {
  const { broker, calls } = brokerStub();
  const d = dataset(0.12);
  const autotrader = new ProAutotrader(broker);
  autotrader.arm({ mode: 'auto', stake: 1, maxTrades: 3, minConfidence: 50, minEdge: 0.02, cooldownSec: 0 });
  const input = { ...d, symbol: 'R_75', timeframeId: '5m', decimals: 2, symbolInfo: { symbol: 'R_75' } };
  const first = autotrader.scan(input);
  assert.equal(first.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].source, 'pro');
  assert.equal(calls[0].side, first.trade.side);
  assert.equal(calls[0].minEdge, 0.02);
  assert.ok(calls[0].prob > 0);
  assert.ok(Number.isFinite(calls[0].barrier));

  const second = autotrader.scan(input);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'throttled');
  assert.equal(calls.length, 1);
});

test('Pro autotrader honours the selected contract family', () => {
  const d = dataset(0.12);
  const input = { ...d, symbol: 'R_75', timeframeId: '5m', decimals: 2, symbolInfo: { symbol: 'R_75' } };
  for (const mode of ['touch', 'no_touch']) {
    const { broker, calls } = brokerStub();
    const autotrader = new ProAutotrader(broker);
    autotrader.arm({ mode, minConfidence: 50, minEdge: 0.02, cooldownSec: 0 });
    const result = autotrader.scan(input);
    assert.equal(result.ok, true);
    assert.equal(calls[0].side, mode);
  }
});

test('Pro autotrader enforces the trade cap and session loss cap', () => {
  const d = dataset(0.12);
  const input = { ...d, symbol: 'R_75', timeframeId: '5m', decimals: 2, symbolInfo: { symbol: 'R_75' } };

  const { broker } = brokerStub();
  const capped = new ProAutotrader(broker);
  capped.arm({ maxTrades: 1, minConfidence: 50, minEdge: 0.02, cooldownSec: 0 });
  assert.equal(capped.scan(input).ok, true);
  capped._lastScanAt = 0;
  capped.lastTradeAt = 0;
  const capResult = capped.scan(input);
  assert.equal(capResult.reason, 'trade-cap');
  assert.equal(capped.armed, false);

  const loss = brokerStub({ state: { positions: [{ closedAt: Date.now() + 1, profit: -10 }] } });
  const halted = new ProAutotrader(loss.broker);
  halted.arm({ maxSessionLoss: 5, minConfidence: 50, minEdge: 0.02 });
  const lossResult = halted.scan(input);
  assert.equal(lossResult.reason, 'loss-cap');
  assert.equal(halted.armed, false);
});

test('Pro autotrader halts after consecutive losses and refuses real money without confirmation', () => {
  const d = dataset(0.12);
  const input = { ...d, symbol: 'R_75', timeframeId: '5m', decimals: 2, symbolInfo: { symbol: 'R_75' } };
  const loss = brokerStub({
    state: {
      positions: [
        { closedAt: Date.now() + 1, profit: -1 },
        { closedAt: Date.now() + 1, profit: -1 },
      ],
    },
  });
  const halted = new ProAutotrader(loss.broker);
  halted.arm({ maxConsecutiveLosses: 2, minConfidence: 50, minEdge: 0.02 });
  const result = halted.scan(input);
  assert.equal(result.reason, 'loss-streak');
  assert.equal(halted.armed, false);

  const real = brokerStub({ state: { accountType: 'real' } });
  const controller = new ProAutotrader(real.broker);
  assert.throws(() => controller.arm({ allowReal: false }), /Real-money/);
});


test('Pro scanner covers every open market and ranks the first edges', async () => {
  const data = candles(240, 0.12);
  const feed = {
    getCandles: async symbol => (symbol === 'CLOSED' ? [] : data),
  };
  const symbols = [
    { symbol: 'SLOW', name: 'Slow market', decimals: 2, open: true, market: 'forex' },
    { symbol: 'R_75', name: 'Volatility 75', decimals: 2, open: true, market: 'synthetic_index' },
    { symbol: 'CLOSED', name: 'Closed market', decimals: 2, open: false, market: 'synthetic_index' },
  ];
  const progress = [];
  const result = await scanMarkets({
    feed,
    symbols,
    timeframeId: '5m',
    count: 240,
    minConfidence: 0,
    minEdge: 0,
    gapMs: 0,
    onProgress: p => progress.push(p),
  });
  assert.equal(result.total, 2);
  assert.equal(result.scanned, 2);
  assert.ok(result.qualified >= 1);
  assert.ok(result.best);
  assert.equal(result.first.symbol, 'R_75');
  assert.equal(result.best.symbol, 'R_75');
  assert.ok(progress.length >= 2);
  assert.equal(progress[progress.length - 1].qualified, result.qualified);
  assert.deepEqual(scanUniverse(symbols).map(s => s.symbol), ['R_75', 'SLOW']);
});

test('Pro scanner skips markets without Touch and quotes before qualifying', async () => {
  const data = candles(240, 0.12);
  const rules = {
    hasTouch: true, hasNoTouch: true,
    windows: {
      tick: { minTicks: 5, maxTicks: 10 },
      intraday: { minSeconds: 120, maxSeconds: 86400 },
      daily: { minSeconds: 86400, maxSeconds: 31536000 },
    },
    minSeconds: 5, maxSeconds: 31536000, barrierDecimals: 2,
  };
  const feed = {
    getCandles: async () => data,
    contractsFor: async symbol => (symbol === 'NO_TOUCH' ? { hasTouch: false, hasNoTouch: false, windows: {} } : rules),
    request: async fields => ({
      proposal: { ask_price: 1, payout: fields.contract_type === 'ONETOUCH' ? 1.8 : 1.4 },
    }),
  };
  const symbols = [
    { symbol: 'R_75', name: 'Volatility 75', decimals: 2, open: true, market: 'synthetic_index' },
    { symbol: 'NO_TOUCH', name: 'Boom 1000', decimals: 2, open: true, market: 'synthetic_index' },
  ];
  const result = await scanMarkets({
    feed, symbols, timeframeId: '5m', count: 240, minConfidence: 0, minEdge: 0, gapMs: 0,
  });
  assert.equal(result.total, 2);
  assert.equal(result.skipped, 1);
  assert.equal(result.scanned, 1);
  assert.equal(result.rows[0].symbol, 'R_75');
  assert.equal(result.rows[0].contracts, rules);
  if (result.rows[0].action === 'trade') {
    assert.ok(result.rows[0].quote);
    assert.ok(result.rows[0].decision.ev <= 0.5);
  }
});

test('Deriv broker retries a blackout expiry and a rejected barrier', () => {
  const broker = Object.create(DerivBroker.prototype);
  broker._proposalAttempts = 0;
  broker._sending = true;
  broker._set = () => {};
  broker._log = () => {};
  broker._sendProposal = () => true;

  broker._lastOrder = {
    duration: 7, unit: 'd', duration_unit: 'd', seconds: 604800,
    barrier: 1.05, barrierPct: 1, spot: 1.04, direction: 'above', barrierDecimals: 5,
    alternatives: [
      { duration: 7, unit: 'd', seconds: 604800 },
      { duration: 14, unit: 'd', seconds: 1209600 },
    ],
  };
  assert.equal(broker._retryProposal({ error: { message: 'Contract may not expire on a weekend', details: { field: 'duration' } } }), true);
  assert.equal(broker._lastOrder.duration, 14);
  assert.equal(broker._lastOrder.unit, 'd');

  broker._proposalAttempts = 0;
  broker._lastOrder = {
    duration: 2, unit: 'd', duration_unit: 'd', seconds: 172800,
    barrier: 1.05, barrierPct: 1, spot: 1.04, direction: 'above', barrierDecimals: 5,
    alternatives: [],
  };
  assert.equal(broker._retryProposal({ error: { message: 'Barrier is too close', details: { field: 'barrier' } } }), true);
  assert.ok(broker._lastOrder.barrier > 1.05);
  assert.ok(broker._lastOrder.barrierPct > 1);
});

test('Pro scanner ranking prefers confidence then EV', () => {
  const rows = [
    { symbol: 'A', confidence: 70, ev: 0.12, decision: { action: 'trade', candidates: [{ score: 10 }] } },
    { symbol: 'B', confidence: 80, ev: 0.04, decision: { action: 'trade', candidates: [{ score: 20 }] } },
    { symbol: 'C', confidence: 80, ev: 0.09, decision: { action: 'trade', candidates: [{ score: 5 }] } },
    { symbol: 'D', confidence: 99, ev: 0.2, decision: { action: 'stand_aside' } },
  ];
  assert.deepEqual(rankScans(rows).map(r => r.symbol), ['C', 'B', 'A']);
});

test('Pro autotrader takes the first scan edge that clears its gates', () => {
  const d = dataset(0.12);
  const row = {
    symbol: 'R_75',
    decision: buildProDecision({
      ...d,
      symbolInfo: { symbol: 'R_75' },
      decimals: 2,
      timeframeId: '5m',
      minConfidence: 0,
      minEdge: 0,
    }),
    confidence: 90,
    ev: 0.1,
  };
  const { broker, calls } = brokerStub();
  const autotrader = new ProAutotrader(broker);
  autotrader.arm({ minConfidence: 0, minEdge: 0, cooldownSec: 0 });
  const result = autotrader.considerScan({ first: row, best: row, ranked: [row], scanned: 1, total: 1 });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].symbol, 'R_75');
  assert.equal(calls[0].source, 'pro');
});

test('Pro autotrader skips a first edge below its confidence gate', () => {
  const d = dataset(0.12);
  const low = {
    symbol: 'LOW',
    decision: buildProDecision({
      ...d,
      symbolInfo: { symbol: 'LOW' },
      decimals: 2,
      timeframeId: '5m',
      minConfidence: 0,
      minEdge: 0,
    }),
    confidence: 40,
    ev: 0.1,
  };
  const high = {
    symbol: 'HIGH',
    decision: buildProDecision({
      ...d,
      symbolInfo: { symbol: 'HIGH' },
      decimals: 2,
      timeframeId: '5m',
      minConfidence: 0,
      minEdge: 0,
    }),
    confidence: 90,
    ev: 0.1,
  };
  low.decision = { ...low.decision, confidence: 40 };
  const { broker, calls } = brokerStub();
  const autotrader = new ProAutotrader(broker);
  autotrader.arm({ minConfidence: 72, minEdge: 0.02, cooldownSec: 0 });
  const result = autotrader.considerScan({ first: low, best: high, ranked: [high, low], scanned: 2, total: 2 });
  assert.equal(result.ok, true);
  assert.equal(calls[0].symbol, 'HIGH');
});

test('Pro decision preserves directional bias and exposes microstructure quality fields', () => {
  const d = dataset(0.18);
  const decision = buildProDecision({
    ...d,
    symbolInfo: { symbol: 'R_75' },
    decimals: 2,
    timeframeId: '5m',
    minConfidence: 0,
    minEdge: 0,
  });
  assert.equal(decision.bias, 'bullish');
  assert.ok(decision.insights.quality.mtfStructure);
  assert.ok(decision.insights.quality.dealingZone);
  assert.ok(decision.insights.quality.displacement);
});

test('Pro autotrader rolls back rejected proposals and cools down the symbol', () => {
  const d = dataset(0.12);
  const row = {
    symbol: 'R_75',
    decision: buildProDecision({
      ...d,
      symbolInfo: { symbol: 'R_75' },
      decimals: 2,
      timeframeId: '5m',
      minConfidence: 0,
      minEdge: 0,
    }),
    confidence: 92,
    ev: 0.1,
  };
  const { broker } = brokerStub();
  const autotrader = new ProAutotrader(broker);
  autotrader.arm({ minConfidence: 0, minEdge: 0, cooldownSec: 0, maxTrades: 1 });
  const placed = autotrader.considerScan({ first: row, best: row, ranked: [row], scanned: 1, total: 1 });
  assert.equal(placed.ok, true);
  assert.equal(autotrader.trades.length, 1);

  autotrader.onProposalError('Invalid duration for this contract.');
  assert.equal(autotrader.trades.length, 0);
  assert.equal(autotrader.isSymbolCooling('R_75'), true);
});
