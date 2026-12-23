// Broker bridge for the APEX workspace.
//
// Market data stays on the public `marketFeed` socket. This class owns only the
// authenticated Deriv trading socket: login, account selection, balance,
// Touch / No Touch proposals, buys and open-contract settlement.

import { DerivClient, pickAccount, isDemoAccount } from '../../lib/derivClient.js';
import { beginOAuth, ensureAccessToken, readOAuthSession, clearOAuthSession } from '../../lib/oauth.js';
import { buildTouchProposal, buildRiseFallProposal, buildMultiplierProposal } from '../../lib/contracts.js';
import { touchBoundsFromContracts } from '../../lib/touch.js';

const TOKEN_KEY = 'deriv_token';
const PROPOSAL_TIMEOUT = 12000;

export function formatTouchBarrier({ barrier, symbol = '', spot = null, direction = null, decimals = null, market = null, unit = 'm', duration = 5 }) {
  const b = Number(barrier);
  const s = Number(spot);
  const isSynthetic = market === 'synthetic_index' || (!market && /^(R_|1HZ|JD|BOOM|CRASH|stpRNG|WLDE|WLD|RB|BEAR|BULL)/i.test(String(symbol || '')));
  const unitSec = unit === 's' ? 1 : unit === 'h' ? 3600 : unit === 'd' ? 86400 : 60;
  const under24h = (Number(duration) || 5) * unitSec < 86400;
  const prec = Number.isInteger(decimals) && decimals >= 0 && decimals <= 8 ? decimals : null;
  const useRelative = under24h && !isSynthetic && market != null && Number.isFinite(s) && s > 0 && Number.isFinite(b);

  if (useRelative) {
    const diff = b - s;
    const sign = direction === 'below' ? '-' : direction === 'above' ? '+' : (diff < 0 ? '-' : '+');
    const abs = Math.abs(diff);
    const formatted = prec != null ? abs.toFixed(prec) : String(Number(abs.toFixed(6)));
    return `${sign}${formatted}`;
  }
  if (!Number.isFinite(b)) return String(barrier ?? '');
  return prec != null ? b.toFixed(prec) : String(b);
}

function readToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}
function writeToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* storage can be blocked */ }
}

function accountView(accounts) {
  return (accounts || []).map(a => ({
    id: a.account,
    currency: a.currency || 'USD',
    isDemo: isDemoAccount(a),
    balance: Number(a.balance) || 0,
  }));
}

export class DerivBroker {
  constructor() {
    this.handlers = new Set();
    this.history = [];
    this.positions = [];
    this._lastOrder = null;
    this._sending = false;
    this._boundsCache = new Map();
    this._restoring = false;
    this._proposalTimer = null;
    this._buyTimer = null;
    this._orderResult = null;
    this._proposalAttempts = 0;
    this._currencyCode = 'USD';
    this._accounts = [];
    this.state = {
      status: 'idle',
      loggedIn: false,
      auth: false,
      accountId: null,
      accountType: 'demo',
      currency: 'USD',
      balance: 0,
      accounts: [],
      error: '',
      lastOrder: null,
      positions: [],
    };
    this.client = this._makeClient();
  }

  _makeClient() {
    const client = new DerivClient();
    // APEX already owns the public market socket. The broker only needs the
    // authenticated trading socket and its balance stream.
    client.connectMarket = () => {};
    client.connectMarketAux = () => {};
    client.on('message', msg => this._onMessage(msg));
    client.on('authorized', event => this._onAuthorized(event));
    client.on('accounts', accounts => {
      this._accounts = accounts || [];
      this._set({ accounts: accountView(this._accounts) });
    });
    client.on('log', entry => this._log(entry.t || String(entry), entry.k));
    client.on('close', () => {
      this._set({ auth: false, status: this.state.loggedIn ? 'reconnecting' : 'idle' });
    });
    client.on('market-error', () => {});
    return client;
  }

  subscribe(fn) {
    this.handlers.add(fn);
    fn(this.state);
    return () => this.handlers.delete(fn);
  }

