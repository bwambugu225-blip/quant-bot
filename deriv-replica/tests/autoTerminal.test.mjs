import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTerminal } from './helpers.mjs';

const plan = {
  bias: 'up', side: 'touch', pcts: [0.1], durations: [[5, 'm']],
  targetReturn: 150, minReturn: 60, maxReturn: 500, quality: 82,
  reason: 'Bullish engulfing at a pullback', target: 100.4, stop: 99.4, atr: 0.5,
};

test('auto config is clamped and exposed in the snapshot', () => {
  const { terminal } = makeTerminal();
  terminal.setAuto({ enabled: true, stake: 0.01, targetReturn: 999, minReturn: 10, maxReturn: 9000, maxLosses: 99 });
  const a = terminal.snapshot().auto;
  assert.equal(a.enabled, true);
  assert.equal(a.stake, 0.35);
  assert.equal(a.minReturn, 60);
  assert.equal(a.maxReturn, 500);
  assert.equal(a.targetReturn, 500);
  assert.equal(a.maxLosses, 10);
});

test('the bot enters only through an auto-tagged touch order and tracks its own P&L', async () => {
  const { terminal, client } = makeTerminal();
  terminal.accounts = [{ account: 'VRTC1', currency: 'USD' }];
  terminal.setAuto({ enabled: true, stake: 0.35, targetReturn: 150 });
  client.autoTrade = true;

  await terminal._autoAttempt(plan, 100, 'R_75', {});
  assert.equal(client.bought.length, 1, 'a qualifying quote was bought');
  assert.equal(terminal.positions.length, 1);
  assert.equal(terminal.positions[0].auto, true);
  assert.equal(terminal.positions[0].origin, 'AI AUTO');
  assert.equal(terminal.snapshot().auto.status, 'entered');

  terminal._onContract({ contract_id: 9001, status: 'won', profit: 1.2 });
  assert.equal(terminal.auto.trades, 1);
  assert.equal(terminal.auto.wins, 1);
  assert.equal(terminal.auto.pnl, 1.2);
  assert.equal(terminal.auto.lossStreak, 0);
});

test('a quote outside the 60–500% band is skipped, not bought', async () => {
  const { terminal, client } = makeTerminal();
  terminal.accounts = [{ account: 'VRTC1', currency: 'USD' }];
  terminal.setAuto({ enabled: true, stake: 1, targetReturn: 150 });
  client.autoTrade = true;
  client.requestPayout = (fields, cb) => { cb({ payout: 1.2, askPrice: 1 }); return 1; };
  await terminal._autoAttempt(plan, 100, 'R_75', {});
  assert.equal(client.bought.length, 0);
  assert.match(terminal.snapshot().auto.reason, /No quote inside/);
});

test('max consecutive losses disables the bot', async () => {
  const { terminal, client } = makeTerminal();
  terminal.accounts = [{ account: 'VRTC1', currency: 'USD' }];
  terminal.setAuto({ enabled: true, stake: 0.35, maxLosses: 1 });
  client.autoTrade = true;
  await terminal._autoAttempt(plan, 100, 'R_75', {});
  terminal._onContract({ contract_id: 9001, status: 'lost', profit: -0.35 });
  assert.equal(terminal.auto.enabled, false);
  assert.equal(terminal.auto.status, 'stopped');
  assert.equal(terminal.auto.losses, 1);
  assert.match(terminal.auto.reason, /Stopped after 1 loss/);
});

test('a KES account raises an auto stake to the shilling minimum', () => {
  const { terminal } = makeTerminal();
  terminal.accounts = [{ account: 'VRTC1', currency: 'KES' }];
  terminal.setAuto({ enabled: true, stake: 0.35 });
  assert.equal(terminal.snapshot().auto.stake, 45.5);
});

test('a manual order during an auto attempt cancels the attempt', async () => {
  const { terminal, client } = makeTerminal();
  terminal.accounts = [{ account: 'VRTC1', currency: 'USD' }];
  terminal.setAuto({ enabled: true, stake: 0.35 });
  client.autoTrade = true;
  terminal._autoBusy = true;
  terminal.placeTouch({ side: 'touch', barrier: 101, stake: 0.35, duration: 5, unit: 'm' });
  assert.equal(terminal._autoAbort, true);
});

test('an auto stake is re-based when the account currency changes', () => {
  const { terminal, client } = makeTerminal();
  terminal.accounts = [{ account: 'VRTC1', currency: 'USD' }];
  terminal.setAuto({ stake: 1 });
  terminal.auto.enabled = true;
  client.auth = true;
  client.accountId = 'VRTC1';
  terminal.accounts = [{ account: 'VRTC1', currency: 'KES' }];
  terminal._maybeAuto('R_75', 100);
  assert.equal(terminal.auto.stake, 130);
});
