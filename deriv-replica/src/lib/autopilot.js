// Adaptive autopilot for the twelve digit markets.
//
// The desk's PULSE engine describes the tape; this module decides which of the
// three contract families (Rise/Fall, Over/Under, Touch/No Touch) is worth
// taking, sizes it against a hard risk budget and learns from every settlement.
// It is deterministic on purpose: every decision can be explained, replayed and
// tested without a browser or a model call.
import { DIGIT_MARKETS, digitCandidates, digitStats } from './digits.js';
import { computePulse } from './signalEngine.js';
import { decimalsFor, barrierDecimals } from './symbols.js';
import { barrierFromPercent } from './contracts.js';
import { convert, venueMin } from './format.js';
import { DESK_TICK_SIZE } from './marketStore.js';

export const AUTOPILOT_VERSION = 1;
const STORAGE_KEY = 'synth_autopilot_v1';

export const AUTOPILOT_DEFAULTS = Object.freeze({
  enabled: false,
  realArmed: false,
  minConfidence: 72,
  minEdge: 0.04,
  baseStake: 0.35,
  maxStake: 1,
  maxOpen: 1,
  maxTrades: 12,
  cooldownSec: 45,
  maxConsecutiveLosses: 2,
  maxSessionLoss: 6,
  maxDailyLoss: 12,
  takeProfit: 0,
  scanMs: 6000,
  ticks: 5,
  touchDuration: 2,
  families: ['risefall', 'digits', 'touch'],
  real: Object.freeze({
    minConfidence: 82,
    minEdge: 0.08,
    baseStake: 0.35,
    maxStake: 0.5,
    maxOpen: 1,
    maxTrades: 6,
    cooldownSec: 90,
    maxConsecutiveLosses: 2,
    maxSessionLoss: 3,
    maxDailyLoss: 6,
    takeProfit: 0,
    scanMs: 10000,
    ticks: 5,
    touchDuration: 2,
  }),
});

// Public payout estimates. They are deliberately conservative: the gate needs
// a positive edge after the venue's real quote, not a perfect quote model.
export const EST_PAYOUT = Object.freeze({
  risefall: 1.92,
  touch: 1.75,
  no_touch: 1.35,
  'digits:over:2': 1.40,
  'digits:over:3': 1.63,
  'digits:over:4': 1.95,
  'digits:under:6': 1.63,
  'digits:under:7': 1.40,
  'digits:under:8': 1.23,
});

const FAMILIES = ['risefall', 'digits', 'touch'];
const FAMILY_NAMES = { risefall: 'Rise/Fall', digits: 'Over/Under', touch: 'Touch/No Touch' };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback) => (Number.isFinite(+v) ? +v : fallback);
const isNum = v => v != null && Number.isFinite(+v);

