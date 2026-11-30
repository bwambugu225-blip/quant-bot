import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInsight, swingLevels } from '../src/lib/insight.js';
import { candles } from './helpers.mjs';

const flatTape = (n = 220) => Array.from({ length: n }, (_, i) => {
  const px = 1000 + (i % 2 ? 0.4 : -0.4);
  return { epoch: 1_700_000_000 + i * 60, open: px, high: px + 0.3, low: px - 0.3, close: px, ticks: 4, volume: 4 };
});

test('insight needs enough history', () => {
  assert.equal(buildInsight([], 100), null);
  assert.equal(buildInsight(candles(20), 100), null);
});

test('an uptrend reads bullish with a touch-above play', () => {
  const c = candles(260, 5, 0.0025, 0.0008);
  const r = buildInsight(c, c.at(-1).close, { pip: 2 });
  assert.equal(r.bias, 'bullish');
  assert.equal(r.verdict, 'BULLISH');
  assert.ok(r.confidence > 55, `confidence ${r.confidence}`);
  assert.ok(r.agreement >= 50);
  assert.equal(r.play.side, 'touch');
  assert.match(r.play.text, /above/i);
  assert.equal(r.bullets.length, 4);
  assert.ok(r.bullets.every(b => typeof b.key === 'string' && typeof b.value === 'string'));
  assert.match(r.note, /\.$/);
});

test('a downtrend reads bearish', () => {
  const c = candles(260, 9, -0.0025, 0.0008);
  const r = buildInsight(c, c.at(-1).close, { pip: 2 });
  assert.equal(r.bias, 'bearish');
  assert.equal(r.verdict, 'BEARISH');
  assert.equal(r.play.side, 'touch');
  assert.match(r.play.text, /below/i);
});

test('a flat tape has no directional edge', () => {
  const c = flatTape();
  const r = buildInsight(c, 1000, { pip: 2 });
  assert.equal(r.bias, 'neutral');
  assert.equal(r.verdict, 'NEUTRAL');
  assert.ok(r.confidence < 75);
  assert.equal(r.play.side, 'no_touch');
});

test('support and resistance bracket the price and respect pip rounding', () => {
  const c = candles(260, 12, 0.0006, 0.0014);
  const px = c.at(-1).close;
  const r = buildInsight(c, px, { pip: 2 });
  assert.ok(r.levels.support <= px, `${r.levels.support} <= ${px}`);
  assert.ok(r.levels.resistance >= px, `${r.levels.resistance} >= ${px}`);
  assert.ok(r.levels.support < r.levels.resistance);
  for (const v of [r.levels.support, r.levels.resistance]) {
    assert.ok(Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, `${v} is not 2dp`);
  }
  assert.ok(r.confidence >= 35 && r.confidence <= 96);
  assert.ok(['Trending', 'Ranging', 'Transition', 'No trend read'].includes(r.regime));
  assert.ok(['Expanding', 'Compressing', 'Stable'].includes(r.volState));
});

test('swing levels handle an empty tape', () => {
  assert.deepEqual(swingLevels([]), { support: null, resistance: null });
});

test('levels never sit on the wrong side of the live price', () => {
  const tape = Array.from({ length: 80 }, (_, i) => ({
    epoch: i, open: 99.5 + i, high: 101 + i, low: 99 + i, close: 100 + i, volume: 1,
  }));
  const overrun = swingLevels(tape, 3, 180, 500);
  assert.equal(overrun.resistance, null);
  assert.ok(overrun.support < 500);

  const underrun = swingLevels(tape, 3, 180, 0);
  assert.equal(underrun.support, null);
  assert.ok(underrun.resistance > 0);
});
