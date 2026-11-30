// Instrument catalogue — Deriv synthetic indices only.
//
// The terminal is a dedicated synthetics desk: continuous 24/7 tick history,
// no session gaps, and the last-price digit that Deriv's digit contracts
// settle on. `pip` is the number of decimals used to render a price (and to
// extract the last digit). The values match Deriv's published `pip_size` for
// each index.

export const SYMBOL_GROUPS = [
  { id: 'volatility', label: 'Volatility' },
  { id: 'volatility1s', label: 'Volatility (1s)' },
  { id: 'jump', label: 'Jump' },
  { id: 'step', label: 'Step' },
  { id: 'bullbear', label: 'Bull / Bear' },
];

export const SYMBOLS = [
  // ── Volatility (2s cadence) ────────────────────────────────────────────
  { sym: 'R_10', name: 'Volatility 10 Index', pip: 3, group: 'volatility', ticks: '2s' },
  { sym: 'R_25', name: 'Volatility 25 Index', pip: 3, group: 'volatility', ticks: '2s' },
  { sym: 'R_50', name: 'Volatility 50 Index', pip: 4, group: 'volatility', ticks: '2s' },
  { sym: 'R_75', name: 'Volatility 75 Index', pip: 4, group: 'volatility', ticks: '2s' },
  { sym: 'R_100', name: 'Volatility 100 Index', pip: 2, group: 'volatility', ticks: '2s' },
  // ── Volatility (1s cadence) ────────────────────────────────────────────
  { sym: '1HZ10V', name: 'Volatility 10 (1s) Index', pip: 2, group: 'volatility1s', ticks: '1s' },
  { sym: '1HZ25V', name: 'Volatility 25 (1s) Index', pip: 2, group: 'volatility1s', ticks: '1s' },
  { sym: '1HZ50V', name: 'Volatility 50 (1s) Index', pip: 2, group: 'volatility1s', ticks: '1s' },
  { sym: '1HZ75V', name: 'Volatility 75 (1s) Index', pip: 2, group: 'volatility1s', ticks: '1s' },
  { sym: '1HZ100V', name: 'Volatility 100 (1s) Index', pip: 2, group: 'volatility1s', ticks: '1s' },
  // ── Jump ───────────────────────────────────────────────────────────────
  { sym: 'JD10', name: 'Jump 10 Index', pip: 3, group: 'jump', ticks: '1s' },
  { sym: 'JD25', name: 'Jump 25 Index', pip: 3, group: 'jump', ticks: '1s' },
  { sym: 'JD50', name: 'Jump 50 Index', pip: 4, group: 'jump', ticks: '1s' },
  { sym: 'JD75', name: 'Jump 75 Index', pip: 4, group: 'jump', ticks: '1s' },
  { sym: 'JD100', name: 'Jump 100 Index', pip: 2, group: 'jump', ticks: '1s' },
  // ── Step ───────────────────────────────────────────────────────────────
  { sym: 'stpRNG', name: 'Step Index', pip: 1, group: 'step', ticks: '1s' },
  // ── Bull / Bear ────────────────────────────────────────────────────────
  { sym: 'RDBULL', name: 'Bull Market Index', pip: 4, group: 'bullbear', ticks: '2s' },
  { sym: 'RDBEAR', name: 'Bear Market Index', pip: 4, group: 'bullbear', ticks: '2s' },
];

const BY_SYM = new Map(SYMBOLS.map(s => [s.sym, s]));

export function symbolInfo(sym) {
  return BY_SYM.get(sym) || { sym, name: sym, pip: 2, group: 'volatility' };
}

export function pipSize(sym) {
  return symbolInfo(sym).pip ?? 2;
}

export function decimalsFor(sym) {
  return pipSize(sym);
}

// Deriv digit = last digit of the displayed price at the symbol's pip precision
// (decimal point ignored). The API sends raw JSON numbers, so 1296.20 arrives as
// 1296.2; formatting to the pip size first keeps the digit correct.
export function digitOf(price, sym) {
  const digits = pipSize(sym);
  const v = Number(price);
  if (!Number.isFinite(v)) return 0;
  const s = Math.abs(v).toFixed(digits).replace('.', '');
  return s ? parseInt(s.slice(-1), 10) : 0;
}

// The symbol's normal tick interval in seconds, read from the `ticks` field of
// the catalogue. The 1s indices (and the jump family) tick every second; the
// classic volatility and bull/bear indices every two.
export function tickSeconds(sym) {
  const raw = symbolInfo(sym).ticks;
  const m = typeof raw === 'string' && /^(\d+(?:\.\d+)?)s$/.exec(raw);
  return m ? Number(m[1]) : 1;
}

export function defaultSymbol() {
  return 'R_75';
}
