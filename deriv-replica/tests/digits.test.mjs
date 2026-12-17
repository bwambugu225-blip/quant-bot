import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lastDigit, lastDigits, digitStats, digitSignal, digitWins, baseRate,
  expectedValue, breakeven, DIGIT_MARKETS, OVER_DIGITS, UNDER_DIGITS,
} from '../src/lib/digits.js';
import { lcg } from './helpers.mjs';

function tapeFromDigits(digits, pip = 2) {
  const scale = 10 ** pip;
  return digits.map((d, i) => 1000 + (i % 97) + d / scale);
}

test('the digit is the last decimal at the symbol pip size', () => {
  assert.equal(lastDigit(1296.2, 3), 0);
  assert.equal(lastDigit(1296.247, 3), 7);
  assert.equal(lastDigit(1.234, 2), 3);
  assert.equal(lastDigit(12345, 0), 5);
  assert.equal(lastDigit(null, 2), null);
  assert.deepEqual(lastDigits([100.01, 100.09, 100.04], 2), [1, 9, 4]);
});

test('the minimal catalogue is the twelve digit markets and the offered ladder', () => {
  assert.equal(DIGIT_MARKETS.length, 12);
  assert.ok(DIGIT_MARKETS.includes('R_75'));
  assert.ok(DIGIT_MARKETS.includes('1HZ100V'));
  assert.deepEqual(OVER_DIGITS, [2, 3, 4]);
  assert.deepEqual(UNDER_DIGITS, [6, 7, 8]);
});

test('over and under hit rules follow the venue barrier', () => {
  assert.equal(digitWins('over', 2, 3), true);
  assert.equal(digitWins('over', 2, 2), false);
  assert.equal(digitWins('under', 7, 6), true);
  assert.equal(digitWins('under', 7, 7), false);
  assert.equal(baseRate('over', 2), 0.7);
  assert.equal(baseRate('under', 7), 0.7);
  assert.equal(baseRate('over', 4), 0.5);
});

test('digitStats counts every digit and reports the observed hit rate', () => {
  const digits = Array.from({ length: 200 }, (_, i) => 7 + (i % 3));
  const stats = digitStats(tapeFromDigits(digits), 2);
  assert.equal(stats.n, 200);
  assert.equal(stats.counts[7], 67);
  assert.equal(stats.counts[8], 67);
  assert.equal(stats.counts[9], 66);
  assert.equal(stats.over[2].wins, 200);
  assert.equal(stats.over[2].win, 1);
  assert.equal(stats.under[7].wins, 0);
  assert.equal(stats.last, 8);
  assert.equal(stats.streak, 1);
  assert.ok(stats.entropy < 0.6);
  assert.ok(stats.over[2].z > 5);
});

test('a uniform tape sits close to its base rate', () => {
  const r = lcg(7);
  const digits = Array.from({ length: 500 }, () => Math.floor(r() * 10));
  const stats = digitStats(tapeFromDigits(digits), 2);
  assert.ok(Math.abs(stats.over[2].win - 0.7) < 0.06);
  assert.ok(Math.abs(stats.over[4].win - 0.5) < 0.06);
  assert.ok(Math.abs(stats.under[7].win - 0.7) < 0.06);
  assert.ok(stats.over[2].z < 3 && stats.over[2].z > -3);
});

test('digitSignal recommends a contract only when the tape beats its base rate', () => {
  const hot = digitSignal(tapeFromDigits(Array.from({ length: 300 }, (_, i) => 7 + (i % 3))), 2);
  assert.equal(hot.ok, true);
  assert.ok(hot.z >= 1.2);
  assert.equal(hot.win, 1);
  assert.equal(hot.recentWin, 1);
  assert.ok(hot.confidence > 70);
  assert.ok(['over', 'under'].includes(hot.side));

  const cold = digitSignal(tapeFromDigits(Array(20).fill(4)), 2);
  assert.equal(cold.ok, false);
  assert.match(cold.reason, /Need 60 ticks/);
});

test('payout helpers turn a quote into breakeven and expected value', () => {
  assert.equal(breakeven(0.7, 1.4, 1), 1 / 1.4);
  assert.ok(Math.abs(expectedValue(0.75, 1.4, 1) - (0.75 * 1.4 - 1)) < 1e-12);
  assert.equal(expectedValue(0.5, null, 1), null);
});
