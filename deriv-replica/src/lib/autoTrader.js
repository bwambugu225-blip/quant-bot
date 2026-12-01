// AI auto-trader planning.
//
// The planner never invents a signal. It accepts only a `confirmed` price-action
// setup, requires the live AI read not to oppose it, and turns the structural
// target into a small ladder of barrier distances. The terminal quotes that
// ladder and takes the closest quote whose payout sits inside the requested
// 60–500% band, so the bot does not buy lottery tickets or sub-60% scraps.
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const AUTO_BANDS = { min: 60, max: 500 };
export const AUTO_DEFAULTS = {
  enabled: false,
  stake: 0.35,
  targetReturn: 150,
  minReturn: AUTO_BANDS.min,
  maxReturn: AUTO_BANDS.max,
  maxLosses: 3,
  cooldownSec: 90,
  minQuality: 68,
  minConfidence: 45,
};

export function planAutoTrade(pa, insight, price, cfg = {}) {
  if (!pa || pa.state !== 'confirmed' || (pa.bias !== 'up' && pa.bias !== 'down')) return null;
  if (!isNum(price) || price <= 0 || !isNum(pa.atr) || pa.atr <= 0) return null;
  if (!isNum(pa.target)) return null;

  const minReturn = clamp(Number(cfg.minReturn) || AUTO_BANDS.min, AUTO_BANDS.min, AUTO_BANDS.max);
  const maxReturn = clamp(Number(cfg.maxReturn) || AUTO_BANDS.max, AUTO_BANDS.min, AUTO_BANDS.max);
  if (minReturn >= maxReturn) return null;
  const targetReturn = clamp(Number(cfg.targetReturn) || 150, minReturn, maxReturn);
  if ((pa.quality ?? 0) < (cfg.minQuality ?? AUTO_DEFAULTS.minQuality)) return null;

  const want = pa.bias === 'up' ? 'bullish' : 'bearish';
  // Both reads must agree. A neutral live read is not confirmation, so it is
  // treated the same as an opposing one: stand aside.
  if (!insight || insight.bias !== want) return null;
  if (isNum(insight.confidence) && insight.confidence < (cfg.minConfidence ?? AUTO_DEFAULTS.minConfidence)) return null;

  // A target on the wrong side of spot is a broken setup, not a trade.
  if (pa.bias === 'up' && pa.target <= price) return null;
  if (pa.bias === 'down' && pa.target >= price) return null;

  const targetPct = Math.abs(pa.target - price) / price * 100;
  const pcts = [...new Set([
    +targetPct.toFixed(3),
    0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1.0, 1.5,
  ])]
    .filter(p => p >= 0.04 && p <= 1.6)
    .sort((a, b) => a - b);

  // Short expiries first: a structure trade should resolve while the setup is
  // still valid, not sit open for an hour after the level has been invalidated.
  const durations = [[5, 'm'], [15, 'm'], [30, 'm'], [1, 'h']];
  return {
    bias: pa.bias,
    side: 'touch',
    pcts,
    durations,
    targetReturn,
    minReturn,
    maxReturn,
    quality: pa.quality,
    reason: pa.reason,
    target: pa.target,
    stop: pa.stop,
    atr: pa.atr,
  };
}

// Build the concrete quote ladder. The terminal caps this to a handful of live
// proposals so one signal cannot spam the socket.
export function autoCandidates(plan, price, pip = 2, limit = 8) {
  if (!plan || !isNum(price)) return [];
  const out = [];
  const dir = plan.bias === 'up' ? 1 : -1;
  const seen = new Set();
  // Cover the distance ladder at the shortest expiry first. Payout is most
  // sensitive to barrier distance, so this samples the whole 60–500% space
  // before spending quotes on longer durations.
  for (const [duration, unit] of plan.durations) {
    for (const pct of plan.pcts) {
      const barrier = +(price * (1 + dir * pct / 100)).toFixed(pip);
      const key = `${barrier}-${duration}-${unit}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ barrier, duration, unit, pct });
      if (out.length >= limit) return out;
    }
  }
  return out;
}
