import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePulse } from '../src/lib/signalEngine.js';
import { candles } from './helpers.mjs';

function digitTape(digits) {
  return digits.map((d, i) => 1000 + (i % 31) + d / 100);
}

function flatCandles(n = 120) {
  return Array.from({ length: n }, (_, i) => {
    const px = i % 2 ? 1000.1 : 1000;
    return { epoch: 1_700_000_000 + i * 15, open: px, high: px + 0.2, low: px - 0.2, close: px, ticks: 15, volume: 15 };
  });
}

test('PULSE refuses to read before it has enough bars', () => {
  const p = computePulse({ candles: candles(30), prices: [] });
  assert.equal(p.ok, false);
  assert.equal(p.bias, 'neutral');
  assert.match(p.reason, /Need 60 bars/);
});

test('an uptrend reads bullish and routes Rise/Fall and Touch with the trend', () => {
  const cs = candles(240, 3, 0.004, 0.0006);
  const p = computePulse({ candles: cs, prices: digitTape(Array(300).fill(4)), pip: 2 });
  assert.equal(p.ok, true);
  assert.equal(p.bias, 'bullish');
  assert.ok(p.score > 12, `score ${p.score}`);
  assert.ok(p.confidence >= 50);
  assert.equal(p.riseFall.side, 'rise');
  assert.equal(p.riseFall.ok, true);
  assert.equal(p.touch.direction, 'below');
  assert.ok(p.touch.pct > 0);
  assert.ok(['touch', 'no_touch'].includes(p.touch.side));
});

test('a downtrend reads bearish and routes Fall with an upper touch barrier', () => {
  const cs = candles(240, 3, -0.004, 0.0006);
  const p = computePulse({ candles: cs, prices: [], pip: 2 });
  assert.equal(p.bias, 'bearish');
  assert.ok(p.score < -12);
  assert.equal(p.riseFall.side, 'fall');
  assert.equal(p.touch.direction, 'above');
});

test('a flat tape has no directional confluence', () => {
  const p = computePulse({ candles: flatCandles(160), prices: digitTape(Array(300).fill(4)), pip: 2 });
  assert.equal(p.ok, true);
  assert.equal(p.bias, 'neutral');
  assert.equal(p.riseFall.ok, false);
  assert.equal(p.riseFall.side, null);
  assert.equal(p.touch.side, 'no_touch');
  assert.ok(p.touch.pct >= 0.5, `no-touch barrier ${p.touch.pct}%`);
});

test('PULSE carries the digit read from the raw tape', () => {
  const digits = Array.from({ length: 300 }, (_, i) => 7 + (i % 3));
  const p = computePulse({ candles: candles(240, 5, 0.002, 0.0008), prices: digitTape(digits), pip: 2 });
  assert.equal(p.digit.ok, true);
  assert.ok(p.digit.win >= 0.9);
  assert.ok(['over', 'under'].includes(p.digit.side));
  assert.ok(p.components.length === 3);
  assert.ok(p.components.every(c => c.value >= -1 && c.value <= 1));
});
