import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, multiTimeframe } from '../src/platform/analysis.js';
import { analyzeSmartSMC } from '../src/lib/smc.js';
import { tradeRulesFromContracts } from '../src/lib/touch.js';
import { buildRiseFallProposal, buildMultiplierProposal } from '../src/lib/contracts.js';
import { buildProDecision } from '../src/platform/pro/decision.js';
import { ProAutotrader } from '../src/platform/pro/autotrader.js';
import { DerivBroker } from '../src/platform/broker/derivBroker.js';
import { isVolatilitySymbol } from '../src/platform/pro/multiplier.js';

const bar = (i, open, close, wick = 0.12) => ({
  timestamp: 1_700_000_000_000 + i * 300_000,
  open,
  close,
  high: Math.max(open, close) + wick,
  low: Math.min(open, close) - wick,
  volume: 1,
  ticks: 3,
});

function pullback() {
  const out = [];
  let p = 100;
  for (let i = 0; i < 70; i++) { const n = p + 0.25; out.push(bar(i, p, n)); p = n; }
  const hi = p;
  for (let i = 70; i < 82; i++) {
    const n = hi - (i - 69) * ((hi - 116) / 12);
    out.push(bar(i, i === 70 ? p : out[i - 1].close, n));
  }
  const prev = out[out.length - 1];
  out.push(bar(82, prev.close, 116.4, 0.18));
  return out;
}

function dataset() {
  const candles = pullback();
  const analysis = analyze(candles, { pip: 2 });
  const rows = ['1m', '5m', '15m', '1h', '4h', '1d'].map(id => ({ id, label: id, analysis }));
  return { candles, analysis, multi: { rows, aggregate: multiTimeframe(rows), loading: false }, lastPrice: analysis.snap.price };
}

const contracts = {
  hasTouch: true,
  hasRiseFall: true,
  riseFall: { windows: { intraday: { minSeconds: 900, maxSeconds: 86400 } }, tickSeconds: 2 },
  hasMultiplier: true,
  multipliers: [100, 200],
  windows: { intraday: { minSeconds: 120, maxSeconds: 86400 } },
  barrierDecimals: 5,
};

test('Smart SMC reads a confirmed pullback into a demand order block', () => {
  const d = dataset();
  const smc = analyzeSmartSMC(d.candles, { pip: 2, pa: d.analysis.pa });
  assert.equal(smc.ready, true);
  assert.equal(smc.bias, 'bullish');
  assert.ok(smc.score >= 58);
  assert.ok(smc.orderBlock);
  assert.equal(smc.orderBlock.kind, 'demand');
  assert.equal(smc.orderBlock.state, 'fresh');
  assert.ok(smc.location);
  assert.ok(smc.reasons.length >= 2);
  assert.ok(['touch', 'wait'].includes(smc.plan.side));
});

test('Smart SMC warms up instead of inventing a structure', () => {
  const smc = analyzeSmartSMC(pullback().slice(0, 20), { pip: 2 });
  assert.equal(smc.ready, false);
  assert.equal(smc.bias, 'neutral');
  assert.match(smc.narrative, /Warming up/);
});

test('trade rules parse Rise/Fall windows and multiplier options', () => {
  const rules = tradeRulesFromContracts({
    available: [
      { contract_type: 'CALL', min_contract_duration: '15m', max_contract_duration: '1d', expiry_type: 'intraday' },
      { contract_type: 'PUT', min_contract_duration: '15m', max_contract_duration: '1d', expiry_type: 'intraday' },
      { contract_type: 'MULTUP', min_contract_duration: '0', max_contract_duration: '0', expiry_type: 'no_expiry', multiplier_range: '100,200,500' },
      { contract_type: 'MULTDOWN', min_contract_duration: '0', max_contract_duration: '0', expiry_type: 'no_expiry', multiplier_range: '100,200,500' },
    ],
  }, { tickSeconds: 2 });
  assert.equal(rules.hasRiseFall, true);
  assert.equal(rules.riseFall.windows.intraday.minSeconds, 900);
  assert.equal(rules.hasMultiplier, true);
  assert.deepEqual(rules.multipliers, [100, 200, 500]);
});

test('Rise/Fall accepts venue minutes while ticks remain clamped', () => {
  const minute = buildRiseFallProposal({ side: 'rise', stake: 1, duration: 15, unit: 'm', symbol: 'frxEURUSD', currency: 'USD' });
  assert.equal(minute.contract_type, 'CALL');
  assert.equal(minute.duration, 15);
  assert.equal(minute.duration_unit, 'm');
  const tick = buildRiseFallProposal({ side: 'fall', stake: 1, duration: 99, unit: 't', symbol: 'R_75', currency: 'USD' });
  assert.equal(tick.contract_type, 'PUT');
  assert.equal(tick.duration, 10);
  assert.equal(tick.duration_unit, 't');
});