  _emit(event, payload) {
    for (const fn of this.handlers) {
      try { fn(this.state, event, payload); } catch { /* a bad subscriber must not break the broker */ }
    }
  }

  _set(patch, event = null) {
    this.state = { ...this.state, ...patch, positions: this.positions };
    this._emit(event, patch);
  }

  _log(text, kind = 'i') {
    this.history = [{ t: text, k: kind, at: Date.now() }, ...this.history].slice(0, 120);
    this._emit('log', { text, kind });
  }

  _currency() {
    const acc = this._accounts.find(a => a.account === this.client.accountId);
    return acc?.currency || this._currencyCode || 'USD';
  }

  // ── connection ──────────────────────────────────────────────────────────
  async connectOAuth(mode = 'login') {
    this._set({ status: 'connecting', error: '' });
    await beginOAuth(mode);
  }

  async connectToken(token) {
    const trimmed = String(token || '').trim();
    if (!trimmed) throw new Error('Paste a Deriv API token first');
    this._set({ status: 'connecting', error: '' });
    try {
      await this.client.authorize(trimmed, { authMode: 'pat' });
      writeToken(trimmed);
      this._set({ loggedIn: true, status: 'connected', error: '' });
    } catch (err) {
      this._set({ status: 'error', error: err.message || 'Could not connect to Deriv' });
      throw err;
    }
  }

  async restore() {
    if (this._restoring || this.state.auth) return;
    this._restoring = true;
    try {
      const session = readOAuthSession();
      if (session?.access_token) {
        try {
          const token = await ensureAccessToken();
          if (!token) return;
          await this.client.authorize(token, { authMode: 'oauth', tokenProvider: ensureAccessToken });
          this._set({ loggedIn: true, status: 'connected' });
        } catch (err) {
          this._set({ status: 'error', error: err.message || 'Could not restore the Deriv session' });
        }
        return;
      }
      const token = readToken();
      if (token) {
        try {
          await this.client.authorize(token, { authMode: 'pat' });
          this._set({ loggedIn: true, status: 'connected' });
        } catch (err) {
          this._set({ status: 'error', error: err.message || 'Could not restore the Deriv session' });
        }
      }
    } finally {
      this._restoring = false;
    }
  }

  logout() {
    this._clearProposalTimer();
    this._sending = false;
    this._finishOrder({ ok: false, error: 'Disconnected' });
    try { this.client.close(); } catch { /* already closed */ }
    clearOAuthSession();
    writeToken('');
    this._accounts = [];
    this.positions = [];
    this._lastOrder = null;
    this.client = this._makeClient();
    this.state = {
      status: 'idle', loggedIn: false, auth: false, accountId: null,
      accountType: 'demo', currency: 'USD', balance: 0, accounts: [],
      error: '', lastOrder: null, positions: [],
    };
    this._log('Disconnected from Deriv', 'i');
    this._emit('logout');
  }

  async switchAccount(id) {
    try {
      await this.client.switchAccount(id);
      this._set({ error: '' });
    } catch (err) {
      this._set({ error: err.message });
      throw err;
    }
  }

  async switchAccountType(type) {
    const account = pickAccount(this._accounts, type);
    if (!account) throw new Error(`No ${type} account is available on this login`);
    await this.switchAccount(account.account);
  }

  async topUpDemo(amount) {
    const balance = await this.client.topUpDemo(amount);
    this._set({ balance });
    return balance;
  }

  _onAuthorized(event) {
    this._currencyCode = this._currency();
    const accountChanged = !!(this.state.accountId && event.accountId && event.accountId !== this.state.accountId);
    if (accountChanged) {
      this.positions = [];
      this._lastOrder = null;
    }
    this._set({
      status: 'connected',
      loggedIn: true,
      auth: true,
      accountId: event.accountId || this.client.accountId,
      accountType: event.accountType || this.client.accountType,
      balance: Number(event.balance ?? this.client.balance) || 0,
      currency: this._currency(),
      accounts: accountView(this._accounts),
      protocol: this.client._wsProtocol || 'v4',
      lastOrder: this._lastOrder,
      error: '',
    }, 'authorized');
    this._log(`Connected ${event.accountId} (${event.accountType})`, 's');
    for (const position of this.openPositions()) {
      this.client.send({ proposal_open_contract: 1, contract_id: position.id, subscribe: 1 });
    }
  }

