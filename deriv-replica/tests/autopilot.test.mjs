import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTOPILOT_DEFAULTS,
  applyTradeResult,
  autopilotDecision,
  candidatesForMarket,
  defaultLearning,
  effectiveConfig,
  estimatePayout,
  mistakeReason,
  normalizeAutopilot,
  normalizeLearning,
} from '../src/lib/autopilot.js';
import { Autopilot } from '../src/lib/autopilot.js';
import { isDemoAccount, pickAccount, preferredAccountType } from '../src/lib/derivClient.js';
import { loadTape, makeTerminal, tickTape } from './helpers.mjs';

const NOW = 1_800_000_000_000;

function pulse(overrides = {}) {
  return {
    ok: true,
    bias: 'bullish',
    confidence: 78,
    grade: 'A',
    components: [
      { key: 'trend', label: 'TREND', value: 0.6 },
      { key: 'momentum', label: 'MOMENTUM', value: 0.4 },
      { key: 'structure', label: 'STRUCTURE', value: 0.5 },
    ],
    regime: 'normal',
    setup: { state: 'confirmed', quality: 74, bias: 'bullish' },
    riseFall: { ok: true, side: 'rise', confidence: 80, reason: 'Rise aligns.' },
    digit: {
      ok: true,
      side: 'over',
      digit: 4,
      label: 'OVER 4',
      confidence: 76,
      win: 0.61,
      recentWin: 0.66,
      base: 0.5,
      z: 2.8,
      reason: 'Digit edge.',
      best: { side: 'over', digit: 4, label: 'OVER 4', win: 0.61, base: 0.5, z: 2.8 },
    },
    touch: {
      ok: true, side: 'touch', direction: 'below', pct: 0.35, confidence: 74,
      expiry: { duration: 2, unit: 'm' }, reason: 'Touch below.',
    },
    ...overrides,
  };
}

function learning(overrides = {}) {
  return normalizeLearning({ ...defaultLearning(NOW), ...overrides }, NOW);
}

function decision(overrides = {}) {
  return autopilotDecision({
    marketData: [{ symbol: 'R_75', price: 1000, pip: 4, pulse: pulse() }],
    learning: learning(),
    config: { ...AUTOPILOT_DEFAULTS, enabled: true },
    accountType: 'demo',
    loggedIn: true,
    auth: true,
    balance: 100,
    currency: 'USD',
    now: NOW,
    ...overrides,
  });
}

test('autopilot defaults are safe: disarmed on load, demo-sized', () => {
  const cfg = normalizeAutopilot({ enabled: true, realArmed: true, minConfidence: 99, baseStake: 999 });
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.realArmed, false);
  assert.equal(cfg.minConfidence, 95);
  assert.equal(cfg.baseStake, 50);
  assert.deepEqual(cfg.families, AUTOPILOT_DEFAULTS.families);
});

test('real mode tightens the risk budget', () => {
  const cfg = effectiveConfig({ ...AUTOPILOT_DEFAULTS, enabled: true }, 'real');
  assert.equal(cfg.maxStake, 0.5);
  assert.equal(cfg.maxTrades, 6);
  assert.equal(cfg.maxConsecutiveLosses, 2);
  assert.equal(cfg.minConfidence, 82);
  assert.equal(cfg.enabled, true);
});

test('account selection prefers demo unless the trader picked real', () => {
  const accounts = [
    { account: 'CR123', isDemo: false },
    { account: 'VR456', isDemo: true },
  ];
  assert.equal(pickAccount(accounts, 'demo').account, 'VR456');
  assert.equal(pickAccount(accounts, 'real').account, 'CR123');
  assert.equal(isDemoAccount(accounts[1]), true);
  assert.equal(preferredAccountType(), 'demo');
});

test('every family produces a candidate with a positive estimated payout', () => {
  const rows = candidatesForMarket({
    symbol: 'R_75', price: 1000, pip: 4, pulse: pulse(), now: NOW, learning: learning(),
  });
  assert.deepEqual(rows.map(r => r.family).sort(), ['digits', 'risefall', 'touch']);
  for (const row of rows) {
    assert.ok(row.payout > 1);
    assert.ok(row.ev > -1);
    assert.ok(Number.isFinite(row.score));
  }
  const digit = rows.find(r => r.family === 'digits');
  assert.equal(digit.key, 'digits:over:4');
  assert.equal(digit.ticks, 1);
  assert.ok(digit.prob > 0.5);
  const touch = rows.find(r => r.family === 'touch');
  assert.ok(touch.barrier < 1000);
  const rf = rows.find(r => r.family === 'risefall');
  assert.equal(rf.strategy, 'A+ TREND CONTINUATION');
});

