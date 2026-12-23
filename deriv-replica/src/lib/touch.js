// Touch / No Touch planning maths.
//
// A touch contract only needs the price to reach the barrier once before
// expiry, so its probability is the running maximum of the price path, not the
// closing price. For a driftless random walk the reflection principle gives
//
//   P(touch) = 2 · (1 − Φ(d / (σ√T)))
//
// where `d` is the barrier distance and `σ` is the per-second volatility. This
// module turns that into a concrete plan: a barrier distance calibrated to the
// current volatility and a duration chosen from a seconds/minutes ladder.
//
// Everything here is pure. The venue's `contracts_for` catalogue narrows the
// ladder when it is available; otherwise the desk's own bounds apply.

const UNIT_SECONDS = { s: 1, m: 60, h: 3600, d: 86400 };
const DURATION_UNITS = ['s', 'm', 'h', 'd', 't'];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Expected high-low range of a driftless Brownian bar is 2σ√(2/π) ≈ 1.596σ.
export const RANGE_TO_SIGMA = 2 * Math.sqrt(2 / Math.PI);

// The desk's fallback ladder. The live `contracts_for` catalogue overrides
// this per market; Touch/No Touch never accepts seconds on Deriv.
export const TOUCH_EXPIRY_LADDER = Object.freeze([
  { duration: 5, unit: 't' },
  { duration: 6, unit: 't' },
  { duration: 7, unit: 't' },
  { duration: 8, unit: 't' },
  { duration: 9, unit: 't' },
  { duration: 10, unit: 't' },
  { duration: 2, unit: 'm' },
  { duration: 3, unit: 'm' },
  { duration: 5, unit: 'm' },
  { duration: 10, unit: 'm' },
  { duration: 15, unit: 'm' },
  { duration: 30, unit: 'm' },
  { duration: 1, unit: 'h' },
  { duration: 2, unit: 'h' },
  { duration: 4, unit: 'h' },
  { duration: 8, unit: 'h' },
  { duration: 12, unit: 'h' },
  { duration: 24, unit: 'h' },
  { duration: 1, unit: 'd' },
  { duration: 2, unit: 'd' },
  { duration: 7, unit: 'd' },
  { duration: 14, unit: 'd' },
  { duration: 21, unit: 'd' },
  { duration: 28, unit: 'd' },
  { duration: 30, unit: 'd' },
  { duration: 60, unit: 'd' },
  { duration: 90, unit: 'd' },
  { duration: 180, unit: 'd' },
  { duration: 365, unit: 'd' },
]);

export const TOUCH_MIN_SECONDS = 5;
export const TOUCH_MAX_SECONDS = 31536000;

// A synthetic-index fallback. Real markets always come from `contracts_for`.
export const DEFAULT_TOUCH_RULES = Object.freeze({
  hasTouch: true,
  hasNoTouch: true,
  windows: {
    tick: { minTicks: 5, maxTicks: 10 },
    intraday: { minSeconds: 120, maxSeconds: 86400 },
    daily: { minSeconds: 86400, maxSeconds: 31536000 },
  },
  minSeconds: 5,
  maxSeconds: 31536000,
  barrierDecimals: null,
});

// Horizon used to calibrate the barrier before the ladder scan. Expansion
// resolves in seconds, compression needs minutes.
export const REGIME_HORIZON_SEC = Object.freeze({
  expansion: 45,
  normal: 240,
  compression: 900,
  unknown: 240,
});

// Target win probability used to size the barrier. The ladder scan then moves
// to the shortest expiry that keeps the contract inside the probability band.
export const TOUCH_TARGET_PROB = Object.freeze({ touch: 0.65, no_touch: 0.8 });
export const TOUCH_PROB_BAND = Object.freeze({ touch: [0.55, 0.85], no_touch: [0.55, 0.85] });