function dayKey(epoch = Date.now()) {
  const d = new Date(epoch);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

export function normalizeAutopilot(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const families = Array.isArray(c.families)
    ? c.families.filter(f => FAMILIES.includes(f))
    : AUTOPILOT_DEFAULTS.families.slice();
  const real = c.real && typeof c.real === 'object' ? c.real : {};
  const pick = (source, key, lo, hi) => clamp(
    num(source[key], AUTOPILOT_DEFAULTS[key]),
    lo,
    hi,
  );
  return {
    enabled: false,
    realArmed: false,
    minConfidence: pick(c, 'minConfidence', 50, 95),
    minEdge: clamp(num(c.minEdge, AUTOPILOT_DEFAULTS.minEdge), 0, 0.5),
    baseStake: clamp(num(c.baseStake, AUTOPILOT_DEFAULTS.baseStake), 0.35, 50),
    maxStake: clamp(num(c.maxStake, AUTOPILOT_DEFAULTS.maxStake), 0.35, 100),
    maxOpen: clamp(Math.round(num(c.maxOpen, AUTOPILOT_DEFAULTS.maxOpen)), 1, 3),
    maxTrades: clamp(Math.round(num(c.maxTrades, AUTOPILOT_DEFAULTS.maxTrades)), 1, 100),
    cooldownSec: clamp(Math.round(num(c.cooldownSec, AUTOPILOT_DEFAULTS.cooldownSec)), 0, 3600),
    maxConsecutiveLosses: clamp(Math.round(num(c.maxConsecutiveLosses, AUTOPILOT_DEFAULTS.maxConsecutiveLosses)), 1, 20),
    maxSessionLoss: clamp(num(c.maxSessionLoss, AUTOPILOT_DEFAULTS.maxSessionLoss), 0.35, 1000),
    maxDailyLoss: clamp(num(c.maxDailyLoss, AUTOPILOT_DEFAULTS.maxDailyLoss), 0.35, 5000),
    takeProfit: clamp(num(c.takeProfit, AUTOPILOT_DEFAULTS.takeProfit), 0, 5000),
    scanMs: clamp(Math.round(num(c.scanMs, AUTOPILOT_DEFAULTS.scanMs)), 1000, 120000),
    ticks: clamp(Math.round(num(c.ticks, AUTOPILOT_DEFAULTS.ticks)), 1, 10),
    touchDuration: clamp(Math.round(num(c.touchDuration, AUTOPILOT_DEFAULTS.touchDuration)), 1, 60),
    families: families.length ? families : AUTOPILOT_DEFAULTS.families.slice(),
    real: {
      minConfidence: clamp(num(real.minConfidence, AUTOPILOT_DEFAULTS.real.minConfidence), 50, 95),
      minEdge: clamp(num(real.minEdge, AUTOPILOT_DEFAULTS.real.minEdge), 0, 0.5),
      baseStake: clamp(num(real.baseStake, AUTOPILOT_DEFAULTS.real.baseStake), 0.35, 50),
      maxStake: clamp(num(real.maxStake, AUTOPILOT_DEFAULTS.real.maxStake), 0.35, 100),
      maxOpen: clamp(Math.round(num(real.maxOpen, AUTOPILOT_DEFAULTS.real.maxOpen)), 1, 3),
      maxTrades: clamp(Math.round(num(real.maxTrades, AUTOPILOT_DEFAULTS.real.maxTrades)), 1, 100),
      cooldownSec: clamp(Math.round(num(real.cooldownSec, AUTOPILOT_DEFAULTS.real.cooldownSec)), 0, 3600),
      maxConsecutiveLosses: clamp(Math.round(num(real.maxConsecutiveLosses, AUTOPILOT_DEFAULTS.real.maxConsecutiveLosses)), 1, 20),
      maxSessionLoss: clamp(num(real.maxSessionLoss, AUTOPILOT_DEFAULTS.real.maxSessionLoss), 0.35, 1000),
      maxDailyLoss: clamp(num(real.maxDailyLoss, AUTOPILOT_DEFAULTS.real.maxDailyLoss), 0.35, 5000),
      takeProfit: clamp(num(real.takeProfit, AUTOPILOT_DEFAULTS.real.takeProfit), 0, 5000),
      scanMs: clamp(Math.round(num(real.scanMs, AUTOPILOT_DEFAULTS.real.scanMs)), 1000, 120000),
      ticks: clamp(Math.round(num(real.ticks, AUTOPILOT_DEFAULTS.real.ticks)), 1, 10),
      touchDuration: clamp(Math.round(num(real.touchDuration, AUTOPILOT_DEFAULTS.real.touchDuration)), 1, 60),
    },
  };
}

export function effectiveConfig(config, accountType = 'demo') {
  const base = normalizeAutopilot(config);
  // normalizeAutopilot is the persistence gate (always disarmed on load);
  // effectiveConfig is the live gate and must preserve an armed session.
  base.enabled = !!config?.enabled;
  base.realArmed = !!config?.realArmed;
  if (accountType !== 'real') return base;
  return { ...base, ...base.real, real: base.real, enabled: base.enabled, realArmed: base.realArmed };
}

export function laneTradeCap(cfg) {
  return Math.max(1, Math.ceil((cfg?.maxTrades || AUTOPILOT_DEFAULTS.maxTrades) / FAMILIES.length));
}

function emptySession() {
  return {
    startedAt: 0, trades: 0, wins: 0, losses: 0, pnl: 0,
    consecutiveLosses: 0, halted: false, haltReason: '', lastTradeAt: 0,
  };
}

export function normalizeFamily(family) {
  if (family === 'digit') return 'digits';
  return FAMILIES.includes(family) ? family : null;
}

function emptyLane() {
  return {
    trades: 0, wins: 0, losses: 0, pnl: 0,
    consecutiveLosses: 0, halted: false, haltReason: '', lastTradeAt: 0,
  };
}

function emptyLanes() {
  return { risefall: emptyLane(), digits: emptyLane(), touch: emptyLane() };
}

function normalizeLane(raw) {
  const lane = { ...emptyLane(), ...(raw && typeof raw === 'object' ? raw : {}) };
  lane.trades = Math.max(0, Math.round(num(lane.trades, 0)));
  lane.wins = Math.max(0, Math.round(num(lane.wins, 0)));
  lane.losses = Math.max(0, Math.round(num(lane.losses, 0)));
  lane.pnl = num(lane.pnl, 0);
  lane.consecutiveLosses = Math.max(0, Math.round(num(lane.consecutiveLosses, 0)));
  lane.halted = !!lane.halted;
  lane.haltReason = String(lane.haltReason || '');
  lane.lastTradeAt = num(lane.lastTradeAt, 0);
  lane.trades = Math.max(lane.trades, lane.wins + lane.losses);
  return lane;
}

export function defaultLearning(now = Date.now()) {
  return {
    version: AUTOPILOT_VERSION,
    weights: { risefall: 1, digits: 1, touch: 1 },
    strategies: {},
    markets: {},
    threshold: AUTOPILOT_DEFAULTS.minConfidence,
    stakeFactor: 1,
    session: emptySession(),
    lanes: emptyLanes(),
    daily: { date: dayKey(now), trades: 0, wins: 0, losses: 0, pnl: 0 },
    totals: { trades: 0, wins: 0, losses: 0, pnl: 0 },
    mistakes: [],
    decisions: [],
    lastTradeAt: 0,
    updatedAt: now,
  };
}

export function normalizeLearning(raw, now = Date.now()) {
  const base = defaultLearning(now);
  if (!raw || typeof raw !== 'object') return base;
  const out = { ...base, ...raw };
  out.weights = { ...base.weights, ...(raw.weights || {}) };
  FAMILIES.forEach(f => { out.weights[f] = clamp(num(out.weights[f], 1), 0.25, 1.6); });
  out.strategies = { ...(raw.strategies || {}) };
  out.markets = { ...(raw.markets || {}) };
  out.threshold = clamp(num(raw.threshold, base.threshold), 50, 90);
  out.stakeFactor = clamp(num(raw.stakeFactor, 1), 0.35, 1.5);
  out.session = { ...base.session, ...(raw.session || {}) };
  out.session.trades = Math.max(0, Math.round(num(out.session.trades, 0)));
  out.session.wins = Math.max(0, Math.round(num(out.session.wins, 0)));
  out.session.losses = Math.max(0, Math.round(num(out.session.losses, 0)));
  out.session.pnl = num(out.session.pnl, 0);
  out.session.consecutiveLosses = Math.max(0, Math.round(num(out.session.consecutiveLosses, 0)));
  out.session.halted = !!out.session.halted;
  out.session.haltReason = String(out.session.haltReason || '');
  out.session.lastTradeAt = num(out.session.lastTradeAt, 0);
  out.lanes = {};
  for (const f of FAMILIES) out.lanes[f] = normalizeLane(raw.lanes?.[f]);
  const today = dayKey(now);
  out.daily = raw.daily?.date === today
    ? { ...base.daily, ...raw.daily }
    : { ...base.daily, date: today };
  out.daily.trades = Math.max(0, Math.round(num(out.daily.trades, 0)));
  out.daily.wins = Math.max(0, Math.round(num(out.daily.wins, 0)));
  out.daily.losses = Math.max(0, Math.round(num(out.daily.losses, 0)));
  out.daily.pnl = num(out.daily.pnl, 0);
  out.totals = { ...base.totals, ...(raw.totals || {}) };
  out.totals.trades = Math.max(0, Math.round(num(out.totals.trades, 0)));
  out.totals.wins = Math.max(0, Math.round(num(out.totals.wins, 0)));
  out.totals.losses = Math.max(0, Math.round(num(out.totals.losses, 0)));
  out.totals.pnl = num(out.totals.pnl, 0);
  out.mistakes = Array.isArray(raw.mistakes) ? raw.mistakes.slice(0, 50) : [];
  out.decisions = Array.isArray(raw.decisions) ? raw.decisions.slice(0, 20) : [];
  out.lastTradeAt = num(raw.lastTradeAt, 0);
  out.updatedAt = num(raw.updatedAt, now);
  return out;
}

export function estimatePayout(candidate) {
  if (!candidate) return 1;
  if (candidate.family === 'risefall') return EST_PAYOUT.risefall;
  if (candidate.family === 'digits') return EST_PAYOUT[`digits:${candidate.side}:${candidate.digit}`] || 1.5;
  if (candidate.family === 'touch') return candidate.side === 'touch' ? EST_PAYOUT.touch : EST_PAYOUT.no_touch;
  return 1;
}

function statWeight(learning, key) {
  return learning?.strategies?.[key]?.weight ?? 1;
}

function marketWeight(learning, symbol) {
  return learning?.markets?.[symbol]?.weight ?? 1;
}

function decorateCandidate(candidate, learning, now) {
  const weight = (learning?.weights?.[candidate.family] ?? 1)
    * statWeight(learning, candidate.key)
    * marketWeight(learning, candidate.symbol);
  const payout = candidate.payout || estimatePayout(candidate);
  const prob = clamp(candidate.prob, 0, 1);
  const ev = prob * payout - 1;
  const breakeven = payout > 0 ? 1 / payout : 1;
  const cooldownUntil = Math.max(
    learning?.strategies?.[candidate.key]?.cooldownUntil || 0,
    learning?.markets?.[candidate.symbol]?.cooldownUntil || 0,
  );
  const score = Math.max(0, ev) * 100 * weight
    + prob * 20
    + clamp(candidate.confidence || 0, 0, 100) * 0.08;
  return {
    ...candidate,
    payout,
    prob,
    ev,
    breakeven,
    weight,
    cooldownUntil,
    skip: cooldownUntil > now,
    score,
  };
}

// Build every candidate a single market offers. The decision gate filters this
// list by family, confidence, edge and cooldown.
export function candidatesForMarket({ symbol, price, pip = 2, pulse, now = Date.now(), learning = defaultLearning(now) } = {}) {
  if (!symbol || !isNum(price) || !pulse?.ok) return [];
  const out = [];
  const component = key => pulse.components?.find(c => c.key === key)?.value || 0;
  const gradeOK = pulse.grade === 'A+' || pulse.grade === 'A';
  const confirmed = pulse.setup?.state === 'confirmed';
  const quality = pulse.setup?.quality || 0;
  if (pulse.riseFall?.ok && pulse.bias !== 'neutral' && gradeOK && confirmed) {
    const side = pulse.riseFall.side;
    const dir = side === 'rise' ? 1 : -1;
    const trend = component('trend') * dir;
    const momentum = component('momentum') * dir;
    const confluence = pulse.riseFall.confidence || 0;
    if (trend > 0.2 && momentum > 0.1 && confluence >= 78) {
      out.push({
        family: 'risefall',
        key: `risefall:${side}`,
        symbol,
        label: side === 'rise' ? 'RISE' : 'FALL',
        side,
        strategy: 'A+ TREND CONTINUATION',
        ticks: 5,
        prob: clamp(confluence / 100, 0, 1),
        confidence: confluence,
        payout: EST_PAYOUT.risefall,
        setupState: pulse.setup?.state || 'wait',
        regime: pulse.regime || 'normal',
        reason: pulse.riseFall.reason,
        price,
      });
    }
  }

  const digit = pulse.digit;
  const digitRows = Array.isArray(digit?.candidates) && digit.candidates.length
    ? digit.candidates
    : digit?.stats ? digitCandidates(digit.stats)
      : digit?.best ? [digit.best] : [];
  for (const b of digitRows) {
    const tapeDigits = digit?.stats?.digits;
    const recentDigits = Array.isArray(tapeDigits)
      ? tapeDigits.slice(-Math.max(1, Math.floor(tapeDigits.length * 0.3)))
      : null;
    const recent = recentDigits
      ? recentDigits.filter(d => (b.side === 'under' ? d < b.digit : d > b.digit)).length / recentDigits.length
      : (b.side === digit?.best?.side && b.digit === digit?.best?.digit && isNum(digit?.recentWin) ? digit.recentWin : b.win);
    const recentConfirmed = recent > b.base;
    const confidence = Math.round(clamp(50 + b.z * 12 + (b.win - b.base) * 110 + (recent - b.base) * 90, 0, 100));
    if (!(b.z >= 2.5) || !(b.win >= b.base + 0.08) || !recentConfirmed || confidence < 78) continue;
    out.push({
      family: 'digits',
      key: `digits:${b.side}:${b.digit}`,
      symbol,
      label: b.label,
      side: b.side,
      digit: b.digit,
      strategy: 'A+ DIGIT SKEW',
      ticks: 1,
      prob: clamp(b.win * 0.6 + recent * 0.4, 0, 1),
      confidence,
      payout: EST_PAYOUT[`digits:${b.side}:${b.digit}`] || 1.5,
      z: b.z,
      base: b.base,
      win: b.win,
      recentWin: recent,
      setupState: pulse.setup?.state || 'wait',
      regime: pulse.regime || 'normal',
      reason: `${b.label} hit ${(b.win * 100).toFixed(1)}% (${(recent * 100).toFixed(1)}% recent) vs ${(b.base * 100).toFixed(0)}% base.`,
      price,
    });
  }

  if (pulse.touch?.ok && gradeOK) {
    const t = pulse.touch;
    const direction = t.direction === 'above' ? 'above' : 'below';
    const touchPlan = t.side === 'touch'
      ? confirmed && quality >= 60 && pulse.regime === 'normal' && t.confidence >= 74 && pulse.confidence >= 78
      : (pulse.regime === 'compression' || pulse.setup?.state === 'late')
        && t.confidence >= 74 && pulse.confidence >= 78 && t.pct >= 0.75;
    const barrier = barrierFromPercent(price, direction, t.pct, barrierDecimals(symbol));
    if (touchPlan && isNum(barrier)) {
      out.push({
        family: 'touch',
        key: `touch:${t.side}:${direction}`,
        symbol,
        label: `${t.side === 'touch' ? 'TOUCH' : 'NO TOUCH'} ${direction.toUpperCase()}`,
        side: t.side,
        direction,
        strategy: t.side === 'touch' ? 'A+ STRUCTURE TOUCH' : 'A+ RANGE NO-TOUCH',
        barrier,
        pct: t.pct,
        duration: t.expiry?.duration || 2,
        unit: t.expiry?.unit || 'm',
        prob: clamp((t.confidence || 0) / 100, 0, 1),
        confidence: t.confidence || 0,
        payout: t.side === 'touch' ? EST_PAYOUT.touch : EST_PAYOUT.no_touch,
        setupState: pulse.setup?.state || 'wait',
        regime: pulse.regime || 'normal',
        reason: t.reason,
        price,
      });
    }
  }

  return out.map(c => decorateCandidate(c, learning, now));
}

export function autopilotDecision({
  marketData = [],
  learning,
  config,
  accountType = 'demo',
  family = null,
  loggedIn = false,
  auth = false,
  openCount = 0,
  inFlight = 0,
  balance = 0,
  feedLive = true,
  currency = 'USD',
  now = Date.now(),
} = {}) {
  const cfg = effectiveConfig(config, accountType);
  const state = normalizeLearning(learning, now);
  if (state.daily.date !== dayKey(now)) {
    state.daily = { date: dayKey(now), trades: 0, wins: 0, losses: 0, pnl: 0 };
  }
  if (!cfg.enabled) return { ok: false, state: 'off', reason: 'Autopilot is off.' };
  if (!loggedIn) return { ok: false, state: 'login', reason: 'Log in to arm the autopilot.' };
  if (!auth) return { ok: false, state: 'auth', reason: 'Trading socket is reconnecting.' };
  if (accountType === 'real' && !cfg.realArmed) {
    return { ok: false, state: 'real-guard', reason: 'Confirm real-money trading before arming.' };
  }
  if (!feedLive) return { ok: false, state: 'feed', reason: 'Waiting for a fresh market feed.' };
  const laneKey = normalizeFamily(family);
  const lane = laneKey ? state.lanes[laneKey] : null;
  if (state.session.halted) return { ok: false, state: 'halted', reason: state.session.haltReason || 'Autopilot halted.' };
  if (lane?.halted) return { ok: false, state: 'lane-halted', reason: lane.haltReason || `${FAMILY_NAMES[laneKey]} lane halted.` };
  if (openCount >= cfg.maxOpen) return { ok: false, state: 'open', reason: `${FAMILY_NAMES[laneKey] || 'Autopilot'} waiting for ${openCount} open contract${openCount === 1 ? '' : 's'}.` };
  if (inFlight > 0) return { ok: false, state: 'flight', reason: 'A proposal is already in flight.' };
  if (state.session.trades >= cfg.maxTrades) return { ok: false, state: 'limit', reason: `Session trade cap reached (${state.session.trades}/${cfg.maxTrades}).` };
  if (lane && lane.trades >= laneTradeCap(cfg)) {
    return { ok: false, state: 'lane-limit', reason: `${FAMILY_NAMES[laneKey]} lane cap reached (${lane.trades}/${laneTradeCap(cfg)}).` };
  }
  const lossLimit = convert(cfg.maxSessionLoss, 'USD', currency);
  const dailyLimit = convert(cfg.maxDailyLoss, 'USD', currency);
  const target = convert(cfg.takeProfit, 'USD', currency);
  if (state.session.pnl <= -lossLimit) return { ok: false, state: 'loss-limit', reason: `Session loss limit reached (${state.session.pnl.toFixed(2)} ${currency}).` };
  if (state.daily.pnl <= -dailyLimit) return { ok: false, state: 'daily-limit', reason: `Daily loss limit reached (${state.daily.pnl.toFixed(2)} ${currency}).` };
  if (state.session.consecutiveLosses >= cfg.maxConsecutiveLosses) return { ok: false, state: 'streak', reason: `${state.session.consecutiveLosses} consecutive losses — cooling down.` };
  if (target > 0 && state.session.pnl >= target) return { ok: false, state: 'target', reason: `Session profit target reached (+${state.session.pnl.toFixed(2)} ${currency}).` };
  const lastTradeAt = lane ? lane.lastTradeAt : state.session.lastTradeAt;
  if (lastTradeAt && now - lastTradeAt < cfg.cooldownSec * 1000) {
    const wait = Math.ceil((cfg.cooldownSec * 1000 - (now - lastTradeAt)) / 1000);
    return { ok: false, state: 'cooldown', reason: `${FAMILY_NAMES[laneKey] || 'Autopilot'} cooling down ${wait}s.` };
  }

  const threshold = clamp(Math.max(cfg.minConfidence, state.threshold), 50, 92);
  const candidates = [];
  for (const row of marketData) {
    if (!row || !row.symbol) continue;
    const built = candidatesForMarket({
      symbol: row.symbol, price: row.price, pip: row.pip, pulse: row.pulse, now, learning: state,
    });
    for (const c of built) {
      if (laneKey && c.family !== laneKey) continue;
      if (!cfg.families.includes(c.family)) continue;
      if (c.skip) continue;
      if (c.ev < cfg.minEdge) continue;
      if ((c.confidence || 0) < threshold) continue;
      if (c.family === 'digits' && (!(c.z >= 1.2) || !(c.win > c.base))) continue;
      candidates.push(c);
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best) {
    return {
      ok: false,
      state: 'wait',
      reason: `No +EV setup across ${marketData.length} market${marketData.length === 1 ? '' : 's'} at ${threshold}% confidence.`,
      threshold,
      scanned: marketData.length,
    };
  }

  const minStake = venueMin(currency, 'touch');
  const usdStake = clamp(cfg.baseStake * state.stakeFactor, 0.35, cfg.maxStake);
  const stake = Math.max(minStake, convert(usdStake, 'USD', currency));
  if (!(balance > 0) || balance < stake) {
    return { ok: false, state: 'balance', reason: `Balance ${balance.toFixed(2)} is below the ${stake.toFixed(2)} stake.`, threshold };
  }

  return {
    ok: true,
    state: 'trade',
    family: best.family,
    reason: `${best.strategy || 'A+ SETUP'} · ${best.label} ${best.symbol} · ${(best.prob * 100).toFixed(1)}% hit · EV ${(best.ev * 100).toFixed(0)}% · score ${best.score.toFixed(1)}`,
    candidate: best,
    stake: +stake.toFixed(2),
    stakeUsd: +usdStake.toFixed(2),
    threshold,
    scanned: marketData.length,
    config: cfg,
  };
}

function bumpStat(map, key, { won, profit, now }) {
  const prev = {
    trades: 0, wins: 0, losses: 0, pnl: 0, ewma: 0.5,
    streak: 0, weight: 1, cooldownUntil: 0, lastAt: 0,
    ...(map[key] || {}),
  };
  const streak = won ? Math.max(1, prev.streak + 1) : Math.min(-1, prev.streak - 1);
  let cooldownUntil = prev.cooldownUntil || 0;
  if (!won && streak <= -2) {
    cooldownUntil = now + (streak <= -3 ? 20 * 60e3 : 10 * 60e3);
  }
  map[key] = {
    ...prev,
    trades: prev.trades + 1,
    wins: prev.wins + (won ? 1 : 0),
    losses: prev.losses + (won ? 0 : 1),
    pnl: prev.pnl + profit,
    ewma: prev.ewma * 0.8 + (won ? 0.2 : 0),
    streak,
    weight: clamp(prev.weight + (won ? 0.04 : -0.06), 0.25, 1.6),
    cooldownUntil,
    lastAt: now,
  };
}

export function mistakeReason(trade, cfg) {
  if (trade.setupState === 'late') return 'late entry';
  if (trade.family === 'digits' && !(trade.z >= 2)) return 'digit noise';
  if (trade.regime === 'expansion' && trade.family !== 'touch') return 'expansion whipsaw';
  if (trade.family === 'touch' && (trade.confidence || 0) < 72) return 'thin touch edge';
  if ((trade.confidence || 0) < cfg.minConfidence + 5) return 'thin confidence';
  if ((trade.ev || 0) < cfg.minEdge + 0.02) return 'thin EV';
  return 'model miss';
}

// Fold one settled autopilot trade into the learning state. Returns a fresh
// learning object plus the mistake label when the trade lost.
export function applyTradeResult(learning, trade, config, now = Date.now()) {
  const next = normalizeLearning(clone(learning), now);
  const cfg = effectiveConfig(config, trade.accountType || 'demo');
  const currency = trade.currency || 'USD';
  const won = !!trade.won;
  const profit = num(trade.profit, 0);
  const family = normalizeFamily(trade.family) || normalizeFamily(String(trade.strategyKey || trade.key || '').split(':')[0]) || 'digits';
  const key = trade.strategyKey || trade.key || `${family}:unknown`;
  const symbol = trade.symbol || 'unknown';

  next.session.trades = Math.max(next.session.trades, 0);
  next.session.wins += won ? 1 : 0;
  next.session.losses += won ? 0 : 1;
  next.session.trades = Math.max(next.session.trades, next.session.wins + next.session.losses);
  next.session.pnl += profit;
  next.session.consecutiveLosses = won ? 0 : next.session.consecutiveLosses + 1;

  const lane = next.lanes[family];
  lane.wins += won ? 1 : 0;
  lane.losses += won ? 0 : 1;
  lane.trades = Math.max(lane.trades, lane.wins + lane.losses);
  lane.pnl += profit;
  lane.consecutiveLosses = won ? 0 : lane.consecutiveLosses + 1;
  lane.lastTradeAt = now;
  if (lane.consecutiveLosses >= cfg.maxConsecutiveLosses) {
    lane.halted = true;
    lane.haltReason = `${FAMILY_NAMES[family]} lane stopped after ${lane.consecutiveLosses} losses.`;
  }

  next.totals.trades += 1;
  next.totals.wins += won ? 1 : 0;
  next.totals.losses += won ? 0 : 1;
  next.totals.pnl += profit;

  const today = dayKey(now);
  if (next.daily.date !== today) next.daily = { date: today, trades: 0, wins: 0, losses: 0, pnl: 0 };
  next.daily.trades += 1;
  next.daily.wins += won ? 1 : 0;
  next.daily.losses += won ? 0 : 1;
  next.daily.pnl += profit;

  if (FAMILIES.includes(family)) {
    next.weights[family] = clamp(next.weights[family] + (won ? 0.03 : -0.05), 0.25, 1.6);
  }
  bumpStat(next.strategies, key, { won, profit, now });
  bumpStat(next.markets, symbol, { won, profit, now });

  next.threshold = clamp(next.threshold + (won ? -0.5 : 1.5), 55, 86);
  next.stakeFactor = clamp(next.stakeFactor * (won ? 1.08 : 0.7), 0.35, 1.5);
  next.lastTradeAt = now;
  next.updatedAt = now;

  let mistake = null;
  if (!won) {
    mistake = {
      at: now,
      reason: mistakeReason(trade, cfg),
      key,
      symbol,
      family,
      confidence: trade.confidence ?? null,
      ev: trade.ev ?? null,
      z: trade.z ?? null,
      regime: trade.regime ?? null,
      setupState: trade.setupState ?? null,
      profit,
    };
    next.mistakes = [mistake, ...next.mistakes].slice(0, 50);
  }

  const lossLimit = convert(cfg.maxSessionLoss, 'USD', currency);
  const dailyLimit = convert(cfg.maxDailyLoss, 'USD', currency);
  if (next.session.pnl <= -lossLimit) {
    next.session.halted = true;
    next.session.haltReason = `Session loss limit hit (${next.session.pnl.toFixed(2)} ${currency}).`;
  } else if (next.daily.pnl <= -dailyLimit) {
    next.session.halted = true;
    next.session.haltReason = `Daily loss limit hit (${next.daily.pnl.toFixed(2)} ${currency}).`;
  }
  return { learning: next, mistake };
}

export function loadAutopilot() {
  const now = Date.now();
  try {
    if (typeof localStorage === 'undefined') return { config: normalizeAutopilot(), learning: defaultLearning(now) };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { config: normalizeAutopilot(), learning: defaultLearning(now) };
    const parsed = JSON.parse(raw);
    return {
      config: normalizeAutopilot(parsed?.config),
      learning: normalizeLearning(parsed?.learning, now),
    };
  } catch (e) {
    return { config: normalizeAutopilot(), learning: defaultLearning(now) };
  }
}

export function saveAutopilot(config, learning) {
  try {
    if (typeof localStorage === 'undefined') return;
    const safe = { ...config, enabled: false, realArmed: false };
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ config: safe, learning }));
  } catch (e) { /* storage may be blocked */ }
}

