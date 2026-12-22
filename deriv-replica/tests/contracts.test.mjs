import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TOUCH_SIDES, TOUCH_UNITS, touchContract, deriveBarrier, distanceInPrice, priceInPoints,
  barrierFromPercent, percentFromBarrier, buildTouchProposal, buildMultiplierProposal,
  multiplierContract, MULTIPLIER_SIDES, TRADE_MODES, multiplierLimitFromPrices,
} from '../src/lib/contracts.js';

test('the touch family maps to the Deriv contract types', () => {
  assert.equal(TOUCH_SIDES.length, 2);
  assert.equal(touchContract('touch'), 'ONETOUCH');
  assert.equal(touchContract('no_touch'), 'NOTOUCH');
  assert.equal(touchContract('nonsense'), 'ONETOUCH');
  assert.deepEqual(TOUCH_UNITS.map(u => u.id), ['t', 'm', 'h', 'd']);
});

test('a barrier sits the chosen distance above or below spot, rounded to pip', () => {
  assert.equal(deriveBarrier(1000, 'above', 0.5, 2), 1000.5);
  assert.equal(deriveBarrier(1000, 'below', 0.5, 2), 999.5);
  assert.equal(deriveBarrier(1000.1234, 'above', 0, 2), 1000.12);
  assert.equal(deriveBarrier(null, 'above', 1, 2), null);
});

test('points convert to a price distance and back', () => {
  assert.equal(distanceInPrice(40, 2), 0.4);
  assert.equal(distanceInPrice(40, 4), 0.004);
  assert.equal(distanceInPrice(10, 1), 1);
  assert.equal(priceInPoints(0.4, 2), 40);
  assert.equal(priceInPoints(1, 1), 10);
  assert.ok(Math.abs(priceInPoints(0.004, 4) - 40) < 1e-9);
});

test('percent and absolute barrier round-trip', () => {
  assert.equal(barrierFromPercent(1000, 'above', 1, 2), 1010);
  assert.equal(barrierFromPercent(1000, 'below', 1, 2), 990);
  assert.equal(barrierFromPercent(1000, 'above', 1, 0), 1010);
  assert.equal(barrierFromPercent(7362.3, 'above', 0.5, 0), 7399);
  assert.equal(barrierFromPercent(null, 'above', 1, 2), null);
  assert.equal(percentFromBarrier(1000, 1010), 1);
  assert.equal(percentFromBarrier(1000, 990), 1);
  assert.equal(percentFromBarrier(0, 10), null);
});

test('buildTouchProposal carries the barrier, duration and stake', () => {
  const p = buildTouchProposal({ side: 'no_touch', barrier: 999.5, stake: 1.2, duration: 3, unit: 'h', symbol: 'R_75', currency: 'USD' });
  assert.equal(p.contract_type, 'NOTOUCH');
  assert.equal(p.underlying_symbol, 'R_75');
  assert.equal(p.amount, 1.2);
  assert.equal(p.duration, 3);
  assert.equal(p.duration_unit, 'h');
  assert.equal(p.barrier, '999.5');
  assert.equal(p.currency, 'USD');
  assert.equal(p.basis, 'stake');
});

test('buildTouchProposal converts legacy seconds and rejects an unknown unit', () => {
  const fast = buildTouchProposal({ side: 'touch', barrier: 1000.2, stake: 0.35, duration: 45, unit: 's', symbol: 'R_75' });
  assert.equal(fast.duration, 2);
  assert.equal(fast.duration_unit, 'm');
  const fallback = buildTouchProposal({ side: 'touch', barrier: 1000.2, stake: 0.35, duration: 5, unit: 'ticks', symbol: 'R_75' });
  assert.equal(fallback.duration_unit, 'm');
  const ticks = buildTouchProposal({ side: 'touch', barrier: 1000.2, stake: 0.35, duration: 12, unit: 't', symbol: 'R_75' });
  assert.equal(ticks.duration, 10);
  assert.equal(ticks.duration_unit, 't');
  assert.throws(() => buildTouchProposal({ side: 'touch', barrier: 1000.2, stake: 0.1, duration: 5, unit: 'm', symbol: 'R_75' }), /at least 0.35/);
});


test('the multiplier family maps sides to MULTUP / MULTDOWN', () => {
  assert.deepEqual(MULTIPLIER_SIDES.map(s => s.contract), ['MULTUP', 'MULTDOWN']);
  assert.equal(multiplierContract('up'), 'MULTUP');
  assert.equal(multiplierContract('down'), 'MULTDOWN');
  assert.equal(multiplierContract('nonsense'), 'MULTUP');
  assert.deepEqual(TRADE_MODES.map(m => m.id), ['touch', 'multiplier']);
});

test('buildMultiplierProposal carries leverage and no expiry fields', () => {
  const p = buildMultiplierProposal({ side: 'down', stake: 2, multiplier: 200, symbol: 'frxEURUSD', currency: 'USD' });
  assert.equal(p.contract_type, 'MULTDOWN');
  assert.equal(p.underlying_symbol, 'frxEURUSD');
  assert.equal(p.amount, 2);
  assert.equal(p.basis, 'stake');
  assert.equal(p.currency, 'USD');
  assert.equal(p.multiplier, '200');
  assert.equal(p.duration, undefined);
  assert.equal(p.barrier, undefined);
});


test('drawn position boxes become monetary multiplier limits', () => {
  const long = multiplierLimitFromPrices({ side: 'long', entry: 100, stop: 99, target: 102, stake: 100, multiplier: 100 });
  assert.ok(long);
  assert.equal(long.stopLoss, 100);
  assert.equal(long.takeProfit, 200);
  assert.equal(long.riskReward, 2);
  const short = multiplierLimitFromPrices({ side: 'short', entry: 100, stop: 101, target: 98, stake: 100, multiplier: 100 });
  assert.ok(short);
  assert.equal(short.stopLoss, 100);
  assert.equal(short.takeProfit, 200);
  assert.equal(multiplierLimitFromPrices({ side: 'long', entry: 100, stop: 101, target: 102, stake: 100, multiplier: 100 }), null);
  assert.equal(multiplierLimitFromPrices({ side: 'long', entry: 100, stop: 99.99, target: 100.01, stake: 1, multiplier: 100 }), null);
});

test('buildMultiplierProposal sends limit_order amounts, not price levels', () => {
  const p = buildMultiplierProposal({ side: 'up', stake: 130, multiplier: 100, symbol: 'R_75', currency: 'KES', stopLoss: 65, takeProfit: 130 });
  assert.deepEqual(p.limit_order, { stop_loss: 65, take_profit: 130 });
  assert.equal(p.amount, 130);
  assert.equal(p.currency, 'KES');
  const bare = buildMultiplierProposal({ side: 'up', stake: 130, multiplier: 100, symbol: 'R_75', currency: 'KES' });
  assert.equal(bare.limit_order, undefined);
});
