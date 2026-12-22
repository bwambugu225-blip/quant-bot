import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTOPILOT_DEFAULTS,
  Autopilot,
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
import { isDemoAccount, pickAccount, preferredAccountType } from '../src/lib/derivClient.js';
import { loadTape, makeTerminal, tickTape } from './helpers.mjs';

const NOW = 1_800_000_000_000;
const CFG = { ...AUTOPILOT_DEFAULTS, enabled: true };

function pulse(overrides = {}) {
  return {
    ok: true,
    bias: 'bullish',
    confidence: 80,
    grade: 'A+',
    components: [
      { key: 'trend', label: 'TREND', value: 0.6 },
      { key: 'momentum', label: 'MOMENTUM', value: 0.4 },
      { key: 'structure', label: 'STRUCTURE', value: 0.5 },
    ],
    atr: 2.54,
    atrPct: 0.253,
    regime: 'normal',
    setup: { state: 'confirmed', quality: 80, bias: 'bullish' },
    touch: {
      ok: true, side: 'touch', direction: 'below', pct: 0.2, confidence: 80,
      expiry: { duration: 5, unit: 'm' }, reason: 'Touch below.',
    },
    ...overrides,
  };
}

function learning(overrides = {}) {
  return normalizeLearning({ ...defaultLearning(NOW), ...overrides }, NOW);
}

function marketRow(overrides = {}) {
  return { symbol: 'R_75', price: 1000, pip: 4, pulse: pulse(), tickSeconds: 2, ...overrides };
}

function decision(overrides = {}) {
  return autopilotDecision({
    marketData: [marketRow()],
    learning: learning(),
    config: CFG,
    accountType: 'demo',
    loggedIn: true,
    auth: true,
    balance: 100,
    currency: 'USD',
    now: NOW,
    ...overrides,
  });
}

function touchTrade(overrides = {}) {
  return {
    won: false,
    profit: -0.35,
    strategyKey: 'touch:touch:below',
    side: 'touch',
    symbol: 'R_75',
    confidence: 80,
    ev: 0.05,
    expirySeconds: 180,
    expiryLabel: '3m',
    setupState: 'confirmed',
    regime: 'normal',
    ...overrides,
  };
}

test('autopilot defaults are safe: disarmed on load, touch-only, demo-sized', () => {
  const cfg = normalizeAutopilot({
    enabled: true, realArmed: true, minConfidence: 99, baseStake: 999,
    minExpirySec: 1, maxExpirySec: 999999,
  });
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.realArmed, false);
  assert.equal(cfg.minConfidence, 95);
  assert.equal(cfg.baseStake, 50);
  assert.equal(cfg.minExpirySec, 15);
  assert.equal(cfg.maxExpirySec, 86400);
  assert.equal(cfg.families, undefined, 'the autopilot no longer has family toggles');
});

