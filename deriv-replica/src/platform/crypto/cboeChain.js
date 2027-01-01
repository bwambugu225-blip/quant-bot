// CBOE delayed-quote adapter. CBOE publishes one JSON file per root with the
// whole listed chain. The OSI option code carries the expiry and strike.

const OSI = /^(.+?)(\d{6})([CP])(\d{8})$/;
const DAY = 86400000;

const num = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function parseOsiCode(code) {
  const match = String(code || '').match(OSI);
  if (!match) return null;
  const [, root, yymmdd, side, strikeDigits] = match;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (!(mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31)) return null;
  return {
    root,
    expiry: Date.UTC(2000 + yy, mm - 1, dd, 21, 0, 0),
    type: side === 'P' ? 'put' : 'call',
    strike: Number(strikeDigits) / 1000,
  };
}

export function parseCboePayload(payload, { symbol, now = Date.now(), maxDte = 60 } = {}) {
  const data = payload?.data;
  if (!data || !Array.isArray(data.options)) return null;
  const spot = num(data.current_price) ?? num(data.close);
  if (!(spot > 0)) return null;
  const rows = [];
  for (const quote of data.options) {
    const parsed = parseOsiCode(quote.option);
    if (!parsed) continue;
    const dte = (parsed.expiry - now) / DAY;
    if (!(dte >= 0.2 && dte <= maxDte)) continue;
    const bid = num(quote.bid) ?? 0;
    const ask = num(quote.ask) ?? 0;
    const theo = num(quote.theo) ?? 0;
    const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : Math.max(0, theo);
    if (!(mid > 0)) continue;
    const rawIv = num(quote.iv);
    const iv = rawIv > 0 ? rawIv : null;
    if (!(iv > 0.005) || iv > 5) continue;
    rows.push({
      name: quote.option,
      currency: symbol,
      expiry: parsed.expiry,
      strike: parsed.strike,
      type: parsed.type,
      spot,
      bid,
      ask,
      mid,
      iv,
      openInterest: num(quote.open_interest) ?? 0,
      volume: num(quote.volume) ?? 0,
      multiplier: 100,
      contractSize: 100,
      source: 'cboe',
    });
  }
  rows.sort((a, b) => a.expiry - b.expiry || a.strike - b.strike || a.type.localeCompare(b.type));
  return {
    symbol: data.symbol || symbol,
    securityType: data.security_type || null,
    spot,
    iv30: num(data.iv30),
    options: rows,
    ts: now,
  };
}
