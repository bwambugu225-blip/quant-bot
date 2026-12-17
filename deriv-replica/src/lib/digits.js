// Last-digit analytics for Deriv's digit contracts.
//
// A digit is the final decimal of the quoted price at the symbol's own pip
// precision. Over/Under contracts settle on that single digit, so the only
// honest edge available is the observed frequency of the last `n` digits
// against the contract's base rate. This module measures that frequency,
// scores each candidate with a binomial z-score and returns the over/under
// ladder the desk offers (over 2/3/4 and under 6/7/8).
import { decimalsFor } from './symbols.js';

// Every market in the minimal desk lists Rise/Fall, Over/Under and Touch.
export const DIGIT_MARKETS = [
  'R_10', 'R_25', 'R_50', 'R_75', 'R_100',
  '1HZ10V', '1HZ15V', '1HZ25V', '1HZ30V', '1HZ50V', '1HZ75V', '1HZ100V',
];

export const OVER_DIGITS = [2, 3, 4];
export const UNDER_DIGITS = [6, 7, 8];
export const DIGIT_TICKS = [1, 2, 3, 5, 10];
export const DIGIT_WINDOW = 300;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// The final decimal of a price at the symbol's pip precision. `toFixed` is the
// same rounding the quote uses, so the digit on screen is the digit that
// settles.
export function lastDigit(price, pip = 2) {
  if (price == null || price === '') return null;
  const p = Number(price);
  if (!Number.isFinite(p)) return null;
  const pips = Math.max(0, Math.min(8, Number(pip) || 0));
  const s = Math.abs(p).toFixed(pips);
  return Number(s[s.length - 1]);
}

export function lastDigits(prices, pip = 2) {
  if (!Array.isArray(prices)) return [];
  const out = [];
  for (const price of prices) {
    const d = lastDigit(price, pip);
    if (d != null) out.push(d);
  }
  return out;
}

export function digitSymbolPip(sym) {
  return decimalsFor(sym);
}

// The base rate of a contract before any observation:
//   OVER d  wins on d+1 … 9  → (9 − d) / 10
//   UNDER d wins on 0 … d−1  → d / 10
export function baseRate(side, digit) {
  const d = clamp(Math.round(Number(digit)), 0, 9);
  return side === 'under' ? d / 10 : (9 - d) / 10;
}

export function digitWins(side, digit, observed) {
  const d = clamp(Math.round(Number(digit)), 0, 9);
  const o = Number(observed);
  if (!Number.isFinite(o)) return false;
  return side === 'under' ? o < d : o > d;
}

// Binomial z-score: how far the observed hit rate sits from the contract's
// base rate, in standard errors. Positive means the tape has been friendlier
// than the contract's odds.
export function digitZ(winRate, base, n) {
  if (!(n > 0) || !(base > 0 && base < 1)) return 0;
  return (winRate - base) / Math.sqrt((base * (1 - base)) / n);
}

export function digitStats(prices, pip = 2, window = DIGIT_WINDOW) {
  const tape = Array.isArray(prices) ? prices.slice(-Math.max(1, window)) : [];
  const digits = lastDigits(tape, pip);
  const n = digits.length;
  const counts = Array(10).fill(0);
  digits.forEach(d => { counts[d]++; });
  const pct = counts.map(c => (n ? c / n : 0));
  const expected = n / 10;
  let chi = 0;
  for (let i = 0; i < 10; i++) {
    if (expected > 0) chi += ((counts[i] - expected) ** 2) / expected;
  }
  let entropy = 0;
  for (let i = 0; i < 10; i++) {
    if (pct[i] > 0) entropy -= pct[i] * Math.log(pct[i]);
  }
  const normalisedEntropy = entropy / Math.log(10);
  const ordered = counts.map((c, d) => ({ digit: d, count: c, pct: pct[d] })).sort((a, b) => b.count - a.count);

  const last = n ? digits[n - 1] : null;
  let streak = 0;
  if (n) {
    for (let i = n - 1; i >= 0 && digits[i] === last; i--) streak++;
  }

  const over = {};
  for (const d of OVER_DIGITS) {
    const wins = digits.filter(x => x > d).length;
    const win = n ? wins / n : 0;
    const base = baseRate('over', d);
    over[d] = { digit: d, win, base, z: digitZ(win, base, n), wins };
  }
  const under = {};
  for (const d of UNDER_DIGITS) {
    const wins = digits.filter(x => x < d).length;
    const win = n ? wins / n : 0;
    const base = baseRate('under', d);
    under[d] = { digit: d, win, base, z: digitZ(win, base, n), wins };
  }

  return {
    n,
    digits,
    counts,
    pct,
    last,
    streak,
    entropy: normalisedEntropy,
    chi,
    uniform: n ? chi < 16.92 : false,
    hot: ordered.slice(0, 3),
    cold: ordered.slice(-3).reverse(),
    missing: counts.map((c, d) => (c === 0 ? d : null)).filter(d => d != null),
    over,
    under,
  };
}

