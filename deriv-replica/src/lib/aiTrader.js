// AI auto-trade gate. The model describes the tape; this module decides whether
// that description is strong enough and safe enough to turn into a Touch / No
// Touch order. It is pure so the same gate can be shown in the desk and tested
// without a browser or a network.
import { barrierFromPercent } from './contracts.js';

export const AI_AUTO_DEFAULTS = Object.freeze({
  enabled: false,
  minConfidence: 72,
  maxTrades: 3,
  cooldownSec: 90,
  distancePct: null,
});

const isNum = v => v != null && Number.isFinite(+v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function normalizeAiAuto(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: false,
    minConfidence: clamp(Math.round(Number(c.minConfidence) || AI_AUTO_DEFAULTS.minConfidence), 50, 95),
    maxTrades: clamp(Number.isFinite(+c.maxTrades) ? Math.round(+c.maxTrades) : AI_AUTO_DEFAULTS.maxTrades, 1, 20),
    cooldownSec: clamp(Math.round(Number(c.cooldownSec) || AI_AUTO_DEFAULTS.cooldownSec), 0, 3600),
    distancePct: isNum(c.distancePct) && +c.distancePct > 0 ? +c.distancePct : null,
  };
}

// A Touch/No Touch plan derived from the model's play side and measured bias.
// Touch goes with the bias (above for bullish, below for bearish); No Touch puts
// the barrier against it so the contract wins while price stays away.
export function aiTouchPlan({
  insight, price, config, modes = ['touch'], loggedIn = false,
  openCount = 0, inFlight = 0, trades = 0, lastTradeAt = 0, processedInsightAt = 0, feedLive = true, now = Date.now(),
  barrierPip = 2, defaultPct = 0.25, stake = 0, minStake = 0,
  duration = 2, unit = 'm',
} = {}) {
  const cfg = { ...AI_AUTO_DEFAULTS, ...(config || {}) };
  if (!cfg.enabled) return { ok: false, state: 'off', reason: 'AI auto is off' };
  if (!loggedIn) return { ok: false, state: 'login', reason: 'Log in to arm AI auto' };
  if (!modes.includes('touch')) return { ok: false, state: 'mode', reason: 'Switch to Touch / No Touch' };
  if (openCount > 0) return { ok: false, state: 'open', reason: 'Waiting for the open contract' };
  if (inFlight > 0) return { ok: false, state: 'flight', reason: 'Order already in flight' };
  if (trades >= cfg.maxTrades) return { ok: false, state: 'limit', reason: `Trade limit reached (${trades}/${cfg.maxTrades})` };
  const cooldownMs = cfg.cooldownSec * 1000;
  if (lastTradeAt && now - lastTradeAt < cooldownMs) {
    return { ok: false, state: 'cooldown', reason: `Cooling down ${Math.ceil((cooldownMs - (now - lastTradeAt)) / 1000)}s` };
  }
  if (!insight || typeof insight !== 'object') return { ok: false, state: 'waiting', reason: 'Watching for a fresh read' };
  if (!isNum(price) || +price <= 0) return { ok: false, state: 'waiting', reason: 'Waiting for the feed' };
  if (lastTradeAt && isNum(insight.at) && +insight.at <= lastTradeAt) return { ok: false, state: 'stale', reason: 'Waiting for a fresh read' };
  if (processedInsightAt && isNum(insight.at) && +insight.at <= processedInsightAt) return { ok: false, state: 'stale', reason: 'Waiting for a fresh read' };
  if (isNum(insight.at) && now - +insight.at > 120000) return { ok: false, state: 'stale', reason: 'AI read is stale' };
  if (insight.bias !== 'bullish' && insight.bias !== 'bearish') return { ok: false, state: 'neutral', reason: 'AI is neutral' };
  const confidence = clamp(Math.round(Number(insight.confidence) || 0), 0, 100);
  if (confidence < cfg.minConfidence) return { ok: false, state: 'confidence', reason: `Confidence ${confidence}% < ${cfg.minConfidence}%` };
  const play = String(insight.play?.side || '').toLowerCase();
  if (play === 'wait') return { ok: false, state: 'wait', reason: 'AI says wait' };
  if (play !== 'touch' && play !== 'no_touch') return { ok: false, state: 'side', reason: 'AI did not name a Touch side' };

  const bearish = insight.bias === 'bearish';
  const direction = play === 'touch'
    ? (bearish ? 'below' : 'above')
    : (bearish ? 'above' : 'below');
  const recPct = isNum(insight.recommendedPct) && +insight.recommendedPct > 0 ? +insight.recommendedPct : null;
  const basePct = recPct ?? (+defaultPct || 0.25);
  const fallbackPct = play === 'no_touch' ? Math.max(basePct, 0.5) : basePct;
  const distancePct = isNum(cfg.distancePct) && +cfg.distancePct > 0 ? +cfg.distancePct : fallbackPct;
  const barrier = barrierFromPercent(+price, direction, distancePct, barrierPip);
  if (!isNum(barrier) || +barrier === +price) return { ok: false, state: 'barrier', reason: 'Could not derive a valid barrier' };
  const amount = Math.max(Number(stake) || 0, Number(minStake) || 0);
  if (!(amount > 0)) return { ok: false, state: 'stake', reason: 'Stake is below the venue minimum' };

  return {
    ok: true,
    state: 'armed',
    reason: `Armed · ${play === 'touch' ? 'Touch' : 'No Touch'} ${direction} · ${confidence}%`,
    side: play,
    direction,
    barrier,
    distancePct: +distancePct.toFixed(3),
    stake: amount,
    duration,
    unit,
    confidence,
    source: insight.source || 'local',
    insightAt: isNum(insight.at) ? +insight.at : null,
  };
}