// ── Controller ────────────────────────────────────────────────────────────
// The React hook owns one of these. It reads the terminal, scans all twelve
// markets, places at most one contract at a time and folds settlements back
// into the learning state.
export class Autopilot {
  constructor({ terminal, now = () => Date.now() } = {}) {
    this.terminal = terminal || null;
    this.now = now;
    const saved = loadAutopilot();
    this.config = saved.config;
    this.learning = saved.learning;
    this._listeners = {};
    this._attached = false;
    this._busy = false;
    this._lastScan = 0;
    this._seenReports = new Set();
    this._pending = {};
    this._accountType = 'demo';
    this._currency = 'USD';
    this._balance = 0;
    this._loggedIn = false;
    this._status = { state: 'off', reason: 'Autopilot is off.' };
    this._lastDecision = null;
    this._onTickBound = () => this._tick();
    this._onStateBound = () => this._state();
  }

  on(evt, fn) { (this._listeners[evt] = this._listeners[evt] || []).push(fn); return this; }
  off(evt, fn) {
    const list = this._listeners[evt];
    if (!list) return this;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
    return this;
  }
  emit(evt, ...a) { (this._listeners[evt] || []).forEach(fn => { try { fn(...a); } catch (e) { console.error(e); } }); }

  attach() {
    if (this._attached || !this.terminal) return;
    this._attached = true;
    this.terminal.on?.('tick', this._onTickBound);
    this.terminal.on?.('state', this._onStateBound);
    this._seenReports = new Set((this.terminal.reports || [])
      .filter(r => r.source === 'autopilot')
      .map(r => r.id));
    this._state();
  }

