import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TOUCH_EXPIRY_LADDER,
  barrierPctFor,
  expiryLabel,
  expirySeconds,
  formatSeconds,
  nextExpiryRung,
  normCdf,
  normInv,
  parseDurationSeconds,
  planTouch,
  sigmaPerSecond,
  touchBoundsFromContracts,
  touchDurationAllowed,
  touchProbability,
  touchRulesFromContracts,
} from '../src/lib/touch.js';

const SIGMA = 0.0002895; // R_75-like: 0.253% ATR over a 30s bar

test('the normal helpers agree with each other', () => {
  for (const z of [-3, -1.28, 0, 0.45, 1.28, 2.5]) {
    assert.ok(Math.abs(normCdf(normInv(normCdf(z))) - normCdf(z)) < 1e-6);
  }
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-9);
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 1e-4);
  assert.ok(Math.abs(normInv(0.675) - 0.4538) < 1e-3);
  assert.equal(normInv(0), -Infinity);
  assert.equal(normInv(1), Infinity);
});

test('durations convert between seconds, minutes and labels', () => {
  assert.equal(expirySeconds({ duration: 45, unit: 's' }), 45);
  assert.equal(expirySeconds({ duration: 3, unit: 'm' }), 180);
  assert.equal(expirySeconds({ duration: 1, unit: 'h' }), 3600);
  assert.equal(expiryLabel({ duration: 45, unit: 's' }), '45s');
  assert.equal(expiryLabel({ duration: 3, unit: 'm' }), '3m');
  assert.equal(expiryLabel({ duration: 3, unit: 'nonsense' }), '3m');
  assert.equal(formatSeconds(45), '45s');
  assert.equal(formatSeconds(180), '3m');
  assert.equal(formatSeconds(3600), '1h');
  assert.deepEqual(nextExpiryRung(180), { duration: 5, unit: 'm' });
  assert.deepEqual(nextExpiryRung(3600), { duration: 2, unit: 'h' });
  assert.ok(!TOUCH_EXPIRY_LADDER.some(r => r.unit === 's'));
  assert.ok(TOUCH_EXPIRY_LADDER.some(r => r.unit === 't'));
  assert.ok(TOUCH_EXPIRY_LADDER.some(r => r.unit === 'm'));
});

test('the venue catalogue narrows the Touch duration range', () => {
  assert.equal(parseDurationSeconds('15s'), 15);
  assert.equal(parseDurationSeconds('2m'), 120);
  assert.equal(parseDurationSeconds('1h'), 3600);
  assert.equal(parseDurationSeconds('1d'), 86400);
  assert.equal(parseDurationSeconds('ticks'), null);

  const bounds = touchBoundsFromContracts({
    available: [
      { contract_type: 'ONETOUCH', min_contract_duration: '2m', max_contract_duration: '1d' },
      { contract_type: 'NOTOUCH', min_contract_duration: '2m', max_contract_duration: '12h' },
      { contract_type: 'CALL', min_contract_duration: '1t', max_contract_duration: '10t' },
    ],
  });
  assert.deepEqual(bounds, { minSeconds: 120, maxSeconds: 43200 });
  assert.equal(touchBoundsFromContracts({ available: [] }), null);
  assert.equal(touchBoundsFromContracts(null), null);
});

test('contracts_for rules keep tick, intraday and daily windows separate', () => {
  const rules = touchRulesFromContracts({
    available: [
      { contract_type: 'ONETOUCH', expiry_type: 'tick', min_contract_duration: '5t', max_contract_duration: '10t', barrier: '+10.8752' },
      { contract_type: 'NOTOUCH', expiry_type: 'tick', min_contract_duration: '5t', max_contract_duration: '10t', barrier: '+10.8752' },
      { contract_type: 'ONETOUCH', expiry_type: 'intraday', min_contract_duration: '2m', max_contract_duration: '1d', barrier: '+53.3406' },
      { contract_type: 'NOTOUCH', expiry_type: 'intraday', min_contract_duration: '2m', max_contract_duration: '1d', barrier: '+53.3406' },
      { contract_type: 'ONETOUCH', expiry_type: 'daily', min_contract_duration: '1d', max_contract_duration: '365d', barrier: '44743.5811' },
    ],
  }, { tickSeconds: 2 });
  assert.equal(rules.hasTouch, true);
  assert.equal(rules.hasNoTouch, true);
  assert.deepEqual(rules.windows.tick, { minSeconds: 10, maxSeconds: 20, minTicks: 5, maxTicks: 10 });
  assert.deepEqual(rules.windows.intraday, { minSeconds: 120, maxSeconds: 86400 });
  assert.deepEqual(rules.windows.daily, { minSeconds: 86400, maxSeconds: 31536000 });
  assert.equal(rules.barrierDecimals, 4);
  assert.equal(touchDurationAllowed(rules, { duration: 5, unit: 'm' }), true);
  assert.equal(touchDurationAllowed(rules, { duration: 1, unit: 'm' }), false);
  assert.equal(touchDurationAllowed(rules, { duration: 5, unit: 's' }), false);
  assert.equal(touchDurationAllowed(rules, { duration: 5, unit: 't' }), true);
  assert.equal(touchDurationAllowed(rules, { duration: 4, unit: 't' }), false);
});

