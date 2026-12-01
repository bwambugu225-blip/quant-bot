import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzePriceAction, findSwings, findFVG, labelSwings } from '../src/lib/priceAction.js';

const bar = (i, open, close, wick = 0.12) => ({
  epoch: i, open, close, high: Math.max(open, close) + wick, low: Math.min(open, close) - wick,
  volume: 1, ticks: 3,
});

function trendPullback({ pullTo = 116, confirmClose = 116.4, bearish = false } = {}) {
  const out = [];
  let p = 100;
  for (let i = 0; i < 70; i++) { const n = p + 0.25; out.push(bar(i, p, n)); p = n; }
  const hi = p;
  for (let i = 70; i < 82; i++) {
    const n = hi - (i - 69) * ((hi - pullTo) / 12);
    out.push(bar(i, i === 70 ? p : out[i - 1].close, n));
  }
  const prev = out[out.length - 1];
  out.push(bar(82, prev.close, bearish ? prev.low - 0.2 : confirmClose, 0.18));
  return out;
}

function extendedTrend() {
  const out = [];
  let p = 100;
  for (let i = 0; i < 80; i++) { const n = p + 0.8; out.push(bar(i, p, n)); p = n; }
  return out;
}

test('a pullback with a bullish engulfing confirms a long', () => {
  const pa = analyzePriceAction(trendPullback(), { pip: 2 });
  assert.equal(pa.state, 'confirmed');
  assert.equal(pa.bias, 'up');
  assert.equal(pa.structure, 'up');
  assert.ok(pa.quality >= 65, `quality ${pa.quality}`);
  assert.ok(pa.target > pa.price, 'target is above entry');
  assert.ok(pa.stop < pa.price, 'stop is below entry');
  assert.ok(pa.zone && pa.zone.lo <= pa.zone.hi);
  assert.match(pa.reason, /long while above/);
});

test('a bearish candle at the same pullback is only armed, never confirmed', () => {
  const pa = analyzePriceAction(trendPullback({ confirmClose: 115.8, bearish: true }), { pip: 2 });
  assert.notEqual(pa.state, 'confirmed');
  assert.equal(pa.bias, 'up');
  assert.equal(pa.target, null);
});

test('an extended trend is late and refuses to chase', () => {
  const pa = analyzePriceAction(extendedTrend(), { pip: 2 });
  assert.equal(pa.state, 'late');
  assert.ok(pa.extension > 2);
  assert.match(pa.reason, /do not chase/);
  assert.equal(pa.target, null);
});

test('too few bars warms up instead of inventing a setup', () => {
  const pa = analyzePriceAction(trendPullback().slice(0, 20), { pip: 2 });
  assert.equal(pa.state, 'wait');
  assert.match(pa.reason, /Warming up/);
});

test('swing detection needs bars on both sides', () => {
  const tape = trendPullback();
  const { highs, lows } = findSwings(tape, 3, 180);
  assert.ok(highs.length >= 1, 'a swing high exists at the turn');
  assert.ok(highs.every(h => h.i < tape.length - 3), 'no unconfirmed last-bar pivot');
  assert.ok(lows.every(l => l.i < tape.length - 3));
});

test('a fair-value gap is found between an impulse and its two neighbours', () => {
  const tape = [
    bar(0, 100, 101), bar(1, 101, 103), bar(2, 103, 105),
    { epoch: 3, open: 105, close: 110, high: 111, low: 106, volume: 1 },
    { epoch: 4, open: 110, close: 112, high: 113, low: 109, volume: 1 },
  ];
  const fvg = findFVG(tape, 'up');
  assert.ok(fvg);
  assert.equal(fvg.kind, 'demand');
  assert.ok(fvg.lo < fvg.hi);
});


test('confirmed swings carry HH/HL/LH/LL labels for the chart', () => {
  const marks = labelSwings(
    [{ i: 1, price: 10 }, { i: 3, price: 12 }, { i: 5, price: 11 }],
    [{ i: 2, price: 5 }, { i: 4, price: 6 }, { i: 6, price: 4 }],
  );
  assert.deepEqual(marks.map(m => m.label), ['H', 'L', 'HH', 'HL', 'LH', 'LL']);
  marks.forEach(m => {
    assert.ok(Number.isFinite(m.price));
    assert.ok(m.kind === 'high' || m.kind === 'low');
  });
  const tape = trendPullback();
  const pa = analyzePriceAction(tape, { pip: 2 });
  const { highs, lows } = findSwings(tape, 3, 180);
  assert.deepEqual(pa.swings, labelSwings(highs, lows));
});

test('break and change-of-character events carry a chart-ready level', () => {
  const pa = analyzePriceAction(trendPullback(), { pip: 2 });
  if (pa.bos) {
    assert.ok(Number.isFinite(pa.bos.level));
    assert.ok(pa.bos.dir === 'up' || pa.bos.dir === 'down');
  }
  if (pa.choch) {
    assert.ok(Number.isFinite(pa.choch.level));
    assert.ok(pa.choch.dir === 'up' || pa.choch.dir === 'down');
  }
});