  detach() {
    if (!this._attached || !this.terminal) return;
    this._attached = false;
    this.terminal.off?.('tick', this._onTickBound);
    this.terminal.off?.('state', this._onStateBound);
  }

  setAccount(accountType = 'demo', currency = 'USD', balance = 0, loggedIn = false) {
    const nextType = accountType === 'real' ? 'real' : 'demo';
    const switched = nextType !== this._accountType;
    this._accountType = nextType;
    this._currency = currency || 'USD';
    this._balance = num(balance, 0);
    this._loggedIn = !!loggedIn;
    if (this.config.enabled && switched) this.disarm('Account switched — autopilot disarmed.');
    if (this.config.enabled && !this._loggedIn) this.disarm('Session ended — autopilot disarmed.');
  }

  arm({ realConfirmed = false } = {}) {
    const s = this.terminal?.snapshot?.() || {};
    this.setAccount(s.accountType, s.currency, s.balance, s.loggedIn);
    if (!this._loggedIn) return { ok: false, reason: 'Log in to arm the autopilot.' };
    if (this._accountType === 'real' && !realConfirmed) {
      return { ok: false, reason: 'Confirm real-money trading before arming.' };
    }
    this.learning = normalizeLearning(this.learning, this.now());
    const cfg = effectiveConfig({ ...this.config, enabled: true }, this._accountType);
    const dailyLimit = convert(cfg.maxDailyLoss, 'USD', this._currency);
    if (this.learning.daily.pnl <= -dailyLimit) {
      return { ok: false, reason: `Daily loss limit already reached (${this.learning.daily.pnl.toFixed(2)} ${this._currency}).` };
    }
    this.config.enabled = true;
    this.config.realArmed = this._accountType === 'real';
    this.learning.session = { ...emptySession(), startedAt: this.now() };
    this.learning.session.halted = false;
    this.learning.lanes = emptyLanes();
    this._pending = {};
    this._status = {
      state: 'armed',
      reason: `Scanning ${DIGIT_MARKETS.length} markets for A+ setups${this._accountType === 'real' ? ' · REAL' : ' · demo'}.`,
    };
    this._lastScan = 0;
    this.save();
    this.terminal?.log?.(`[AI] Autopilot armed on ${this._accountType.toUpperCase()}`, this._accountType === 'real' ? 'w' : 's');
    this.emit('state', this.snapshot());
    return { ok: true };
  }

