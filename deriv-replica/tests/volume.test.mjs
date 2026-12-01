// Tick-move volume — the model in `volume.js`.
//
// Deriv publishes no traded volume, so the reading is the price movement the
// tape carries. A flat tick is zero, a typical move is one unit and a larger
// move is proportionally larger. These tests pin that contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tickMoves, moveUnit, tickVolume, tickVolumes, volumeActivity } from '../src/lib/volume.js';
import { tickSeconds, pipSize } from '../src/lib/symbols.js';
import { MarketStore, bucketTicks, bucketTicksByCount, TICK_BAR_SIZES } from '../src/lib/marketStore.js';

test('tick cadence still reads the catalogue', () => {
  for (const sym of ['R_10', 'R_25', 'R_50', 'R_75', 'R_100', 'RDBULL', 'RDBEAR']) assert.equal(tickSeconds(sym), 2);
  for (const sym of ['1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ100V', 'stpRNG', 'JD10', 'JD25', 'JD50', 'JD75', 'JD100']) assert.equal(tickSeconds(sym), 1);
  assert.equal(tickSeconds('frxEURUSD'), 1);
});

test('tickMoves is the absolute change between consecutive ticks', () => {
  assert.deepEqual(tickMoves([10, 12, 11, 11, 15]), [2, 1, 0, 4]);
  assert.deepEqual(tickMoves([5]), []);
  assert.deepEqual(tickMoves([]), []);
});

test('moveUnit is the median of the non-zero moves', () => {
  const moves = [0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.05];
  assert.equal(moveUnit(moves, 'R_10'), 0.001);
});

test('moveUnit falls back to one pip step on a flat or empty tape', () => {
  const step = Math.pow(10, -pipSize('R_10'));
  assert.equal(moveUnit([], 'R_10'), step);
  assert.equal(moveUnit([0, 0, 0], 'R_10'), step);
});

test('volume is the move in units of the typical move — linear, not tick count', () => {
  assert.equal(tickVolume(1, 1), 1);
  assert.equal(tickVolume(4, 1), 4);
  assert.equal(tickVolume(0, 1), 0);
  assert.equal(tickVolume(2, 4), 0.5);
  assert.equal(tickVolume(3, 0), 3, 'a zero unit falls back to 1');
});

test('the same relative move gives the same volume across priced symbols', () => {
  const r100 = Math.pow(10, -pipSize('R_100')) * 11;
  const r75 = Math.pow(10, -pipSize('R_75')) * 51440;
  assert.ok(Math.abs(tickVolume(r100, r100) - tickVolume(r75, r75)) < 1e-9);
});

test('tickVolumes aligns to the tape and starts at zero', () => {
  const prices = [100, 101, 101, 103, 102];
  const v = tickVolumes(prices, 'R_100');
  assert.equal(v.length, prices.length);
  assert.equal(v[0], 0, 'the first tick has no predecessor');
  assert.ok(v[3] > v[2], 'the bigger move outweighs the flat tick');
  v.slice(1).forEach(x => assert.ok(x >= 0 && Number.isFinite(x)));
});

test('volumeActivity is the mean move volume of the recent window', () => {
  const prices = Array.from({ length: 200 }, (_, i) => 1000 + i * 0.5);
  const a = volumeActivity(prices, 'R_100', 50);
  assert.ok(a > 0 && Number.isFinite(a));
});

test('volumeActivity rises when the tape starts moving more per tick', () => {
  const prices = Array.from({ length: 120 }, (_, i) => 1000 + (i < 60 ? i * 0.001 : 0.06 + (i - 60) * 0.2));
  const quiet = volumeActivity(prices.slice(0, 55), 'R_100', 50);
  const busy = volumeActivity(prices, 'R_100', 50);
  assert.ok(busy > quiet, `busy ${busy} should exceed quiet ${quiet}`);
});

test('volumeActivity is null until the window has warmed up', () => {
  const prices = Array.from({ length: 20 }, (_, i) => 100 + i);
  assert.equal(volumeActivity(prices, 'R_100', 50), null);
  assert.equal(volumeActivity([], 'R_100', 50), null);
});

