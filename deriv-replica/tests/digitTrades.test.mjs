import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRiseFallProposal, buildDigitProposal } from '../src/lib/contracts.js';
import { makeTerminal } from './helpers.mjs';

test('Rise/Fall builds a tick-duration CALL or PUT', () => {
  const up = buildRiseFallProposal({ side: 'rise', stake: 0.35, ticks: 5, symbol: 'R_75', currency: 'USD' });
  assert.equal(up.contract_type, 'CALL');
  assert.equal(up.duration, 5);
  assert.equal(up.duration_unit, 't');
  assert.equal(up.amount, 0.35);
  const down = buildRiseFallProposal({ side: 'fall', stake: 1, ticks: 99, symbol: 'R_75', currency: 'USD' });
  assert.equal(down.contract_type, 'PUT');
  assert.equal(down.duration, 10);
});

test('Over/Under builds the threshold digit as the barrier', () => {
  const over = buildDigitProposal({ side: 'over', digit: 2, stake: 0.5, ticks: 5, symbol: 'R_100', currency: 'USD' });
  assert.equal(over.contract_type, 'DIGITOVER');
  assert.equal(over.barrier, '2');
  assert.equal(over.duration_unit, 't');
  assert.equal(over.duration, 1, 'Over/Under is always one tick');
  const under = buildDigitProposal({ side: 'under', digit: 7, stake: 0.5, ticks: 10, symbol: 'R_100', currency: 'USD' });
  assert.equal(under.contract_type, 'DIGITUNDER');
  assert.equal(under.barrier, '7');
  assert.equal(under.duration, 1, 'a requested longer duration is ignored');
  assert.throws(() => buildDigitProposal({ side: 'over', digit: 12, stake: 1, symbol: 'R_100' }), RangeError);
});

test('terminal places a Rise/Fall proposal on the selected market', () => {
  const { terminal, client } = makeTerminal();
  terminal.setSymbol('1HZ100V');
  const ok = terminal.placeRiseFall({ side: 'fall', stake: 0.35, ticks: 3 });
  assert.equal(ok, true);
  const p = client.lastProposal();
  assert.equal(p.contract_type, 'PUT');
  assert.equal(p.underlying_symbol, '1HZ100V');
  assert.equal(p.duration, 3);
  assert.equal(p.duration_unit, 't');
  assert.equal(terminal.placeRiseFall({ side: 'rise', stake: 0.35, ticks: 3 }), false);
});

test('terminal places an Over/Under proposal and settles the contract', () => {
  const { terminal, client } = makeTerminal();
  client.autoTrade = true;
  terminal.setSymbol('R_50');
  const ok = terminal.placeDigit({ side: 'over', digit: 3, stake: 0.35, ticks: 5 });
  assert.equal(ok, true);
  const p = client.lastProposal();
  assert.equal(p.contract_type, 'DIGITOVER');
  assert.equal(p.barrier, '3');
  assert.equal(p.duration, 1);
  assert.equal(p.duration_unit, 't');
  assert.equal(terminal.positions.length, 1);
  assert.equal(terminal.positions[0].kind, 'digit');
  assert.equal(terminal.positions[0].digit, 3);

  terminal._onContract({ contract_id: 9001, status: 'won', profit: 0.4 });
  assert.equal(terminal.wins, 1);
  assert.equal(terminal.positions.length, 0);
  assert.equal(terminal.reports[0].contract, 'DIGITOVER');
  assert.equal(terminal.reports[0].symbol, 'R_50');
});

test('terminal refuses an invalid digit without sending a proposal', () => {
  const { terminal, client } = makeTerminal();
  const ok = terminal.placeDigit({ side: 'under', digit: 11, stake: 0.35, ticks: 5 });
  assert.equal(ok, false);
  assert.equal(client.proposals().length, 0);
});
