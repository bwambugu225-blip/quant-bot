import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_AUTO_DEFAULTS, aiTouchPlan, normalizeAiAuto } from '../src/lib/aiTrader.js';

const insight = (over = {}) => ({
  bias: 'bullish', confidence: 82, at: 1_000_000,
  play: { side: 'touch', text: 'Buy a Touch above the range.' },
  ...over,
});

const base = over => ({
  insight: insight(), price: 1000, config: { ...AI_AUTO_DEFAULTS, enabled: true },
  modes: ['touch', 'multiplier'], loggedIn: true, now: 1_010_000,
  barrierPip: 2, defaultPct: 0.25, stake: 45.5, minStake: 45.5,
  duration: 2, unit: 'm', ...over,
});

test('bullish Touch puts the barrier above spot', () => {
  const p = aiTouchPlan(base());
  assert.equal(p.ok, true);
  assert.equal(p.side, 'touch');
  assert.equal(p.direction, 'above');
  assert.ok(p.barrier > 1000);
  assert.equal(p.duration, 2);
  assert.equal(p.unit, 'm');
});

test('bearish No Touch puts the barrier above spot', () => {
  const p = aiTouchPlan(base({ insight: insight({ bias: 'bearish', play: { side: 'no_touch' } }) }));
  assert.equal(p.ok, true);
  assert.equal(p.side, 'no_touch');
  assert.equal(p.direction, 'above');
  assert.ok(p.barrier > 1000);
});

test('the confidence gate, wait side and neutral bias all stand aside', () => {
  assert.equal(aiTouchPlan(base({ insight: insight({ confidence: 60 }) })).state, 'confidence');
  assert.equal(aiTouchPlan(base({ insight: insight({ play: { side: 'wait' } }) })).state, 'wait');
  assert.equal(aiTouchPlan(base({ insight: insight({ bias: 'neutral' }) })).state, 'neutral');
  assert.equal(aiTouchPlan(base({ insight: insight({ play: { side: 'long' } }) })).state, 'side');
});

test('open contracts, in-flight orders, the trade cap and cooldown block entry', () => {
  assert.equal(aiTouchPlan(base({ openCount: 1 })).state, 'open');
  assert.equal(aiTouchPlan(base({ inFlight: 1 })).state, 'flight');
  assert.equal(aiTouchPlan(base({ trades: 3 })).state, 'limit');
  const cooling = aiTouchPlan(base({ lastTradeAt: 990_000, now: 1_010_000 }));
  assert.equal(cooling.state, 'cooldown');
});

test('a read already traded or older than two minutes is stale', () => {
  assert.equal(aiTouchPlan(base({ lastTradeAt: 1_005_000, config: { ...AI_AUTO_DEFAULTS, enabled: true, cooldownSec: 0 } })).state, 'stale');
  assert.equal(aiTouchPlan(base({ now: 1_200_001 })).state, 'stale');
  assert.equal(aiTouchPlan(base({ processedInsightAt: 1_000_000 })).state, 'stale');
});

test('distance override wins and No Touch falls back to at least 0.5%', () => {
  const custom = aiTouchPlan(base({ config: { ...AI_AUTO_DEFAULTS, enabled: true, distancePct: 1 } }));
  assert.equal(custom.distancePct, 1);
  const noTouch = aiTouchPlan(base({ insight: insight({ play: { side: 'no_touch' } }), defaultPct: 0.25 }));
  assert.equal(noTouch.distancePct, 0.5);
});

test('a market without Touch and an unauthenticated desk are refused', () => {
  assert.equal(aiTouchPlan(base({ modes: ['multiplier'] })).state, 'mode');
  assert.equal(aiTouchPlan(base({ loggedIn: false })).state, 'login');
});

test('config normalisation keeps limits sane and always starts disarmed', () => {
  const c = normalizeAiAuto({ enabled: true, minConfidence: 200, maxTrades: 0, cooldownSec: -2 });
  assert.equal(c.enabled, false);
  assert.equal(c.minConfidence, 95);
  assert.equal(c.maxTrades, 1);
  assert.equal(c.cooldownSec, 0);
});