test('the gate refuses when off, logged out, real-unconfirmed, or at the trade cap', () => {
  assert.equal(decision({ config: { ...AUTOPILOT_DEFAULTS } }).state, 'off');
  assert.equal(decision({ loggedIn: false }).state, 'login');
  assert.equal(decision({ auth: false }).state, 'auth');
  assert.equal(decision({ accountType: 'real' }).state, 'real-guard');
  assert.equal(decision({ openCount: 1 }).state, 'open');
  assert.equal(decision({ inFlight: 1 }).state, 'flight');
  assert.equal(decision({ learning: learning({ session: { trades: 20 } }) }).state, 'limit');
});

test('the gate refuses stale feeds, low confidence and cooldowns', () => {
  assert.equal(decision({ feedLive: false }).state, 'feed');
  const low = pulse({ riseFall: { ok: true, side: 'rise', confidence: 55 }, digit: { ok: false }, touch: { ok: false } });
  assert.equal(decision({ marketData: [{ symbol: 'R_75', price: 1000, pip: 4, pulse: low }] }).state, 'wait');
  const cooled = learning({ session: { lastTradeAt: NOW - 5000 } });
  assert.equal(decision({ learning: cooled }).state, 'cooldown');
});

test('a positive edge produces a sized order and a candidate', () => {
  const out = decision();
  assert.equal(out.ok, true);
  assert.equal(out.state, 'trade');
  assert.ok(out.candidate);
  assert.ok(out.stake >= 0.35);
  assert.ok(out.candidate.ev >= 0.02);
  assert.match(out.reason, /EV/);
});

test('a win improves the weights and lowers the confidence gate', () => {
  const start = learning();
  const { learning: next, mistake } = applyTradeResult(start, {
    won: true, profit: 0.7, strategyKey: 'digits:over:4', family: 'digits',
    symbol: 'R_75', confidence: 76, ev: 0.08, z: 2.1, setupState: 'confirmed',
  }, { ...AUTOPILOT_DEFAULTS, enabled: true }, NOW);
  assert.equal(mistake, null);
  assert.ok(next.weights.digits > start.weights.digits);
  assert.ok(next.strategies['digits:over:4'].weight > 1);
  assert.ok(next.markets.R_75.weight > 1);
  assert.ok(next.threshold < start.threshold);
  assert.ok(next.stakeFactor > start.stakeFactor);
  assert.equal(next.totals.wins, 1);
  assert.equal(next.session.wins, 1);
});

test('a loss records the mistake and raises the bar', () => {
  const start = learning();
  const { learning: next, mistake } = applyTradeResult(start, {
    won: false, profit: -1, strategyKey: 'digits:under:8', family: 'digits',
    symbol: 'R_75', confidence: 66, ev: 0.03, z: 1.4, setupState: 'armed',
  }, { ...AUTOPILOT_DEFAULTS, enabled: true }, NOW);
  assert.equal(mistake.reason, 'digit noise');
  assert.ok(next.weights.digits < start.weights.digits);
  assert.ok(next.strategies['digits:under:8'].weight < 1);
  assert.ok(next.threshold > start.threshold);
  assert.ok(next.stakeFactor < start.stakeFactor);
  assert.equal(next.session.consecutiveLosses, 1);
  assert.equal(next.mistakes[0].reason, 'digit noise');
});

test('two losses halt only that contract lane', () => {
  const cfg = { ...AUTOPILOT_DEFAULTS, enabled: true, maxConsecutiveLosses: 2 };
  let state = learning();
  const trade = {
    won: false, profit: -0.35, strategyKey: 'risefall:rise', family: 'risefall',
    symbol: 'R_50', confidence: 70, ev: 0.04, setupState: 'confirmed', regime: 'expansion',
  };
  let result = applyTradeResult(state, trade, cfg, NOW);
  state = result.learning;
  assert.equal(state.session.halted, false);
  result = applyTradeResult(state, trade, cfg, NOW + 1000);
  state = result.learning;
  assert.equal(state.session.consecutiveLosses, 2);
  assert.equal(state.session.halted, false);
  assert.equal(state.lanes.risefall.halted, true);
  assert.equal(state.lanes.digits.halted, false);
  assert.equal(state.lanes.touch.halted, false);
  assert.ok(state.strategies['risefall:rise'].cooldownUntil > NOW);
});