test('real mode tightens the risk budget and the expiry ceiling', () => {
  const cfg = effectiveConfig({ ...AUTOPILOT_DEFAULTS, enabled: true }, 'real');
  assert.equal(cfg.maxStake, 0.5);
  assert.equal(cfg.maxTrades, 6);
  assert.equal(cfg.maxConsecutiveLosses, 2);
  assert.equal(cfg.minConfidence, 82);
  assert.equal(cfg.maxExpirySec, 900);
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

test('a normal tape produces one Touch candidate with a minute expiry', () => {
  const rows = candidatesForMarket({
    symbol: 'R_75', price: 1000, pip: 4, pulse: pulse(), tickSeconds: 2, now: NOW,
  });
  assert.equal(rows.length, 1);
  const c = rows[0];
  assert.equal(c.family, 'touch');
  assert.equal(c.key, 'touch:touch:below');
  assert.equal(c.side, 'touch');
  assert.equal(c.direction, 'below');
  assert.ok(c.barrier < 1000);
  assert.ok(c.expirySeconds >= 60, `expected minutes, got ${c.expiryLabel}`);
  assert.equal(c.expiryLabel, '3m');
  assert.ok(c.prob > 0.5 && c.prob < 0.9);
  assert.ok(c.ev >= AUTOPILOT_DEFAULTS.minEdge);
  assert.match(c.reason, /TOUCH/);
});

test('an expanding tape stays on a valid minute expiry; compression picks No Touch', () => {
  const fast = candidatesForMarket({
    symbol: 'R_75', price: 1000, pip: 4, tickSeconds: 2, now: NOW,
    pulse: pulse({ regime: 'expansion' }),
  });
  assert.equal(fast.length, 1);
  assert.ok(fast[0].expirySeconds >= 120, `expected minutes, got ${fast[0].expiryLabel}`);
  assert.equal(fast[0].unit, 'm');

  const quiet = candidatesForMarket({
    symbol: 'R_75', price: 1000, pip: 4, tickSeconds: 2, now: NOW,
    pulse: pulse({
      regime: 'compression',
      setup: { state: 'late', quality: 80, bias: 'bullish' },
      touch: { ...pulse().touch, side: 'no_touch', direction: 'above' },
    }),
  });
  assert.equal(quiet.length, 1);
  assert.equal(quiet[0].side, 'no_touch');
  assert.ok(quiet[0].barrier > 1000);
  assert.ok(quiet[0].expirySeconds >= 60);
});

test('the venue duration range and the learned floor clamp the ladder', () => {
  const bounded = candidatesForMarket({
    symbol: 'R_75', price: 1000, pip: 4, tickSeconds: 2, now: NOW,
    pulse: pulse({ regime: 'expansion' }),
    bounds: { minSeconds: 120, maxSeconds: 86400 },
  });
  assert.equal(bounded.length, 1);
  assert.equal(bounded[0].expirySeconds, 120);
  assert.equal(bounded[0].expiryLabel, '2m');

  const floored = candidatesForMarket({
    symbol: 'R_75', price: 1000, pip: 4, tickSeconds: 2, now: NOW,
    pulse: pulse({ regime: 'expansion' }),
    learning: learning({ durationFloors: { R_75: 300 } }),
  });
  assert.equal(floored.length, 1);
  assert.equal(floored[0].expirySeconds, 300);
});

test('the gate refuses when off, logged out, real-unconfirmed, or at the trade cap', () => {
  assert.equal(decision({ config: { ...AUTOPILOT_DEFAULTS } }).state, 'off');
  assert.equal(decision({ loggedIn: false }).state, 'login');
  assert.equal(decision({ auth: false }).state, 'auth');
  assert.equal(decision({ accountType: 'real' }).state, 'real-guard');
  assert.equal(decision({ openCount: 1 }).state, 'open');
  assert.equal(decision({ inFlight: 1 }).state, 'flight');
  assert.equal(decision({ learning: learning({ session: { trades: 20 } }) }).state, 'limit');
  assert.equal(decision({
    learning: learning({ lanes: { touch: { halted: true, haltReason: 'Touch lane stopped.' } } }),
  }).state, 'lane-halted');
});

test('the gate refuses stale feeds, low confidence and cooldowns', () => {
  assert.equal(decision({ feedLive: false }).state, 'feed');
  const weak = pulse({
    grade: 'B',
    confidence: 60,
    setup: { state: 'armed', quality: 45, bias: 'bullish' },
  });
  assert.equal(decision({ marketData: [marketRow({ pulse: weak })] }).state, 'wait');
  const cooled = learning({ session: { lastTradeAt: NOW - 5000 } });
  assert.equal(decision({ learning: cooled }).state, 'cooldown');
});

test('a positive edge produces a sized Touch order with an auto expiry', () => {
  const out = decision();
  assert.equal(out.ok, true);
  assert.equal(out.state, 'trade');
  assert.equal(out.family, 'touch');
  assert.equal(out.candidate.family, 'touch');
  assert.ok(out.stake >= 0.35);
  assert.ok(out.candidate.ev >= AUTOPILOT_DEFAULTS.minEdge);
  assert.match(out.reason, /EV/);
  assert.match(out.reason, /\d+(s|m)/);
});

test('a win improves the Touch weight and lowers the confidence gate', () => {
  const start = learning();
  const { learning: next, mistake } = applyTradeResult(start, touchTrade({
    won: true, profit: 0.7, expirySeconds: 180, expiryLabel: '3m',
  }), CFG, NOW);
  assert.equal(mistake, null);
  assert.ok(next.weights.touch > start.weights.touch);
  assert.ok(next.strategies['touch:touch:below'].weight > 1);
  assert.ok(next.markets.R_75.weight > 1);
  assert.ok(next.threshold < start.threshold);
  assert.ok(next.stakeFactor > start.stakeFactor);
  assert.equal(next.totals.wins, 1);
  assert.equal(next.durations.minutes.trades, 1);
  assert.equal(next.durations.minutes.wins, 1);
});

test('a loss records the mistake and raises the bar', () => {
  const start = learning();
  const { learning: next, mistake } = applyTradeResult(start, touchTrade({
    expirySeconds: 45, expiryLabel: '45s', confidence: 70, ev: 0.03,
  }), CFG, NOW);
  assert.equal(mistake.reason, 'short expiry');
  assert.equal(mistake.expiry, '45s');
  assert.ok(next.weights.touch < start.weights.touch);
  assert.ok(next.strategies['touch:touch:below'].weight < 1);
  assert.ok(next.threshold > start.threshold);
  assert.ok(next.stakeFactor < start.stakeFactor);
  assert.equal(next.session.consecutiveLosses, 1);
  assert.equal(next.durations.seconds.losses, 1);
});

test('two second-expiry losses move that symbol to the minute rungs', () => {
  const cfg = { ...CFG, maxConsecutiveLosses: 10 };
  let state = learning();
  const loss = touchTrade({ expirySeconds: 30, expiryLabel: '30s', symbol: 'R_50' });
  state = applyTradeResult(state, loss, cfg, NOW).learning;
  assert.equal(state.durationFloors.R_50, undefined);
  state = applyTradeResult(state, loss, cfg, NOW + 1000).learning;
  assert.equal(state.durationFloors.R_50, 60);
});

test('two losses halt the Touch lane without halting the session', () => {
  const cfg = { ...CFG, maxConsecutiveLosses: 2 };
  let state = learning();
  state = applyTradeResult(state, touchTrade({ symbol: 'R_50' }), cfg, NOW).learning;
  assert.equal(state.session.halted, false);
  state = applyTradeResult(state, touchTrade({ symbol: 'R_50' }), cfg, NOW + 1000).learning;
  assert.equal(state.session.consecutiveLosses, 2);
  assert.equal(state.session.halted, false);
  assert.equal(state.lanes.touch.halted, true);
  assert.ok(state.strategies['touch:touch:below'].cooldownUntil > NOW);
});

test('the session loss limit halts the bot', () => {
  const cfg = { ...CFG, maxConsecutiveLosses: 10, maxSessionLoss: 2 };
  let state = learning();
  state = applyTradeResult(state, touchTrade({
    profit: -2.5, confidence: 68, ev: 0.03, setupState: 'wait',
  }), cfg, NOW).learning;
  assert.equal(state.session.halted, true);
  assert.match(state.session.haltReason, /Session loss limit/);
});

test('mistake classification explains a Touch loss in plain language', () => {
  const cfg = { ...AUTOPILOT_DEFAULTS, minConfidence: 72, minEdge: 0.04 };
  assert.equal(mistakeReason({ setupState: 'late' }, cfg), 'late entry');
  assert.equal(mistakeReason({ expirySeconds: 45, confidence: 80, ev: 0.05 }, cfg), 'short expiry');
  assert.equal(mistakeReason({ regime: 'expansion', confidence: 70, ev: 0.05 }, cfg), 'expansion whipsaw');
  assert.equal(mistakeReason({ regime: 'normal', confidence: 65, ev: 0.05 }, cfg), 'thin touch edge');
  assert.equal(mistakeReason({ regime: 'normal', confidence: 74, ev: 0.05 }, cfg), 'thin confidence');
  assert.equal(mistakeReason({ regime: 'normal', confidence: 80, ev: 0.03 }, cfg), 'thin EV');
});

test('payout estimates cover both Touch sides', () => {
  assert.equal(estimatePayout({ side: 'touch' }), 1.75);
  assert.equal(estimatePayout({ side: 'no_touch' }), 1.35);
});

test('the controller scans, places a Touch order and learns from the settlement', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  loadTape(terminal, 'R_75', tickTape(900, 18, 0, 0.0008));

  const engine = new Autopilot({ terminal, now: () => NOW });
  engine.attach();
  assert.equal(engine.arm().ok, true);
  assert.equal(engine.config.enabled, true);

  engine._scan(NOW);
  assert.equal(client.proposals().length, 1);
  const proposal = client.lastProposal();
  assert.equal(proposal.contract_type, 'ONETOUCH');
  assert.equal(proposal.duration_unit, 'm');
  assert.equal(proposal.duration, 3);
  assert.equal(terminal.lastOrder.source, 'autopilot');
  assert.equal(terminal.lastOrder.strategyKey, 'touch:touch:below');
  assert.equal(terminal.positions.length, 1);
  assert.equal(terminal.positions[0].kind, 'touch');
  assert.equal(engine._pending.touch.expiryLabel, '3m');

  terminal._onContract({ contract_id: 9001, status: 'won', profit: 0.95, is_sold: 1 });
  assert.deepEqual(engine._pending, {});
  assert.equal(engine.learning.lanes.touch.wins, 1);
  assert.equal(engine.learning.totals.trades, 1);
  assert.equal(engine.learning.totals.wins, 1);
  assert.ok(engine.learning.weights.touch > 1);
  assert.equal(engine.learning.session.wins, 1);
  assert.match(engine.snapshot().status.reason, /WIN/);
});

test('a duration rejection rolls back the counters and raises the floor', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = false;
  const realSend = client.send.bind(client);
  client.send = obj => {
    if (obj.proposal) {
      client.sent.push(obj);
      client.emit('message', { msg_type: 'error', error: { message: 'Contract duration is invalid' } });
      return true;
    }
    return realSend(obj);
  };
  loadTape(terminal, 'R_75', tickTape(900, 18, 0, 0.0008));

  const engine = new Autopilot({ terminal, now: () => NOW });
  engine.attach();
  assert.equal(engine.arm().ok, true);
  engine._scan(NOW);

  assert.equal(engine.learning.durationFloors.R_75, 300, '3m rejection moves to the next rung');
  assert.equal(engine.learning.session.trades, 0);
  assert.equal(engine.learning.lanes.touch.trades, 0);
  assert.deepEqual(engine._pending, {});
  assert.equal(engine.snapshot().status.state, 'rejected');

  engine._scan(NOW + 130000);
  assert.equal(client.proposals().length, 2);
  assert.equal(client.lastProposal().duration, 5);
  assert.equal(client.lastProposal().duration_unit, 'm');
});

