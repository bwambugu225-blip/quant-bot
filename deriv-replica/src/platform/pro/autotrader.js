// APEX Pro autotrader.
//
// The controller is intentionally small: it asks the decision engine for one
// Touch / No Touch ticket, checks the account and session risk gates, then
// hands the order to the broker. The broker still owns the live quote, the
// edge gate and settlement.

import { buildProDecision } from './decision.js';

const DEFAULTS = Object.freeze({
  mode: 'touch_no_touch',
  stake: 1,
  maxTrades: 3,
  maxSessionLoss: 5,
  maxConsecutiveLosses: 2,
  cooldownSec: 60,
  minConfidence: 76,
  minEdge: 0.05,
  allowReal: false,
});

export const PRO_PRESETS = Object.freeze({
  balanced: { label: 'Balanced', minConfidence: 72, minEdge: 0.04, cooldownSec: 45, maxConsecutiveLosses: 2 },
  strict: { label: 'Strict A+', minConfidence: 82, minEdge: 0.06, cooldownSec: 60, maxConsecutiveLosses: 2 },
  ultra: { label: 'Ultra-Selective', minConfidence: 88, minEdge: 0.08, cooldownSec: 90, maxConsecutiveLosses: 1 },
});

const SYMBOL_REJECT_COOLDOWN_MS = 2 * 60 * 1000;
const SYMBOL_LOSS_COOLDOWN_MS = 5 * 60 * 1000;

export class ProAutotrader {
  constructor(broker) {
    this.broker = broker;
    this.armed = false;
    this.config = { ...DEFAULTS };
    this.logs = [];
    this.trades = [];
    this.lastDecision = null;
    this.lastTrade = null;
    this.lastScan = null;
    this.armedAt = 0;
    this.lastTradeAt = 0;
    this._lastScanAt = 0;
    this._lastReason = '';
    this._lastError = '';
    this.symbolCooldowns = new Map();
    this.symbolStats = new Map();
    this._learnedIds = new Set();
    this._pendingTrade = null;
    this._confidenceBoost = 0;
  }

  log(text, kind = 'i') {
    this.logs = [{ text, kind, at: Date.now() }, ...this.logs].slice(0, 100);
  }

  arm(config = {}) {
    if (!this.broker?.state?.auth) throw new Error('Connect a Deriv account first');
    this.config = { ...this.config, ...config };
    if (!(Number(this.config.stake) > 0)) throw new Error('Stake must be positive');
    if (!(Number(this.config.maxTrades) > 0)) throw new Error('Max trades must be at least 1');
    if (this.broker.state.accountType === 'real' && !this.config.allowReal) {
      throw new Error('Real-money autotrading requires the confirmation checkbox');
    }
    this.armed = true;
    this.armedAt = Date.now();
    this.lastTradeAt = 0;
    this.lastDecision = null;
    this.lastTrade = null;
    this.lastScan = null;
    this.trades = [];
    this._lastScanAt = 0;
    this._lastReason = '';
    this._lastError = '';
    this.symbolCooldowns.clear();
    this.symbolStats.clear();
    this._learnedIds.clear();
    this._pendingTrade = null;
    this._confidenceBoost = 0;
    const mode = ({ touch_no_touch: 'Touch / No Touch', no_touch: 'No Touch only', touch: 'Touch only', risefall: 'Rise/Fall only', multiplier: 'Multipliers only', auto: 'All families' })[this.config.mode] || 'Touch / No Touch';
    this.log(`Pro autotrader armed · ${mode} · ${this.config.stake} ${this.broker.state.currency || 'USD'} stake · ${this.config.maxTrades} trade cap`, 's');
    return { ok: true };
  }

  disarm(reason = '') {
    if (!this.armed) return { ok: true };
    this.armed = false;
    this._pendingTrade = null;
    this.log(reason || 'Pro autotrader disarmed', reason ? 'w' : 'i');
    return { ok: true };
  }

  reset() {
    this.armed = false;
    this.trades = [];
    this.lastDecision = null;
    this.lastTrade = null;
    this.lastScan = null;
    this.armedAt = 0;
    this.lastTradeAt = 0;
    this._lastScanAt = 0;
    this._lastReason = '';
    this._lastError = '';
    this.symbolCooldowns.clear();
    this.symbolStats.clear();
    this._pendingTrade = null;
    this._confidenceBoost = 0;
    this.logs = [];
  }