test('Pro decision routes Rise/Fall and Multipliers by explicit mode', () => {
  const d = dataset();
  const base = { ...d, symbolInfo: { symbol: 'frxEURUSD' }, decimals: 2, timeframeId: '5m', minConfidence: 0, minEdge: 0, contracts };
  const rise = buildProDecision({ ...base, mode: 'risefall' });
  assert.equal(rise.action, 'trade');
  assert.equal(rise.tradeType, 'risefall');
  assert.equal(rise.side, 'risefall');
  assert.ok(['rise', 'fall'].includes(rise.direction));
  assert.ok(rise.candidates.every(c => c.tradeType === 'risefall'));

  const mult = buildProDecision({ ...base, mode: 'multiplier' });
  assert.equal(mult.action, 'trade');
  assert.equal(mult.tradeType, 'multiplier');
  assert.equal(mult.multiplier, 100);
  assert.ok(mult.stopPrice < mult.price);
  assert.ok(mult.targetPrice > mult.price);
  assert.ok(mult.riskReward >= 1.8);
  assert.ok(mult.candidates.every(c => c.tradeType === 'multiplier'));

  const synthetic = buildProDecision({ ...base, symbolInfo: { symbol: 'R_75' }, mode: 'multiplier' });
  assert.equal(synthetic.action, 'stand_aside');
  assert.equal(isVolatilitySymbol('R_75'), true);
  assert.equal(isVolatilitySymbol('1HZ100V'), true);
  assert.equal(isVolatilitySymbol('frxEURUSD'), false);
});

test('Pro autotrader dispatches Rise/Fall and Multipliers to the broker', () => {
  const d = dataset();
  const calls = [];
  const broker = {
    state: { auth: true, accountType: 'demo', currency: 'USD', positions: [] },
    openPositions: () => [],
    placeRiseFall: order => { calls.push({ kind: 'risefall', order }); return order; },
    placeMultiplier: order => { calls.push({ kind: 'multiplier', order }); return order; },
  };
  const input = { ...d, symbol: 'frxEURUSD', symbolInfo: { symbol: 'frxEURUSD' }, decimals: 2, timeframeId: '5m', contracts };

  const rise = new ProAutotrader(broker);
  rise.arm({ mode: 'risefall', minConfidence: 0, minEdge: 0, cooldownSec: 0 });
  assert.equal(rise.scan(input).ok, true);
  assert.equal(calls[0].kind, 'risefall');
  assert.ok(['rise', 'fall'].includes(calls[0].order.side));

  const mult = new ProAutotrader(broker);
  mult.arm({ mode: 'multiplier', minConfidence: 0, minEdge: 0, cooldownSec: 0 });
  assert.equal(mult.scan(input).ok, true);
  assert.equal(calls[1].kind, 'multiplier');
  assert.ok(calls[1].order.multiplier >= 100);
});

test('Pro autotrader defaults to Touch / No Touch only', () => {
  const d = dataset();
  const calls = [];
  const broker = {
    state: { auth: true, accountType: 'demo', currency: 'USD', positions: [] },
    openPositions: () => [],
    placeTouch: order => { calls.push(order); return order; },
    placeRiseFall: order => { calls.push(order); return order; },
    placeMultiplier: order => { calls.push(order); return order; },
  };
  const autotrader = new ProAutotrader(broker);
  assert.equal(autotrader.config.mode, 'touch_no_touch');
  autotrader.arm({ minConfidence: 0, minEdge: 0, cooldownSec: 0 });
  const result = autotrader.scan({ ...d, symbol: 'R_75', symbolInfo: { symbol: 'R_75' }, decimals: 2, timeframeId: '5m', contracts });
  assert.equal(result.ok, true);
  assert.ok(['touch', 'no_touch'].includes(calls[0].side));
});

test('Deriv broker builds the correct proposal for each family', () => {
  const broker = Object.create(DerivBroker.prototype);
  broker.state = { currency: 'USD' };
  const rise = broker._buildProposal({ kind: 'risefall', direction: 'fall', amount: 1, duration: 15, unit: 'm', symbol: 'frxEURUSD' });
  assert.equal(rise.contract_type, 'PUT');
  assert.equal(rise.duration_unit, 'm');
  const mult = broker._buildProposal({ kind: 'multiplier', direction: 'down', amount: 2, multiplier: 200, symbol: 'frxEURUSD', stopLoss: 1, takeProfit: 2 });
  assert.equal(mult.contract_type, 'MULTDOWN');
  assert.equal(mult.multiplier, '200');
  assert.equal(mult.limit_order.stop_loss, 1);
  const touch = broker._buildProposal({ kind: 'touch', side: 'touch', amount: 1, barrier: 1.1, duration: 5, unit: 't', symbol: 'R_75' });
  assert.equal(touch.contract_type, 'ONETOUCH');
  assert.equal(buildMultiplierProposal({ side: 'up', stake: 1, multiplier: 100, symbol: 'frxEURUSD' }).contract_type, 'MULTUP');
});