test('the controller never places anything but Touch / No Touch', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  loadTape(terminal, 'R_75', tickTape(900, 18, 0, 0.0008));
  const engine = new Autopilot({ terminal, now: () => NOW });
  engine.attach();
  engine.arm();
  engine._scan(NOW);
  assert.ok(client.proposals().length > 0);
  for (const p of client.proposals()) {
    assert.ok(['ONETOUCH', 'NOTOUCH'].includes(p.contract_type), p.contract_type);
  }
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

test('the A+ filter refuses B-grade, armed and weak Touch setups', () => {
  const weak = pulse({
    grade: 'B',
    confidence: 66,
    setup: { state: 'armed', quality: 45, bias: 'bullish' },
    touch: { ...pulse().touch, confidence: 66 },
  });
  assert.equal(candidatesForMarket({
    symbol: 'R_75', price: 1000, pip: 4, pulse: weak, tickSeconds: 2, now: NOW,
  }).length, 0);
});

test('a thin venue quote is skipped before any contract is bought', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  client.payoutMultiple = 1.05;
  loadTape(terminal, 'R_75', tickTape(900, 18, 0, 0.0008));

  const engine = new Autopilot({ terminal, now: () => NOW });
  engine.attach();
  assert.equal(engine.arm().ok, true);
  engine._scan(NOW);

  assert.equal(client.proposals().length, 1);
  assert.equal(client.bought.length, 0);
  assert.equal(terminal.positions.length, 0);
  assert.deepEqual(engine._pending, {});
  assert.equal(engine.learning.session.trades, 0);
  assert.equal(engine.learning.lanes.touch.trades, 0);
  assert.equal(engine.snapshot().status.state, 'rejected');
  assert.match(engine.snapshot().status.reason, /Quote EV/);
});