  disarm(reason = 'Autopilot disarmed.') {
    const was = this.config.enabled;
    this.config.enabled = false;
    this.config.realArmed = false;
    this._status = { state: 'off', reason };
    this.save();
    if (was) this.terminal?.log?.(`[AI] ${reason}`, 'i');
    this.emit('state', this.snapshot());
  }

  resetLearning() {
    this.learning = defaultLearning(this.now());
    this._seenReports = new Set((this.terminal?.reports || [])
      .filter(r => r.source === 'autopilot')
      .map(r => r.id));
    this._pending = {};
    this._status = this.config.enabled
      ? { state: 'armed', reason: 'Learning reset — scanning again.' }
      : { state: 'off', reason: 'Autopilot is off.' };
    this.save();
    this.terminal?.log?.('[AI] Learning state reset', 'i');
    this.emit('state', this.snapshot());
  }

  setConfig(patch = {}) {
    const next = normalizeAutopilot({ ...this.config, ...patch });
    next.enabled = this.config.enabled;
    next.realArmed = this.config.realArmed;
    this.config = next;
    this.save();
    this.emit('state', this.snapshot());
  }

  snapshot() {
    const cfg = effectiveConfig(this.config, this._accountType);
    return {
      config: { ...this.config },
      effective: cfg,
      learning: this.learning,
      status: this._status,
      lastDecision: this._lastDecision,
      accountType: this._accountType,
      currency: this._currency,
      balance: this._balance,
      pending: Object.values(this._pending)[0] || null,
      pendings: { ...this._pending },
      openByFamily: this._openByFamily(),
      threshold: clamp(Math.max(cfg.minConfidence, this.learning.threshold), 50, 92),
    };
  }