test('the session loss limit halts the bot', () => {
  const cfg = { ...AUTOPILOT_DEFAULTS, enabled: true, maxConsecutiveLosses: 10, maxSessionLoss: 2 };
  let state = learning();
  state = applyTradeResult(state, {
    won: false, profit: -2.5, strategyKey: 'touch:no_touch:above', family: 'touch',
    symbol: 'R_75', confidence: 68, ev: 0.03, setupState: 'wait',
  }, cfg, NOW).learning;
  assert.equal(state.session.halted, true);
  assert.match(state.session.haltReason, /Session loss limit/);
});

test('mistake classification explains a loss in plain language', () => {
  const cfg = { ...AUTOPILOT_DEFAULTS, enabled: true, minConfidence: 64, minEdge: 0.02 };
  assert.equal(mistakeReason({ setupState: 'late' }, cfg), 'late entry');
  assert.equal(mistakeReason({ family: 'digits', z: 1.2 }, cfg), 'digit noise');
  assert.equal(mistakeReason({ family: 'risefall', regime: 'expansion', confidence: 70, ev: 0.05 }, cfg), 'expansion whipsaw');
  assert.equal(mistakeReason({ family: 'touch', confidence: 65, ev: 0.05 }, cfg), 'thin touch edge');
  assert.equal(mistakeReason({ family: 'risefall', confidence: 66, ev: 0.03, regime: 'normal' }, cfg), 'thin confidence');
});

test('payout estimates cover the six offered digit contracts', () => {
  for (const [side, digit] of [['over', 2], ['over', 3], ['over', 4], ['under', 6], ['under', 7], ['under', 8]]) {
    const p = estimatePayout({ family: 'digits', side, digit });
    assert.ok(p > 1);
  }
});


test('the controller scans, places a digit order and learns from the settlement', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  const tape = tickTape(1000, 7, 0.0002, 0.0004);
  // Force the last digit into 5..9 so the over/under read is unmistakable.
  tape.prices = tape.prices.map((p, i) => +(Math.floor(p * 100) / 100 + (5 + (i % 5)) / 10000).toFixed(4));
  loadTape(terminal, 'R_75', tape);

  const engine = new Autopilot({ terminal, now: () => NOW });
  engine.attach();
  const armed = engine.arm();
  assert.equal(armed.ok, true);
  assert.equal(engine.config.enabled, true);

  engine._scan(NOW);
  assert.equal(client.proposals().length, 1);
  assert.equal(client.lastProposal().contract_type, 'DIGITOVER');
  assert.equal(client.lastProposal().duration, 1);
  assert.equal(terminal.lastOrder.source, 'autopilot');
  assert.equal(terminal.lastOrder.strategyKey, 'digits:over:4');
  assert.equal(terminal.positions.length, 1);

  terminal._onContract({ contract_id: 9001, status: 'won', profit: 0.95, is_sold: 1 });
  assert.deepEqual(engine._pending, {});
  assert.equal(engine.learning.lanes.digits.wins, 1);
  assert.equal(engine.learning.totals.trades, 1);
  assert.equal(engine.learning.totals.wins, 1);
  assert.ok(engine.learning.weights.digits > 1);
  assert.equal(engine.learning.session.wins, 1);
  assert.match(engine.snapshot().status.reason, /WIN/);
});


test('the autopilot considers every offered over/under contract', () => {
  const six = [
    { side: 'over', digit: 2, label: 'OVER 2', win: 0.9, base: 0.7, z: 3 },
    { side: 'over', digit: 3, label: 'OVER 3', win: 0.9, base: 0.6, z: 3 },
    { side: 'over', digit: 4, label: 'OVER 4', win: 0.9, base: 0.5, z: 3 },
    { side: 'under', digit: 6, label: 'UNDER 6', win: 0.9, base: 0.6, z: 3 },
    { side: 'under', digit: 7, label: 'UNDER 7', win: 0.9, base: 0.7, z: 3 },
    { side: 'under', digit: 8, label: 'UNDER 8', win: 0.9, base: 0.8, z: 3 },
  ];
  const rows = candidatesForMarket({
    symbol: 'R_75', price: 1000, pip: 4, now: NOW, learning: learning(),
    pulse: pulse({
      riseFall: { ok: false }, touch: { ok: false },
      digit: { ok: true, best: six[2], candidates: six, recentWin: 0.9, confidence: 90 },
    }),
  }).filter(r => r.family === 'digits');
  assert.deepEqual(rows.map(r => r.key).sort(), [
    'digits:over:2', 'digits:over:3', 'digits:over:4',
    'digits:under:6', 'digits:under:7', 'digits:under:8',
  ]);
});