test('a barrier rejection widens that symbol and re-plans the expiry', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = false;
  const realSend = client.send.bind(client);
  client.send = obj => {
    if (obj.proposal) {
      client.sent.push(obj);
      client.emit('message', { msg_type: 'error', error: { message: 'Barrier is not valid' } });
      return true;
    }
    return realSend(obj);
  };
  loadTape(terminal, 'R_75', tickTape(900, 18, 0, 0.0008));

  const engine = new Autopilot({ terminal, now: () => NOW });
  engine.attach();
  engine.arm();
  engine._scan(NOW);

  const first = +client.lastProposal().barrier;
  assert.equal(engine.learning.durationFloors.R_75, undefined);
  assert.ok(engine.learning.barrierFloors.R_75 > 0.3);
  assert.equal(engine.learning.session.trades, 0);
  assert.deepEqual(engine._pending, {});

  engine._scan(NOW + 70000);
  assert.equal(client.proposals().length, 2);
  const second = client.lastProposal();
  assert.ok(+second.barrier < first, 'the barrier moved farther from spot');
  assert.ok(['m'].includes(second.duration_unit));
  assert.ok(second.duration >= 5);
});

test('barrier floors survive normalisation', () => {
  const state = normalizeLearning({ barrierFloors: { R_75: 0.3045, BAD: -1 } }, NOW);
  assert.equal(state.barrierFloors.R_75, 0.3045);
  assert.equal(state.barrierFloors.BAD, undefined);
});