  setConfig(config = {}) {
    this.config = { ...this.config, ...config };
  }

  onProposalError({ message = '', order = null } = {}) {
    if (order && order.source && order.source !== 'pro') return;
    const sym = order?.symbol || this._pendingTrade?.symbol;
    if (this._pendingTrade && (!sym || this._pendingTrade.symbol === sym)) {
      const pendingAt = this._pendingTrade.at;
      this.trades = this.trades.filter(t => t.at !== pendingAt);
      if (this.lastTrade?.at === pendingAt) this.lastTrade = this.trades[0] || null;
      this._pendingTrade = null;
      // Do not lock the whole autotrader for a single symbol's rejection.
      this.lastTradeAt = 0;
    }
    if (sym) {
      const isEdge = /edge|payout/i.test(message);
      const isBound = /duration|expiry|barrier|offset/i.test(message);
      const wait = isBound ? 5 * 60 * 1000 : isEdge ? 90 * 1000 : SYMBOL_REJECT_COOLDOWN_MS;
      this.symbolCooldowns.set(sym, { until: Date.now() + wait, reason: message || 'rejected' });
    }
    this._lastError = message || 'Proposal rejected';
    this.log(`${sym || 'order'} skipped: ${this._lastError}`, 'w');
  }

  onBought() {
    this._pendingTrade = null;
  }

  onSettled(position) {
    if (!position || (position.source && position.source !== 'pro')) return;
    if (position.id != null) {
      if (this._learnedIds.has(position.id)) return;
      this._learnedIds.add(position.id);
    }
    const sym = position.symbol;
    const won = Number(position.profit) > 0;
    const lost = Number(position.profit) < 0;
    if (sym) {
      const prev = this.symbolStats.get(sym) || { wins: 0, losses: 0, streakLoss: 0 };
      const next = {
        wins: prev.wins + (won ? 1 : 0),
        losses: prev.losses + (lost ? 1 : 0),
        streakLoss: lost ? prev.streakLoss + 1 : 0,
      };
      this.symbolStats.set(sym, next);
      if (next.streakLoss >= 2) {
        this.symbolCooldowns.set(sym, { until: Date.now() + SYMBOL_LOSS_COOLDOWN_MS, reason: '2 losses on market' });
        this.log(`${sym} cooled for 5m after 2 losses`, 'w');
      }
    }
    if (lost) this._confidenceBoost = Math.min(8, this._confidenceBoost + 2);
    else if (won) this._confidenceBoost = Math.max(0, this._confidenceBoost - 1);
  }

  isSymbolCooling(symbol, now = Date.now()) {
    if (!symbol) return false;
    const entry = this.symbolCooldowns.get(symbol);
    if (!entry) return false;
    if (entry.until <= now) {
      this.symbolCooldowns.delete(symbol);
      return false;
    }
    return true;
  }

  coolingSymbols(now = Date.now()) {
    const out = [];
    for (const [symbol, entry] of this.symbolCooldowns.entries()) {
      if (entry.until > now) out.push({ symbol, remainingSec: Math.ceil((entry.until - now) / 1000), reason: entry.reason });
      else this.symbolCooldowns.delete(symbol);
    }
    return out;
  }

  effectiveMinConfidence() {
    return Math.min(96, (Number(this.config.minConfidence) || 0) + this._confidenceBoost);
  }

  _proSettledPositions() {
    const positions = this.broker?.state?.positions || [];
    return positions.filter(p => p.closedAt && p.closedAt >= this.armedAt && (!p.source || p.source === 'pro'));
  }

  summary() {
    if (!this.armedAt) return { settled: 0, wins: 0, losses: 0, pnl: 0, winRate: null, open: 0, confidenceBoost: 0, cooling: [] };
    const positions = this.broker?.state?.positions || [];
    const settled = this._proSettledPositions();
    const wins = settled.filter(p => Number(p.profit) > 0).length;
    const losses = settled.filter(p => Number(p.profit) < 0).length;
    const pnl = settled.reduce((sum, p) => sum + Number(p.profit || 0), 0);
    return {
      settled: settled.length,
      wins,
      losses,
      pnl,
      winRate: settled.length ? (wins / settled.length) * 100 : null,
      open: positions.filter(p => p.status === 'open').length,
      confidenceBoost: this._confidenceBoost,
      cooling: this.coolingSymbols(),
    };
  }

