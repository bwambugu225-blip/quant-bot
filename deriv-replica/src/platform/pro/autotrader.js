// APEX Pro autotrader.
//
// The controller is intentionally small: it asks the decision engine for one
// ticket from the selected family, checks the account and session risk gates,
// then hands the order to the broker. The broker still owns the live quote,
// the edge gate and settlement.

import { buildProDecision } from './decision.js';
import { multiplierLimitFromPrices } from '../../lib/contracts.js';

const DEFAULTS = Object.freeze({
  mode: 'touch_no_touch',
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
    this.lastScan = null;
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
    if (!(Number(this.config.stake) >= 0.35)) throw new Error('Stake must be at least 0.35');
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
    const mode = ({ touch_no_touch: 'Touch / No Touch', no_touch: 'No Touch only', touch: 'Touch only', risefall: 'Rise/Fall only', multiplier: 'Multipliers only', auto: 'All families' })[this.config.mode] || 'Touch / No Touch';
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
    this.lastScan = null;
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

    const settled = (broker.state.positions || []).filter(p => p.closedAt && p.closedAt >= this.armedAt);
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
    const stake = Number(this.config.stake);
    const tradeType = decision.tradeType || decision.side;
    // Record the attempt before the broker call so a rejected proposal still
    // starts the cooldown and cannot be retried on every scan.
    this.lastTradeAt = now;
    let trade = null;
    try {
      const common = {
        symbol,
        source: 'pro',
        signal: {
          tradeType,
          bias: decision.bias,
          score: decision.score,
          confidence: decision.confidence,
          timeframeId: decision.timeframeId,
          label: decision.label,
          reasons: decision.rationale.slice(0, 2),
        },
        prob: decision.prob,
        onResult: result => {
          if (result?.ok || !trade) return;
          this.trades = this.trades.filter(t => t !== trade);
          if (this.lastTrade === trade) this.lastTrade = null;
          this._lastError = result.error || 'Order rejected';
          this.log(`Order rejected: ${this._lastError}`, 'e');
        },
      };

      let order = null;
      if (tradeType === 'multiplier') {
        const limits = multiplierLimitFromPrices({
          side: decision.direction,
          entry: decision.price,
          stop: decision.stopPrice,
          target: decision.targetPrice,
          stake,
          multiplier: decision.multiplier,
        });
        order = broker.placeMultiplier({
          ...common,
          side: decision.direction,
          stake,
          multiplier: decision.multiplier,
          stopLoss: limits?.stopLoss ?? decision.stopLoss,
          takeProfit: limits?.takeProfit ?? decision.takeProfit,
        });
      } else if (tradeType === 'risefall') {
        order = broker.placeRiseFall({
          ...common,
          side: decision.direction,
          stake,
          duration: decision.duration,
          unit: decision.unit,
          minEdge: decision.minEdge,
        });
      } else {
        order = broker.placeTouch({
          ...common,
          side: decision.side,
          barrier: decision.barrier,
          stake,
          duration: decision.duration,
          unit: decision.unit,
          minEdge: decision.minEdge,
          spot: decision.price,
          direction: decision.direction,
          barrierPct: decision.barrierPct,
          seconds: decision.expirySeconds,
          barrierDecimals: decision.decimals ?? input.decimals,
          alternatives: decision.plan?.options || [],
          rules: decision.rules,
          tickSeconds: decision.tickSeconds,
        });
      }

      trade = {
        ...decision,
        symbol,
        stake,
        order,
        at: now,
      };
      this.lastTrade = trade;
      this.trades = [trade, ...this.trades].slice(0, 40);
      this._lastReason = '';
      this._lastError = '';
      const detail = tradeType === 'multiplier'
        ? `x${decision.multiplier} · stop ${decision.riskPct}% · target ${decision.rewardPct}%`
        : tradeType === 'risefall'
          ? `${decision.expiryLabel} · ${decision.prob != null ? (decision.prob * 100).toFixed(0) : '—'}% model`
          : `${decision.barrierPct.toFixed(3)}% · ${decision.expiryLabel}`;
      const edge = Number.isFinite(Number(decision.ev)) ? ` · EV ${(decision.ev * 100).toFixed(1)}%` : '';
      this.log(`${symbol || 'market'} · ${decision.label} · ${detail} · ${decision.confidence}% confidence${edge}`, 's');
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
      contracts: input.contracts || null,
      tickSeconds: input.tickSeconds,
      stake: Number(this.config.stake),
    });
    this.lastDecision = decision;

    if (decision.action !== 'trade') return this._standAside(decision.reason || 'stand-aside', decision);
    if (decision.confidence < Number(this.config.minConfidence)) return { ok: false, reason: 'low-confidence', decision };
    if (decision.ev != null && decision.ev < Number(this.config.minEdge)) return { ok: false, reason: 'thin-edge', decision };
    return this._place(decision, input);
  }

  considerScan(scan = {}) {
    this.lastScan = scan;
    const blocked = this._risk();
    if (blocked) return { ok: false, reason: blocked, scan };

    // The scanner reports the first qualifying market in scan order. The
    // autotrader takes the first edge that also clears its own risk gates
    // rather than waiting for the rest of the universe to finish.
    const rows = [...new Set([scan.first, scan.best, ...(scan.ranked || [])].filter(Boolean))];
    const minConfidence = Number(this.config.minConfidence) || 0;
    const minEdge = Number(this.config.minEdge) || 0;
    const best = rows.find(row => row.decision
      && row.decision.action === 'trade'
      && row.decision.confidence >= minConfidence
      && (row.decision.ev == null || row.decision.ev >= minEdge)) || null;
    this.lastDecision = best?.decision || rows[0]?.decision || null;
    if (!best?.decision) {
      if (!rows.length) return this._standAside(scan.scanning ? 'scanning' : 'no-edge', null);
      const first = rows[0].decision;
      if (!first) return this._standAside('no-edge', null);
      return this._standAside(first.confidence < minConfidence ? 'low-confidence' : 'thin-edge', first);
    }
    return this._place(best.decision, { symbol: best.symbol || best.decision.symbol }, Date.now());
  }

  considerEdge(row) {
    if (!row?.decision || row.decision.action !== 'trade') return { ok: false, reason: 'no-edge' };
    return this.considerScan({ first: row, best: row, ranked: [row], scanned: 1, total: 1 });
  }
}

export { DEFAULTS as PRO_AUTOTRADER_DEFAULTS };
