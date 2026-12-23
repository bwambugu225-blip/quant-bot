// Manual contract builders.
//
// The desk offers two families: Touch / No Touch (barrier + expiry) and
// Multipliers (no expiry, leveraged long/short). This module is pure — the UI
// derives barriers and choices, and the terminal turns the result into a
// `proposal` message.
import { CURRENCY, roundMoney } from './format.js';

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
  { id: 't', label: 'Ticks' },
  { id: 'm', label: 'Minutes' },
  { id: 'h', label: 'Hours' },
  { id: 'd', label: 'Days' },
];

// Deriv Touch/No Touch accepts tick, minute, hour and day expiries. Seconds are
// not an offered duration; the builder converts a legacy seconds request to
// whole minutes so a stale caller cannot send an invalid proposal.
export const TOUCH_UNIT_IDS = ['t', 'm', 'h', 'd'];
export const MIN_TOUCH_STAKE = 0.35;

export const TRADE_MODES = [
  { id: 'touch', label: 'Touch / No Touch' },
  { id: 'multiplier', label: 'Multipliers' },
];

export const MULTIPLIER_SIDES = [
  { id: 'up', label: 'Long', contract: 'MULTUP' },
  { id: 'down', label: 'Short', contract: 'MULTDOWN' },
];

// Rise/Fall is a one-tick-direction contract: CALL wins if the exit spot is
// above entry, PUT if below. It settles on tick duration, like digits.
export const RISE_FALL_SIDES = [
  { id: 'rise', label: 'Rise', contract: 'CALL' },
  { id: 'fall', label: 'Fall', contract: 'PUT' },
];

// Over/Under settles on the last digit. The barrier is the threshold digit:
// DIGITOVER 2 wins on 3…9; DIGITUNDER 7 wins on 0…6.
export const DIGIT_SIDES = [
  { id: 'over', label: 'Over', contract: 'DIGITOVER' },
  { id: 'under', label: 'Under', contract: 'DIGITUNDER' },
];

export const RISE_FALL_MIN_TICKS = 1;
export const RISE_FALL_MAX_TICKS = 10;
// Over/Under is a one-tick contract on this desk. The duration is a policy,
// not a user choice: every digit proposal settles on the next tick.
export const DIGIT_DURATION_TICKS = 1;
export const DIGIT_MIN_TICKS = DIGIT_DURATION_TICKS;
export const DIGIT_MAX_TICKS = DIGIT_DURATION_TICKS;

export function riseFallContract(side) {
  return (RISE_FALL_SIDES.find(s => s.id === side) || RISE_FALL_SIDES[0]).contract;
}

export function digitContract(side) {
  return (DIGIT_SIDES.find(s => s.id === side) || DIGIT_SIDES[0]).contract;
}

function clampTicks(ticks, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(Number(ticks) || lo)));
}

export function buildRiseFallProposal({ side, stake, ticks = 5, duration, unit = 't', symbol, currency = CURRENCY }) {
  const amount = +(+stake).toFixed(2);
  if (!(amount >= MIN_TOUCH_STAKE)) throw new Error(`Stake must be at least ${MIN_TOUCH_STAKE}`);
  const rawUnit = String(unit || 't').toLowerCase();
  const durationUnit = ['t', 'm', 'h', 'd'].includes(rawUnit) ? rawUnit : 't';
  const value = Math.max(1, Math.round(Number(duration ?? ticks) || 5));
  return {
    contract_type: riseFallContract(side),
    underlying_symbol: symbol,
    amount,
    basis: 'stake',
    currency,
    duration: durationUnit === 't' ? clampTicks(value, RISE_FALL_MIN_TICKS, RISE_FALL_MAX_TICKS) : value,
    duration_unit: durationUnit,
  };
}

export function buildDigitProposal({ side, digit, stake, symbol, currency = CURRENCY }) {
  const d = Math.round(Number(digit));
  if (!Number.isInteger(d) || d < 0 || d > 9) throw new RangeError('Digit barrier must be 0–9');
  return {
    contract_type: digitContract(side),
    underlying_symbol: symbol,
    amount: +(+stake).toFixed(2),
    basis: 'stake',
    currency,
    duration: DIGIT_DURATION_TICKS,
    duration_unit: 't',
    barrier: String(d),
  };
}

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
  const rawPip = Number(pip);
  const p = Number.isFinite(rawPip) ? Math.max(0, Math.min(8, rawPip)) : 2;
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
export function buildMultiplierProposal({ side, stake, multiplier, symbol, currency = CURRENCY, stopLoss, takeProfit }) {
  const out = {
    contract_type: multiplierContract(side),
    underlying_symbol: symbol,
    amount: +(+stake).toFixed(2),
    basis: 'stake',
    currency,
    multiplier: String(Math.max(1, Math.round(+multiplier || 100))),
  };
  const limit = {};
  if (Number.isFinite(+stopLoss) && +stopLoss > 0) limit.stop_loss = +(+stopLoss).toFixed(2);
  if (Number.isFinite(+takeProfit) && +takeProfit > 0) limit.take_profit = +(+takeProfit).toFixed(2);
  if (Object.keys(limit).length) out.limit_order = limit;
  return out;
}

// Convert a drawn price box into the monetary stop-loss / take-profit amounts
// Deriv expects on a multiplier limit order. Multipliers move the contract value
// by stake × multiplier × price return, so a stop 0.5% away on a 130 KES stake at
// x100 is roughly 65 KES of risk.
export function multiplierLimitFromPrices({ side, entry, stop, target, stake, multiplier }) {
  const e = +entry;
  const s = +stop;
  const t = +target;
  const st = +stake;
  const m = +multiplier;
  if (![e, s, t, st, m].every(Number.isFinite) || e <= 0 || st <= 0 || m <= 0) return null;
  const long = side === 'up' || side === 'long';
  if (long ? !(s < e && e < t) : !(t < e && e < s)) return null;
  const riskPct = Math.abs(e - s) / e;
  const rewardPct = Math.abs(t - e) / e;
  const stopLoss = roundMoney(st * m * riskPct, 'USD');
  const takeProfit = roundMoney(st * m * rewardPct, 'USD');
  if (stopLoss < 0.1 || takeProfit < 0.1) return null;
  return {
    stopLoss, takeProfit,
    riskPct: +(riskPct * 100).toFixed(3),
    rewardPct: +(rewardPct * 100).toFixed(3),
    riskReward: +(rewardPct / riskPct).toFixed(2),
  };
}

export function buildTouchProposal({ side, barrier, stake, duration, unit, symbol, currency = CURRENCY }) {
  const amount = +(+stake).toFixed(2);
  if (!(amount >= MIN_TOUCH_STAKE)) throw new Error(`Stake must be at least ${MIN_TOUCH_STAKE}`);
  if (!(Number(barrier) > 0)) throw new Error('Barrier is invalid');

  let durationUnit = String(unit || '').toLowerCase();
  let durationValue = Math.max(1, Math.round(+duration || 5));
  if (durationUnit === 's') {
    durationValue = Math.max(2, Math.ceil(durationValue / 60));
    durationUnit = 'm';
  } else if (!TOUCH_UNIT_IDS.includes(durationUnit)) {
    durationUnit = 'm';
  }
  if (durationUnit === 't') durationValue = Math.min(10, Math.max(5, durationValue));

  return {
    contract_type: touchContract(side),
    underlying_symbol: symbol,
    amount,
    basis: 'stake',
    currency,
    duration: durationValue,
    duration_unit: durationUnit,
    barrier: String(barrier),
  };
}