test('bucketTicks sums move volume, not tick counts', () => {
  const times = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const prices = [100, 100.01, 100.02, 100.01, 100.02, 100.03, 100.04, 100.05, 100.5, 100.06];
  const c = bucketTicks(times, prices, 5, 'R_100');
  assert.equal(c.length, 2);
  assert.equal(c[0].ticks, 5);
  assert.equal(c[1].ticks, 5);
  assert.ok(c[1].volume > c[0].volume, 'the candle with the jump must carry more volume');
});

test('a candle carries both a tick count and a move volume, and they differ', () => {
  const times = [0, 1, 2, 3, 4];
  const prices = [100, 101, 102, 103, 104];
  const c = bucketTicks(times, prices, 60, 'R_100');
  assert.equal(c.length, 1);
  assert.equal(c[0].ticks, 5);
  assert.notEqual(c[0].volume, c[0].ticks);
});

test('the store folds move volume into every timeframe and the tick bars', () => {
  const store = new MarketStore();
  const times = Array.from({ length: 400 }, (_, i) => 1_700_000_000 + i * 2);
  const prices = times.map((_, i) => 1000 + i * 0.01 + (i === 200 ? 5 : 0));
  store.onHistory('R_75', times, prices);

  const c5 = store.candles('R_75', '5s');
  assert.ok(c5.length > 0);
  c5.forEach(k => { assert.ok(k.volume > 0); assert.ok(Number.isFinite(k.volume)); });
  assert.ok(c5.some(k => Math.abs(k.volume - k.ticks) > 1e-9), 'volume tracks moves, not counts');

  const jumpEpoch = Math.floor(times[200] / 5) * 5;
  const jump = c5.find(k => k.epoch === jumpEpoch);
  const before = c5[c5.findIndex(k => k.epoch === jumpEpoch) - 1];
  assert.ok(jump.volume > before.volume, 'the jump candle carries the most volume');

  const bars = store.tickBars('R_75', 50);
  assert.ok(bars.length > 0);
  bars.forEach(b => assert.ok(b.volume > 0 && Number.isFinite(b.volume)));
  assert.ok(store.moveUnit('R_75') > 0);
});

test('live ticks extend a candle and accumulate move volume', () => {
  const store = new MarketStore();
  const times = Array.from({ length: 100 }, (_, i) => 1_700_000_000 + i * 2);
  const prices = times.map((_, i) => 1000 + i * 0.01);
  store.onHistory('R_75', times, prices);
  const before = store.candles('R_75', '5s');
  const lastBefore = before[before.length - 1];

  const t = times[times.length - 1] + 1;
  store.onTick('R_75', prices[prices.length - 1] + 0.5, t);
  const after = store.candles('R_75', '5s');
  const lastAfter = after[after.length - 1];
  if (lastAfter.epoch === lastBefore.epoch) {
    assert.equal(lastAfter.ticks, lastBefore.ticks + 1);
    assert.ok(lastAfter.volume > lastBefore.volume);
  } else {
    assert.equal(lastAfter.ticks, 1);
    assert.ok(lastAfter.volume > 0);
  }
});

test('every tick-bar size carries volume through bucketTicksByCount', () => {
  const times = Array.from({ length: 500 }, (_, i) => 1_700_000_000 + i);
  const prices = Array.from({ length: 500 }, (_, i) => 100 + Math.sin(i / 7) * 0.3);
  for (const size of TICK_BAR_SIZES) {
    const bars = bucketTicksByCount(times, prices, size, '1HZ100V');
    bars.forEach(b => assert.ok(b.volume > 0 && Number.isFinite(b.volume)));
  }
});

test('a flat tape yields finite, zero volume everywhere', () => {
  const times = Array.from({ length: 50 }, (_, i) => 1_700_000_000 + i);
  const prices = new Array(50).fill(1000);
  const c = bucketTicks(times, prices, 5, 'R_100');
  c.forEach(k => assert.equal(k.volume, 0));
});