// The model is deliberately shrunk toward a coin flip: ticks are discrete and
// the volatility estimate is noisy, so the raw reflection probability is an
// upper bound on the real hit rate.
export const TOUCH_MODEL_SHRINK = 0.95;

export const TOUCH_MIN_PCT = 0.1;
export const TOUCH_MAX_PCT = 2;

// ── normal distribution ────────────────────────────────────────────────────
function erfc(x) {
  const z = Math.abs(x);
  const t = 2 / (2 + z);
  const ty = 4 * t - 2;
  const cof = [
    -1.3026537197817094, 6.4196979235649026e-1, 1.9476473204185836e-2,
    -9.561514786808631e-3, -9.46595344482036e-4, 3.66839497852761e-4,
    4.2523324806907e-5, -2.0278578112534e-5, -1.624290004647e-6,
    1.303655835580e-6, 1.5626441722e-8, -8.5238095915e-8,
    6.529054439e-9, 5.059343495e-9, -9.91364156e-10,
    -2.27365122e-10, 9.6467911e-11, 2.394038e-12,
    -6.886027e-12, 8.94487e-13, 3.13092e-13,
    -1.12708e-13, 3.81e-16, 7.106e-15,
  ];
  let d = 0;
  let dd = 0;
  for (let j = cof.length - 1; j > 0; j--) {
    const tmp = d;
    d = ty * d - dd + cof[j];
    dd = tmp;
  }
  const ans = t * Math.exp(-z * z + 0.5 * (cof[0] + ty * d) - dd);
  return x >= 0 ? ans : 2 - ans;
}

export function normCdf(z) {
  return 0.5 * erfc(-z / Math.SQRT2);
}

export function normSf(z) {
  return 0.5 * erfc(z / Math.SQRT2);
}

