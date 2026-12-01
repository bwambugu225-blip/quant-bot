// Small shared formatting helpers.
//
// Money has two currencies: the account's quote currency (KES, USD, …) and the
// display currency the trader picked (KES or USD). `money(v, quote, display)`
// converts between them; a stake the trader types in the display currency is
// converted back to the quote currency before it is sent. `DEFAULT_STAKE` is
// the venue minimum in USD.
export const CURRENCY = 'KES';
export const DISPLAY_CURRENCIES = ['KES', 'USD'];

// USD→KES display rate, used only to present a non-KES account in shillings.
// Update when it drifts.
export const USD_KES = 130;

// The venue's minimum stake, and the terminal's default everywhere a stake is
// entered. Quoted in the account's own currency.
export const DEFAULT_STAKE = 0.35;
export const MULTIPLIER_MIN_STAKE = 1;

export function addComma(value, decimals = 2) {
  return Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

// A USD amount expressed in KES.
export function toKes(v) {
  return Number(v || 0) * USD_KES;
}

// Convert between the two display currencies. Only KES and USD are used, and
// the rate is the same one the money formatter uses.
export function convert(v, from = CURRENCY, to = CURRENCY) {
  const n = Number(v || 0);
  if (from === to) return n;
  if (from === 'USD' && to === 'KES') return n * USD_KES;
  if (from === 'KES' && to === 'USD') return n / USD_KES;
  return n;
}

export function roundMoney(v, currency = CURRENCY) {
  return +(Number(v) || 0).toFixed(currency === 'KES' ? 2 : 2);
}

// Touch starts at 0.35 USD on synthetics and 0.50 USD elsewhere; Multipliers
// start at 1 USD. KES accounts use the shilling equivalent at the desk rate.
export function venueMin(currency = 'USD', mode = 'touch', group = 'synthetics') {
  const nonSynthetic = group !== 'synthetics' && group !== 'volatility' && group !== 'volatility1s'
    && group !== 'jump' && group !== 'step' && group !== 'bullbear';
  const usd = mode === 'multiplier' ? MULTIPLIER_MIN_STAKE : nonSynthetic ? 0.5 : DEFAULT_STAKE;
  return currency === 'KES' ? roundMoney(convert(usd, 'USD', 'KES')) : usd;
}

// Format an amount that is already denominated in KES. The sign, if negative,
// leads the code ("-KES 12.50") so a caller can prefix '+' for gains.
export function kes(v) {
  const n = Number(v || 0);
  return `${n < 0 ? '-' : ''}${CURRENCY} ${addComma(Math.abs(n))}`;
}

// Format an amount in any supported display currency, keeping the code in front
// so a USD and a KES figure are never mistaken for each other.
export function fmtCurrency(v, code = CURRENCY) {
  const n = Number(v || 0);
  return `${n < 0 ? '-' : ''}${code} ${addComma(Math.abs(n))}`;
}

// Format an amount quoted in `accountCurrency`, presenting it in the selected
// display currency (KES by default). A KES account shown in KES is as-is; any
// other pair is converted at USD_KES.
export function money(v, accountCurrency = CURRENCY, displayCurrency = CURRENCY) {
  return fmtCurrency(convert(v, accountCurrency, displayCurrency), displayCurrency);
}

export function formatMoney(v, currency = CURRENCY) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(Number(v) || 0);
}

// A form-field label that names the currency, e.g. "Stake (KES)".
export function stakeLabel(text = 'Stake', displayCurrency = CURRENCY) {
  return `${text} (${displayCurrency})`;
}
