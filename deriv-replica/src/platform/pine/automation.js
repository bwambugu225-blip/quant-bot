// Pine signal → Touch / No Touch order runner.
//
// The script decides direction. The venue contract is always Touch or No Touch,
// with the barrier and expiry planned from the current ATR so the trade has a
// measurable probability instead of a guessed one.

import { tryRunPine } from './index.js';
import { barrierFromPercent } from '../../lib/contracts.js';
import { planTouch, sigmaPerSecond } from '../../lib/touch.js';
import { tfSeconds } from '../periods.js';

const REGIME = { Expanding: 'expansion', Compressed: 'compression', Normal: 'normal' };

// A long signal buys a barrier above spot for Touch, or below spot for No
// Touch. A short signal is the mirror image.
export function pineOrderDirection(signalSide, mode) {
  const long = signalSide === 'long';
  return mode === 'touch' ? (long ? 'above' : 'below') : (long ? 'below' : 'above');
}

export function pineOrderPlan({ entry, mode, price, pct, decimals }) {
  const direction = pineOrderDirection(entry?.side, mode);
  return { direction, barrier: barrierFromPercent(price, direction, pct, decimals) };
}

export class PineAutomation {
  constructor(broker) {
    this.broker = broker;
    this.armed = false;
    this.script = '';
    this.config = {
      name: 'Pine strategy', mode: 'touch', stake: 1, maxTrades: 5,
      maxSignalAgeBars: 2, maxSessionLoss: 5, maxConsecutiveLosses: 2, allowReal: false,
    };
    this.lastTradedBar = -1;
    this._tradedBars = {};
    this.armedAt = 0;
    this.lastSignal = null;
    this.lastTrade = null;
    this.trades = [];
    this.logs = [];
    this._lastError = '';
    this._lastScanAt = 0;
    this._lastBrokerError = '';
  }

  log(text, kind = 'i') {
    const entry = { text, kind, at: Date.now() };
    this.logs = [entry, ...this.logs].slice(0, 80);
    return entry;
  }

  arm({ script, config }) {
    if (!this.broker?.state?.auth) throw new Error('Connect a Deriv account before arming Pine automation');
    if (config?.mode !== 'touch' && config?.mode !== 'no_touch') throw new Error('Choose Touch or No Touch');
    if (!(Number(config?.stake) > 0)) throw new Error('Stake must be greater than zero');
    if (this.broker.state.accountType === 'real' && !config.allowReal) {
      throw new Error('Tick the real-money confirmation before arming on a real account');
    }
    this.script = script || this.script;
    this.config = { ...this.config, ...config };
    this.armed = true;
    this.armedAt = Date.now();
    this.lastTradedBar = -1;
    this._tradedBars = {};
    this._lastError = '';
    this._lastScanAt = 0;
    this._lastMarketKey = '';
    this._lastBrokerError = '';
    this.log(`Armed ${this.config.mode === 'touch' ? 'Touch' : 'No Touch'} · ${this.config.stake} ${this.broker.state.currency || 'USD'} stake`, 's');
  }

  disarm() {
    this.armed = false;
    this.log('Disarmed', 'i');
  }

  reset() {
    this.lastTradedBar = -1;
    this._tradedBars = {};
    this.lastSignal = null;
    this.lastTrade = null;
  }