// Acklam's inverse normal CDF, accurate to ~1e-9 in the body and ~1e-8 in the
// tails. Only used to place the barrier, so this is more than enough.
export function normInv(p) {
  if (!(p > 0 && p < 1)) return p <= 0 ? -Infinity : Infinity;
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const plow = 0.02425;
  const phigh = 1 - plow;
  let q;
  let r;
  if (p < plow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > phigh) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  q = p - 0.5;
  r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
    / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

// ── durations ──────────────────────────────────────────────────────────────
export function normalizeUnit(unit) {
  const u = String(unit || '').toLowerCase();
  return DURATION_UNITS.includes(u) ? u : 'm';
}

export function expirySeconds({ duration, unit, tickSeconds = 1 } = {}) {
  const u = normalizeUnit(unit);
  const scale = u === 't' ? Math.max(1, Number(tickSeconds) || 1) : UNIT_SECONDS[u];
  return Math.max(1, Math.round(Number(duration) || 0)) * scale;
}

export function expiryLabel({ duration, unit } = {}) {
  return `${Math.max(1, Math.round(Number(duration) || 0))}${normalizeUnit(unit)}`;
}

export function formatSeconds(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${(s / 3600).toFixed(s % 3600 ? 1 : 0)}h`;
  return `${(s / 86400).toFixed(s % 86400 ? 1 : 0)}d`;
}

export function nextExpiryRung(seconds, ladder = TOUCH_EXPIRY_LADDER, tickSeconds = 1) {
  const s = Math.max(0, Number(seconds) || 0);
  return ladder.find(r => expirySeconds({ ...r, tickSeconds }) > s) || null;
}

// Parse the `min_contract_duration` / `max_contract_duration` strings the
// venue returns, e.g. "15s", "2m", "1h", "1d", "5t".
export function parseDurationDescriptor(text) {
  if (typeof text !== 'string') return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*([smhdt])?\s*$/i.exec(text);
  if (!m) return null;
  const unit = (m[2] || 's').toLowerCase();
  if (!DURATION_UNITS.includes(unit)) return null;
  return { duration: Number(m[1]), unit };
}

export function parseDurationSeconds(text, tickSeconds = 1) {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  const d = parseDurationDescriptor(text);
  if (!d) return null;
  if (d.unit === 't') return d.duration * (Number(tickSeconds) || 1);
  return d.duration * UNIT_SECONDS[d.unit];
}

function descriptorSeconds(descriptor, tickSeconds = 1) {
  if (!descriptor) return null;
  if (descriptor.unit === 't') return descriptor.duration * (Number(tickSeconds) || 1);
  return descriptor.duration * UNIT_SECONDS[descriptor.unit];
}

function barrierDecimalsFromSample(rows) {
  for (const row of rows) {
    const raw = String(row?.barrier || '').replace(/^[+-]/, '');
    if (!raw || !/^\d+(?:\.\d+)?$/.test(raw)) continue;
    return raw.includes('.') ? raw.split('.')[1].length : 0;
  }
  return null;
}

// The intersection of the ONETOUCH and NOTOUCH duration ranges. `contracts_for`
// returns one row per contract type; a side the market does not list is ignored.
export function touchBoundsFromContracts(contracts) {
  const rows = Array.isArray(contracts?.available)
    ? contracts.available.filter(r => r && (r.contract_type === 'ONETOUCH' || r.contract_type === 'NOTOUCH'))
    : [];
  if (!rows.length) return null;
  const mins = rows.map(r => parseDurationSeconds(r.min_contract_duration)).filter(Number.isFinite);
  const maxs = rows.map(r => parseDurationSeconds(r.max_contract_duration)).filter(Number.isFinite);
  if (!mins.length && !maxs.length) return null;
  const minSeconds = mins.length ? Math.max(...mins) : TOUCH_MIN_SECONDS;
  const maxSeconds = maxs.length ? Math.min(...maxs) : TOUCH_MAX_SECONDS;
  if (!(maxSeconds > 0) || minSeconds > maxSeconds) return null;
  return { minSeconds, maxSeconds };
}

// Full execution rules for one symbol. This is deliberately keyed by the
// venue's `expiry_type`: tick, intraday and daily windows have different
// duration units and a market may offer only one of them.
export function touchRulesFromContracts(contracts, { tickSeconds = 1 } = {}) {
  if (contracts && contracts.windows && typeof contracts.hasTouch === 'boolean') return contracts;
  const available = Array.isArray(contracts?.available) ? contracts.available : [];
  const rows = available.filter(r => r && (r.contract_type === 'ONETOUCH' || r.contract_type === 'NOTOUCH'));
  if (!rows.length) {
    return { hasTouch: false, hasNoTouch: false, windows: {}, minSeconds: null, maxSeconds: null, barrierDecimals: null, rows: [] };
  }

  const windows = {};
  for (const row of rows) {
    const min = parseDurationDescriptor(row.min_contract_duration);
    const max = parseDurationDescriptor(row.max_contract_duration);
    if (!min || !max) continue;
    const minSeconds = descriptorSeconds(min, tickSeconds);
    const maxSeconds = descriptorSeconds(max, tickSeconds);
    if (!(minSeconds > 0) || !(maxSeconds >= minSeconds)) continue;
    const type = row.expiry_type || (min.unit === 't' ? 'tick' : min.unit === 'd' ? 'daily' : 'intraday');
    const prev = windows[type] || { minSeconds: 0, maxSeconds: Infinity };
    windows[type] = {
      minSeconds: Math.max(prev.minSeconds, minSeconds),
      maxSeconds: Math.min(prev.maxSeconds, maxSeconds),
      ...(type === 'tick' ? { minTicks: min.duration, maxTicks: max.duration } : {}),
    };
  }
  for (const [type, window] of Object.entries(windows)) {
    if (window.maxSeconds < window.minSeconds) delete windows[type];
  }
  const values = Object.values(windows);
  if (!values.length) {
    return { hasTouch: false, hasNoTouch: false, windows: {}, minSeconds: null, maxSeconds: null, barrierDecimals: null, rows };
  }
  return {
    hasTouch: rows.some(r => r.contract_type === 'ONETOUCH'),
    hasNoTouch: rows.some(r => r.contract_type === 'NOTOUCH'),
    windows,
    minSeconds: Math.min(...values.map(w => w.minSeconds)),
    maxSeconds: Math.max(...values.map(w => w.maxSeconds)),
    barrierDecimals: barrierDecimalsFromSample(rows),
    rows,
  };
}

function durationWindows(rows, tickSeconds = 1) {
  const windows = {};
  for (const row of rows) {
    const min = parseDurationDescriptor(row.min_contract_duration);
    const max = parseDurationDescriptor(row.max_contract_duration);
    if (!min || !max) continue;
    const minSeconds = descriptorSeconds(min, tickSeconds);
    const maxSeconds = descriptorSeconds(max, tickSeconds);
    if (!(minSeconds > 0) || !(maxSeconds >= minSeconds)) continue;
    const type = row.expiry_type || (min.unit === 't' ? 'tick' : min.unit === 'd' ? 'daily' : 'intraday');
    const prev = windows[type] || { minSeconds: 0, maxSeconds: Infinity };
    windows[type] = {
      minSeconds: Math.max(prev.minSeconds, minSeconds),
      maxSeconds: Math.min(prev.maxSeconds, maxSeconds),
      ...(type === 'tick' ? { minTicks: min.duration, maxTicks: max.duration } : {}),
    };
  }
  for (const [type, window] of Object.entries(windows)) {
    if (window.maxSeconds < window.minSeconds) delete windows[type];
  }
  return windows;
}

function multiplierOptions(rows) {
  const values = new Set();
  for (const row of rows) {
    const raw = row.multiplier_range ?? row.multiplier ?? row.multipliers ?? '';
    if (Array.isArray(raw)) raw.forEach(v => { const n = Number(v); if (n > 0) values.add(n); });
    else String(raw).split(/[,\s]+/).forEach(v => { const n = Number(v); if (n > 0) values.add(n); });
  }
  return [...values].sort((a, b) => a - b);
}

export function tradeRulesFromContracts(contracts, { tickSeconds = 1 } = {}) {
  const base = touchRulesFromContracts(contracts, { tickSeconds });
  const rows = Array.isArray(contracts?.available) ? contracts.available : [];
  const callRows = rows.filter(r => r && (r.contract_type === 'CALL' || r.contract_type === 'PUT'));
  const multiplierRows = rows.filter(r => r && (r.contract_type === 'MULTUP' || r.contract_type === 'MULTDOWN'));
  const riseFallWindows = durationWindows(callRows, tickSeconds);
  const riseFallValues = Object.values(riseFallWindows);
  const multipliers = multiplierRows.length ? multiplierOptions(multiplierRows) : (Array.isArray(contracts?.multipliers) ? contracts.multipliers : []);
  return {
    ...base,
    hasRiseFall: rows.length ? callRows.length > 0 && riseFallValues.length > 0 : !!contracts?.hasRiseFall,
    riseFall: {
      windows: riseFallWindows,
      minSeconds: riseFallValues.length ? Math.min(...riseFallValues.map(w => w.minSeconds)) : null,
      maxSeconds: riseFallValues.length ? Math.max(...riseFallValues.map(w => w.maxSeconds)) : null,
      tickSeconds,
    },
    hasMultiplier: rows.length ? multiplierRows.length > 0 : !!contracts?.hasMultiplier,
    multipliers,
    minMultiplier: multipliers[0] ?? null,
    maxMultiplier: multipliers.at(-1) ?? null,
  };
}

export function tickSecondsFor(symbol) {
  return /^1HZ/i.test(String(symbol || '')) ? 1 : 2;
}

export function buildTouchLadder(rules = DEFAULT_TOUCH_RULES, tickSeconds = 1) {
  const rungs = [];
  const windows = rules?.windows || {};
  if (windows.tick) {
    const lo = Math.max(1, Math.ceil(Number(windows.tick.minTicks) || 5));
    const hi = Math.min(10, Math.floor(Number(windows.tick.maxTicks) || 10));
    for (let ticks = lo; ticks <= hi; ticks++) {
      rungs.push({ duration: ticks, unit: 't', seconds: ticks * (Number(tickSeconds) || 1), type: 'tick' });
    }
  }
  if (windows.intraday) {
    const seconds = [120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 43200, 86400];
    for (const sec of seconds) {
      if (sec < windows.intraday.minSeconds || sec > windows.intraday.maxSeconds) continue;
      const unit = sec >= 3600 && sec % 3600 === 0 ? 'h' : 'm';
      rungs.push({ duration: sec / UNIT_SECONDS[unit], unit, seconds: sec, type: 'intraday' });
    }
  }
  if (windows.daily) {
    const days = [1, 2, 7, 14, 21, 28, 30, 60, 90, 180, 365];
    for (const d of days) {
      const sec = d * UNIT_SECONDS.d;
      if (sec < windows.daily.minSeconds || sec > windows.daily.maxSeconds) continue;
      rungs.push({ duration: d, unit: 'd', seconds: sec, type: 'daily' });
    }
  }
  return rungs.length ? rungs : TOUCH_EXPIRY_LADDER.map(r => ({ ...r, seconds: expirySeconds({ ...r, tickSeconds }) }));
}

// ── probability and barrier ────────────────────────────────────────────────
// Per-second volatility as a fraction of spot. ATR is a per-bar range, so it
// is divided by the expected range of a σ-scaled Brownian bar and by √bar.
export function sigmaPerSecond({ atr, atrPct, price, barSeconds } = {}) {
  const relative = Number.isFinite(atrPct) && atrPct > 0
    ? atrPct / 100
    : (Number.isFinite(atr) && atr > 0 && Number.isFinite(price) && price > 0 ? atr / price : null);
  if (!(relative > 0) || !(barSeconds > 0)) return null;
  return relative / RANGE_TO_SIGMA / Math.sqrt(barSeconds);
}

export function touchProbability(pct, sigma, seconds) {
  const d = Math.abs(Number(pct) || 0) / 100;
  if (!(d > 0) || !(sigma > 0) || !(seconds > 0)) return 0;
  return clamp(2 * normSf(d / (sigma * Math.sqrt(seconds))), 0, 1);
}

export function barrierPctFor({ side, sigma, seconds, targetProb }) {
  const pTouch = side === 'touch' ? targetProb : 1 - targetProb;
  const z = normInv(1 - pTouch / 2);
  if (!Number.isFinite(z) || !(sigma > 0) || !(seconds > 0)) return TOUCH_MIN_PCT;
  return clamp(z * sigma * Math.sqrt(seconds) * 100, TOUCH_MIN_PCT, TOUCH_MAX_PCT);
}

// Choose the barrier and the expiry together. The barrier is calibrated at the
// regime's horizon, then the ladder scan takes the shortest expiry that keeps
// the modelled win probability inside the band and the EV above the gate.
export function touchDurationAllowed(rules, { duration, unit } = {}, tickSeconds = 1) {
  const execution = rules?.available ? touchRulesFromContracts(rules, { tickSeconds }) : rules;
  if (!execution?.windows) return true;
  const seconds = expirySeconds({ duration, unit, tickSeconds });
  const normalized = normalizeUnit(unit);
  const type = normalized === 't' ? 'tick' : normalized === 'd' ? 'daily' : 'intraday';
  const window = execution.windows[type];
  if (!window) return false;
  if (type === 'tick' && window.minTicks != null && window.maxTicks != null) {
    const ticks = Number(duration);
    return ticks >= window.minTicks && ticks <= window.maxTicks;
  }
  return seconds >= window.minSeconds && seconds <= window.maxSeconds;
}

export function planTouch({
  side = 'touch',
  price,
  sigma,
  regime = 'normal',
  confidence = 0,
  payout = side === 'touch' ? 1.75 : 1.35,
  minEdge = 0.04,
  minSeconds = null,
  maxSeconds = null,
  minPct = TOUCH_MIN_PCT,
  maxPct = TOUCH_MAX_PCT,
  rules = DEFAULT_TOUCH_RULES,
  tickSeconds = 1,
  ladder = null,
} = {}) {
  if (!(Number(price) > 0) || !(Number(sigma) > 0)) return null;
  const execution = rules?.available
    ? touchRulesFromContracts(rules, { tickSeconds })
    : (rules || DEFAULT_TOUCH_RULES);
  const sideSupported = side === 'touch' ? execution.hasTouch !== false : execution.hasNoTouch !== false;
  if (!sideSupported) {
    return {
      side, pct: null, options: [], chosen: null, ok: false,
      reason: `${side === 'touch' ? 'Touch' : 'No Touch'} is not offered on this market.`,
      rules: execution,
    };
  }

  const floor = Math.max(1, Number(minSeconds) || execution.minSeconds || TOUCH_MIN_SECONDS);
  const ceiling = Math.min(TOUCH_MAX_SECONDS, Number(maxSeconds) || execution.maxSeconds || TOUCH_MAX_SECONDS);
  const targetSeconds = Math.max(REGIME_HORIZON_SEC[regime] ?? REGIME_HORIZON_SEC.normal, floor);
  const targetProb = TOUCH_TARGET_PROB[side] ?? TOUCH_TARGET_PROB.touch;
  const pct = +clamp(
    barrierPctFor({ side, sigma, seconds: targetSeconds, targetProb }),
    Number(minPct) || TOUCH_MIN_PCT,
    Number(maxPct) || TOUCH_MAX_PCT,
  ).toFixed(3);
  const [lo, hi] = TOUCH_PROB_BAND[side] || TOUCH_PROB_BAND.touch;
  const rungs = ladder || buildTouchLadder(execution, tickSeconds);

  const options = [];
  for (const rung of rungs) {
    const seconds = Number(rung.seconds) > 0
      ? Number(rung.seconds)
      : expirySeconds({ ...rung, tickSeconds });
    if (seconds < floor || seconds > ceiling) continue;
    const raw = touchProbability(pct, sigma, seconds);
    const modelled = side === 'touch' ? raw : 1 - raw;
    const prob = clamp(0.5 + (modelled - 0.5) * TOUCH_MODEL_SHRINK, 0, 1);
    const ev = prob * payout - 1;
    options.push({
      duration: rung.duration,
      unit: rung.unit,
      seconds,
      type: rung.type || (rung.unit === 't' ? 'tick' : rung.unit === 'd' ? 'daily' : 'intraday'),
      label: expiryLabel(rung),
      rawProb: +modelled.toFixed(4),
      prob: +prob.toFixed(4),
      ev: +ev.toFixed(4),
      inBand: prob >= lo && prob <= hi,
    });
  }

  const best = options.find(o => o.inBand && o.ev >= minEdge) || null;
  return {
    side,
    pct,
    targetSeconds,
    targetProb,
    minSeconds: floor,
    maxSeconds: ceiling,
    options,
    chosen: best,
    ok: !!best,
    confidence,
    rules: execution,
    reason: best
      ? `${side === 'touch' ? 'TOUCH' : 'NO TOUCH'} ${pct}% from spot · ${best.label} · ${(best.prob * 100).toFixed(1)}% model hit · EV ${(best.ev * 100).toFixed(0)}%`
      : `No ${side === 'touch' ? 'touch' : 'no-touch'} expiry in the ${formatSeconds(floor)}–${formatSeconds(ceiling)} window clears the ${(minEdge * 100).toFixed(0)}% edge gate at ${pct}%.`,
  };
}