  _risk({ throttle = false } = {}) {
    if (!this.armed) return 'disarmed';
    const broker = this.broker;
    if (!broker?.state?.auth) {
      this.disarm('Broker disconnected — autotrader halted');
      return 'broker-not-connected';
    }
    if (broker.state.accountType === 'real' && !this.config.allowReal) {
      this.disarm('Real-money confirmation removed — autotrader halted');
      return 'real-not-confirmed';
    }

    const settled = this._proSettledPositions();
    const pnl = settled.reduce((sum, p) => sum + Number(p.profit || 0), 0);
    const lossCap = Math.abs(Number(this.config.maxSessionLoss) || 0) * (broker.state.accountType === 'real' ? 0.5 : 1);
    if (settled.length && pnl <= -lossCap) {
      this.disarm(`Session loss cap reached (${pnl.toFixed(2)}) — autotrader halted`);
      return 'loss-cap';
    }

    const streakLimit = Math.max(1, Number(this.config.maxConsecutiveLosses) || 1);
    const streak = settled.slice(0, streakLimit);
    if (streak.length >= streakLimit && streak.every(p => Number(p.profit) < 0)) {
      this.disarm(`${streak.length} consecutive losses — autotrader halted`);
      return 'loss-streak';
    }

    if (broker.openPositions?.().length) return 'position-open';
    if (this.trades.length >= (Number(this.config.maxTrades) || 0)) {
      this.disarm(`Trade cap reached (${this.config.maxTrades}) — autotrader halted`);
      return 'trade-cap';
    }

    const now = Date.now();
    if (throttle) {
      if (now - this._lastScanAt < 1500) return 'throttled';
      this._lastScanAt = now;
    }
    const cooldownMs = Math.max(0, Number(this.config.cooldownSec) || 0) * 1000;
    if (this.lastTradeAt && now - this.lastTradeAt < cooldownMs) return 'cooldown';
    return null;
  }

  _standAside(reason, decision = null) {
    this._lastError = reason;
    if (reason !== this._lastReason) {
      this._lastReason = reason;
      this.log(`Standing aside: ${reason.replace(/-/g, ' ')}`, 'w');
    }
    return { ok: false, reason, decision };
  }

  _place(decision, input = {}, now = Date.now()) {
    const broker = this.broker;
    const symbol = input.symbol || decision.symbol || input.symbolInfo?.symbol || null;
    const decimals = input.decimals ?? input.symbolInfo?.decimals ?? null;
    const market = input.symbolInfo?.market ?? input.market ?? null;
    const spot = input.lastPrice ?? decision.price ?? null;
    const tradeType = decision.tradeType || decision.side;
    const signal = {
      tradeType,
      bias: decision.bias,
      score: decision.score,
      confidence: decision.confidence,
      timeframeId: decision.timeframeId,
      label: decision.label,
      reasons: decision.rationale.slice(0, 2),
    };
    // Record the attempt before the broker call so a rejected proposal still
    // starts the cooldown and cannot be retried on every scan.
    this.lastTradeAt = now;
    try {
      let order;
      if (tradeType === 'multiplier') {
        order = broker.placeMultiplier({
          side: decision.direction,
          stake: Number(this.config.stake),
          multiplier: decision.multiplier,
          stopLoss: decision.stopLoss,
          takeProfit: decision.takeProfit,
          symbol,
          source: 'pro',
          signal,
          prob: decision.prob,
        });
      } else if (tradeType === 'risefall') {
        order = broker.placeRiseFall({
          side: decision.direction,
          stake: Number(this.config.stake),
          duration: decision.duration,
          unit: decision.unit,
          symbol,
          source: 'pro',
          signal,
          prob: decision.prob,
          minEdge: decision.minEdge,
        });
      } else {
        order = broker.placeTouch({
          side: decision.side,
          barrier: decision.barrier,
          stake: Number(this.config.stake),
          duration: decision.duration,
          unit: decision.unit,
          symbol,
          spot,
          direction: decision.direction,
          decimals,
          market,
          source: 'pro',
          signal,
          prob: decision.prob,
          minEdge: decision.minEdge,
        });
      }
      const trade = {
        ...decision,
        symbol,
        stake: Number(this.config.stake),
        order,
        at: now,
      };
      this._pendingTrade = trade;
      this.lastTrade = trade;
      this.trades = [trade, ...this.trades].slice(0, 40);
      this._lastReason = '';
      this._lastError = '';
      const detail = tradeType === 'multiplier'
        ? `x${decision.multiplier} · ${decision.riskReward}R`
        : tradeType === 'risefall'
          ? `${decision.expiryLabel} · EV ${(decision.ev * 100).toFixed(1)}%`
          : `${decision.barrierPct.toFixed(3)}% · ${decision.expiryLabel} · EV ${(decision.ev * 100).toFixed(1)}%`;
      this.log(`${symbol || 'market'} · ${decision.label} · ${detail} · ${decision.confidence}% confidence`, 's');
      return { ok: true, trade, decision };
    } catch (err) {
      this._lastError = err.message || 'Order rejected';
      this.log(`Order rejected: ${this._lastError}`, 'e');
      return { ok: false, reason: 'order-rejected', error: this._lastError, decision };
    }
  }

