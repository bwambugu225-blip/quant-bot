// Touch / No Touch contracts.
//
// The terminal's manual desk trades one product family: Touch and No Touch on
// the synthetic indices. Both settle against a price barrier the trader sets, so
// a proposal carries the contract type, the absolute barrier, a duration and the
// stake. This module is pure — the UI derives the barrier from spot, and the
// terminal turns the result into a `proposal` message.
import { CURRENCY } from './format.js';

export const TOUCH_SIDES = [
  {
    id: 'touch', label: 'Touch', contract: 'ONETOUCH',
    desc: 'Win if the price touches the barrier before expiry.',
  },
  {
    id: 'no_touch', label: 'No Touch', contract: 'NOTOUCH',
    desc: 'Win if the price never touches the barrier before expiry.',
  },
];

export const TOUCH_UNITS = [
  { id: 'm', label: 'Minutes' },
  { id: 'h', label: 'Hours' },
  { id: 'd', label: 'Days' },
];

export function touchContract(side) {
  return (TOUCH_SIDES.find(s => s.id === side) || TOUCH_SIDES[0]).contract;
}

// Barrier geometry: a touch/no-touch barrier sits a chosen distance above or
// below spot. `distance` is in price units (the UI converts points using the
// symbol's pip size), and the result is rounded to the symbol's precision so
// the proposal and the chart annotation agree.
export function deriveBarrier(spot, direction, distance, pip = 2) {
  if (spot == null || spot === '') return null;
  const v = Number(spot);
  if (!Number.isFinite(v)) return null;
  const d = Math.abs(Number(distance) || 0);
  const barrier = direction === 'below' ? v - d : v + d;
  const p = Math.max(0, Math.min(8, Number(pip) || 2));
  return +barrier.toFixed(p);
}

// A point is one pip unit of the price ladder (the last displayed decimal).
export function distanceInPrice(points, pip = 2) {
  const p = Math.max(0, Math.min(8, Number(pip) || 2));
  return +((Number(points) || 0) * Math.pow(10, -p)).toFixed(p + 2);
}

// Distance in points for a price gap — the inverse of `distanceInPrice`, kept
// for pip-denominated barrier entry.
export function priceInPoints(distance, pip = 2) {
  const p = Math.max(0, Math.min(8, Number(pip) || 2));
  return +((Number(distance) || 0) / Math.pow(10, -p)).toFixed(2);
}

// Deriv rejects a barrier that sits too close to spot, so the UI sets it as a
// percentage of spot rather than a fixed pip offset. These two helpers are the
// bridge between the percentage control and the absolute price the proposal
// carries.
export function barrierFromPercent(spot, direction, pct, pip = 2) {
  if (spot == null || spot === '') return null;
  const s = Number(spot);
  if (!Number.isFinite(s)) return null;
  const distance = s * Math.abs(Number(pct) || 0) / 100;
  return deriveBarrier(s, direction, distance, pip);
}

export function percentFromBarrier(spot, barrier) {
  const s = Number(spot);
  const b = Number(barrier);
  if (!Number.isFinite(s) || s === 0 || !Number.isFinite(b)) return null;
  return (Math.abs(b - s) / s) * 100;
}

export function buildTouchProposal({ side, barrier, stake, duration, unit, symbol, currency = CURRENCY }) {
  return {
    contract_type: touchContract(side),
    underlying_symbol: symbol,
    amount: +(+stake).toFixed(2),
    basis: 'stake',
    currency,
    duration: Math.max(1, Math.round(+duration || 5)),
    duration_unit: unit || 'm',
    barrier: String(barrier),
  };
}
