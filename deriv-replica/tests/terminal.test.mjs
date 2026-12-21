import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTerminal, loadTape, tick, tickTape } from './helpers.mjs';

test('history and ticks fold into the market store', () => {
  const { terminal } = makeTerminal();
  loadTape(terminal, 'R_75', tickTape(120, 2));
  assert.equal(terminal.store.tickCount('R_75'), 120);
  assert.ok(terminal.store.candles('R_75', '5s').length > 0);
  const before = terminal.store.lastPrice('R_75');
  tick(terminal, 'R_75', before + 1, 1_700_000_120);
  assert.equal(terminal.store.lastPrice('R_75'), before + 1);
});

test('placeTouch refuses while unauthenticated', () => {
  const { terminal, client } = makeTerminal();
  client.auth = false;
  const ok = terminal.placeTouch({ side: 'touch', barrier: 1000, stake: 0.35, duration: 5, unit: 'm' });
  assert.equal(ok, false);
  assert.equal(client.proposals().length, 0);
});

test('placeTouch sends an ONETOUCH proposal with the barrier on the selected market', () => {
  const { terminal, client } = makeTerminal();
  terminal.setSymbol('R_100');
  terminal.accounts = [{ account: 'VRTC1', currency: 'KES' }];
  const ok = terminal.placeTouch({ side: 'touch', barrier: 1234.56, stake: 0.35, duration: 5, unit: 'm' });
  assert.equal(ok, true);
  const p = client.lastProposal();
  assert.equal(p.contract_type, 'ONETOUCH');
  assert.equal(p.underlying_symbol, 'R_100');
  assert.equal(p.barrier, '1234.56');
  assert.equal(p.amount, 0.35);
  assert.equal(p.duration, 5);
  assert.equal(p.duration_unit, 'm');
  assert.equal(p.currency, 'KES');
});

test('placeTouch sends a NOTOUCH proposal for the no-touch side', () => {
  const { terminal, client } = makeTerminal();
  terminal.placeTouch({ side: 'no_touch', barrier: 900.25, stake: 1, duration: 2, unit: 'h' });
  assert.equal(client.lastProposal().contract_type, 'NOTOUCH');
});

test('a proposal already in flight blocks a second order', () => {
  const { terminal } = makeTerminal();
  assert.equal(terminal.placeTouch({ side: 'touch', barrier: 1000, stake: 0.35, duration: 5, unit: 'm' }), true);
  assert.equal(terminal.placeTouch({ side: 'touch', barrier: 1000, stake: 0.35, duration: 5, unit: 'm' }), false);
});

test('proposal → buy → settlement updates positions, stats and the book', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  terminal.accounts = [{ account: 'VRTC1', currency: 'KES' }];
  terminal.placeTouch({ side: 'touch', barrier: 1000, stake: 0.35, duration: 5, unit: 'm' });

  assert.equal(client.bought.length, 1);
  assert.equal(terminal.trades, 1);
  assert.equal(terminal.positions.length, 1);
  assert.equal(terminal.positions[0].contractType, 'ONETOUCH');
  assert.equal(terminal.positions[0].barrier, 1000);

  terminal._onContract({ contract_id: 9001, status: 'won', profit: 0.4 });
  assert.equal(terminal.wins, 1);
  assert.equal(terminal.positions.length, 0);
  assert.equal(terminal.reports.length, 1);
  assert.equal(terminal.reports[0].profit, 0.4);
  assert.equal(terminal.reports[0].symbol, 'R_75');
  assert.equal(terminal.pnl, 0.4);
  assert.equal(terminal.bestTrade, 0.4);
});

test('a live open contract updates its P&L in place', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  terminal.placeTouch({ side: 'touch', barrier: 1000, stake: 0.35, duration: 5, unit: 'm' });
  terminal._onContract({ contract_id: 9001, status: 'open', profit: -0.1 });
  assert.equal(terminal.positions.length, 1);
  assert.equal(terminal.positions[0].profit, -0.1);
});