  scan(input = {}) {
    const blocked = this._risk({ throttle: true });
    if (blocked) return { ok: false, reason: blocked };

    if (!Array.isArray(input.candles) || input.candles.length < 60) return { ok: false, reason: 'warming-up' };
    if (!(Number(input.lastPrice) > 0)) return { ok: false, reason: 'no-price' };

    const minConf = this.effectiveMinConfidence();
    const decision = buildProDecision({
      analysis: input.analysis,
      multi: input.multi,
      symbolInfo: input.symbolInfo,
      lastPrice: input.lastPrice,
      decimals: input.decimals,
      timeframeId: input.timeframeId,
      mode: this.config.mode,
      minConfidence: minConf,
      minEdge: this.config.minEdge,
      contracts: input.contracts || null,
      tickSeconds: input.tickSeconds || 1,
      stake: Number(this.config.stake) || 1,
      bounds: input.bounds || this.broker?.cachedTouchBounds?.(input.symbol) || null,
    });
    this.lastDecision = decision;

    if (decision.action !== 'trade') return this._standAside(decision.reason || 'stand-aside', decision);
    if (decision.confidence < minConf) return { ok: false, reason: 'low-confidence', decision };
    if (decision.ev != null && decision.ev < Number(this.config.minEdge)) return { ok: false, reason: 'thin-edge', decision };
    return this._place(decision, input);
  }

  considerScan(scan = {}) {
    this.lastScan = scan;
    const blocked = this._risk();
    if (blocked) return { ok: false, reason: blocked, scan };

    // The scanner reports the first qualifying market in scan order. The
    // autotrader takes the first edge that also clears its own risk gates and
    // is not currently cooling down after a venue rejection or loss.
    const rows = [...new Set([scan.first, scan.best, ...(scan.ranked || [])].filter(Boolean))];
    const minConfidence = this.effectiveMinConfidence();
    const minEdge = Number(this.config.minEdge) || 0;
    const best = rows.find(row => {
      const sym = row.symbol || row.decision?.symbol;
      return row.decision
        && !this.isSymbolCooling(sym)
        && row.decision.confidence >= minConfidence
        && (row.decision.ev == null || row.decision.ev >= minEdge);
    }) || null;
    this.lastDecision = best?.decision || rows[0]?.decision || null;
    if (!best?.decision) {
      if (!rows.length) return this._standAside(scan.scanning ? 'scanning' : 'no-edge', null);
      const first = rows[0].decision;
      if (!first) return this._standAside('no-edge', null);
      if (this.isSymbolCooling(rows[0].symbol || first.symbol)) return this._standAside('symbol-cooling', first);
      return this._standAside(first.confidence < minConfidence ? 'low-confidence' : 'thin-edge', first);
    }
    return this._place(best.decision, {
      symbol: best.symbol || best.decision.symbol,
      symbolInfo: best.symbolInfo,
      decimals: best.decimals,
      lastPrice: best.lastPrice,
    }, Date.now());
  }

  considerEdge(row) {
    if (!row?.decision) return { ok: false, reason: 'no-edge' };
    return this.considerScan({ first: row, best: row, ranked: [row], scanned: 1, total: 1 });
  }
}

export { DEFAULTS as PRO_AUTOTRADER_DEFAULTS };