  save() { saveAutopilot(this.config, this.learning); }

  _openByFamily() {
    const out = { risefall: 0, digits: 0, touch: 0 };
    for (const p of this.terminal?.positions || []) {
      if (p.source !== 'autopilot') continue;
      const f = normalizeFamily(p.kind);
      if (f) out[f] += 1;
    }
    return out;
  }

  _state() {
    const s = this.terminal?.snapshot?.();
    if (!s) return;
    const before = `${this._accountType}:${this._loggedIn}:${this._balance}`;
    this.setAccount(s.accountType, s.currency, s.balance, s.loggedIn);
    const after = `${this._accountType}:${this._loggedIn}:${this._balance}`;
    if (before !== after) this.emit('state', this.snapshot());
    this._processReports();
  }

  _tick() {
    if (!this.config.enabled || this._busy) return;
    const now = this.now();
    const cfg = effectiveConfig(this.config, this._accountType);
    if (now - this._lastScan < cfg.scanMs) return;
    this._lastScan = now;
    try {
      this._scan(now);
    } catch (e) {
      this._status = { state: 'error', reason: e?.message || 'Autopilot scan failed.' };
      this.emit('state', this.snapshot());
    }
  }

  _scan(now) {
    this._busy = true;
    try {
      const s = this.terminal?.snapshot?.();
      if (!s) return;
      this.setAccount(s.accountType, s.currency, s.balance, s.loggedIn);
      const health = s.market || {};
      const marketData = [];
      for (const sym of DIGIT_MARKETS) {
        try {
          const bars = this.terminal.store.tickBars(sym, DESK_TICK_SIZE);
          const tape = this.terminal.store.ticks(sym);
          if (!bars || bars.length < 60 || !tape?.prices?.length) continue;
          const pip = decimalsFor(sym);
          const pulse = computePulse({ candles: bars, prices: tape.prices, pip });
          if (!pulse.ok) continue;
          const stats = digitStats(tape.prices, pip, 300);
          marketData.push({
            symbol: sym,
            price: this.terminal.store.lastPrice(sym),
            pip,
            pulse,
            stats,
          });
        } catch (e) { /* one bad market must not stop the scan */ }
      }

      const openByFamily = this._openByFamily();
      const proposalsInFlight = s.proposalsInFlight ?? (s.inFlight ? 1 : 0);
      const families = FAMILIES.filter(f => this.config.families.includes(f));
      let last = null;
      let placed = null;

      for (const family of families) {
        const pending = this._pending[family];
        if (pending) {
          if (now - pending.at < 10 * 60e3) {
            last = { state: 'open', family, reason: `${FAMILY_NAMES[family]} waiting for ${pending.label} ${pending.symbol}.` };
            continue;
          }
          delete this._pending[family];
        }
        const decision = autopilotDecision({
          marketData,
          learning: this.learning,
          config: this.config,
          accountType: this._accountType,
          family,
          loggedIn: !!s.loggedIn,
          auth: !!s.auth,
          openCount: openByFamily[family] || 0,
          inFlight: proposalsInFlight,
          balance: s.balance || 0,
          feedLive: !!health.connected && (health.age == null || health.age < 5000),
          currency: s.currency || 'USD',
          now,
        });
        this._lastDecision = { at: now, ...decision };
        this._recordDecision(now, decision);
        if (!decision.ok) { last = decision; continue; }

        const c = decision.candidate;
        const common = {
          symbol: c.symbol,
          stake: decision.stake,
          source: 'autopilot',
          strategyKey: c.key,
          confidence: c.confidence,
          payout: c.payout,
        };
        let ok = false;
        if (c.family === 'risefall') {
          ok = this.terminal.placeRiseFall({ side: c.side, ticks: c.ticks || this.config.ticks, ...common });
        } else if (c.family === 'digits') {
          ok = this.terminal.placeDigit({ side: c.side, digit: c.digit, ...common });
        } else if (c.family === 'touch') {
          ok = this.terminal.placeTouch({
            side: c.side, barrier: c.barrier, duration: c.duration || this.config.touchDuration,
            unit: c.unit || 'm', ...common,
          });
        }
        if (!ok) {
          this.learning.session.lastTradeAt = now;
          this.learning.lanes[family].lastTradeAt = now;
          last = { state: 'rejected', family, reason: `Venue did not accept ${c.label} on ${c.symbol}.` };
          continue;
        }

        this._pending[family] = { ...c, stake: decision.stake, at: now };
        this.learning.session.trades += 1;
        this.learning.session.lastTradeAt = now;
        this.learning.lanes[family].trades += 1;
        this.learning.lanes[family].lastTradeAt = now;
        this.learning.lastTradeAt = now;
        placed = { family, candidate: c, stake: decision.stake };
        last = {
          state: 'trade',
          family,
          reason: `Placed ${c.label} on ${c.symbol} · ${(c.prob * 100).toFixed(1)}% hit · EV ${(c.ev * 100).toFixed(0)}% · ${decision.stake.toFixed(2)} ${s.currency || 'USD'}`,
        };
        // The trading socket serializes proposals; one lane fills per scan.
        break;
      }

      if (!last) last = { state: 'wait', reason: 'No contract lane is enabled.' };
      this._status = { state: last.state, reason: last.reason };
      if (placed) {
        const c = placed.candidate;
        this.terminal?.log?.(`[AI] ${c.label} ${c.symbol} · ${placed.stake.toFixed(2)} ${s.currency || 'USD'} · ${(c.prob * 100).toFixed(1)}% · EV ${(c.ev * 100).toFixed(0)}%`, 's');
        this.terminal?.toast?.(`Autopilot: ${c.label} ${c.symbol}`, 'info');
      }
      this.save();
      this.emit('state', this.snapshot());
    } finally {
      this._busy = false;
    }
  }

