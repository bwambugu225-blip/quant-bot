import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planAutoTrade, autoCandidates, AUTO_DEFAULTS, AUTO_BANDS } from '../src/lib/autoTrader.js';

const pa = {
  state: 'confirmed', bias: 'up', quality: 82, atr: 0.5, target: 101.4, stop: 99.4,
  reason: 'Bullish engulfing at a pullback', structure: 'up',
};
const insight = { bias: 'bullish', confidence: 68 };

test('the default band is 60–500% and the default target is 150%', () => {
  assert.equal(AUTO_BANDS.min, 60);
  assert.equal(AUTO_BANDS.max, 500);
  assert.equal(AUTO_DEFAULTS.targetReturn, 150);
});

test('a confirmed setup with confluence produces a touch ladder in the bias direction', () => {
  const plan = planAutoTrade(pa, insight, 100, { targetReturn: 200 });
  assert.ok(plan);
  assert.equal(plan.side, 'touch');
  assert.equal(plan.bias, 'up');
  assert.equal(plan.targetReturn, 200);
  assert.ok(plan.pcts.length > 2);
  assert.ok(plan.pcts.every(p => p > 0));

  const cands = autoCandidates(plan, 100, 2, 8);
  assert.equal(cands.length, 8);
  assert.ok(cands.every(c => c.barrier > 100), 'every barrier is above spot');
  assert.ok(cands.some(c => Math.abs(c.barrier - 101.4) < 0.02), 'structural target is quoted');
});

test('a down setup places barriers below spot', () => {
  const plan = planAutoTrade({ ...pa, bias: 'down', target: 98.6, stop: 100.6 }, { bias: 'bearish', confidence: 70 }, 100);
  assert.ok(plan);
  const cands = autoCandidates(plan, 100, 2, 4);
  assert.ok(cands.every(c => c.barrier < 100));
});

test('wait, armed and late setups are never auto-traded', () => {
  for (const state of ['wait', 'armed', 'late']) {
    assert.equal(planAutoTrade({ ...pa, state }, insight, 100), null, state);
  }
});

test('opposing or unconvincing confluence blocks the trade', () => {
  assert.equal(planAutoTrade(pa, { bias: 'bearish', confidence: 80 }, 100), null);
  assert.equal(planAutoTrade(pa, { bias: 'neutral', confidence: 20 }, 100), null);
  assert.equal(planAutoTrade(pa, null, 100), null, 'no read means no trade');
});

test('a weak setup is refused and the target return is clamped to the band', () => {
  assert.equal(planAutoTrade({ ...pa, quality: 40 }, insight, 100), null);
  const low = planAutoTrade(pa, insight, 100, { targetReturn: 10 });
  assert.equal(low.targetReturn, 60);
  const high = planAutoTrade(pa, insight, 100, { targetReturn: 999 });
  assert.equal(high.targetReturn, 500);
});

test('a target on the wrong side of spot is refused', () => {
  assert.equal(planAutoTrade({ ...pa, target: 99.5 }, insight, 100), null);
  assert.equal(planAutoTrade({ ...pa, bias: 'down', target: 100.5 }, { bias: 'bearish', confidence: 70 }, 100), null);
});