test('the controller arms demo immediately but real only after confirmation', () => {
  const fakeTerminal = accountType => ({
    reports: [],
    store: {},
    snapshot: () => ({
      accountType, currency: 'USD', balance: 100, loggedIn: true, auth: true,
      positions: [], inFlight: 0, market: { connected: true, age: 100 },
    }),
    on() {}, off() {}, log() {}, toast() {},
  });
  const demo = new Autopilot({ terminal: fakeTerminal('demo'), now: () => NOW });
  assert.equal(demo.arm().ok, true);
  assert.equal(demo.config.realArmed, false);

  const real = new Autopilot({ terminal: fakeTerminal('real'), now: () => NOW });
  const refused = real.arm();
  assert.equal(refused.ok, false);
  assert.equal(real.config.enabled, false);
  const armed = real.arm({ realConfirmed: true });
  assert.equal(armed.ok, true);
  assert.equal(real.config.realArmed, true);
});


test('changing account class or ending the session disarms the controller', () => {
  const fakeTerminal = {
    reports: [], store: {}, on() {}, off() {}, log() {}, toast() {},
    snapshot: () => ({ accountType: 'demo', currency: 'USD', balance: 100, loggedIn: true, auth: true, positions: [], inFlight: 0, market: { connected: true, age: 100 } }),
  };
  const engine = new Autopilot({ terminal: fakeTerminal, now: () => NOW });
  assert.equal(engine.arm().ok, true);
  engine.setAccount('real', 'USD', 100, true);
  assert.equal(engine.config.enabled, false);
  assert.match(engine.snapshot().status.reason, /Account switched/);

  engine.setAccount('demo', 'USD', 100, true);
  assert.equal(engine.arm().ok, true);
  engine.setAccount('demo', 'USD', 100, false);
  assert.equal(engine.config.enabled, false);
  assert.match(engine.snapshot().status.reason, /Session ended/);
});


test('the A+ filter refuses B-grade, armed and weak-skew setups', () => {
  const weak = pulse({
    grade: 'B',
    confidence: 66,
    components: [
      { key: 'trend', label: 'TREND', value: 0.2 },
      { key: 'momentum', label: 'MOMENTUM', value: 0.1 },
      { key: 'structure', label: 'STRUCTURE', value: 0.1 },
    ],
    setup: { state: 'armed', quality: 45, bias: 'bullish' },
    riseFall: { ok: true, side: 'rise', confidence: 68, reason: 'Weak.' },
    digit: {
      ok: true, best: { side: 'over', digit: 4, label: 'OVER 4', win: 0.54, base: 0.5, z: 1.4 },
      candidates: [{ side: 'over', digit: 4, label: 'OVER 4', win: 0.54, base: 0.5, z: 1.4 }],
      stats: null, recentWin: 0.54, confidence: 60,
    },
    touch: { ok: true, side: 'touch', direction: 'below', pct: 0.35, confidence: 66, expiry: { duration: 5, unit: 'm' } },
  });
  const rows = candidatesForMarket({ symbol: 'R_75', price: 1000, pip: 4, pulse: weak, now: NOW, learning: learning() });
  assert.equal(rows.length, 0);
});

test('the family gate selects each contract lane independently', () => {
  for (const family of ['risefall', 'digits', 'touch']) {
    const out = decision({ family });
    assert.equal(out.ok, true, `${family} should have an order`);
    assert.equal(out.candidate.family, family);
  }
});

test('a halted lane does not stop the other contract lanes', () => {
  const halted = learning({
    lanes: {
      digits: { halted: true, haltReason: 'Over/Under lane stopped after 2 losses.' },
    },
  });
  assert.equal(decision({ family: 'digits', learning: halted }).state, 'lane-halted');
  assert.equal(decision({ family: 'risefall', learning: halted }).ok, true);
  assert.equal(decision({ family: 'touch', learning: halted }).ok, true);
});
