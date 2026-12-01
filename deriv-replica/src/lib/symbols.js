// Instrument catalogue — Deriv synthetics plus the venue's forex, commodity,
// stock-index and cryptocurrency markets.
//
// `pip` is the number of decimals used to render a price, derived from Deriv's
// published `pip_size` for each market. `modesFor(sym)` tells the trade desk
// which contract families the venue lists: Touch / No Touch is not offered on
// crypto, and Multipliers are not offered on the OTC stock indices.

export const SYMBOL_GROUPS = [
  { id: 'forex', label: 'Forex' },
  { id: 'commodities', label: 'Commodities' },
  { id: 'indices', label: 'Stock Indices' },
  { id: 'crypto', label: 'Crypto' },
  { id: 'volatility', label: 'Volatility' },
  { id: 'volatility1s', label: 'Volatility (1s)' },
  { id: 'jump', label: 'Jump' },
  { id: 'step', label: 'Step' },
  { id: 'bullbear', label: 'Bull / Bear' },
];

export const SYMBOLS = [
  // ── Forex ──────────────────────────────────────────────────────────────
  { sym: 'frxAUDCAD', name: 'AUD/CAD', pip: 5, group: 'forex' },
  { sym: 'frxAUDCHF', name: 'AUD/CHF', pip: 5, group: 'forex' },
  { sym: 'frxAUDJPY', name: 'AUD/JPY', pip: 3, group: 'forex' },
  { sym: 'frxAUDNZD', name: 'AUD/NZD', pip: 5, group: 'forex' },
  { sym: 'frxAUDUSD', name: 'AUD/USD', pip: 5, group: 'forex' },
  { sym: 'frxEURAUD', name: 'EUR/AUD', pip: 5, group: 'forex' },
  { sym: 'frxEURCAD', name: 'EUR/CAD', pip: 5, group: 'forex' },
  { sym: 'frxEURCHF', name: 'EUR/CHF', pip: 5, group: 'forex' },
  { sym: 'frxEURGBP', name: 'EUR/GBP', pip: 5, group: 'forex' },
  { sym: 'frxEURJPY', name: 'EUR/JPY', pip: 3, group: 'forex' },
  { sym: 'frxEURNZD', name: 'EUR/NZD', pip: 5, group: 'forex' },
  { sym: 'frxEURUSD', name: 'EUR/USD', pip: 5, group: 'forex' },
  { sym: 'frxGBPAUD', name: 'GBP/AUD', pip: 5, group: 'forex' },
  { sym: 'frxGBPCAD', name: 'GBP/CAD', pip: 5, group: 'forex' },
  { sym: 'frxGBPCHF', name: 'GBP/CHF', pip: 5, group: 'forex' },
  { sym: 'frxGBPJPY', name: 'GBP/JPY', pip: 3, group: 'forex' },
  { sym: 'frxGBPNZD', name: 'GBP/NZD', pip: 5, group: 'forex' },
  { sym: 'frxGBPUSD', name: 'GBP/USD', pip: 5, group: 'forex' },
  { sym: 'frxNZDJPY', name: 'NZD/JPY', pip: 3, group: 'forex' },
  { sym: 'frxNZDUSD', name: 'NZD/USD', pip: 5, group: 'forex' },
  { sym: 'frxUSDCAD', name: 'USD/CAD', pip: 5, group: 'forex' },
  { sym: 'frxUSDCHF', name: 'USD/CHF', pip: 5, group: 'forex' },
  { sym: 'frxUSDJPY', name: 'USD/JPY', pip: 3, group: 'forex' },
  { sym: 'frxUSDMXN', name: 'USD/MXN', pip: 4, group: 'forex' },
  { sym: 'frxUSDPLN', name: 'USD/PLN', pip: 4, group: 'forex' },
  // ── Commodities ────────────────────────────────────────────────────────
  { sym: 'frxXAGUSD', name: 'Silver/USD', pip: 4, group: 'commodities' },
  { sym: 'frxXAUUSD', name: 'Gold/USD', pip: 2, group: 'commodities' },
  // ── Stock indices ──────────────────────────────────────────────────────
  { sym: 'OTC_AEX', name: 'Netherlands 25', pip: 2, group: 'indices' },
  { sym: 'OTC_AS51', name: 'Australia 200', pip: 2, group: 'indices' },
  { sym: 'OTC_DJI', name: 'Wall Street 30', pip: 2, group: 'indices' },
  { sym: 'OTC_FCHI', name: 'France 40', pip: 2, group: 'indices' },
  { sym: 'OTC_FTSE', name: 'UK 100', pip: 2, group: 'indices' },
  { sym: 'OTC_GDAXI', name: 'Germany 40', pip: 2, group: 'indices' },
  { sym: 'OTC_HSI', name: 'Hong Kong 50', pip: 2, group: 'indices' },
  { sym: 'OTC_N225', name: 'Japan 225', pip: 2, group: 'indices' },
  { sym: 'OTC_NDX', name: 'US Tech 100', pip: 2, group: 'indices' },
  { sym: 'OTC_SPC', name: 'US 500', pip: 2, group: 'indices' },
  { sym: 'OTC_SSMI', name: 'Swiss 20', pip: 2, group: 'indices' },
  { sym: 'OTC_SX5E', name: 'Euro 50', pip: 2, group: 'indices' },
  // ── Crypto ─────────────────────────────────────────────────────────────
  { sym: 'cryBTCUSD', name: 'BTC/USD', pip: 3, group: 'crypto' },
  { sym: 'cryETHUSD', name: 'ETH/USD', pip: 5, group: 'crypto' },
  // ── Volatility (2s cadence) ────────────────────────────────────────────
  { sym: 'R_10', name: 'Volatility 10 Index', pip: 3, group: 'volatility', ticks: '2s' },
  { sym: 'R_25', name: 'Volatility 25 Index', pip: 3, group: 'volatility', ticks: '2s' },
  { sym: 'R_50', name: 'Volatility 50 Index', pip: 4, group: 'volatility', ticks: '2s' },
  { sym: 'R_75', name: 'Volatility 75 Index', pip: 4, group: 'volatility', ticks: '2s' },
  { sym: 'R_100', name: 'Volatility 100 Index', pip: 2, group: 'volatility', ticks: '2s' },
  // ── Volatility (1s cadence) ────────────────────────────────────────────
  { sym: '1HZ10V', name: 'Volatility 10 (1s) Index', pip: 2, group: 'volatility1s', ticks: '1s' },
  { sym: '1HZ15V', name: 'Volatility 15 (1s) Index', pip: 3, group: 'volatility1s', ticks: '1s' },
  { sym: '1HZ25V', name: 'Volatility 25 (1s) Index', pip: 2, group: 'volatility1s', ticks: '1s' },
  { sym: '1HZ30V', name: 'Volatility 30 (1s) Index', pip: 3, group: 'volatility1s', ticks: '1s' },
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

const MODES_BY_GROUP = {
  forex: ['touch', 'multiplier'],
  commodities: ['touch', 'multiplier'],
  indices: ['touch'],
  crypto: ['multiplier'],
};
const NON_SYNTHETIC_GROUPS = new Set(['forex', 'commodities', 'indices', 'crypto']);
const MULTIPLIER_PRESETS_BY_GROUP = {
  forex: [100, 200, 300, 500, 800],
  commodities: [100, 200, 300, 500, 800],
  crypto: [100, 200, 300, 500, 800],
};
const TOUCH_PRESETS_BY_GROUP = {
  forex: [[1, 'd', '1d'], [3, 'd', '3d'], [7, 'd', '7d'], [30, 'd', '30d']],
  commodities: [[1, 'd', '1d'], [3, 'd', '3d'], [7, 'd', '7d'], [30, 'd', '30d']],
  indices: [[7, 'd', '7d'], [14, 'd', '14d'], [30, 'd', '30d'], [90, 'd', '90d']],
};

const BY_SYM = new Map(SYMBOLS.map(s => [s.sym, s]));

export function symbolInfo(sym) {
  return BY_SYM.get(sym) || { sym, name: sym, pip: 2, group: 'other' };
}

export function pipSize(sym) {
  return symbolInfo(sym).pip ?? 2;
}

export function decimalsFor(sym) {
  return pipSize(sym);
}

// The symbol's normal tick interval in seconds, read from the `ticks` field of
// the catalogue. The 1s indices (and the jump family) tick every second; the
// classic volatility and bull/bear indices every two.
export function tickSeconds(sym) {
  const raw = symbolInfo(sym).ticks;
  const m = typeof raw === 'string' && /^(\d+(?:\.\d+)?)s$/.exec(raw);
  return m ? Number(m[1]) : 1;
}

// Which manual contract families are offered. The venue adds/removes products
// by market, so the desk keeps this capability map beside the catalogue.
export function modesFor(sym) {
  return MODES_BY_GROUP[symbolInfo(sym).group] || ['touch', 'multiplier'];
}

export function isSynthetic(sym) {
  return !NON_SYNTHETIC_GROUPS.has(symbolInfo(sym).group);
}

// The venue's minimum Touch stake is 0.50 USD outside the synthetic indices;
// Multipliers always start at 1 USD.
export function minStakeUsd(sym, mode = 'touch') {
  if (mode === 'multiplier') return 1;
  return isSynthetic(sym) ? 0.35 : 0.5;
}

// Stock-index barriers are published as whole numbers even though the price is
// shown with two decimals. Keep the barrier precision separate from display.
export function barrierDecimals(sym) {
  return symbolInfo(sym).group === 'indices' ? 0 : pipSize(sym);
}

// Non-synthetic Touch markets need a wider default barrier: a 0.25% box can be
// too close to quote a return on daily contracts, while 1% is so far away that
// No Touch often has no return. 0.5% quotes both sides on the venue.
export function defaultTouchPct(sym) {
  return isSynthetic(sym) ? 0.25 : 0.5;
}

// Multiplier values accepted by the venue for this family. The exact ladder is
// confirmed by `contracts_for` before a trade; these are the common presets.
export function multiplierPresets(sym) {
  return MULTIPLIER_PRESETS_BY_GROUP[symbolInfo(sym).group] || [50, 100, 200, 300, 500];
}

// Touch / No Touch is intraday on synthetics but daily-or-longer on the other
// markets, so the expiry buttons follow the asset class rather than quoting a
// duration the venue will reject.
export function touchPresets(sym) {
  return TOUCH_PRESETS_BY_GROUP[symbolInfo(sym).group]
    // Deriv's synthetic intraday Touch contracts start at 2m; 1m is rejected.
    || [[2, 'm', '2m'], [3, 'm', '3m'], [5, 'm', '5m'], [15, 'm', '15m'], [1, 'h', '1h']];
}

export function defaultSymbol() {
  return 'R_75';
}
