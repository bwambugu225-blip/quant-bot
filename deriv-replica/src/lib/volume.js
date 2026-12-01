// Tick-move volume.
//
// Deriv markets publish no traded volume — the API sends prices and
// epochs, nothing else. The honest reading of a tick stream is that volume is
// the price movement the tick carries: a tick that repeats the last price does
// no work, while a tick that moves one typical step carries one unit, and a
// tick that moves four typical steps carries four.
//
//     volume(tick) = |price(t) − price(t−1)| / typicalMove(symbol)
//
// The denominator is the symbol's median absolute move over its recent tape.
// That makes the reading scale-free: R_75 around 42,000 and JD100 around 55
// produce the same volume for the same *relative* move. Without it, raw price
// differences would make one market's bars dwarf another's for no economic
// reason. The scale is self-calibrating and needs no per-symbol constant.
//
// A candle's volume is the sum of its ticks' move volume. Tick count stays a
// separate field, so "how many ticks" and "how much the tape moved" never
// collapse into the same number. The model is pure and has no clock term.

import { pipSize } from './symbols.js';

// Used only before enough of the tape has arrived to measure the symbol's own
// typical move, in pip steps. The median takes over after a handful of ticks.
const FALLBACK_MOVE_STEPS = 1;

// The absolute price change between consecutive ticks, skipping non-finite
// entries. The first tick has no predecessor and is not represented.
export function tickMoves(prices) {
  const out = [];
  for (let i = 1; i < prices.length; i++) {
    const d = Math.abs(Number(prices[i]) - Number(prices[i - 1]));
    if (Number.isFinite(d)) out.push(d);
  }
  return out;
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// The symbol's typical (median) absolute move in price units. `moves` is the
// array from `tickMoves`. A market that mostly repeats its last price has a
// small unit, so the ticks that do move stand out; a jittery market has a large
// unit, so an ordinary tick is unremarkable. Falls back to one pip step when the
// tape is too short or entirely flat to measure.
export function moveUnit(moves, sym) {
  const positive = moves.filter(m => m > 0);
  const med = median(positive);
  const step = Math.pow(10, -pipSize(sym));
  if (med == null || !(med > 0)) return FALLBACK_MOVE_STEPS * step;
  return med;
}

// One tick's volume: its absolute move in units of the symbol's typical move.
// A flat tick is zero because it moved no price. There is deliberately no
// elapsed-time term — a slow market is quiet, not busy, and a fast one is busy
// only when its ticks actually move price.
export function tickVolume(move, unit) {
  const u = unit > 0 ? unit : 1;
  const m = Number.isFinite(move) && move > 0 ? move : 0;
  return m / u;
}

// Volume for every tick in a tape, aligned to `prices` (the first entry is 0 —
// a tick with no predecessor carries no measured move).
export function tickVolumes(prices, sym) {
  const n = prices.length;
  if (!n) return [];
  const unit = moveUnit(tickMoves(prices), sym);
  const out = [0];
  for (let i = 1; i < n; i++) {
    out.push(tickVolume(Math.abs(Number(prices[i]) - Number(prices[i - 1])), unit));
  }
  return out;
}

// Average move volume per tick over the last `window` ticks. The scale comes
// from the *whole* tape passed in, not the window, so the reading measures a
// change in activity rather than re-normalising it away.
export function volumeActivity(prices = [], sym, window = 50) {
  if (prices.length < window + 1) return null;
  const unit = moveUnit(tickMoves(prices), sym);
  const start = prices.length - window;
  let sum = 0;
  for (let i = start; i < prices.length; i++) {
    sum += tickVolume(Math.abs(Number(prices[i]) - Number(prices[i - 1])), unit);
  }
  return sum / window;
}