  _recordDecision(now, decision) {
    const c = decision.candidate;
    const row = {
      at: now,
      state: decision.state,
      reason: decision.reason,
      family: decision.family || c?.family || null,
      key: c?.key || null,
      symbol: c?.symbol || null,
      label: c?.label || null,
      prob: c?.prob ?? null,
      ev: c?.ev ?? null,
      confidence: c?.confidence ?? null,
      score: c?.score ?? null,
      stake: decision.stake ?? null,
      threshold: decision.threshold ?? null,
    };
    const prev = this.learning.decisions[0];
    if (prev && prev.state === row.state && prev.reason === row.reason && prev.key === row.key) return;
    this.learning.decisions = [row, ...this.learning.decisions].slice(0, 20);
  }

  _processReports() {
    const reports = this.terminal?.reports || [];
    for (const r of reports) {
      if (r.source !== 'autopilot' || this._seenReports.has(r.id)) continue;
      this._seenReports.add(r.id);
      if (this._seenReports.size > 300) {
        this._seenReports = new Set([...this._seenReports].slice(-150));
      }
      const family = normalizeFamily(r.strategyKey?.split(':')[0]) || normalizeFamily(r.family);
      const pending = family
        ? this._pending[family]
        : Object.values(this._pending).find(p => !r.strategyKey || p.key === r.strategyKey) || null;
      const trade = {
        ...(pending || {}),
        ...r,
        key: r.strategyKey || pending?.key,
        family: family || pending?.family,
        strategyKey: r.strategyKey || pending?.key,
        accountType: this._accountType,
        currency: r.currency || this._currency,
      };
      const { learning, mistake } = applyTradeResult(this.learning, trade, this.config, this.now());
      this.learning = learning;
      if (family) delete this._pending[family];
      else if (pending) delete this._pending[pending.family];
      const lane = family ? this.learning.lanes[family] : null;
      this._status = this.learning.session.halted
        ? { state: 'halted', reason: this.learning.session.haltReason }
        : lane?.halted
          ? { state: 'lane-halted', reason: lane.haltReason }
          : {
            state: r.won ? 'win' : 'loss',
            reason: `${r.won ? 'WIN' : 'LOSS'} ${r.profit >= 0 ? '+' : ''}${Number(r.profit || 0).toFixed(2)} ${r.symbol}${mistake ? ` · learned: ${mistake.reason}` : ''}`,
          };
      this.save();
      this.terminal?.log?.(`[AI] ${r.won ? 'WIN' : 'LOSS'} ${Number(r.profit || 0) >= 0 ? '+' : ''}${Number(r.profit || 0).toFixed(2)} ${r.symbol}${mistake ? ` · ${mistake.reason}` : ''}`, r.won ? 's' : 'e');
      this.emit('state', this.snapshot());
    }
  }
}

export { dayKey };
