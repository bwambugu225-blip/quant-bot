// APEX Pro autotrader.
//
// The controller is intentionally small: it asks the decision engine for one
// Touch / No Touch ticket, checks the account and session risk gates, then
// hands the order to the broker. The broker still owns the live quote, the
// edge gate and settlement.

import { buildProDecision } from './decision.js';

const DEFAULTS = Object.freeze({
  mode: 'auto',
  stake: 1,
  maxTrades: 3,
  maxSessionLoss: 5,
  maxConsecutiveLosses: 2,
  cooldownSec: 60,
  minConfidence: 72,
  minEdge: 0.05,
  allowReal: false,
});

export class ProAutotrader {
  constructor(broker) {
    this.broker = broker;
    this.armed = false;
    this.config = { ...DEFAULTS };
    this.logs = [];
    this.trades = [];
    this.lastDecision = null;
    this.lastTrade = null;
    this.armedAt = 0;
    this.lastTradeAt = 0;
    this._lastScanAt = 0;
    this._lastReason = '';
    this._lastError = '';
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
    this.trades = [];
    this._lastScanAt = 0;
    this._lastReason = '';
    this._lastError = '';
    const mode = this.config.mode === 'no_touch' ? 'No Touch only' : this.config.mode === 'touch' ? 'Touch only' : 'Auto';
    this.log(`Pro autotrader armed · ${mode} · ${this.config.stake} ${this.broker.state.currency || 'USD'} stake · ${this.config.maxTrades} trade cap`, 's');
    return { ok: true };
  }

  disarm(reason = '') {
    if (!this.armed) return { ok: true };
    this.armed = false;
    this.log(reason || 'Pro autotrader disarmed', reason ? 'w' : 'i');
    return { ok: true };
  }

  reset() {
    this.armed = false;
    this.trades = [];
    this.lastDecision = null;
    this.lastTrade = null;
    this.armedAt = 0;
    this.lastTradeAt = 0;
    this._lastScanAt = 0;
    this._lastReason = '';
    this._lastError = '';
    this.logs = [];
  }

  setConfig(config = {}) {
    this.config = { ...this.config, ...config };
  }

  summary() {
    if (!this.armedAt) return { settled: 0, wins: 0, losses: 0, pnl: 0, winRate: null, open: 0 };
    const positions = this.broker?.state?.positions || [];
    const settled = positions.filter(p => p.closedAt && p.closedAt >= this.armedAt);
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
    };
  }

  scan(input = {}) {
    if (!this.armed) return { ok: false, reason: 'disarmed' };
    const broker = this.broker;
    if (!broker?.state?.auth) {
      this.disarm('Broker disconnected — autotrader halted');
      return { ok: false, reason: 'broker-not-connected' };
    }
    if (broker.state.accountType === 'real' && !this.config.allowReal) {
      this.disarm('Real-money confirmation removed — autotrader halted');
      return { ok: false, reason: 'real-not-confirmed' };
    }

    const settled = (broker.state.positions || []).filter(p => p.closedAt && p.closedAt >= this.armedAt);
    const pnl = settled.reduce((sum, p) => sum + Number(p.profit || 0), 0);
    const lossCap = Math.abs(Number(this.config.maxSessionLoss) || 0) * (broker.state.accountType === 'real' ? 0.5 : 1);
    if (settled.length && pnl <= -lossCap) {
      this.disarm(`Session loss cap reached (${pnl.toFixed(2)}) — autotrader halted`);
      return { ok: false, reason: 'loss-cap' };
    }

    const streakLimit = Math.max(1, Number(this.config.maxConsecutiveLosses) || 1);
    const streak = settled.slice(0, streakLimit);
    if (streak.length >= streakLimit && streak.every(p => Number(p.profit) < 0)) {
      this.disarm(`${streak.length} consecutive losses — autotrader halted`);
      return { ok: false, reason: 'loss-streak' };
    }

    if (broker.openPositions?.().length) return { ok: false, reason: 'position-open' };
    if (this.trades.length >= (Number(this.config.maxTrades) || 0)) {
      this.disarm(`Trade cap reached (${this.config.maxTrades}) — autotrader halted`);
      return { ok: false, reason: 'trade-cap' };
    }

    const now = Date.now();
    if (now - this._lastScanAt < 1500) return { ok: false, reason: 'throttled' };
    this._lastScanAt = now;
    const cooldownMs = Math.max(0, Number(this.config.cooldownSec) || 0) * 1000;
    if (this.lastTradeAt && now - this.lastTradeAt < cooldownMs) return { ok: false, reason: 'cooldown' };

    if (!Array.isArray(input.candles) || input.candles.length < 60) return { ok: false, reason: 'warming-up' };
    if (!(Number(input.lastPrice) > 0)) return { ok: false, reason: 'no-price' };

    const decision = buildProDecision({
      analysis: input.analysis,
      multi: input.multi,
      symbolInfo: input.symbolInfo,
      lastPrice: input.lastPrice,
      decimals: input.decimals,
      timeframeId: input.timeframeId,
      mode: this.config.mode,
      minConfidence: this.config.minConfidence,
      minEdge: this.config.minEdge,
    });
    this.lastDecision = decision;

    if (decision.action !== 'trade') {
      const reason = decision.reason || 'stand-aside';
      this._lastError = reason;
      if (reason !== this._lastReason) {
        this._lastReason = reason;
        this.log(`Standing aside: ${reason.replace(/-/g, ' ')}`, 'w');
      }
      return { ok: false, reason, decision };
    }

    if (decision.confidence < Number(this.config.minConfidence)) {
      return { ok: false, reason: 'low-confidence', decision };
    }
    if (decision.ev < Number(this.config.minEdge)) {
      return { ok: false, reason: 'thin-edge', decision };
    }

    try {
      const order = broker.placeTouch({
        side: decision.side,
        barrier: decision.barrier,
        stake: Number(this.config.stake),
        duration: decision.duration,
        unit: decision.unit,
        symbol: input.symbol || decision.symbol,
        source: 'pro',
        signal: {
          bias: decision.bias,
          score: decision.score,
          confidence: decision.confidence,
          timeframeId: decision.timeframeId,
          label: decision.label,
          reasons: decision.rationale.slice(0, 2),
        },
        prob: decision.prob,
        minEdge: decision.minEdge,
      });
      const trade = {
        ...decision,
        stake: Number(this.config.stake),
        order,
        at: now,
      };
      this.lastTrade = trade;
      this.lastTradeAt = now;
      this.trades = [trade, ...this.trades].slice(0, 40);
      this._lastReason = '';
      this._lastError = '';
      this.log(`${decision.label} · ${decision.barrierPct.toFixed(3)}% · ${decision.expiryLabel} · ${decision.confidence}% confidence · EV ${(decision.ev * 100).toFixed(1)}%`, 's');
      return { ok: true, trade, decision };
    } catch (err) {
      this._lastError = err.message || 'Order rejected';
      this.log(`Order rejected: ${this._lastError}`, 'e');
      return { ok: false, reason: 'order-rejected', error: this._lastError, decision };
    }
  }
}

export { DEFAULTS as PRO_AUTOTRADER_DEFAULTS };