test('resetSession clears the book and stats', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  terminal.placeTouch({ side: 'touch', barrier: 1000, stake: 0.35, duration: 5, unit: 'm' });
  terminal._onContract({ contract_id: 9001, status: 'lost', profit: -0.35 });
  assert.equal(terminal.losses, 1);
  terminal.resetSession();
  assert.equal(terminal.reports.length, 0);
  assert.equal(terminal.pnl, 0);
  assert.equal(terminal.trades, 0);
});


test('placeMultiplier sends a MULTUP proposal with leverage and no barrier', () => {
  const { terminal, client } = makeTerminal();
  terminal.setSymbol('frxEURUSD');
  terminal.accounts = [{ account: 'VRTC1', currency: 'KES' }];
  assert.equal(terminal.placeMultiplier({ side: 'up', stake: 130, multiplier: 200 }), true);
  const p = client.lastProposal();
  assert.equal(p.contract_type, 'MULTUP');
  assert.equal(p.underlying_symbol, 'frxEURUSD');
  assert.equal(p.amount, 130);
  assert.equal(p.multiplier, '200');
  assert.equal(p.barrier, undefined);
  assert.equal(p.duration, undefined);
  assert.equal(p.currency, 'KES');
});

test('multiplier buy creates a closeable position and closePosition sends a market sell', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  assert.equal(terminal.placeMultiplier({ side: 'down', stake: 2, multiplier: 100 }), true);
  assert.equal(terminal.lastOrder.contract, 'MULTDOWN');
  assert.equal(terminal.positions.length, 1);
  assert.equal(terminal.positions[0].kind, 'multiplier');
  assert.equal(terminal.positions[0].contractType, 'MULTDOWN');
  assert.equal(terminal.positions[0].multiplier, 100);
  const id = terminal.positions[0].id;
  assert.equal(terminal.closePosition(id), true);
  const sell = client.sent.find(s => s.sell === id);
  assert.ok(sell);
  assert.equal(sell.price, 0);
});

test('multiplier limits ride on the buy, not the proposal request', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  terminal.setSymbol('R_75');
  assert.equal(terminal.placeMultiplier({ side: 'up', stake: 1, multiplier: 100, stopLoss: 0.5, takeProfit: 1.5 }), true);
  assert.equal(client.lastProposal().limit_order, undefined);
  assert.deepEqual(client.bought.at(-1).limitOrder, { stop_loss: 0.5, take_profit: 1.5 });
});

test('armPendingOrder requires auth and rejects a trigger on the wrong side of spot', () => {
  const { terminal, client } = makeTerminal();
  loadTape(terminal, 'R_75', tickTape(60, 2));
  const spot = terminal.store.lastPrice('R_75');
  client.auth = false;
  assert.equal(terminal.armPendingOrder({ type: 'buy_stop', trigger: spot + 1, stake: 0.35, multiplier: 100 }).ok, false);
  client.auth = true;
  assert.equal(terminal.armPendingOrder({ type: 'buy_stop', trigger: spot - 1, stake: 0.35, multiplier: 100 }).ok, false);
  const good = terminal.armPendingOrder({ type: 'buy_stop', trigger: spot + 1, stake: 0.35, multiplier: 100 });
  assert.equal(good.ok, true);
  assert.equal(good.order.side, 'up');
  assert.equal(good.order.symbol, 'R_75');
  assert.equal(terminal.pendingOrders.length, 1);
  assert.equal(terminal.snapshot().pendingCount, 1);
});

