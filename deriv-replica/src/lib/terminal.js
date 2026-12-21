// Terminal — the market and manual-trade controller.
//
// Holds the tick/candle store, the selected synthetic market and timeframe and
// the manual Touch / No Touch trade lifecycle. The DerivClient is the
// transport; this layer routes its messages into the store, builds a touch
// proposal, and tracks the contract from proposal → buy → settlement.
import { MarketStore, IMPORT_TICKS, HISTORY_PAGE } from './marketStore.js';
import { DIGIT_MARKETS } from './digits.js';
import { decimalsFor } from './symbols.js';
import { buildTouchProposal, buildMultiplierProposal, buildRiseFallProposal, buildDigitProposal, touchContract } from './contracts.js';
import { touchBoundsFromContracts } from './touch.js';
import { pendingHit, pendingSpec, validatePendingOrder } from './pendingOrders.js';
import { onTick } from './ticker.js';
import { CURRENCY, DEFAULT_STAKE } from './format.js';

const PROPOSAL_TIMEOUT = 8000;
const DESK_KEY = 'deriv_synth_desk';
const PENDING_KEY = 'deriv_pending_orders';

function readDesk() {
  try { const raw = localStorage.getItem(DESK_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
function writeDesk(v) {
  try { localStorage.setItem(DESK_KEY, JSON.stringify(v)); } catch (e) { /* storage may be blocked */ }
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
    this.pendingOrders = this._loadPending();
    this._pendingSeq = 0;
    this.trades = 0;
    this.wins = 0;
    this.losses = 0;
    this.pnl = 0;
    this.bestTrade = 0;
    this.worstTrade = 0;

    this.lastOrder = null;
    this._touchBounds = new Map();
    this._touchBoundsPending = new Set();
    this._lastTickAt = 0;
    this._watchdog = null;
    this._sendingTimeout = null;
    this._subscribed = new Set();
    this._marketErrors = 0;
    this._marketOnTrading = false;
    this._historyPages = new Map();

    this._listeners = {};
  }

  // ── event plumbing ──────────────────────────────────────────────────────
  on(evt, fn) { (this._listeners[evt] = this._listeners[evt] || []).push(fn); return this; }
  off(evt, fn) {
    const list = this._listeners[evt];
    if (!list) return this;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
    return this;
  }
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
    // The desk only charts the twelve digit markets, so only those are
    // subscribed. Importing 61 markets trips Deriv's ticks_history rate limit.
    const all = [this.selectedSymbol, ...DIGIT_MARKETS.filter(sym => sym !== this.selectedSymbol)];
    const pending = all.filter(sym => !this._subscribed.has(sym));
    if (!pending.length) return;
    pending.forEach(sym => this._subscribed.add(sym));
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
    if (saved.symbol && DIGIT_MARKETS.includes(saved.symbol)) this.selectedSymbol = saved.symbol;
    else { this.selectedSymbol = 'R_75'; this._saveDesk(); }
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

  // The venue's Touch duration range for a market, from `contracts_for`. The
  // first call kicks off the request and returns null; callers fall back to the
  // desk's own ladder until the catalogue arrives.
  touchBounds(symbol) {
    if (!symbol) return null;
    if (this._touchBounds.has(symbol)) return this._touchBounds.get(symbol);
    if (!this._touchBoundsPending.has(symbol) && this.client?.requestContractsFor) {
      this._touchBoundsPending.add(symbol);
      const reqId = this.client.requestContractsFor(symbol, msg => {
        this._touchBoundsPending.delete(symbol);
        if (!msg?.contracts_for) return; // transient error: retry on the next scan
        const bounds = touchBoundsFromContracts(msg.contracts_for);
        this._touchBounds.set(symbol, bounds);
        if (bounds) this.emit('state', this.snapshot());
      });
      if (reqId == null) this._touchBoundsPending.delete(symbol);
    }
    return null;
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
      pendingOrders: this.pendingOrders,
      pendingCount: this.pendingOrders.length,
      inFlight: this.activeContracts.size,
      proposalsInFlight: this.activeContracts.has('sending') || this.activeContracts.has('pending') ? 1 : 0,
      market: this.client?.marketHealth ? this.client.marketHealth() : null,
      ticks: this.store.tickCount(this.selectedSymbol),
      importTicks: IMPORT_TICKS,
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
      case 'sell': return this._onSell(msg);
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
    }
    this._scanPending(sym, price);
  }

  // ── manual Touch / No Touch ─────────────────────────────────────────────
  // `side` is 'touch' | 'no_touch'; `barrier` is an absolute price. The UI
  // derives it from spot so the number on screen is the number sent.
  placeTouch({ side, barrier, stake, duration, unit, symbol, source = 'manual', strategyKey = null, confidence = null, payout = null, prob = null, minEdge = null }) {
    if (!this.client?.auth) { this.log('[TRADE] Authorize first', 'e'); this.toast('Log in to place a trade', 'w'); return false; }
    if (this.activeContracts.has('sending') || this.activeContracts.has('pending')) {
      this.toast('A proposal is already in flight — wait a moment', 'w');
      return false;
    }
    const b = Number(barrier);
    if (!Number.isFinite(b)) { this.log('[TRADE] No barrier set', 'e'); return false; }
    const sym = symbol || this.selectedSymbol;
    const raw = buildTouchProposal({ side, barrier: b, stake, duration, unit, symbol: sym, currency: this.accountCurrency() });
    this.lastOrder = {
      kind: 'touch', contract: raw.contract_type, side, symbol: sym, barrier: b,
      duration: raw.duration, unit: raw.duration_unit, stake: raw.amount,
      source, strategyKey, confidence, payout, prob, minEdge,
    };
    this.log(`[TRADE] ${raw.contract_type} ${raw.currency} ${raw.amount.toFixed(2)} ${sym} ${raw.duration}${raw.duration_unit} @ ${raw.barrier}`, 't');
    this.activeContracts.set('sending', { time: Date.now() });
    this._sendProposal(raw);
    return true;
  }

  // ── manual Rise / Fall and Over / Under ─────────────────────────────────
  // Both settle on a tick duration, so there is no barrier (digits carry a
  // threshold digit) and no expiry clock.
  placeRiseFall({ side, stake, ticks, symbol, source = 'manual', strategyKey = null, confidence = null, payout = null }) {
    if (!this.client?.auth) { this.log('[TRADE] Authorize first', 'e'); this.toast('Log in to place a trade', 'w'); return false; }
    if (this.activeContracts.has('sending') || this.activeContracts.has('pending')) {
      this.toast('A proposal is already in flight — wait a moment', 'w');
      return false;
    }
    const amount = Number(stake);
    if (!Number.isFinite(amount) || amount <= 0) { this.log('[TRADE] Invalid stake', 'e'); return false; }
    const sym = symbol || this.selectedSymbol;
    const raw = buildRiseFallProposal({ side, stake: amount, ticks, symbol: sym, currency: this.accountCurrency() });
    this.lastOrder = {
      kind: 'risefall', contract: raw.contract_type, side, symbol: sym,
      stake: raw.amount, ticks: raw.duration,
      source, strategyKey, confidence, payout,
    };
    this.log(`[TRADE] ${raw.contract_type} ${raw.currency} ${raw.amount.toFixed(2)} ${sym} ${raw.duration}t`, 't');
    this.activeContracts.set('sending', { time: Date.now() });
    this._sendProposal(raw);
    return true;
  }

  placeDigit({ side, digit, stake, symbol, source = 'manual', strategyKey = null, confidence = null, payout = null }) {
    if (!this.client?.auth) { this.log('[TRADE] Authorize first', 'e'); this.toast('Log in to place a trade', 'w'); return false; }
    if (this.activeContracts.has('sending') || this.activeContracts.has('pending')) {
      this.toast('A proposal is already in flight — wait a moment', 'w');
      return false;
    }
    const amount = Number(stake);
    if (!Number.isFinite(amount) || amount <= 0) { this.log('[TRADE] Invalid stake', 'e'); return false; }
    const sym = symbol || this.selectedSymbol;
    let raw;
    try {
      raw = buildDigitProposal({ side, digit, stake: amount, symbol: sym, currency: this.accountCurrency() });
    } catch (e) {
      this.log(`[TRADE] ${e.message}`, 'e');
      return false;
    }
    this.lastOrder = {
      kind: 'digit', contract: raw.contract_type, side, digit: +raw.barrier, symbol: sym,
      stake: raw.amount, ticks: raw.duration,
      source, strategyKey, confidence, payout,
    };
    this.log(`[TRADE] ${raw.contract_type} ${raw.currency} ${raw.amount.toFixed(2)} ${sym} ${raw.duration}t barrier ${raw.barrier}`, 't');
    this.activeContracts.set('sending', { time: Date.now() });
    this._sendProposal(raw);
    return true;
  }

  // ── manual Multipliers ─────────────────────────────────────────────────
  // No expiry and no barrier: the trader chooses leverage and side, and the
  // position stays open until the stop-out or a manual close.
  placeMultiplier({ side, stake, multiplier, stopLoss, takeProfit, symbol }) {
    if (!this.client?.auth) { this.log('[TRADE] Authorize first', 'e'); this.toast('Log in to place a trade', 'w'); return false; }
    if (this.activeContracts.has('sending') || this.activeContracts.has('pending')) {
      this.toast('A proposal is already in flight — wait a moment', 'w');
      return false;
    }
    const amount = Number(stake);
    if (!Number.isFinite(amount) || amount <= 0) { this.log('[TRADE] Invalid stake', 'e'); return false; }
    const sym = symbol || this.selectedSymbol;
    const raw = buildMultiplierProposal({ side, stake: amount, multiplier, symbol: sym, currency: this.accountCurrency(), stopLoss, takeProfit });
    this.lastOrder = {
      kind: 'multiplier', contract: raw.contract_type, side, symbol: sym,
      stake: raw.amount, multiplier: +raw.multiplier,
      stopLoss: raw.limit_order?.stop_loss ?? null,
      takeProfit: raw.limit_order?.take_profit ?? null,
      limitOrder: raw.limit_order || null,
    };
    this.log(`[TRADE] ${raw.contract_type} ${raw.currency} ${raw.amount.toFixed(2)} ${sym} x${raw.multiplier}`, 't');
    this.activeContracts.set('sending', { time: Date.now() });
    this._sendProposal(raw);
    return true;
  }

  // ── pending multiplier entries ─────────────────────────────────────────
  // The venue has no pending-order API for Multipliers, so stop and limit
  // entries are held locally and a trigger cross places the market order.
  _loadPending() {
    try {
      const raw = localStorage.getItem(PENDING_KEY);
      const list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      return list
        .filter(o => o && pendingSpec(o.type) && Number.isFinite(+o.trigger))
        .map(o => ({ ...o, status: 'armed' }));
    } catch (e) { return []; }
  }

  _persistPending() {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(this.pendingOrders)); } catch (e) { /* storage may be blocked */ }
  }

  armPendingOrder({ type, trigger, stake, multiplier, source = 'manual', reason = null, symbol }) {
    if (!this.client?.auth) {
      this.toast('Trading socket is reconnecting — try again', 'w');
      return { ok: false, reason: 'Trading socket is reconnecting — try again.' };
    }
    const sym = symbol || this.selectedSymbol;
    const spot = this.store.lastPrice(sym);
    if (!Number.isFinite(spot)) {
      this.toast(`Waiting for the price feed on ${sym}`, 'w');
      return { ok: false, reason: `Waiting for the price feed on ${sym}.` };
    }
    const check = validatePendingOrder({ type, trigger, price: spot, pip: decimalsFor(sym) });
    if (!check.ok) { this.toast(check.reason, 'w'); return { ok: false, reason: check.reason }; }
    const amount = Number(stake);
    const order = {
      id: `P${Date.now()}${++this._pendingSeq}`,
      symbol: sym,
      type,
      side: check.side,
      trigger: check.trigger,
      stake: Number.isFinite(amount) && amount > 0 ? amount : DEFAULT_STAKE,
      multiplier: Math.max(1, Math.round(Number(multiplier) || 100)),
      status: 'armed',
      source,
      reason,
      createdAt: Date.now(),
    };
    this.pendingOrders = [...this.pendingOrders, order];
    this._persistPending();
    this.log(`[PENDING] ${check.spec.label} ${sym} @ ${order.trigger}`, 'i');
    this.toast(`${check.spec.label} armed at ${order.trigger}`, 'info');
    this.emit('state', this.snapshot());
    return { ok: true, order };
  }

  cancelPendingOrder(id) {
    const order = this.pendingOrders.find(o => String(o.id) === String(id));
    if (!order) return false;
    this.pendingOrders = this.pendingOrders.filter(o => String(o.id) !== String(id));
    this._persistPending();
    this.log(`[PENDING] Cancelled ${pendingSpec(order.type)?.label || 'order'} ${order.symbol}`, 'i');
    this.toast('Pending order cancelled', 'info');
    this.emit('state', this.snapshot());
    return true;
  }

  _scanPending(sym, price) {
    if (!this.pendingOrders.length) return;
    let changed = false;
    for (const order of this.pendingOrders.slice()) {
      if (order.symbol !== sym || order.status !== 'armed') continue;
      if (!pendingHit(order, price)) continue;
      // Stay armed while the socket is down or a proposal is in flight; the
      // next tick retries.
      if (!this.client?.auth) continue;
      if (this.activeContracts.has('sending') || this.activeContracts.has('pending')) continue;
      if (!this.placeMultiplier({ side: order.side, stake: order.stake, multiplier: order.multiplier, symbol: order.symbol })) continue;
      this.pendingOrders = this.pendingOrders.filter(o => o.id !== order.id);
      changed = true;
      this.log(`[PENDING] ${pendingSpec(order.type)?.label} fired ${order.symbol} @ ${price}`, 's');
      this.toast(`${pendingSpec(order.type)?.label} fired on ${order.symbol}`, 'info');
    }
    if (changed) {
      this._persistPending();
      this.emit('state', this.snapshot());
    }
  }

  // Multipliers have no expiry, so the trader exits with a market sell. The
  // venue's open-contract stream then settles the P&L as usual.
  closePosition(contractId) {
    if (!this.client?.auth) { this.toast('Log in to close a position', 'w'); return false; }
    const pos = this.positions.find(x => String(x.id) === String(contractId));
    if (!pos || pos.kind !== 'multiplier') return false;
    if (!this.client.send({ sell: pos.id, price: 0 })) {
      this.toast('Trading socket is not open', 'w');
      return false;
    }
    this.log(`[SELL] Close requested for #${pos.id} ${pos.symbol}`, 'i');
    return true;
  }

  _onSell(msg) {
    if (msg.error) {
      this.log(`[SELL] ${msg.error.message}`, 'e');
      this.toast(`Close rejected: ${msg.error.message}`, 'w');
      return;
    }
    if (msg.sell?.contract_id) this.log(`[SELL] #${msg.sell.contract_id} sent`, 'i');
  }

  _sendProposal(fields) {
    const { limit_order, ...proposalFields } = fields;
    const ok = this.client?.send({ proposal: 1, ...proposalFields });
    if (!ok) {
      this.activeContracts.delete('sending');
      this.log('[TRADE] WS not open', 'e');
      this.emit('proposal-error', { error: { message: 'Trading socket is not open' }, order: this.lastOrder });
      return;
    }
    if (this._sendingTimeout) clearTimeout(this._sendingTimeout);
    this._sendingTimeout = setTimeout(() => {
      this.activeContracts.delete('sending');
      this.log(`[TRADE] Proposal timed out (no response in ${PROPOSAL_TIMEOUT / 1000}s)`, 'w');
      this.emit('proposal-error', { error: { message: 'Proposal timed out' }, order: this.lastOrder });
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
      this.emit('proposal-error', { error: msg.error || { message: reason }, order: this.lastOrder });
      return;
    }
    const p = msg.proposal;
    this.activeContracts.delete('sending');
    if (this.activeContracts.has('pending')) { this.log('[PROP] Buy already in flight — skip duplicate', 'w'); return; }
    // The venue's quote is authoritative. Record the real multiple on the
    // order so the book and the autopilot learn from the price actually paid.
    const ask = +p.ask_price;
    const total = +p.payout;
    const multiple = ask > 0 && total > 0 ? total / ask : null;
    if (this.lastOrder?.source === 'autopilot' && multiple != null
      && Number.isFinite(+this.lastOrder.minEdge) && Number.isFinite(+this.lastOrder.prob)) {
      const ev = +this.lastOrder.prob * multiple - 1;
      if (ev < +this.lastOrder.minEdge) {
        const gate = (+this.lastOrder.minEdge * 100).toFixed(0);
        this.log(`[PROP] Quote EV ${(ev * 100).toFixed(1)}% below the ${gate}% gate — skipped`, 'w');
        this.toast(`Quote edge too thin (${(ev * 100).toFixed(1)}%)`, 'w');
        this.emit('proposal-error', {
          error: { message: `Quote EV ${(ev * 100).toFixed(1)}% below the ${gate}% gate` },
          order: this.lastOrder,
        });
        return;
      }
    }
    if (this.lastOrder && multiple != null) this.lastOrder.payout = +multiple.toFixed(3);
    this.activeContracts.set('pending', { id: p.id, price: p.ask_price, time: Date.now() });
    if (!this.client?.buy(p.id, p.ask_price, this.lastOrder?.limitOrder)) this.log('[PROP] WS not open for buy', 'e');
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
      kind: o.kind || (String(o.contract || b.contract_type).startsWith('MULT') ? 'multiplier' : 'touch'),
      contractType: o.contract || b.contract_type || 'TOUCH',
      symbol: sym,
      stake: b.buy_price,
      barrier: o.barrier ?? null,
      digit: o.digit ?? null,
      ticks: o.ticks ?? null,
      duration: o.duration, unit: o.unit,
      multiplier: o.multiplier ?? null,
      source: o.source || 'manual',
      strategyKey: o.strategyKey || null,
      confidence: o.confidence ?? null,
      payout: o.payout ?? null,
      side: o.side ?? null,
      profit: 0,
      status: 'open',
      openedAt: Date.now(),
      decimals: decimalsFor(sym),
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

    this.reports = [{
      id: c.contract_id,
      contract: pos?.contractType || this.lastOrder?.contract || 'TOUCH',
      symbol,
      stake: pos?.stake ?? this.lastOrder?.stake ?? 0,
      profit,
      won,
      balance: this.client?.balance ?? 0,
      currency: cur,
      source: pos?.source || this.lastOrder?.source || 'manual',
      strategyKey: pos?.strategyKey || this.lastOrder?.strategyKey || null,
      confidence: pos?.confidence ?? this.lastOrder?.confidence ?? null,
      payout: pos?.payout ?? this.lastOrder?.payout ?? null,
      side: pos?.side || this.lastOrder?.side || null,
      digit: pos?.digit ?? this.lastOrder?.digit ?? null,
      duration: pos?.duration ?? this.lastOrder?.duration ?? null,
      unit: pos?.unit ?? this.lastOrder?.unit ?? null,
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
    const orderInFlight = this.activeContracts.has('sending') || this.activeContracts.has('pending');
    this.activeContracts.delete('sending');
    this.activeContracts.delete('pending');
    if (msg.error) {
      const text = msg.error.message || JSON.stringify(msg.error);
      this.log(`[API] ${text}`, 'e');
      this.toast(text, 'w');
      if (orderInFlight) this.emit('proposal-error', { error: msg.error, order: this.lastOrder });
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