  // ── quotes and orders ───────────────────────────────────────────────────
  getTouchBounds(symbol) {
    if (!symbol) return Promise.resolve(null);
    const cached = this._boundsCache.get(symbol);
    if (cached && Date.now() - cached.at < 15 * 60 * 1000) return Promise.resolve(cached.bounds);
    return new Promise(resolve => {
      if (!this.client?.requestContractsFor) { resolve(null); return; }
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(cached?.bounds || null);
      }, 6000);
      timer.unref?.();
      const id = this.client.requestContractsFor(symbol, msg => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (msg?.error || !msg?.contracts_for) { resolve(cached?.bounds || null); return; }
        const bounds = touchBoundsFromContracts(msg.contracts_for);
        this._boundsCache.set(symbol, { at: Date.now(), bounds });
        resolve(bounds);
      });
      if (id == null) {
        settled = true;
        clearTimeout(timer);
        resolve(cached?.bounds || null);
      }
    });
  }

  cachedTouchBounds(symbol) {
    return this._boundsCache.get(symbol)?.bounds || null;
  }

  quoteTouch(fields) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const { spot, direction, decimals, market, ...rest } = fields || {};
      const formattedBarrier = rest.barrier != null
        ? formatTouchBarrier({
          barrier: rest.barrier,
          symbol: rest.underlying_symbol || rest.symbol || '',
          spot,
          direction,
          decimals,
          market,
          unit: rest.duration_unit || 'm',
          duration: rest.duration || 5,
        })
        : rest.barrier;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('Quote timed out'));
      }, PROPOSAL_TIMEOUT);
      timer.unref?.();
      const id = this.client.requestProposal({
        amount: 1,
        basis: 'stake',
        currency: this.state.currency || 'USD',
        ...rest,
        ...(formattedBarrier != null ? { barrier: formattedBarrier } : {}),
      }, msg => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (msg.error) reject(new Error(msg.error.message || msg.error.code || 'Proposal rejected'));
        else resolve(msg.proposal);
      });
      if (id == null) {
        settled = true;
        clearTimeout(timer);
        reject(new Error('Trading socket is not open'));
      }
    });
  }

  placeTouch({
    side, barrier, stake, duration, unit, symbol,
    source = 'manual', signal = null, prob = null, minEdge = null,
    spot = null, direction = null, decimals = null, market = null,
    barrierPct = null, barrierDecimals = null, seconds = null,
    alternatives = [], rules = null, tickSeconds = 1, onResult = null,
  }) {
    if (!this.state.auth) throw new Error('Connect a Deriv account first');
    if (this._sending) throw new Error('A proposal is already in flight');
    const currency = this.state.currency || 'USD';
    const raw = buildTouchProposal({ side, barrier, stake, duration, unit, symbol, currency });
    raw.barrier = formatTouchBarrier({
      barrier: raw.barrier, symbol, spot, direction, decimals, market,
      unit: raw.duration_unit, duration: raw.duration,
    });
    this._orderResult = typeof onResult === 'function' ? onResult : null;
    this._proposalAttempts = 0;
    this._lastOrder = {
      ...raw,
      kind: 'touch',
      tradeType: 'touch',
      side,
      barrier: Number(barrier),
      barrierSent: raw.barrier,
      market: market || null,
      symbol,
      duration: raw.duration,
      unit: raw.duration_unit,
      source,
      signal,
      prob,
      minEdge,
      spot: Number(spot) > 0 ? Number(spot) : null,
      direction: direction === 'below' ? 'below' : direction === 'above' ? 'above' : null,
      barrierPct: Number(barrierPct) > 0 ? Number(barrierPct) : null,
      barrierDecimals: Number.isInteger(barrierDecimals) ? barrierDecimals : null,
      seconds: Number(seconds) > 0 ? Number(seconds) : null,
      alternatives: Array.isArray(alternatives) ? alternatives.slice(0, 12) : [],
      rules,
      tickSeconds,
      placedAt: Date.now(),
    };
    this._sending = true;
    this._set({ status: 'trading', lastOrder: this._lastOrder, error: '' });
    this._log(`Proposal ${raw.contract_type} ${raw.amount.toFixed(2)} ${currency} ${symbol} ${raw.duration}${raw.duration_unit} @ ${raw.barrier}`, 't');
    if (!this._sendProposal()) {
      this._sending = false;
      this._set({ status: 'connected', error: 'Trading socket is not open' });
      this._finishOrder({ ok: false, error: 'Trading socket is not open', order: this._lastOrder });
      throw new Error('Trading socket is not open');
    }
    return this._lastOrder;
  }

  placeRiseFall({
    side, stake, duration, unit = 't', symbol,
    source = 'manual', signal = null, prob = null, minEdge = null, onResult = null,
  }) {
    if (!this.state.auth) throw new Error('Connect a Deriv account first');
    if (this._sending) throw new Error('A proposal is already in flight');
    const currency = this.state.currency || 'USD';
    const raw = buildRiseFallProposal({ side, stake, duration, unit, symbol, currency });
    this._orderResult = typeof onResult === 'function' ? onResult : null;
    this._proposalAttempts = 0;
    this._lastOrder = {
      ...raw,
      kind: 'risefall',
      tradeType: 'risefall',
      side,
      direction: side,
      symbol,
      duration: raw.duration,
      unit: raw.duration_unit,
      source,
      signal,
      prob,
      minEdge,
      placedAt: Date.now(),
    };
    this._sending = true;
    this._set({ status: 'trading', lastOrder: this._lastOrder, error: '' });
    this._log(`Proposal ${raw.contract_type} ${raw.amount.toFixed(2)} ${currency} ${symbol} ${raw.duration}${raw.duration_unit}`, 't');
    if (!this._sendProposal()) {
      this._sending = false;
      this._set({ status: 'connected', error: 'Trading socket is not open' });
      this._finishOrder({ ok: false, error: 'Trading socket is not open', order: this._lastOrder });
      throw new Error('Trading socket is not open');
    }
    return this._lastOrder;
  }

  placeMultiplier({
    side, stake, multiplier, stopLoss = null, takeProfit = null, symbol,
    source = 'manual', signal = null, prob = null, onResult = null,
  }) {
    if (!this.state.auth) throw new Error('Connect a Deriv account first');
    if (this._sending) throw new Error('A proposal is already in flight');
    const currency = this.state.currency || 'USD';
    const raw = buildMultiplierProposal({ side, stake, multiplier, symbol, currency, stopLoss, takeProfit });
    this._orderResult = typeof onResult === 'function' ? onResult : null;
    this._proposalAttempts = 0;
    this._lastOrder = {
      ...raw,
      kind: 'multiplier',
      tradeType: 'multiplier',
      side,
      direction: side,
      symbol,
      multiplier: Number(raw.multiplier),
      stopLoss: raw.limit_order?.stop_loss ?? null,
      takeProfit: raw.limit_order?.take_profit ?? null,
      source,
      signal,
      prob,
      placedAt: Date.now(),
    };
    this._sending = true;
    this._set({ status: 'trading', lastOrder: this._lastOrder, error: '' });
    this._log(`Proposal ${raw.contract_type} ${raw.amount.toFixed(2)} ${currency} ${symbol} x${raw.multiplier}`, 't');
    if (!this._sendProposal()) {
      this._sending = false;
      this._set({ status: 'connected', error: 'Trading socket is not open' });
      this._finishOrder({ ok: false, error: 'Trading socket is not open', order: this._lastOrder });
      throw new Error('Trading socket is not open');
    }
    return this._lastOrder;
  }

  closePosition(contractId) {
    if (!this.state.auth) throw new Error('Connect a Deriv account first');
    const position = this.positions.find(p => String(p.id) === String(contractId));
    if (!position || position.kind !== 'multiplier' || position.status !== 'open') {
      throw new Error('Only an open multiplier position can be closed');
    }
    if (!this.client.send({ sell: position.id, price: 0 })) throw new Error('Trading socket is not open');
    this._log(`Close requested for #${position.id} ${position.symbol}`, 'i');
    return true;
  }

  _buildProposal(order) {
    const currency = this.state.currency || 'USD';
    if (order.kind === 'risefall') {
      return buildRiseFallProposal({
        side: order.direction,
        stake: order.amount,
        duration: order.duration,
        unit: order.unit,
        symbol: order.symbol,
        currency,
      });
    }
    if (order.kind === 'multiplier') {
      return buildMultiplierProposal({
        side: order.direction,
        stake: order.amount,
        multiplier: order.multiplier,
        symbol: order.symbol,
        currency,
        stopLoss: order.stopLoss,
        takeProfit: order.takeProfit,
      });
    }
    return buildTouchProposal({
      side: order.side,
      barrier: formatTouchBarrier({
        barrier: order.barrier,
        symbol: order.symbol,
        spot: order.spot,
        direction: order.direction,
        decimals: order.barrierDecimals,
        market: order.market,
        unit: order.unit,
        duration: order.duration,
      }),
      stake: order.amount,
      duration: order.duration,
      unit: order.unit,
      symbol: order.symbol,
      currency,
    });
  }

  _sendProposal() {
    const order = this._lastOrder;
    if (!order) return false;
    const raw = this._buildProposal(order);
    const next = { ...order, ...raw, duration: raw.duration ?? order.duration, unit: raw.duration_unit ?? order.unit };
    if (!order.kind || order.kind === 'touch') {
      next.barrier = order.barrier;
      next.barrierSent = raw.barrier;
    }
    this._lastOrder = next;
    const sent = this.client.send({ proposal: 1, ...raw });
    if (!sent) return false;
    this._clearProposalTimer();
    this._proposalTimer = setTimeout(() => {
      if (!this._sending) return;
      this._sending = false;
      this._set({ status: 'connected', error: 'Proposal timed out' });
      this._log('Proposal timed out', 'e');
      this._finishOrder({ ok: false, error: 'Proposal timed out', order: this._lastOrder });
    }, PROPOSAL_TIMEOUT);
    this._proposalTimer.unref?.();
    return true;
  }

  _finishOrder(result) {
    const callback = this._orderResult;
    this._orderResult = null;
    if (!callback) return;
    try { callback(result); } catch { /* a bad subscriber must not break the broker */ }
  }

  _retryProposal(msg) {
    const order = this._lastOrder;
    if (!order || (order.kind && order.kind !== 'touch') || this._proposalAttempts >= 3) return false;
    const text = msg.error?.message || msg.error?.code || '';
    const field = msg.error?.details?.field || '';
    const barrierIssue = field === 'barrier' || /barrier|offers no return/i.test(text);
    const durationIssue = field === 'duration' || /duration|expir|trading day|contract may not expire/i.test(text);
    let next = { ...order };

    if (barrierIssue && order.spot && order.barrierPct && order.direction) {
      const pct = Math.min(2, Math.max(order.barrierPct * 1.5, order.barrierPct + 0.05));
      const distance = order.spot * pct / 100;
      const decimals = Number.isInteger(order.barrierDecimals) ? order.barrierDecimals : 2;
      next.barrierPct = +pct.toFixed(3);
      next.barrier = +(order.direction === 'below' ? order.spot - distance : order.spot + distance).toFixed(decimals);
    } else if (durationIssue && order.alternatives.length) {
      const index = order.alternatives.findIndex(a => a.unit === order.unit && Number(a.duration) === Number(order.duration));
      const currentSeconds = index >= 0 ? Number(order.alternatives[index].seconds) || 0 : Number(order.seconds) || 0;
      const alternative = order.alternatives.slice(index + 1).find(a => Number(a.seconds) > currentSeconds);
      if (!alternative) return false;
      next = { ...next, duration: alternative.duration, unit: alternative.unit, duration_unit: alternative.unit, seconds: alternative.seconds };
    } else {
      return false;
    }

    this._proposalAttempts += 1;
    this._lastOrder = next;
    this._sending = true;
    this._set({ status: 'trading', lastOrder: next, error: '' });
    this._log(`Retrying proposal ${next.duration}${next.unit} @ ${next.barrier} after: ${text}`, 'w');
    if (this._sendProposal()) return true;
    this._sending = false;
    return false;
  }

  _clearProposalTimer() {
    if (this._proposalTimer) {
      clearTimeout(this._proposalTimer);
      this._proposalTimer = null;
    }
    if (this._buyTimer) {
      clearTimeout(this._buyTimer);
      this._buyTimer = null;
    }
  }

  _onMessage(msg) {
    if (!msg || msg.msg_type === 'ping' || msg.msg_type === 'pong') return;
    if (msg.msg_type === 'balance' && msg.balance) {
      const balance = Number(msg.balance.balance) || 0;
      this.client.balance = balance;
      this._set({ balance, currency: msg.balance.currency || this.state.currency });
      return;
    }
    if (msg.msg_type === 'proposal') return this._onProposal(msg);
    if (msg.msg_type === 'buy') return this._onBuy(msg);
    if (msg.msg_type === 'proposal_open_contract') return this._onContract(msg.proposal_open_contract);
    if (msg.msg_type === 'sell') return this._onSell(msg);
    if (msg.msg_type === 'error' || (msg.error && !msg.msg_type)) {
      const text = msg.error?.message || msg.error?.code || 'Deriv error';
      if (msg.echo_req?.proposal) return this._onProposal(msg);
      if (msg.echo_req?.buy) return this._onBuy(msg);
      this._log(text, 'e');
      this._set({ error: text, status: this.state.auth ? 'connected' : 'error' });
    }
  }

  _onProposal(msg) {
    this._clearProposalTimer();
    this._sending = false;
    if (msg.error || !msg.proposal) {
      if (this._retryProposal(msg)) return;
      const text = msg.error?.message || 'Proposal rejected';
      const code = msg.error?.code || null;
      const field = msg.error?.details?.field || null;
      this._set({ status: 'connected', error: text });
      this._log(`Proposal rejected: ${text}`, 'e');
      this._emit('proposal-error', { message: text, code, field, order: this._lastOrder });
      this._finishOrder({ ok: false, error: text, code, field, order: this._lastOrder });
      return;
    }
    const p = msg.proposal;
    const ask = Number(p.ask_price) || 0;
    const payout = Number(p.payout) || 0;
    const order = {
      ...this._lastOrder,
      proposalId: p.id,
      askPrice: ask,
      payout,
      multiple: ask > 0 ? payout / ask : null,
    };
    this._lastOrder = order;
    this._set({ lastOrder: order, status: 'trading' });
    this._emit('quote', order);

    const hasProb = order.prob != null && order.prob !== '' && Number.isFinite(Number(order.prob));
    const hasMinEdge = order.minEdge != null && order.minEdge !== '' && Number.isFinite(Number(order.minEdge));
    if (hasProb && hasMinEdge && order.multiple != null) {
      const ev = Number(order.prob) * order.multiple - 1;
      const gate = Number(order.minEdge);
      if (ev < gate) {
        const text = `Quote edge ${(ev * 100).toFixed(1)}% is below the ${(gate * 100).toFixed(0)}% gate`;
        this._set({ status: 'connected', error: text });
        this._log(text, 'w');
        this._emit('proposal-error', { message: text, field: 'quote', order });
        this._finishOrder({ ok: false, error: text, field: 'quote', order });
        return;
      }
    }

    this._sending = true;
    this._buyTimer = setTimeout(() => {
      if (!this._sending) return;
      this._sending = false;
      this._set({ status: 'connected', error: 'Buy response timed out' });
      this._log('Buy response timed out', 'e');
      this._finishOrder({ ok: false, error: 'Buy response timed out', order: this._lastOrder });
    }, PROPOSAL_TIMEOUT);
    this._buyTimer.unref?.();
    try {
      const maxPrice = ask > 0 ? +Math.max(ask, Number(order.amount) || 0).toFixed(2) : Number(order.amount) || 0;
      const sent = this.client.buy(p.id, maxPrice);
      if (sent === false) {
        this._clearProposalTimer();
        this._sending = false;
        const text = 'Trading socket is not open';
        this._set({ status: 'connected', error: text });
        this._log(`Buy failed: ${text}`, 'e');
        this._emit('buy-error', { message: text, order });
        this._finishOrder({ ok: false, error: text, order });
      }
    } catch (err) {
      this._clearProposalTimer();
      this._sending = false;
      const text = err.message || 'Could not send the buy';
      this._set({ status: 'connected', error: text });
      this._log(`Buy failed: ${text}`, 'e');
      this._finishOrder({ ok: false, error: text, order: this._lastOrder });
    }
  }

  _onBuy(msg) {
    this._clearProposalTimer();
    this._sending = false;
    if (msg.error || !msg.buy) {
      const text = msg.error?.message || 'Buy rejected';
      this._set({ status: 'connected', error: text });
      this._log(`Buy rejected: ${text}`, 'e');
      this._emit('buy-error', { message: text, order: this._lastOrder });
      this._finishOrder({ ok: false, error: text, order: this._lastOrder });
      return;
    }
    const b = msg.buy;
    const order = this._lastOrder || {};
    const position = {
      id: b.contract_id,
      kind: order.kind || 'touch',
      tradeType: order.tradeType || order.kind || 'touch',
      contractType: b.contract_type || order.contract_type || 'ONETOUCH',
      symbol: order.symbol || b.underlying_symbol || '',
      side: order.side || '',
      barrier: order.barrier ?? null,
      stake: Number(b.buy_price) || Number(order.amount) || 0,
      payout: Number(order.payout) || null,
      duration: order.duration ?? null,
      unit: order.unit ?? null,
      multiplier: order.multiplier ?? null,
      stopLoss: order.stopLoss ?? null,
      takeProfit: order.takeProfit ?? null,
      source: order.source || 'manual',
      signal: order.signal || null,
      status: 'open',
      profit: 0,
      openedAt: Date.now(),
      closedAt: null,
      exitSpot: null,
    };
    this.positions = [position, ...this.positions].slice(0, 40);
    this._set({ status: 'connected', error: '' }, 'bought');
    this._log(`Bought #${b.contract_id} ${position.contractType} on ${position.symbol}`, 's');
    this._finishOrder({ ok: true, position, order });
    if (!this.client.send({ proposal_open_contract: 1, contract_id: b.contract_id, subscribe: 1 })) {
      this._log(`Could not subscribe to #${b.contract_id}; settlement will not update`, 'w');
    }
  }

  _onContract(c) {
    if (!c || !c.contract_id) return;
    const index = this.positions.findIndex(p => p.id === c.contract_id);
    if (index < 0) return;
    const current = this.positions[index];
    const closed = c.status === 'won' || c.status === 'lost' || c.is_sold === 1;
    const next = {
      ...current,
      profit: Number(c.profit) || 0,
      status: closed ? (c.status || 'closed') : 'open',
      exitSpot: c.exit_tick ?? c.exit_spot ?? current.exitSpot,
      closedAt: closed ? Date.now() : current.closedAt,
    };
    this.positions = this.positions.map((p, i) => (i === index ? next : p));
    if (closed) {
      this._set({ status: 'connected', error: '' }, 'settled');
      this._log(`Settled #${c.contract_id}: ${next.status} ${next.profit >= 0 ? '+' : ''}${next.profit.toFixed(2)}`, next.profit >= 0 ? 's' : 'w');
    } else {
      this._set({}, 'contract');
    }
  }

  _onSell(msg) {
    if (msg.error) this._log(`Close rejected: ${msg.error.message}`, 'e');
    else this._log(`Close sent #${msg.sell?.contract_id || ''}`, 'i');
  }

  openPositions() {
    return this.positions.filter(p => p.status === 'open');
  }

  dispose() {
    this._clearProposalTimer();
    try { this.client.close(); } catch { /* already closed */ }
    this.handlers.clear();
  }
}