test('a pending buy stop fires MULTUP only when price reaches the trigger', () => {
  const { terminal, client } = makeTerminal();
  loadTape(terminal, 'R_75', tickTape(60, 2));
  const spot = terminal.store.lastPrice('R_75');
  const { order } = terminal.armPendingOrder({ type: 'buy_stop', trigger: spot + 1, stake: 0.35, multiplier: 100 });
  tick(terminal, 'R_75', spot + 0.5, 1_800_000_001);
  assert.equal(client.proposals().length, 0);
  assert.equal(terminal.pendingOrders.length, 1);
  tick(terminal, 'R_75', order.trigger, 1_800_000_002);
  assert.equal(client.lastProposal().contract_type, 'MULTUP');
  assert.equal(terminal.pendingOrders.length, 0);
});

test('a pending sell limit fires MULTDOWN when price rises to the trigger', () => {
  const { terminal, client } = makeTerminal();
  loadTape(terminal, 'R_75', tickTape(60, 2));
  const spot = terminal.store.lastPrice('R_75');
  const { order } = terminal.armPendingOrder({ type: 'sell_limit', trigger: spot + 2, stake: 1, multiplier: 200 });
  tick(terminal, 'R_75', order.trigger, 1_800_000_003);
  const p = client.lastProposal();
  assert.equal(p.contract_type, 'MULTDOWN');
  assert.equal(p.multiplier, '200');
  assert.equal(terminal.pendingOrders.length, 0);
});

test('cancelPendingOrder removes an armed order without touching the tape', () => {
  const { terminal } = makeTerminal();
  loadTape(terminal, 'R_75', tickTape(60, 2));
  const spot = terminal.store.lastPrice('R_75');
  const { order } = terminal.armPendingOrder({ type: 'buy_limit', trigger: spot - 1, stake: 0.35, multiplier: 100 });
  assert.equal(terminal.cancelPendingOrder(order.id), true);
  assert.equal(terminal.pendingOrders.length, 0);
  assert.equal(terminal.cancelPendingOrder('missing'), false);
});

test('pending orders fire on their own symbol even when another market is selected', () => {
  const { terminal, client } = makeTerminal();
  loadTape(terminal, 'R_100', tickTape(60, 4));
  loadTape(terminal, 'R_75', tickTape(60, 2));
  const spot = terminal.store.lastPrice('R_100');
  const { order } = terminal.armPendingOrder({ type: 'buy_stop', trigger: spot + 1, stake: 0.35, multiplier: 100, symbol: 'R_100' });
  terminal.setSymbol('R_75');
  tick(terminal, 'R_100', order.trigger, 1_800_000_004);
  const p = client.lastProposal();
  assert.equal(p.contract_type, 'MULTUP');
  assert.equal(p.underlying_symbol, 'R_100');
});

test('touchBounds caches the venue duration range from contracts_for', async () => {
  const { terminal, client } = makeTerminal();
  client.requestContractsFor = (symbol, cb) => {
    cb({
      contracts_for: {
        available: [
          { contract_type: 'ONETOUCH', min_contract_duration: '2m', max_contract_duration: '1d' },
          { contract_type: 'NOTOUCH', min_contract_duration: '2m', max_contract_duration: '12h' },
        ],
      },
    });
    return 1;
  };
  assert.equal(terminal.touchBounds('R_75'), null);
  await Promise.resolve();
  assert.deepEqual(terminal.touchBounds('R_75'), { minSeconds: 120, maxSeconds: 43200 });
  assert.deepEqual(terminal.touchBounds('R_75'), { minSeconds: 120, maxSeconds: 43200 });
});

test('a rejected proposal emits proposal-error with the order', () => {
  const { terminal, client } = makeTerminal();
  const seen = [];
  terminal.on('proposal-error', payload => seen.push(payload));
  client.send = obj => {
    if (obj.proposal) {
      client.emit('message', { msg_type: 'error', error: { message: 'Duration is invalid' } });
      return true;
    }
    return true;
  };
  assert.equal(terminal.placeTouch({ side: 'touch', barrier: 1000, stake: 0.35, duration: 15, unit: 's', source: 'autopilot' }), true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].order.kind, 'touch');
  assert.equal(seen[0].order.source, 'autopilot');
  assert.match(seen[0].error.message, /Duration/);
});
