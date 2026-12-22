import test from 'node:test';
import assert from 'node:assert/strict';
import { DerivBroker } from '../src/platform/broker/derivBroker.js';

function fakeBroker() {
  const broker = new DerivBroker();
  const buys = [];
  broker.client = {
    buy: (id, price) => buys.push({ id, price }),
    send: () => {},
    _proposalCbs: {},
    accountId: 'VRTC1',
  };
  broker._accounts = [{ account: 'VRTC1', currency: 'USD', isDemo: true }];
  broker.state = { ...broker.state, auth: true, currency: 'USD' };
  return { broker, buys };
}

test('a Deriv proposal buys the contract at the quoted price', () => {
  const { broker, buys } = fakeBroker();
  broker._lastOrder = { amount: 1, symbol: 'R_75', side: 'touch', duration: 5, unit: 'm', barrier: 100.5 };
  broker._onProposal({ proposal: { id: 'p1', ask_price: 1, payout: 1.75 } });
  assert.deepEqual(buys, [{ id: 'p1', price: 1 }]);
  assert.equal(broker.state.lastOrder.proposalId, 'p1');
  assert.equal(broker.state.lastOrder.multiple, 1.75);
});

test('a quote below the modelled edge gate is refused', () => {
  const { broker, buys } = fakeBroker();
  broker._lastOrder = { amount: 1, symbol: 'R_75', prob: 0.6, minEdge: 0.04 };
  broker._onProposal({ proposal: { id: 'p1', ask_price: 1, payout: 1.5 } });
  assert.equal(buys.length, 0);
  assert.match(broker.state.error, /below the 4% gate/);
});

test('a quote above the modelled edge gate is bought', () => {
  const { broker, buys } = fakeBroker();
  broker._lastOrder = { amount: 1, symbol: 'R_75', prob: 0.6, minEdge: 0.04 };
  broker._onProposal({ proposal: { id: 'p1', ask_price: 1, payout: 1.8 } });
  assert.equal(buys.length, 1);
});

test('a settled contract moves the position out of the open book', () => {
  const { broker } = fakeBroker();
  broker.positions = [{
    id: 123, contractType: 'ONETOUCH', symbol: 'R_75', side: 'touch',
    stake: 1, status: 'open', profit: 0,
  }];
  broker._onContract({ contract_id: 123, status: 'won', profit: 0.75, exit_tick: 100.7 });
  assert.equal(broker.positions[0].status, 'won');
  assert.equal(broker.positions[0].profit, 0.75);
  assert.equal(broker.openPositions().length, 0);
});
