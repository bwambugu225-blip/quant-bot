import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PENDING_TYPES, pendingHit, pendingPercent, pendingSpec, pendingTriggerPrice, validatePendingOrder,
} from '../src/lib/pendingOrders.js';

test('pending types map to the correct side and trigger direction', () => {
  assert.equal(PENDING_TYPES.length, 4);
  const expect = {
    buy_stop: ['up', 'above'], sell_stop: ['down', 'below'],
    buy_limit: ['up', 'below'], sell_limit: ['down', 'above'],
  };
  for (const [id, [side, dir]] of Object.entries(expect)) {
    assert.equal(pendingSpec(id).side, side, id);
    assert.equal(pendingSpec(id).dir, dir, id);
  }
  assert.equal(pendingSpec('nope'), null);
});

test('validatePendingOrder rejects the wrong side of spot', () => {
  assert.equal(validatePendingOrder({ type: 'buy_stop', trigger: 1010, price: 1000 }).ok, true);
  assert.equal(validatePendingOrder({ type: 'buy_stop', trigger: 990, price: 1000 }).ok, false);
  assert.equal(validatePendingOrder({ type: 'sell_stop', trigger: 990, price: 1000 }).ok, true);
  assert.equal(validatePendingOrder({ type: 'sell_stop', trigger: 1010, price: 1000 }).ok, false);
  assert.equal(validatePendingOrder({ type: 'buy_limit', trigger: 990, price: 1000 }).ok, true);
  assert.equal(validatePendingOrder({ type: 'buy_limit', trigger: 1010, price: 1000 }).ok, false);
  assert.equal(validatePendingOrder({ type: 'sell_limit', trigger: 1010, price: 1000 }).ok, true);
  assert.equal(validatePendingOrder({ type: 'sell_limit', trigger: 990, price: 1000 }).ok, false);
  assert.equal(validatePendingOrder({ type: 'buy_stop', trigger: 0, price: 1000 }).ok, false);
  assert.equal(validatePendingOrder({ type: 'nope', trigger: 1, price: 1 }).ok, false);
  // A trigger that rounds back onto spot would fire immediately.
  assert.equal(validatePendingOrder({ type: 'buy_stop', trigger: 1000.4, price: 1000, pip: 0 }).ok, false);
});

test('pendingTriggerPrice lands on the correct side of spot', () => {
  assert.ok(pendingTriggerPrice('buy_stop', 1000, 0.5) > 1000);
  assert.ok(pendingTriggerPrice('sell_stop', 1000, 0.5) < 1000);
  assert.ok(pendingTriggerPrice('buy_limit', 1000, 0.5) < 1000);
  assert.ok(pendingTriggerPrice('sell_limit', 1000, 0.5) > 1000);
  assert.equal(pendingTriggerPrice('buy_stop', null, 0.5), null);
});

test('pendingHit fires only when the tape crosses the trigger', () => {
  const armed = type => ({ type, trigger: 1000, status: 'armed' });
  assert.equal(pendingHit(armed('buy_stop'), 1000), true);
  assert.equal(pendingHit(armed('buy_stop'), 999), false);
  assert.equal(pendingHit(armed('sell_stop'), 1000), true);
  assert.equal(pendingHit(armed('sell_stop'), 1001), false);
  assert.equal(pendingHit(armed('buy_limit'), 1000), true);
  assert.equal(pendingHit(armed('buy_limit'), 1001), false);
  assert.equal(pendingHit(armed('sell_limit'), 1000), true);
  assert.equal(pendingHit(armed('sell_limit'), 999), false);
  assert.equal(pendingHit({ ...armed('buy_stop'), status: 'filled' }, 2000), false);
  assert.equal(pendingHit({ type: 'nope', trigger: 1000 }, 1000), false);
});

test('pendingPercent reports the signed distance from spot', () => {
  assert.equal(pendingPercent('buy_stop', 1000, 1010), 1);
  assert.equal(pendingPercent('sell_stop', 1000, 990), -1);
  assert.equal(pendingPercent('buy_stop', 0, 10), null);
});
