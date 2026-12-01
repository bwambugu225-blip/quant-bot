import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankSetups, scoreSetup } from '../src/lib/marketWatch.js';

const setup = (sym, over = {}) => ({
  sym, name: sym, state: 'confirmed', bias: 'up', quality: 70, reason: 'confirmed', price: 100, ...over,
});

test('confirmed setups outrank armed setups at the same quality', () => {
  const rows = rankSetups([
    setup('A', { quality: 70, state: 'armed' }),
    setup('B', { quality: 70, state: 'confirmed' }),
    setup('C', { quality: 60, state: 'confirmed' }),
  ]);
  assert.deepEqual(rows.map(r => r.sym), ['B', 'C', 'A']);
});

test('waiting setups are not candidates and scores stay bounded', () => {
  assert.equal(scoreSetup(setup('A', { state: 'wait' })), null);
  const high = scoreSetup(setup('A', { quality: 96 }));
  assert.equal(high.score, 100);
  assert.equal(rankSetups([setup('A', { quality: 96 })], 1).length, 1);
});
