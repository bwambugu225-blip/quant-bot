// Candle conversion and aggregation. The public feed returns Deriv candles
// without volume, so `activity` is a range-derived proxy. It is labelled as an
// activity proxy in the UI rather than passed off as exchange volume.

export function decimalsFromPip(pip) {
  const p = Number(pip);
  if (!(p > 0) || p >= 1) return 2;
  const d = Math.round(-Math.log10(p));
  return Math.max(0, Math.min(8, d));
}

export function activity(c) {
  const high = Number(c.high);
  const low = Number(c.low);
  const close = Number(c.close);
  if (!(high > low) || !(close > 0)) return 1;
  return Math.max(1, Math.round(((high - low) / close) * 1e6));
}

export function toBar(c, decimals = 2) {
  const open = Number(c.open);
  const high = Number(c.high);
  const low = Number(c.low);
  const close = Number(c.close);
  const timestamp = Number(c.epoch ?? c.timestamp) * (c.epoch != null ? 1000 : 1);
  if (![open, high, low, close, timestamp].every(Number.isFinite)) return null;
  const p = 10 ** decimals;
  return {
    timestamp,
    open: Math.round(open * p) / p,
    high: Math.round(high * p) / p,
    low: Math.round(low * p) / p,
    close: Math.round(close * p) / p,
    volume: c.volume != null ? Number(c.volume) : activity(c),
  };
}

export function toBars(candles, decimals = 2) {
  return (Array.isArray(candles) ? candles : [])
    .map(c => toBar(c, decimals))
    .filter(Boolean)
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function weekStart(timestamp) {
  const d = new Date(timestamp);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}

// Aggregate daily (or finer) bars into calendar weeks. The bucket is anchored
// to Monday 00:00 UTC, so a 1W chart lines up with the weekly open.
export function weekly(bars) {
  const out = [];
  for (const b of bars || []) {
    const key = weekStart(b.timestamp);
    const last = out[out.length - 1];
    if (!last || last.timestamp !== key) {
      out.push({ ...b, timestamp: key });
    } else {
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume = (last.volume || 0) + (b.volume || 0);
    }
  }
  return out;
}

// Heikin Ashi candles smooth noise and make trend runs easier to read. Each
// bar depends on the previous HA bar, so a live update must rebuild the tail.
export function heikinAshi(bars) {
  const out = [];
  let prevOpen = null;
  let prevClose = null;
  for (const b of bars || []) {
    const close = (b.open + b.high + b.low + b.close) / 4;
    const open = prevOpen == null ? (b.open + b.close) / 2 : (prevOpen + prevClose) / 2;
    out.push({
      ...b,
      open,
      high: Math.max(b.high, open, close),
      low: Math.min(b.low, open, close),
      close,
    });
    prevOpen = open;
    prevClose = close;
  }
  return out;
}

// Merge a live bar into a series. Deriv sends the current bar repeatedly, so
// the same timestamp updates in place instead of appending duplicates.
export function mergeBar(bars, bar) {
  if (!bar) return bars || [];
  const list = Array.isArray(bars) ? bars.slice() : [];
  const last = list[list.length - 1];
  if (last && last.timestamp === bar.timestamp) list[list.length - 1] = { ...last, ...bar };
  else if (!last || bar.timestamp > last.timestamp) list.push(bar);
  else {
    const i = list.findIndex(b => b.timestamp === bar.timestamp);
    if (i >= 0) list[i] = { ...list[i], ...bar };
  }
  return list;
}

export function mergeBars(bars, incoming) {
  let out = bars || [];
  for (const b of incoming || []) out = mergeBar(out, b);
  return out;
}

export function changePct(bars, lookback = 1) {
  if (!bars?.length) return null;
  const last = bars[bars.length - 1].close;
  const ref = bars[Math.max(0, bars.length - 1 - lookback)]?.open ?? bars[0].open;
  if (!(ref > 0)) return null;
  return ((last - ref) / ref) * 100;
}

export function rangeStats(bars) {
  if (!bars?.length) return null;
  let high = -Infinity;
  let low = Infinity;
  let volume = 0;
  for (const b of bars) {
    high = Math.max(high, b.high);
    low = Math.min(low, b.low);
    volume += b.volume || 0;
  }
  const last = bars[bars.length - 1].close;
  const first = bars[0].open;
  return {
    high,
    low,
    volume,
    last,
    change: first > 0 ? ((last - first) / first) * 100 : null,
    rangePct: low > 0 ? ((high - low) / low) * 100 : null,
    bars: bars.length,
  };
}

export function barFromOhlc(o, decimals = 2) {
  if (!o) return null;
  const epoch = Number(o.open_time ?? o.epoch);
  return toBar({
    epoch,
    open: o.open,
    high: o.high,
    low: o.low,
    close: o.close,
    volume: activity(o),
  }, decimals);
}

export function csvFromBars(bars) {
  const head = 'timestamp,open,high,low,close,volume';
  const rows = (bars || []).map(b => [new Date(b.timestamp).toISOString(), b.open, b.high, b.low, b.close, b.volume].join(','));
  return [head, ...rows].join('\n');
}
