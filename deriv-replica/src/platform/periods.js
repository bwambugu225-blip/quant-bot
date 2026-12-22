// Timeframe catalogue shared by the chart, the data loader and the multi-TF
// scanner. `granularity` is the Deriv candle granularity in seconds. 1W is
// aggregated from daily bars because the feed tops out at 1D.

export const TIMEFRAMES = Object.freeze([
  { id: '1m', label: '1m', type: 'minute', span: 1, seconds: 60, granularity: 60 },
  { id: '5m', label: '5m', type: 'minute', span: 5, seconds: 300, granularity: 300 },
  { id: '15m', label: '15m', type: 'minute', span: 15, seconds: 900, granularity: 900 },
  { id: '30m', label: '30m', type: 'minute', span: 30, seconds: 1800, granularity: 1800 },
  { id: '1h', label: '1H', type: 'hour', span: 1, seconds: 3600, granularity: 3600 },
  { id: '4h', label: '4H', type: 'hour', span: 4, seconds: 14400, granularity: 14400 },
  { id: '1d', label: '1D', type: 'day', span: 1, seconds: 86400, granularity: 86400 },
  { id: '1w', label: '1W', type: 'week', span: 1, seconds: 604800, granularity: 86400, aggregate: 7 },
]);

export const TF_MAP = Object.freeze(Object.fromEntries(TIMEFRAMES.map(t => [t.id, t])));

export const MTF_IDS = Object.freeze(['1m', '5m', '15m', '1h', '4h', '1d']);
export const GRID_IDS = Object.freeze(['5m', '15m', '1h', '4h']);

export function timeframe(id) {
  return TF_MAP[id] || TF_MAP['5m'];
}

export function period(id) {
  const t = timeframe(id);
  return { type: t.type, span: t.span };
}

export function granularity(id) {
  return timeframe(id).granularity;
}

export function isWeekly(id) {
  return timeframe(id).aggregate === 7;
}

export function tfLabel(id) {
  return timeframe(id).label;
}

export function tfSeconds(id) {
  return timeframe(id).seconds;
}

// The previous timeframe in the ladder, used by the multi-TF panel when a
// trader wants a higher context without leaving the current chart.
export function nextTimeframe(id, step = 1) {
  const i = TIMEFRAMES.findIndex(t => t.id === id);
  if (i < 0) return '5m';
  return TIMEFRAMES[Math.max(0, Math.min(TIMEFRAMES.length - 1, i + step))].id;
}
