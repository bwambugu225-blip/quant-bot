// Terminal — the market and manual-trade controller.
//
// Holds the tick/candle store, the selected synthetic market and timeframe, the
// manual Touch / No Touch trade lifecycle, and the optional AI auto-trader. The
// auto-trader only acts on a confirmed closed-bar setup; it is not a scanner or
// a martingale loop. The DerivClient is the transport; this layer routes its
// messages into the store, builds a touch proposal, and tracks the contract from
// proposal → buy → settlement.
import { MarketStore, IMPORT_TICKS, HISTORY_PAGE } from './marketStore.js';
import { SYMBOLS, decimalsFor } from './symbols.js';
import { buildTouchProposal, touchContract } from './contracts.js';
import { onTick } from './ticker.js';
import { CURRENCY, DEFAULT_STAKE, convert, roundMoney, venueMin } from './format.js';
import { analyzePriceAction } from './priceAction.js';
import { buildInsight } from './insight.js';
import { planAutoTrade, autoCandidates, AUTO_DEFAULTS } from './autoTrader.js';

const PROPOSAL_TIMEOUT = 8000;
const DESK_KEY = 'deriv_synth_desk';
const AUTO_KEY = 'synth_auto_config';

function readDesk() {
  try { const raw = localStorage.getItem(DESK_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
function writeDesk(v) {
  try { localStorage.setItem(DESK_KEY, JSON.stringify(v)); } catch (e) { /* storage may be blocked */ }
}
function readAuto() {
  try { const raw = localStorage.getItem(AUTO_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
function writeAuto(v) {
  try { localStorage.setItem(AUTO_KEY, JSON.stringify(v)); } catch (e) { /* storage may be blocked */ }
}

export class Terminal {
  constructor() {
    this.store = new MarketStore();
    this.client = null;

    this.selectedSymbol = 'R_75';
    this.selectedTf = '5s';

    this.accounts = [];
    this.activeContracts = new Map();
    this.processed = new Set();

    this.positions = [];
    this.reports = [];
    this.trades = 0;
    this.wins = 0;
    this.losses = 0;
    this.pnl = 0;
    this.bestTrade = 0;
    this.worstTrade = 0;

    this.lastOrder = null;
    this._lastTickAt = 0;
    this._watchdog = null;
    this._sendingTimeout = null;
    this._subscribed = new Set();
    this._marketErrors = 0;
    this._marketOnTrading = false;
    this._historyPages = new Map();

    const savedAuto = readAuto();
    this.auto = {
      ...AUTO_DEFAULTS,
      ...(savedAuto || {}),
      status: savedAuto?.enabled ? 'waiting' : 'off',
      reason: savedAuto?.enabled ? 'Waiting for a closed bar.' : 'Auto trading is off.',
      log: [], trades: 0, wins: 0, losses: 0, pnl: 0, lossStreak: 0,
      lastDecision: null, lastQuote: null,
    };
    this._autoBusy = false;
    this._autoAbort = false;
    this._autoBar = null;
    this._autoNextAt = 0;
    this._autoEmitAt = 0;
    this._autoCurrency = savedAuto?.currency || 'USD';

    this._listeners = {};
  }

  // ── event plumbing ──────────────────────────────────────────────────────
  on(evt, fn) { (this._listeners[evt] = this._listeners[evt] || []).push(fn); return this; }
  emit(evt, ...a) { (this._listeners[evt] || []).forEach(fn => { try { fn(...a); } catch (e) { console.error(e); } }); }

  log(msg, kind = 'i') {
    this.emit('log', { t: msg, k: kind, at: Date.now() });
  }

  toast(msg, kind) {
    this.emit('toast', { msg, kind, at: Date.now() });
  }

  attach(client) {
    this.client = client;
    client.on('message', msg => this.onMessage(msg));
    client.on('authorized', () => { this.emit('state', this.snapshot()); });
    client.on('accounts', accounts => { this.accounts = accounts; this.emit('state', this.snapshot()); });
    client.on('market-open', () => {
      this._subscribed.clear();
      this._historyPages.clear();
      this._marketErrors = 0;
      this.log(`[MARKET] Public socket connected — importing ${IMPORT_TICKS} ticks per market`, 's');
      this._subscribeMarkets();
    });
    client.on('market-close', () => this.log('[MARKET] Public socket closed — retrying', 'w'));
    client.on('market-state', ({ state, attempt, in: wait }) => {
      if (state === 'retrying') this.log(`[MARKET] Reconnecting${attempt ? ` (attempt ${attempt})` : ''} in ${Math.round((wait || 0) / 1000)}s`, 'w');
    });
    client.on('market-error', () => {
      this._marketErrors = (this._marketErrors || 0) + 1;
      if (this._marketErrors === 3 && client.ws?.readyState === WebSocket.OPEN) {
        this.log('[MARKET] Falling back to the trading socket for ticks', 'w');
        this._subscribed.clear();
        this._marketOnTrading = true;
        this._subscribeMarkets();
      }
    });
    client.on('log', ({ t, k }) => this.log(t, k));
    client.on('close', () => this.emit('state', this.snapshot()));
    this._ensureWatchdog();
  }

  _subscribeMarkets() {
    if (!this.client) return;
    const pending = SYMBOLS.filter(s => !this._subscribed.has(s.sym));
    if (!pending.length) return;
    pending.forEach(s => this._subscribed.add(s.sym));
    this.client.subscribeMarket(pending, this._marketOnTrading ? 'ws' : 'mws');
  }

  // ── selection ───────────────────────────────────────────────────────────
  setSymbol(sym) {
    if (!sym || sym === this.selectedSymbol) return;
    this.selectedSymbol = sym;
    this.log(`[DESK] Market → ${sym}`, 'i');
    this._saveDesk();
    this.emit('state', this.snapshot());
  }

  setTimeframe(tf) {
    this.store.setTimeframe(tf);
    this.selectedTf = tf;
    this._saveDesk();
    this.emit('state', this.snapshot());
  }

  _saveDesk() { writeDesk({ symbol: this.selectedSymbol, timeframe: this.selectedTf }); }

  restoreDesk() {
    const saved = readDesk();
    if (!saved) return false;
    if (saved.symbol) this.selectedSymbol = saved.symbol;
    if (saved.timeframe) { this.selectedTf = saved.timeframe; this.store.setTimeframe(saved.timeframe); }
    this.emit('state', this.snapshot());
    return true;
  }

  accountCurrency() {
    const id = this.client?.accountId;
    const acct = id ? (this.accounts || []).find(a => a.account === id) : null;
    return acct?.currency || this.client?.currency || CURRENCY;
  }

  // Proposals are priced in the account's own currency once authenticated.
  // Before login the public gateway quotes in USD.
  quoteCurrency() {
    return this.client?.auth ? this.accountCurrency() : 'USD';
  }

  switchAccount(accountId) { return this.client?.switchAccount(accountId); }

  // ── snapshot for React ──────────────────────────────────────────────────
  snapshot() {
    return {
      auth: !!this.client?.auth,
      loggedIn: !!this.client?.loggedIn,
      accountId: this.client?.accountId || null,
      accountType: this.client?.accountType || 'demo',
      balance: this.client?.balance || 0,
      currency: this.accountCurrency(),
      quoteCurrency: this.quoteCurrency(),
      accounts: this.accounts || [],
      selectedSymbol: this.selectedSymbol,
      selectedTf: this.selectedTf,
      positions: this.positions,
      reports: this.reports,
      trades: this.trades,
      wins: this.wins,
      losses: this.losses,
      pnl: this.pnl,
      bestTrade: this.bestTrade,
      worstTrade: this.worstTrade,
      openCount: this.positions.length,
      inFlight: this.activeContracts.size,
      market: this.client?.marketHealth ? this.client.marketHealth() : null,
      ticks: this.store.tickCount(this.selectedSymbol),
      importTicks: IMPORT_TICKS,
      auto: { ...this.auto, currency: this._autoCurrency, log: this.auto.log.slice(0, 8) },
    };
  }

  // ── message routing ─────────────────────────────────────────────────────
  onMessage(msg) {
    switch (msg.msg_type) {
      case 'balance': return this._onBalance(msg);
      case 'history': return this._onHistory(msg);
      case 'tick': return this._onTick(msg);
      case 'proposal': return this._onProposal(msg);
      case 'buy': return this._onBuy(msg);
      case 'proposal_open_contract': return this._onContract(msg.proposal_open_contract);
      case 'error': return this._onError(msg);
      default: return undefined;
    }
  }

  _onBalance(msg) {
    if (msg.balance) {
      this.client.balance = parseFloat(msg.balance.balance) || 0;
      this.emit('state', this.snapshot());
    }
  }

  _onHistory(msg) {
    const sym = msg.echo_req?.ticks_history;
    if (msg.error) {
      this.log(`[MARKET] ${sym || 'history'} rejected: ${msg.error.message}`, 'e');
      return;
    }
    const times = msg.history?.times || [];
    const prices = msg.history?.prices || [];
    this.store.onHistory(sym, times, prices);
    const total = this.store.tickCount(sym);
    const pages = this._historyPages.get(sym) || 0;
    if (total < IMPORT_TICKS && times.length && pages < 4) {
      this._historyPages.set(sym, pages + 1);
      const page = Math.min(HISTORY_PAGE, IMPORT_TICKS - total);
      this.client?.requestOlderHistory?.(sym, times[0] - 1, page);
    }
    this.log(`[MARKET] ${sym} — imported ${times.length} ticks (${total} held)`, 'i');
    this.emit('history', sym);
    this.emit('state', this.snapshot());
  }

  _onTick(msg) {
    const t = msg.tick;
    if (!t) return;
    const sym = t.symbol;
    const price = +t.quote;
    const epoch = +t.epoch;
    if (!sym || !Number.isFinite(price) || !Number.isFinite(epoch)) return;
    this.store.onTick(sym, price, epoch);
    this.emit('tick', { sym, price, epoch });
    if (sym === this.selectedSymbol) {
      this._lastTickAt = Date.now();
      this._maybeAuto(sym, price);
    }
  }

  // ── AI auto-trader ──────────────────────────────────────────────────────
  // The bot is a filter, not a signal generator: it only acts when the closed
  // bar is a confirmed price-action setup and the live read agrees. It quotes a
  // distance ladder and buys the contract whose payout lands in the requested
  // band (60–500% by default).
  setAuto(patch = {}) {
    const wasEnabled = this.auto.enabled;
    const next = { ...this.auto, ...patch };
    next.stake = Math.max(venueMin(this.quoteCurrency()), Number(next.stake) || DEFAULT_STAKE);
    next.minReturn = Math.max(60, Math.min(500, Number(next.minReturn) || 60));
    next.maxReturn = Math.max(next.minReturn + 1, Math.min(500, Number(next.maxReturn) || 500));
    next.maxLosses = Math.max(1, Math.min(10, Number(next.maxLosses) || 3));
    next.targetReturn = Math.max(next.minReturn, Math.min(next.maxReturn, Number(next.targetReturn) || 150));
    next.cooldownSec = Math.max(15, Math.min(900, Number(next.cooldownSec) || 90));
    next.minQuality = Math.max(50, Math.min(95, Number(next.minQuality) || 68));
    next.minConfidence = Math.max(30, Math.min(90, Number(next.minConfidence) || 45));
    this.auto = next;
    if (patch.stake != null) this._autoCurrency = this.quoteCurrency();
    if (patch.enabled === true && !wasEnabled) {
      this._autoBar = null;
      this._autoNextAt = 0;
      this._autoAbort = false;
      this.auto.status = 'waiting';
      this.auto.reason = this.client?.auth ? 'Armed — waiting for a confirmed closed bar.' : 'Log in to start the auto-trader.';
    }
    if (patch.enabled === false) {
      this._autoAbort = true;
      this.auto.status = 'off';
      this.auto.reason = 'Auto trading is off.';
    }
    this._persistAuto();
    this.emit('state', this.snapshot());
    return this.auto;
  }

  _persistAuto() {
    const { enabled, stake, targetReturn, minReturn, maxReturn, maxLosses, cooldownSec, minQuality, minConfidence } = this.auto;
    writeAuto({ enabled, stake, targetReturn, minReturn, maxReturn, maxLosses, cooldownSec, minQuality, minConfidence, currency: this.quoteCurrency() });
  }

  _setAuto(status, reason, extra = {}) {
    const previous = `${this.auto.status}|${this.auto.reason}`;
    Object.assign(this.auto, extra, { status, reason });
    const key = `${status}|${reason}`;
    if (key !== previous) this.log(`[AUTO] ${reason}`, status === 'entered' ? 's' : status === 'blocked' || status === 'late' || status === 'stopped' ? 'w' : 'i');
    const now = Date.now();
    if (key !== previous || now - this._autoEmitAt > 1200) {
      this._autoEmitAt = now;
      this.emit('state', this.snapshot());
    }
  }

  _autoLog(text, kind = 'i') {
    this.auto.log = [{ at: Date.now(), text, kind }, ...this.auto.log].slice(0, 8);
  }

  _maybeAuto(sym, price) {
    if (!this.auto.enabled || this._autoBusy || this._autoAbort) return;
    if (sym !== this.selectedSymbol) return;
    if (!this.client?.auth) {
      if (this.auto.status !== 'waiting') this._setAuto('waiting', 'Log in to start the auto-trader.');
      return;
    }
    const qc = this.quoteCurrency();
    if (this._autoCurrency !== qc) {
      // Re-base the saved stake into the account's currency instead of carrying
      // the old number across, then enforce that account's own venue minimum.
      const converted = roundMoney(convert(this.auto.stake, this._autoCurrency, qc), qc);
      this._autoCurrency = qc;
      this.auto.stake = Math.max(venueMin(qc), converted);
      this._persistAuto();
      this.emit('state', this.snapshot());
    }
    const minStake = venueMin(qc);
    if (this.auto.stake < minStake) {
      this.auto.stake = minStake;
      this._persistAuto();
      this.emit('state', this.snapshot());
    }
    if (this.activeContracts.size) return;
    const now = Date.now();
    if (now < this._autoNextAt) {
      const left = Math.ceil((this._autoNextAt - now) / 1000);
      if (left !== this.auto.cooldownLeft) this._setAuto('cooldown', `Cooling down ${left}s before the next setup.`, { cooldownLeft: left });
      return;
    }
    const candles = this.store.candles(sym, this.selectedTf);
    if (candles.length < 50) { this._setAuto('waiting', 'Warming up — need more closed bars.'); return; }
    const closed = candles.slice(0, -1);
    const last = closed[closed.length - 1];
    if (!last || last.epoch === this._autoBar) return;
    this._autoBar = last.epoch;

    const pip = decimalsFor(sym);
    const insight = buildInsight(closed, price, { pip });
    const pa = analyzePriceAction(closed, { pip });
    const decision = { state: pa.state, reason: pa.reason, bias: pa.bias, quality: pa.quality, at: Date.now() };
    if (pa.state !== 'confirmed') {
      this._setAuto(pa.state === 'armed' ? 'armed' : pa.state === 'late' ? 'late' : 'waiting', pa.reason, { lastDecision: decision, cooldownLeft: null });
      return;
    }
    const plan = planAutoTrade(pa, insight, price, this.auto);
    if (!plan) {
      this._setAuto('blocked', 'Structure and live read do not agree — standing aside.', { lastDecision: decision, cooldownLeft: null });
      return;
    }
    this._autoAttempt(plan, price, sym, decision);
  }

  async _autoAttempt(plan, price, sym, decision) {
    this._autoBusy = true;
    this._autoAbort = false;
    const stake = Math.max(+this.auto.stake, venueMin(this.quoteCurrency()));
    this._setAuto('quoting', `Confirmed ${plan.bias} · hunting a ${plan.minReturn}–${plan.maxReturn}% quote.`, { lastDecision: decision, cooldownLeft: null });
    const candidates = autoCandidates(plan, price, decimalsFor(sym), 10);
    let best = null;
    try {
      for (const c of candidates) {
        if (!this.auto.enabled || this._autoAbort) break;
        const q = await this._quoteAuto({ side: plan.side, barrier: c.barrier, stake, duration: c.duration, unit: c.unit, symbol: sym });
        if (!q || !q.payout) continue;
        const pct = (q.payout / stake - 1) * 100;
        this.auto.lastQuote = { ...c, pct: +pct.toFixed(1), at: Date.now() };
        if (pct >= plan.minReturn && pct <= plan.maxReturn) {
          if (!best || Math.abs(pct - plan.targetReturn) < Math.abs(best.pct - plan.targetReturn)) {
            best = { ...c, pct, payout: q.payout };
          }
        }
      }
    } finally {
      this._autoBusy = false;
    }
    if (this._autoAbort) {
      this._autoAbort = false;
      if (this.auto.enabled) this._setAuto('waiting', 'Manual order cancelled the auto attempt.', { cooldownLeft: null });
      return;
    }
    if (!best || !this.auto.enabled) {
      const reason = this.auto.enabled
        ? `No quote inside ${plan.minReturn}–${plan.maxReturn}% at this structure — skipped.`
        : 'Auto trading is off.';
      this._setAuto(this.auto.enabled ? 'waiting' : 'off', reason, { cooldownLeft: null });
      this._autoNextAt = Date.now() + 30000;
      return;
    }

    const ok = this.placeTouch({
      side: plan.side, barrier: best.barrier, stake, duration: best.duration, unit: best.unit,
      origin: 'AI AUTO', auto: true,
    });
    if (ok) {
      this._autoLog(`Entered ${plan.bias} touch ${best.barrier} · ${best.pct.toFixed(0)}% target · ${best.duration}${best.unit}`);
      this._setAuto('entered', `Entered a ${plan.bias} touch at ${best.pct.toFixed(0)}% — one contract at a time.`, {
        lastQuote: { ...best, at: Date.now() }, lastDecision: decision, cooldownLeft: null,
      });
      this._autoNextAt = Date.now() + this.auto.cooldownSec * 1000;
    } else {
      this._setAuto('waiting', 'Execution was busy — will re-check on the next bar.');
    }
  }

  _quoteAuto(order) {
    return new Promise(resolve => {
      if (!this.client?.requestPayout) return resolve(null);
      let settled = false;
      let timer = null;
      const finish = q => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(q);
      };
      const fields = buildTouchProposal({ ...order, currency: this.quoteCurrency() });
      timer = setTimeout(() => finish(null), 2500);
      timer.unref?.();
      const id = this.client.requestPayout(fields, finish);
      if (id == null) finish(null);
    });
  }

  // ── manual Touch / No Touch ─────────────────────────────────────────────
  // `side` is 'touch' | 'no_touch'; `barrier` is an absolute price. The UI
  // derives it from spot so the number on screen is the number sent.
  placeTouch({ side, barrier, stake, duration, unit, origin = 'MANUAL', auto = false }) {
    if (!this.client?.auth) { this.log('[TRADE] Authorize first', 'e'); this.toast('Log in to place a trade', 'w'); return false; }
    if (this.activeContracts.has('sending') || this.activeContracts.has('pending')) {
      this.toast('A proposal is already in flight — wait a moment', 'w');
      return false;
    }
    if (!auto && this._autoBusy) this._autoAbort = true;
    const b = Number(barrier);
    if (!Number.isFinite(b)) { this.log('[TRADE] No barrier set', 'e'); return false; }
    const sym = this.selectedSymbol;
    const raw = buildTouchProposal({ side, barrier: b, stake, duration, unit, symbol: sym, currency: this.accountCurrency() });
    this.lastOrder = {
      contract: raw.contract_type, side, symbol: sym, barrier: b,
      duration: raw.duration, unit: raw.duration_unit, stake: raw.amount, origin, auto,
    };
    this.log(`[TRADE] ${raw.contract_type} ${raw.currency} ${raw.amount.toFixed(2)} ${sym} ${raw.duration}${raw.duration_unit} @ ${raw.barrier} (${origin})`, 't');
    this.activeContracts.set('sending', { time: Date.now() });
    this._sendProposal(raw);
    return true;
  }

  _sendProposal(fields) {
    const ok = this.client?.send({ proposal: 1, ...fields });
    if (!ok) {
      this.activeContracts.delete('sending');
      this.log('[TRADE] WS not open', 'e');
      return;
    }
    if (this._sendingTimeout) clearTimeout(this._sendingTimeout);
    this._sendingTimeout = setTimeout(() => {
      this.activeContracts.delete('sending');
      this.log(`[TRADE] Proposal timed out (no response in ${PROPOSAL_TIMEOUT / 1000}s)`, 'w');
    }, PROPOSAL_TIMEOUT);
    this._sendingTimeout.unref?.();
  }

  _onProposal(msg) {
    if (this._sendingTimeout) { clearTimeout(this._sendingTimeout); this._sendingTimeout = null; }
    if (!msg.proposal) {
      this.activeContracts.delete('sending');
      const reason = msg.error?.message || 'unknown';
      this.log(`[PROP] Rejected: ${reason}`, 'e');
      this.toast(`Rejected: ${reason}`, 'w');
      return;
    }
    const p = msg.proposal;
    this.activeContracts.delete('sending');
    if (this.activeContracts.has('pending')) { this.log('[PROP] Buy already in flight — skip duplicate', 'w'); return; }
    this.activeContracts.set('pending', { id: p.id, price: p.ask_price, time: Date.now() });
    if (!this.client?.buy(p.id, p.ask_price)) this.log('[PROP] WS not open for buy', 'e');
  }

  _onBuy(msg) {
    if (this._sendingTimeout) { clearTimeout(this._sendingTimeout); this._sendingTimeout = null; }
    this.activeContracts.delete('pending');
    this.activeContracts.delete('sending');
    if (!msg.buy) {
      if (msg.error) this.log(`[BUY] ${msg.error.message}`, 'e');
      return;
    }
    const b = msg.buy;
    const o = this.lastOrder || {};
    const sym = o.symbol || this.selectedSymbol;
    this.activeContracts.set(b.contract_id, { time: Date.now(), sym });
    this.trades++;
    this.positions = [{
      id: b.contract_id,
      contractType: o.contract || b.contract_type || 'TOUCH',
      symbol: sym,
      stake: b.buy_price,
      payout: b.payout ?? null,
      barrier: o.barrier ?? null,
      duration: o.duration, unit: o.unit,
      profit: 0,
      status: 'open',
      openedAt: Date.now(),
      decimals: decimalsFor(sym),
      origin: o.origin || 'MANUAL',
      auto: !!o.auto,
    }, ...this.positions];
    this.log(`[BUY] #${b.contract_id} ${this.accountCurrency()} ${(+b.buy_price).toFixed(2)} ${sym}`, 's');
    this.toast(`Opened ${o.contract || 'contract'} on ${sym}`, 'info');
    this.emit('state', this.snapshot());
  }

  _onContract(c) {
    if (!c || !c.contract_id) return;
    const closed = c.status === 'won' || c.status === 'lost' || c.is_sold === 1;
    if (!closed) {
      // Live P&L for an open contract, straight from the venue's own stream.
      if (c.profit != null) {
        const i = this.positions.findIndex(x => x.id === c.contract_id);
        if (i >= 0 && this.positions[i].profit !== +c.profit) {
          const next = this.positions.slice();
          next[i] = { ...next[i], profit: +c.profit };
          this.positions = next;
          this.emit('state', this.snapshot());
        }
      }
      return;
    }
    if (this.processed.has(c.contract_id)) return;
    this.processed.add(c.contract_id);
    if (this.processed.size > 500) this.processed = new Set([...this.processed].slice(-200));

    const won = c.status === 'won' || (c.is_sold === 1 && (+c.profit || 0) > 0);
    const profit = +c.profit || 0;
    const cur = this.accountCurrency();
    const pos = this.positions.find(x => x.id === c.contract_id);
    const symbol = pos?.symbol || this.lastOrder?.symbol || this.selectedSymbol;

    this.wins += won ? 1 : 0;
    this.losses += won ? 0 : 1;
    this.pnl += profit;
    if (profit > this.bestTrade) this.bestTrade = profit;
    if (profit < this.worstTrade) this.worstTrade = profit;

    const isAuto = !!pos?.auto;
    if (isAuto) {
      this.auto.trades += 1;
      this.auto.pnl += profit;
      if (won) { this.auto.wins += 1; this.auto.lossStreak = 0; } else { this.auto.losses += 1; this.auto.lossStreak = (this.auto.lossStreak || 0) + 1; }
      this._autoLog(`${won ? 'WIN' : 'LOSS'} ${profit >= 0 ? '+' : ''}${profit.toFixed(2)} ${cur} · ${symbol}`, won ? 'win' : 'loss');
      this._autoNextAt = Date.now() + this.auto.cooldownSec * 1000;
      if (this.auto.lossStreak >= this.auto.maxLosses) {
        this.auto.enabled = false;
        this._persistAuto();
        this._setAuto('stopped', `Stopped after ${this.auto.lossStreak} losses in a row.`, { cooldownLeft: null });
        this.toast(`AI AUTO stopped after ${this.auto.lossStreak} losses`, 'w');
      } else if (this.auto.enabled) {
        this._setAuto('waiting', `${won ? 'Win' : 'Loss'} ${profit >= 0 ? '+' : ''}${profit.toFixed(2)} ${cur} — waiting for the next confirmed setup.`, { cooldownLeft: null });
      }
    }

    this.reports = [{
      id: c.contract_id,
      contract: pos?.contractType || this.lastOrder?.contract || 'TOUCH',
      symbol,
      stake: pos?.stake ?? this.lastOrder?.stake ?? 0,
      profit,
      won,
      auto: isAuto,
      balance: this.client?.balance ?? 0,
      time: new Date().toLocaleTimeString(),
    }, ...this.reports].slice(0, 500);
    this.positions = this.positions.filter(x => x.id !== c.contract_id);
    this.activeContracts.delete(c.contract_id);

    this.toast(`${won ? 'WIN' : 'LOSS'} ${profit >= 0 ? '+' : ''}${profit.toFixed(2)} ${cur}`, won ? 'win' : 'loss');
    this.log(`[${won ? 'WIN' : 'LOSS'}] ${profit >= 0 ? '+' : ''}${profit.toFixed(2)} ${cur} · ${symbol}`, won ? 's' : 'e');
    this.emit('state', this.snapshot());
  }

  _onError(msg) {
    if (this._sendingTimeout) { clearTimeout(this._sendingTimeout); this._sendingTimeout = null; }
    this.activeContracts.delete('sending');
    this.activeContracts.delete('pending');
    if (msg.error) {
      const text = msg.error.message || JSON.stringify(msg.error);
      this.log(`[API] ${text}`, 'e');
      this.toast(text, 'w');
    }
  }

  // ── housekeeping ────────────────────────────────────────────────────────
  _ensureWatchdog() {
    if (this._watchdog) return;
    this._watchdog = onTick(() => this._watch());
  }

  _watch() {
    const now = Date.now();
    for (const [k, v] of this.activeContracts.entries()) {
      if (!v || typeof v.time !== 'number') continue;
      const age = now - v.time;
      if (k === 'sending' || k === 'pending') {
        if (age > PROPOSAL_TIMEOUT + 2000) { this.activeContracts.delete(k); this.log(`[WATCH] Stale "${k}" released`, 'w'); }
        continue;
      }
      if (age > 5000) {
        this._probed = this._probed || {};
        if (!this._probed[k]) { this._probed[k] = true; this.client?.send({ proposal_open_contract: 1, contract_id: k }); }
        else if (age > 120000) this.activeContracts.delete(k);
      }
    }
  }

  resetSession() {
    this.reports = [];
    this.trades = 0; this.wins = 0; this.losses = 0;
    this.pnl = 0; this.bestTrade = 0; this.worstTrade = 0;
    this.log('[DESK] Session stats reset', 'i');
    this.emit('state', this.snapshot());
  }
}

export { touchContract };
