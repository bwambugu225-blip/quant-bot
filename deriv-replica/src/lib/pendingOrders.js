// Pending multiplier entries: buy/sell stop and buy/sell limit.
//
// Deriv's Multipliers API has no native pending order, so the desk holds these
// client-side and turns a trigger cross into a market MULTUP / MULTDOWN. This
// module is pure so the trigger geometry is testable without a socket.
export const PENDING_TYPES = [
  {
    id: 'buy_stop', label: 'Buy Stop', side: 'up', dir: 'above', kind: 'stop',
    desc: 'Buys long once price rises to the trigger.',
  },
  {
    id: 'sell_stop', label: 'Sell Stop', side: 'down', dir: 'below', kind: 'stop',
    desc: 'Sells short once price falls to the trigger.',
  },
  {
    id: 'buy_limit', label: 'Buy Limit', side: 'up', dir: 'below', kind: 'limit',
    desc: 'Buys long once price falls to the trigger.',
  },
  {
    id: 'sell_limit', label: 'Sell Limit', side: 'down', dir: 'above', kind: 'limit',
    desc: 'Sells short once price rises to the trigger.',
  },
];

export function pendingSpec(type) {
  return PENDING_TYPES.find(t => t.id === type) || null;
}

export function pendingSide(type) {
  return pendingSpec(type)?.side || null;
}

function clampPip(pip) {
  const p = Number(pip);
  return Number.isFinite(p) ? Math.max(0, Math.min(8, p)) : 2;
}

// A stop must sit beyond spot in the direction of the move it waits for; a
// limit must sit before spot. Rejecting the wrong side prevents an order that
// would fire on the very next tick.
export function validatePendingOrder({ type, trigger, price, pip = 2 } = {}) {
  const spec = pendingSpec(type);
  if (!spec) return { ok: false, reason: 'Unknown pending order type.' };
  const t = Number(trigger);
  if (!Number.isFinite(t) || t <= 0) return { ok: false, reason: 'Enter a valid trigger price.' };
  const rounded = +t.toFixed(clampPip(pip));
  const spot = Number(price);
  if (Number.isFinite(spot) && spot > 0) {
    if (spec.dir === 'above' && !(rounded > spot)) {
      return { ok: false, reason: `${spec.label} must sit above spot (${spot}).` };
    }
    if (spec.dir === 'below' && !(rounded < spot)) {
      return { ok: false, reason: `${spec.label} must sit below spot (${spot}).` };
    }
  }
  return { ok: true, spec, trigger: rounded, side: spec.side };
}

// Trigger price a chosen percentage away from spot, on the correct side for the
// order type.
export function pendingTriggerPrice(type, price, pct = 0.25, pip = 2) {
  const spec = pendingSpec(type);
  const s = Number(price);
  if (!spec || !Number.isFinite(s) || s <= 0) return null;
  const distance = s * Math.abs(Number(pct) || 0) / 100;
  const raw = spec.dir === 'below' ? s - distance : s + distance;
  return +raw.toFixed(clampPip(pip));
}

// True when a live price has reached an armed order's trigger.
export function pendingHit(order, price) {
  const spec = pendingSpec(order?.type);
  const t = Number(order?.trigger);
  const p = Number(price);
  if (!spec || !Number.isFinite(t) || !Number.isFinite(p)) return false;
  if (order.status && order.status !== 'armed') return false;
  switch (order.type) {
    case 'buy_stop': return p >= t;
    case 'sell_stop': return p <= t;
    case 'buy_limit': return p <= t;
    case 'sell_limit': return p >= t;
    default: return false;
  }
}

// Signed distance from spot to trigger, in percent, for display.
export function pendingPercent(type, price, trigger) {
  const s = Number(price);
  const t = Number(trigger);
  if (!pendingSpec(type) || !Number.isFinite(s) || s === 0 || !Number.isFinite(t)) return null;
  return ((t - s) / s) * 100;
}