test('a daily-only market plans in days and refuses intraday expiries', () => {
  const rules = touchRulesFromContracts({
    available: [
      { contract_type: 'ONETOUCH', expiry_type: 'daily', min_contract_duration: '1d', max_contract_duration: '365d', barrier: '1.07326' },
      { contract_type: 'NOTOUCH', expiry_type: 'daily', min_contract_duration: '1d', max_contract_duration: '365d', barrier: '1.07326' },
    ],
  });
  assert.deepEqual(rules.windows, { daily: { minSeconds: 86400, maxSeconds: 31536000 } });
  const plan = planTouch({ side: 'touch', price: 1.07, sigma: 0.00005, regime: 'normal', rules });
  assert.equal(plan.ok, true);
  assert.equal(plan.chosen.unit, 'd');
  assert.equal(plan.chosen.type, 'daily');
  assert.equal(touchDurationAllowed(rules, { duration: 5, unit: 'm' }), false);
});

test('a market with no Touch rows is rejected before planning', () => {
  const rules = touchRulesFromContracts({ available: [{ contract_type: 'CALL', expiry_type: 'tick', min_contract_duration: '1t', max_contract_duration: '10t' }] });
  assert.equal(rules.hasTouch, false);
  assert.equal(rules.hasNoTouch, false);
  assert.deepEqual(rules.windows, {});
});

test('ATR becomes a per-second volatility', () => {
  const sigma = sigmaPerSecond({ atrPct: 0.253, barSeconds: 30 });
  assert.ok(sigma > 0);
  assert.ok(Math.abs(sigma - SIGMA) < 1e-6);
  assert.ok(sigmaPerSecond({ atr: 2.54, price: 1000, barSeconds: 30 }) > 0);
  assert.equal(sigmaPerSecond({ atrPct: 0, barSeconds: 30 }), null);
  assert.equal(sigmaPerSecond({ atrPct: 0.2, barSeconds: 0 }), null);
});

test('touch probability rises with time and falls with distance', () => {
  const near = touchProbability(0.1, SIGMA, 180);
  const far = touchProbability(0.3, SIGMA, 180);
  assert.ok(near > far);
  assert.ok(touchProbability(0.1, SIGMA, 60) < near);
  assert.ok(touchProbability(0.1, SIGMA, 600) > near);
  assert.equal(touchProbability(0, SIGMA, 180), 0);
  assert.equal(touchProbability(0.1, 0, 180), 0);
  assert.ok(touchProbability(0.01, SIGMA, 900) <= 1);
});

test('the barrier is calibrated to the requested win probability', () => {
  const pct = barrierPctFor({ side: 'touch', sigma: SIGMA, seconds: 240, targetProb: 0.65 });
  assert.ok(Math.abs(touchProbability(pct, SIGMA, 240) - 0.65) < 1e-6);
  const noTouch = barrierPctFor({ side: 'no_touch', sigma: SIGMA, seconds: 900, targetProb: 0.8 });
  assert.ok(Math.abs((1 - touchProbability(noTouch, SIGMA, 900)) - 0.8) < 1e-6);
  assert.ok(noTouch > pct);
});

test('planTouch picks a valid intraday expiry in every regime', () => {
  const normal = planTouch({ side: 'touch', price: 1000, sigma: SIGMA, regime: 'normal' });
  assert.equal(normal.ok, true);
  assert.ok(normal.chosen.seconds >= 60);
  assert.ok(normal.chosen.prob >= 0.55 && normal.chosen.prob <= 0.85);
  assert.ok(normal.chosen.ev >= 0.04);

  const fast = planTouch({ side: 'touch', price: 1000, sigma: SIGMA, regime: 'expansion' });
  assert.equal(fast.ok, true);
  assert.ok(fast.chosen.seconds >= 120);
  assert.equal(fast.chosen.unit, 'm');
  assert.equal(fast.chosen.type, 'intraday');
});

test('planTouch keeps No Touch on the minute rungs and respects bounds', () => {
  const quiet = planTouch({ side: 'no_touch', price: 1000, sigma: SIGMA, regime: 'compression' });
  assert.equal(quiet.ok, true);
  assert.ok(quiet.chosen.seconds >= 60);
  assert.ok(quiet.chosen.prob >= 0.55);

  const bounded = planTouch({
    side: 'touch', price: 1000, sigma: SIGMA, regime: 'expansion',
    minSeconds: 120, maxSeconds: 600,
  });
  assert.equal(bounded.ok, true);
  assert.equal(bounded.chosen.seconds, 120);

  const impossible = planTouch({
    side: 'touch', price: 1000, sigma: SIGMA, regime: 'normal',
    minSeconds: 15, maxSeconds: 30,
  });
  assert.equal(impossible.ok, false);
  assert.match(impossible.reason, /edge gate/);
  assert.equal(planTouch({ side: 'touch', price: 0, sigma: SIGMA }), null);
  assert.equal(planTouch({ side: 'touch', price: 1000, sigma: 0 }), null);
});

test('planTouch honours a learned minimum barrier distance', () => {
  const plan = planTouch({
    side: 'touch', price: 1000, sigma: SIGMA, regime: 'normal', minPct: 0.5,
  });
  assert.equal(plan.ok, true);
  assert.ok(plan.pct >= 0.5);
  assert.ok(plan.chosen.seconds >= 60);
});