  scan({ candles, symbol, symbolInfo, timeframeId, decimals, lastPrice, analysis }) {
    if (!this.armed) return { ok: false, reason: 'disarmed' };
    if (!this.broker?.state?.auth) return { ok: false, reason: 'broker-not-connected' };

    const brokerError = this.broker.state.error;
    if (!brokerError) this._lastBrokerError = '';
    else if (brokerError !== this._lastBrokerError) {
      this._lastBrokerError = brokerError;
      this.log(brokerError, 'w');
    }

    const marketKey = `${symbol}:${timeframeId}`;
    this._lastMarketKey = marketKey;
    const lastTraded = this._tradedBars[marketKey] ?? -1;

    const settled = (this.broker.state.positions || []).filter(p => p.closedAt && p.closedAt >= this.armedAt);
    const pnl = settled.reduce((sum, p) => sum + Number(p.profit || 0), 0);
    const lossCap = Math.abs(this.config.maxSessionLoss ?? 5) * (this.broker.state.accountType === 'real' ? 0.5 : 1);
    if (settled.length && pnl <= -lossCap) {
      this.disarm();
      this.log(`Session loss cap reached (${pnl.toFixed(2)}) — automation halted`, 'e');
      return { ok: false, reason: 'loss-cap' };
    }
    const maxStreak = Math.max(1, Number(this.config.maxConsecutiveLosses ?? 2));
    const streak = settled.slice(0, maxStreak);
    if (streak.length >= maxStreak && streak.every(p => Number(p.profit) < 0)) {
      this.disarm();
      this.log(`${streak.length} consecutive losses — automation halted`, 'e');
      return { ok: false, reason: 'loss-streak' };
    }

    if (!Array.isArray(candles) || candles.length < 60) return { ok: false, reason: 'warming-up' };
    if (!(Number(lastPrice) > 0)) return { ok: false, reason: 'no-price' };
    if (this.broker.openPositions().length) return { ok: false, reason: 'position-open' };
    if (this.trades.length >= this.config.maxTrades) {
      this.log(`Trade cap reached (${this.config.maxTrades})`, 'w');
      return { ok: false, reason: 'trade-cap' };
    }
    const now = Date.now();
    if (now - this._lastScanAt < 1200) return { ok: false, reason: 'throttled' };
    this._lastScanAt = now;

    const run = tryRunPine(this.script, candles, {
      symbol,
      currency: this.broker.state.currency || 'USD',
      decimals,
      timeframeId,
      initialCapital: 1000,
    });
    if (!run.ok) {
      if (run.error.message !== this._lastError) {
        this._lastError = run.error.message;
        this.log(`Script error: ${run.error.message} (line ${run.error.line})`, 'e');
      }
      return { ok: false, reason: 'script-error', error: run.error };
    }
    this._lastError = '';
    const entry = run.result.latestEntry;
    this.lastSignal = entry || run.result.latestSignal;
    if (!entry) return { ok: false, reason: 'no-entry' };
    if (entry.bar <= lastTraded) return { ok: false, reason: 'already-traded' };
    const age = (candles.length - 1) - Number(entry.bar);
    if (age > (this.config.maxSignalAgeBars ?? 2)) {
      this.log('Latest signal is stale — waiting for a fresh entry', 'w');
      return { ok: false, reason: 'stale-signal' };
    }

    const atr = analysis?.snap?.atr;
    const atrPct = analysis?.confluence?.volatility?.atrPct;
    const sigma = sigmaPerSecond({ atr, atrPct, price: Number(lastPrice), barSeconds: tfSeconds(timeframeId) });
    if (!(sigma > 0)) {
      this.log('No volatility estimate yet — waiting for ATR', 'w');
      return { ok: false, reason: 'no-volatility' };
    }
    const mode = this.config.mode;
    const plan = planTouch({
      side: mode,
      price: Number(lastPrice),
      sigma,
      regime: REGIME[analysis?.confluence?.volatility?.label] || 'normal',
      payout: mode === 'touch' ? 1.75 : 1.35,
      minEdge: 0.04,
    });
    if (!plan?.ok || !plan.chosen) {
      this.log('No expiry keeps the modelled edge above the 4% gate', 'w');
      return { ok: false, reason: 'no-plan' };
    }

    const { direction, barrier } = pineOrderPlan({
      entry,
      mode,
      price: Number(lastPrice),
      pct: plan.pct,
      decimals,
    });
    if (!Number.isFinite(Number(barrier))) {
      this.log('Could not derive a barrier from spot', 'e');
      return { ok: false, reason: 'no-barrier' };
    }

    try {
      const order = this.broker.placeTouch({
        side: mode,
        barrier: Number(barrier),
        stake: Number(this.config.stake),
        duration: plan.chosen.duration,
        unit: plan.chosen.unit,
        symbol,
        spot: Number(lastPrice),
        direction,
        decimals,
        market: symbolInfo?.market || analysis?.market || null,
        source: 'pine',
        signal: { side: entry.side, bar: entry.bar, id: entry.id, script: this.config.name },
        prob: plan.chosen.prob,
        minEdge: 0.04,
      });
      this.lastTradedBar = entry.bar;
      this._tradedBars[marketKey] = entry.bar;
      this.lastTrade = {
        side: mode,
        direction,
        barrier: Number(barrier),
        duration: plan.chosen.duration,
        unit: plan.chosen.unit,
        stake: Number(this.config.stake),
        signal: entry,
        prob: plan.chosen.prob,
        ev: plan.chosen.ev,
        at: Date.now(),
        order,
      };
      this.trades = [this.lastTrade, ...this.trades].slice(0, 40);
      this.log(`${entry.side === 'long' ? 'Long' : 'Short'} signal → ${mode === 'touch' ? 'Touch' : 'No Touch'} ${direction} ${plan.pct}% · ${plan.chosen.label} · modelled ${(plan.chosen.prob * 100).toFixed(0)}%`, 's');
      return { ok: true, trade: this.lastTrade, plan, signal: entry };
    } catch (err) {
      this.log(`Order rejected: ${err.message}`, 'e');
      return { ok: false, reason: 'order-rejected', error: err.message };
    }
  }
}