// Rank every offered over/under contract by how much the tape beats its base
// rate. The desk uses this to star one candidate and to show the rest with
// their measured hit rate.
export function digitCandidates(stats) {
  if (!stats) return [];
  const rows = [];
  for (const d of OVER_DIGITS) {
    const r = stats.over[d];
    if (r) rows.push({ side: 'over', contract: 'DIGITOVER', label: `OVER ${d}`, ...r });
  }
  for (const d of UNDER_DIGITS) {
    const r = stats.under[d];
    if (r) rows.push({ side: 'under', contract: 'DIGITUNDER', label: `UNDER ${d}`, ...r });
  }
  return rows.sort((a, b) => b.z - a.z);
}

export function digitSignal(prices, pip = 2, opts = {}) {
  const window = opts.window ?? DIGIT_WINDOW;
  const minSample = opts.minSample ?? 60;
  const minZ = opts.minZ ?? 1.2;
  const stats = digitStats(prices, pip, window);
  const candidates = digitCandidates(stats);
  const best = candidates[0] || null;
  if (!best || stats.n < minSample) {
    return {
      ok: false,
      reason: `Need ${minSample} ticks for a digit read (${stats.n} held).`,
      stats, candidates, best,
    };
  }
  // The star must survive a holdout: the most recent 30% of the window has to
  // beat the same base rate, not just the sample that selected it.
  const tape = Array.isArray(prices) ? prices.slice(-window) : [];
  const split = Math.floor(tape.length * 0.7);
  const recentStats = digitStats(tape.slice(split), pip, Math.max(1, tape.length - split));
  const recent = recentStats[best.side]?.[best.digit];
  const recentWin = recent?.win ?? 0;
  const confirmed = !!recent && recentWin > best.base;
  const confidence = Math.round(clamp(
    50 + best.z * 12 + (best.win - best.base) * 110 + (recentWin - best.base) * 90,
    0, 100,
  ));
  const ok = best.z >= minZ && best.win > best.base && confirmed;
  return {
    ok,
    reason: ok
      ? `${best.label} has hit ${(best.win * 100).toFixed(1)}% over ${stats.n} ticks (${(recentWin * 100).toFixed(1)}% recent) vs a ${(best.base * 100).toFixed(0)}% base.`
      : 'Digit frequencies are inside their normal band — no over/under edge.',
    side: best.side,
    digit: best.digit,
    contract: best.contract,
    label: best.label,
    win: best.win,
    recentWin,
    base: best.base,
    z: best.z,
    confidence,
    stats,
    candidates,
    best,
  };
}

// A quoted payout is total return per unit staked (1.95 = 95% profit). The
// breakeven hit rate is 1 / payout, so a 1.40 quote needs >71.4% to break even.
export function payoutMultiple(payout, stake) {
  const p = Number(payout);
  const s = Number(stake);
  if (!(p > 0) || !(s > 0)) return null;
  return p / s;
}

export function breakeven(winProb, payout, stake) {
  const m = payoutMultiple(payout, stake);
  if (m == null || m <= 0) return null;
  return 1 / m;
}

export function expectedValue(winProb, payout, stake) {
  const m = payoutMultiple(payout, stake);
  const p = Number(winProb);
  if (m == null || !Number.isFinite(p)) return null;
  return p * m - 1;
}
