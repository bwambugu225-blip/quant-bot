// Manual contract builders.
//
// The desk offers two families: Touch / No Touch (barrier + expiry) and
// Multipliers (no expiry, leveraged long/short). This module is pure — the UI
// derives barriers and choices, and the terminal turns the result into a
// `proposal` message.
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

export const TRADE_MODES = [
  { id: 'touch', label: 'Touch / No Touch' },
  { id: 'multiplier', label: 'Multipliers' },
];

export const MULTIPLIER_SIDES = [
  { id: 'up', label: 'Long', contract: 'MULTUP' },
  { id: 'down', label: 'Short', contract: 'MULTDOWN' },
];

export function multiplierContract(side) {
  return (MULTIPLIER_SIDES.find(s => s.id === side) || MULTIPLIER_SIDES[0]).contract;
}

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

// Multipliers are no-expiry contracts: there is no barrier and no duration, only
// stake, direction and the chosen leverage multiplier. Deriv returns commission
// and a stop-out level in the proposal; the terminal never guesses them.
export function buildMultiplierProposal({ side, stake, multiplier, symbol, currency = CURRENCY }) {
  return {
    contract_type: multiplierContract(side),
    underlying_symbol: symbol,
    amount: +(+stake).toFixed(2),
    basis: 'stake',
    currency,
    multiplier: String(Math.max(1, Math.round(+multiplier || 100))),
  };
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
