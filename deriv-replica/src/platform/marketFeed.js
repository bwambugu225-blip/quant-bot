// Public Deriv market feed. No auth, no trading, no app id: the public socket
// streams active symbols, candles and ticks for the charting workspace.
//
// The feed keeps one server subscription per symbol/timeframe and fans it out to
// every local listener, so the chart, the watchlist and the multi-TF scanner can
// share a stream without multiplying the venue's request rate.
import { barFromOhlc, decimalsFromPip, toBar, toBars, weekly } from './candles.js';
import { timeframe } from './periods.js';
import { tickSecondsFor, tradeRulesFromContracts } from '../lib/touch.js';

export const PUBLIC_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class MarketFeed {
  constructor(url = PUBLIC_WS) {
    this.url = url;
    this.ws = null;
    this.state = 'idle';
    this.rid = 0;
    this.pending = new Map();
    this.subs = new Map();
    this.candleSubs = new Map();
    this.tickSubs = new Map();
    this.candleCache = new Map();
    this.contractCache = new Map();
    this.symbols = [];
    this.symbolMap = new Map();
    this.handlers = new Map();
    this.openWaiters = [];
    this.outbox = [];
    this.attempts = 0;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.lastMessageAt = 0;
    this.connectedAt = 0;
    this.latency = null;
    this.closing = false;
  }

  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(fn);
    return () => this.handlers.get(event)?.delete(fn);
  }

  emit(event, payload) {
    for (const fn of this.handlers.get(event) || []) {
      try { fn(payload); } catch (e) { console.error('[feed]', e); }
    }
  }

  connect() {
    if (this.closing) return;
    if (this.ws && (this.state === 'open' || this.state === 'connecting')) return;
    this.state = 'connecting';
    this.emit('state', this.status());
    try {
      this.ws = new WebSocket(this.url);
    } catch (e) {
      this.state = 'reconnecting';
      this._scheduleReconnect();
      return;
    }
    this.ws.addEventListener('open', () => this._onOpen());
    this.ws.addEventListener('message', e => this._onMessage(e));
    this.ws.addEventListener('close', () => this._onClose());
    this.ws.addEventListener('error', () => this.emit('error', { error: new Error('Market socket error') }));
  }

  _onOpen() {
    this.state = 'open';
    this.connectedAt = Date.now();
    this.lastMessageAt = Date.now();
    this.attempts = 0;
    this.emit('state', this.status());
    const waiters = this.openWaiters.splice(0);
    waiters.forEach(w => { clearTimeout(w.timer); w.resolve(); });
    while (this.outbox.length) this._rawSend(this.outbox.shift());
    this._resubscribeAll();
    this._startHeartbeat();
  }

  _onClose() {
    this.state = this.closing ? 'closed' : 'reconnecting';
    this.connectedAt = 0;
    this._stopHeartbeat();
    for (const entry of this.subs.values()) entry.subId = null;
    this.subs.clear();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('Market socket closed'));
    }
    this.pending.clear();
    this.emit('state', this.status());
    if (!this.closing) this._scheduleReconnect();
  }

  _scheduleReconnect() {
    if (this.reconnectTimer || this.closing) return;
    const delay = Math.min(15000, 800 * 2 ** this.attempts) + Math.round(Math.random() * 350);
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.state !== 'open') return;
      if (Date.now() - this.lastMessageAt > 60000) {
        try { this.ws?.close(); } catch { /* already closed */ }
        return;
      }
      this._rawSend({ ping: 1 });
    }, 20000);
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  _rawSend(payload) {
    if (!this.ws || this.state !== 'open') return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  _send(payload) {
    if (!this._rawSend(payload)) this.outbox.push(payload);
  }

  async _ensureOpen(timeout = 15000) {
    if (this.state === 'open') return;
    if (!this.ws || this.state === 'closed') this.connect();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.openWaiters.findIndex(w => w.resolve === resolve);
        if (i >= 0) this.openWaiters.splice(i, 1);
        reject(new Error('Market feed timed out'));
      }, timeout);
      this.openWaiters.push({ resolve, reject, timer });
    });
  }

  request(payload, timeout = 20000) {
    const reqId = ++this.rid;
    return new Promise((resolve, reject) => {
      this._ensureOpen()
        .then(() => {
          const timer = setTimeout(() => {
            this.pending.delete(reqId);
            reject(new Error('Market request timed out'));
          }, timeout);
          this.pending.set(reqId, { resolve, reject, timer, sentAt: Date.now() });
          this._rawSend({ ...payload, req_id: reqId });
        })
        .catch(reject);
    });
  }

  _onMessage(event) {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    this.lastMessageAt = Date.now();
    if (msg.req_id && this.pending.has(msg.req_id)) {
      const p = this.pending.get(msg.req_id);
      this.pending.delete(msg.req_id);
      clearTimeout(p.timer);
      this.latency = Date.now() - p.sentAt;
      if (msg.error) p.reject(new Error(msg.error.message || 'Market request failed'));
      else p.resolve(msg);
    } else if (msg.error) {
      this.emit('error', { error: new Error(msg.error.message || 'Market error'), message: msg });
    }
    const subId = msg.subscription?.id || msg.ohlc?.id || msg.tick?.id;
    const entry = subId ? this.subs.get(subId) : null;
    if (!entry) return;
    if (msg.ohlc) {
      const bar = barFromOhlc(msg.ohlc, entry.decimals);
      if (bar) for (const cb of entry.cbs) cb(bar);
    } else if (msg.tick) {
      const tick = {
        symbol: msg.tick.symbol,
        price: Number(msg.tick.quote),
        bid: Number(msg.tick.bid),
        ask: Number(msg.tick.ask),
        epoch: Number(msg.tick.epoch),
      };
      for (const cb of entry.cbs) cb(tick);
    } else if (msg.candles?.length) {
      const bar = toBar(msg.candles[msg.candles.length - 1], entry.decimals);
      if (bar) for (const cb of entry.cbs) cb(bar);
    }
  }

  _resubscribeAll() {
    for (const entry of this.candleSubs.values()) {
      if (!entry.subId) this._openCandleSub(entry);
    }
    for (const entry of this.tickSubs.values()) {
      if (!entry.subId) this._openTickSub(entry);
    }
  }

  _openCandleSub(entry) {
    const tf = timeframe(entry.tfId);
    this.request({
      ticks_history: entry.symbol,
      style: 'candles',
      granularity: tf.granularity,
      count: 1,
      end: 'latest',
      subscribe: 1,
    }).then(res => {
      const id = res.subscription?.id;
      if (id && this.candleSubs.get(entry.key) === entry) {
        entry.subId = id;
        this.subs.set(id, entry);
      }
      if (res.candles?.length) {
        const bar = toBar(res.candles[res.candles.length - 1], entry.decimals);
        if (bar) for (const cb of entry.cbs) cb(bar);
      }
    }).catch(err => this.emit('error', { error: err, symbol: entry.symbol, tfId: entry.tfId }));
  }

  _openTickSub(entry) {
    this.request({
      ticks_history: entry.symbol,
      end: 'latest',
      count: 1,
      style: 'ticks',
      subscribe: 1,
    }).then(res => {
      const id = res.subscription?.id;
      if (id && this.tickSubs.get(entry.symbol) === entry) {
        entry.subId = id;
        this.subs.set(id, entry);
      }
      const prices = res.history?.prices || [];
      const times = res.history?.times || [];
      const last = prices[prices.length - 1];
      if (Number.isFinite(last)) {
        const tick = { symbol: entry.symbol, price: last, epoch: times[times.length - 1] };
        for (const cb of entry.cbs) cb(tick);
      }
    }).catch(err => this.emit('error', { error: err, symbol: entry.symbol }));
  }

  async getActiveSymbols(force = false) {
    if (this.symbols.length && !force) return this.symbols;
    const res = await this.request({ active_symbols: 'brief' });
    const raw = Array.isArray(res.active_symbols) ? res.active_symbols : [];
    this.symbols = raw.map(s => {
      const pip = Number(s.pip_size);
      return {
        symbol: s.underlying_symbol || s.symbol,
        name: s.underlying_symbol_name || s.display_name || s.underlying_symbol || s.symbol,
        market: s.market,
        submarket: s.submarket,
        subgroup: s.subgroup,
        pip,
        decimals: decimalsFromPip(pip),
        open: !!s.exchange_is_open,
        suspended: !!s.is_trading_suspended,
        tradeCount: Number(s.trade_count) || 0,
      };
    }).filter(s => s.symbol);
    this.symbolMap = new Map(this.symbols.map(s => [s.symbol, s]));
    this.emit('symbols', this.symbols);
    return this.symbols;
  }

  symbolInfo(symbol) {
    return this.symbolMap.get(symbol) || null;
  }

  decimalsFor(symbol) {
    return this.symbolMap.get(symbol)?.decimals ?? 2;
  }

  _cacheKey(symbol, tfId, count, end) {
    return `${symbol}|${tfId}|${count}|${end}`;
  }

  async getCandles(symbol, tfId, count = 500, end = 'latest') {
    const tf = timeframe(tfId);
    const key = this._cacheKey(symbol, tfId, count, end);
    const hit = this.candleCache.get(key);
    const ttl = end === 'latest' ? 4000 : 10 * 60 * 1000;
    if (hit && Date.now() - hit.at < ttl) return hit.bars;
    const requestCount = tf.aggregate ? Math.min(5000, count * tf.aggregate + 7) : count;
    const res = await this.request({
      ticks_history: symbol,
      style: 'candles',
      granularity: tf.granularity,
      count: requestCount,
      end,
    });
    const decimals = Number.isInteger(res.pip_size) && res.pip_size >= 0 && res.pip_size <= 8
      ? res.pip_size
      : this.decimalsFor(symbol);
    let bars = toBars(res.candles, decimals);
    if (tf.aggregate) bars = weekly(bars);
    if (bars.length > count) bars = bars.slice(-count);
    this.candleCache.set(key, { at: Date.now(), bars });
    return bars;
  }

  async contractsFor(symbol, { force = false, tickSeconds = null } = {}) {
    const key = String(symbol || '');
    if (!key) return null;
    const hit = this.contractCache.get(key);
    if (!force && hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;
    const res = await this.request({ contracts_for: key }, 15000);
    const data = {
      ...tradeRulesFromContracts(res.contracts_for, { tickSeconds: tickSeconds ?? tickSecondsFor(key) }),
      symbol: key,
      at: Date.now(),
    };
    this.contractCache.set(key, { at: Date.now(), data });
    return data;
  }

  async getCandlesBefore(symbol, tfId, beforeTimestamp, count = 400) {
    const tf = timeframe(tfId);
    const end = Math.max(1, Math.floor(beforeTimestamp / 1000) - 1);
    const key = this._cacheKey(symbol, tfId, count, end);
    const hit = this.candleCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.bars;
    const requestCount = tf.aggregate ? Math.min(5000, count * tf.aggregate + 7) : count;
    const res = await this.request({
      ticks_history: symbol,
      style: 'candles',
      granularity: tf.granularity,
      count: requestCount,
      end,
    });
    const decimals = Number.isInteger(res.pip_size) && res.pip_size >= 0 && res.pip_size <= 8
      ? res.pip_size
      : this.decimalsFor(symbol);
    let bars = toBars(res.candles, decimals);
    if (tf.aggregate) bars = weekly(bars);
    bars = bars.filter(b => b.timestamp < beforeTimestamp).slice(-count);
    this.candleCache.set(key, { at: Date.now(), bars });
    return bars;
  }

  async getWatchSnapshot(symbol, tfId = '5m', count = 24) {
    const bars = await this.getCandles(symbol, tfId, count);
    if (!bars.length) return null;
    const first = bars[0].open;
    const last = bars[bars.length - 1].close;
    return {
      symbol,
      price: last,
      change: first > 0 ? ((last - first) / first) * 100 : null,
      spark: bars.map(b => b.close),
      at: Date.now(),
    };
  }

  subscribeCandles(symbol, tfId, cb, decimals = null) {
    const key = `${symbol}|${tfId}`;
    let entry = this.candleSubs.get(key);
    if (!entry) {
      entry = {
        kind: 'candles',
        key,
        symbol,
        tfId,
        decimals: decimals ?? this.decimalsFor(symbol),
        cbs: new Set(),
        subId: null,
      };
      this.candleSubs.set(key, entry);
      this._openCandleSub(entry);
    }
    entry.cbs.add(cb);
    return () => this._unsubscribeCandles(key, entry, cb);
  }

  _unsubscribeCandles(key, entry, cb) {
    entry.cbs.delete(cb);
    if (entry.cbs.size) return;
    this.candleSubs.delete(key);
    if (entry.subId) {
      this._send({ forget: entry.subId });
      this.subs.delete(entry.subId);
      entry.subId = null;
    }
  }

  subscribeTicks(symbol, cb) {
    let entry = this.tickSubs.get(symbol);
    if (!entry) {
      entry = { kind: 'ticks', symbol, cbs: new Set(), subId: null };
      this.tickSubs.set(symbol, entry);
      this._openTickSub(entry);
    }
    entry.cbs.add(cb);
    return () => this._unsubscribeTicks(symbol, entry, cb);
  }

  _unsubscribeTicks(symbol, entry, cb) {
    entry.cbs.delete(cb);
    if (entry.cbs.size) return;
    this.tickSubs.delete(symbol);
    if (entry.subId) {
      this._send({ forget: entry.subId });
      this.subs.delete(entry.subId);
      entry.subId = null;
    }
  }

  status() {
    return {
      state: this.state,
      latency: this.latency,
      lastMessageAt: this.lastMessageAt,
      connectedAt: this.connectedAt,
      symbols: this.symbols.length,
    };
  }

  async primeWatchlist(symbols, tfId = '5m', count = 24) {
    const out = new Map();
    for (const symbol of symbols) {
      try {
        const snap = await this.getWatchSnapshot(symbol, tfId, count);
        if (snap) out.set(symbol, snap);
      } catch { /* a closed or unavailable market is skipped */ }
      await sleep(70);
    }
    return out;
  }

  dispose() {
    this.closing = true;
    this._stopHeartbeat();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('Market feed disposed'));
    }
    this.pending.clear();
    this.openWaiters.splice(0).forEach(w => { clearTimeout(w.timer); w.reject(new Error('Market feed disposed')); });
    try { this.ws?.close(); } catch { /* already closed */ }
    this.ws = null;
    this.state = 'closed';
  }
}

// A single feed per tab. React StrictMode mounts twice in development; the
// singleton keeps the socket and its subscriptions stable across the remount.
let singleton = null;
export function marketFeed() {
  if (!singleton) singleton = new MarketFeed();
  return singleton;
}
