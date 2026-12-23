// Deriv WebSocket client — the real connection layer.
//
// A single authenticated trading socket (WS) for balance/proposals/buys/
// contracts, plus an optional public market socket (MWS) for unauthenticated
// tick history. Auth follows the ladder: REST accounts → WS authorize → OTP URL
// → direct WS with token.

// Deriv API gateways (current model — see https://developers.deriv.com/llms.txt):
//   • public market data: wss://api.derivws.com/trading/v1/options/ws/public
//     — no app id, no auth, no OTP.
//   • authenticated trading: the OTP-issued URL from POST
//     /trading/v1/options/accounts/{id}/otp (…/ws/real or …/ws/demo).
// The legacy ws.derivws.com/websockets/v3 endpoint is kept only as a fallback.
import { onTick } from './ticker.js';
import { HISTORY_PAGE } from './marketStore.js';

const PUBLIC_WS = 'wss://api.derivws.com/trading/v1/options/ws/public';
const WS_BASE = 'wss://ws.derivws.com/websockets/v3';

// The terminal prices every trade in KES. Deriv's public proposal gateway
// requires a currency, and the trade dock's payout quote must match the
// currency the trade is placed in, so the public requests use the same one.
const CURRENCY = 'KES';
const REST_ACCOUNTS = 'https://api.derivws.com/trading/v1/options/accounts';
const DEFAULT_APP_ID = '33JFxN3sbe2usdFigbMb8';
const ACCOUNT_TYPE_KEY = 'deriv_account_type';

function appId() {
  try { return localStorage.getItem('deriv_app_id') || DEFAULT_APP_ID; }
  catch (e) { return DEFAULT_APP_ID; }
}

export function isDemoAccount(account) {
  return !!account && (account.isDemo === true || String(account.account || '').startsWith('VR'));
}

export function preferredAccountType() {
  try { return localStorage.getItem(ACCOUNT_TYPE_KEY) === 'real' ? 'real' : 'demo'; }
  catch (e) { return 'demo'; }
}

export function pickAccount(accounts, preferred = 'demo') {
  const list = Array.isArray(accounts) ? accounts : [];
  const wantDemo = preferred !== 'real';
  return list.find(a => isDemoAccount(a) === wantDemo) || list[0] || null;
}

function rememberAccountType(type) {
  try { localStorage.setItem(ACCOUNT_TYPE_KEY, type === 'real' ? 'real' : 'demo'); } catch (e) { /* storage may be blocked */ }
}

export class DerivClient {
  constructor() {
    this.appId = appId();
    this.ws = null;          // authenticated trading socket
    this.mws = null;         // public market socket (primary)
    this.mws2 = null;        // second public socket for the overflow past 40 subscriptions
    this._mwsSubs = new Set();
    this._mws2Subs = new Set();
    this._pendingMarketSubs = new Set();
    this._subRetryTimers = new Map();
    this.rid = 0;
    this.token = '';
    // 'oauth' sends only `Authorization: Bearer`; a Personal Access Token also
    // needs the `Deriv-App-ID` header (see developers.deriv.com). The app
    // logs in with OAuth by default and keeps the PAT path as a fallback.
    this.authMode = 'oauth';
    this._wsProtocol = 'v4';
    this._tokenProvider = null;   // async () => fresh access token, for OAuth refresh
    this.accountId = null;
    this.accountType = 'demo';
    this.balance = 0;
    // `auth` is the live socket's authorised state; `loggedIn` is the session's.
    // They differ while the trading socket is reconnecting: the session is still
    // valid, so the UI must not show the user as logged out just because the
    // socket blipped (a backgrounded tab, a sleep, a network change).
    this.auth = false;
    this.loggedIn = false;
    this.connected = false;
    this.handlers = {};
    this.mwsAttempts = 0;
    this._heartbeat = null;
    this._closing = false;
    this._reconn = null;
    this._reconnAttempts = 0;
    // Market-stream health. The terminal keeps the tape live indefinitely, so
    // the socket is treated as a permanent service: it reconnects forever with
    // jittered backoff, and the freshness of the last tick is surfaced so a
    // silently stalled stream is visible rather than mistaken for a quiet one.
    this._mwsState = 'idle';        // idle | connecting | open | retrying
    this._mwsStartedAt = 0;
    this._mwsReconnAt = 0;
    this._lastTickAt = 0;
    this._lastTickSym = null;
    this._tickCount = 0;
    this._tickWindow = [];          // epochs of recent ticks, for a rate reading
    this._staleTimer = null;
    this._mwsReconns = 0;           // lifetime reconnect count
    this._mws2Attempts = 0;
    this._mws2UseLegacy = false;
    this._mws2ReconnAt = 0;
    this._mws2Reconns = 0;
    this._mws2Reconn = null;
    this._mws2State = 'idle';
    this._mws2StartedAt = 0;
    this._installNetHooks();
  }

  on(evt, fn) { (this.handlers[evt] = this.handlers[evt] || []).push(fn); return this; }
  emit(evt, ...args) { (this.handlers[evt] || []).forEach(fn => { try { fn(...args); } catch (e) { console.error(e); } }); }
  nextId() { return ++this.rid; }

  // Reconnect the moment the tab is shown again or the network returns, so a
  // backgrounded tab or a laptop sleep does not need a manual reload. Installed
  // once; guarded for the Node test environment where there is no window.
  _installNetHooks() {
    if (this._netHooks || typeof window === 'undefined' || !window.addEventListener) return;
    this._netHooks = true;
    const revive = () => {
      if (this._closing) return;
      this.connectMarket();
      if (this.mws2 || this._pendingMarketSubs.size) this.connectMarketAux();
      // Rebuild the trading socket from the session, not the socket's own flag:
      // the session can outlive a dropped socket, and that is exactly the state
      // a backgrounded tab wakes up in.
      if (this.loggedIn && this.token) this._scheduleRecon(true);
    };
    window.addEventListener('online', revive);
    window.addEventListener('focus', revive);
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) revive(); });
    }
  }

  _setMwsState(state, extra) {
    this._mwsState = state;
    this.emit('market-state', { state, ...extra });
  }

  // ── Public market socket ───────────────────────────────────────────────
  // Tries the current public gateway first, falls back to the legacy v3 endpoint
  // once, and then reconnects forever on a jittered backoff. There is no
  // attempt cap: the market feed is the terminal's lifeblood.
  connectMarket() {
    if (this._closing) return;
    if (this.mws && (this.mws.readyState === WebSocket.OPEN || this.mws.readyState === WebSocket.CONNECTING)) return;
    if (this._mwsReconn) { clearTimeout(this._mwsReconn); this._mwsReconn = null; }
    const url = this._mwsUseLegacy ? `${WS_BASE}?app_id=${this.appId}` : PUBLIC_WS;
    this._setMwsState('connecting', { url });
    const mws = new WebSocket(url);
    this.mws = mws;
    mws.onopen = () => {
      this.mwsAttempts = 0;
      this._mwsStartedAt = Date.now();
      this._setMwsState('open', { url });
      this.emit('market-open');
      this.startHeartbeat();
      this._startStaleWatch();
      this._flushMarketSubs();
    };
    mws.onmessage = e => this._onMessage(e, 'market');
    mws.onerror = () => this.emit('market-error', { url });
    mws.onclose = () => {
      if (this.mws === mws) this.mws = null;
      this._mwsSubs.forEach(sym => this._pendingMarketSubs.add(sym));
      this._mwsSubs.clear();
      this.emit('market-close');
      if (this._closing) return;
      this._mwsReconns++;
      if (!this._mwsUseLegacy) { this._mwsUseLegacy = true; this._scheduleMws(700); return; }
      const delay = Math.min(600 * Math.pow(1.5, this.mwsAttempts++), 15000);
      this._scheduleMws(delay);
    };
  }

  _scheduleMws(delay) {
    this._mwsReconnAt = Date.now() + delay;
    this._setMwsState('retrying', { in: delay, attempt: this.mwsAttempts });
    const jitter = delay * (0.85 + Math.random() * 0.3);
    this._mwsReconn = setTimeout(() => this.connectMarket(), jitter);
  }

  // Deriv caps one public socket at 40 market subscriptions. The catalogue is
  // larger than that, so overflow markets move to a second socket. It opens
  // only when needed, keeping the common case at one connection.
  connectMarketAux() {
    if (this._closing) return;
    if (this.mws2 && (this.mws2.readyState === WebSocket.OPEN || this.mws2.readyState === WebSocket.CONNECTING)) return;
    if (this._mws2Reconn) { clearTimeout(this._mws2Reconn); this._mws2Reconn = null; }
    const url = this._mws2UseLegacy ? `${WS_BASE}?app_id=${this.appId}` : PUBLIC_WS;
    this._mws2State = 'connecting';
    const mws2 = new WebSocket(url);
    this.mws2 = mws2;
    mws2.onopen = () => {
      this._mws2Attempts = 0;
      this._mws2StartedAt = Date.now();
      this._mws2State = 'open';
      this.emit('log', { t: '[MARKET] Second public socket connected — spreading subscriptions', k: 'i' });
      this.startHeartbeat();
      this._flushMarketSubs();
    };
    mws2.onmessage = e => this._onMessage(e, 'market2');
    mws2.onerror = () => this.emit('market-error', { url, socket: 2 });
    mws2.onclose = () => {
      if (this.mws2 === mws2) this.mws2 = null;
      this._mws2Subs.forEach(sym => this._pendingMarketSubs.add(sym));
      this._mws2Subs.clear();
      if (this._closing) return;
      this._mws2Reconns++;
      if (!this._mws2UseLegacy) { this._mws2UseLegacy = true; this._scheduleMws2(700); return; }
      const delay = Math.min(600 * Math.pow(1.5, this._mws2Attempts++), 15000);
      this._scheduleMws2(delay);
    };
  }

  _scheduleMws2(delay) {
    this._mws2ReconnAt = Date.now() + delay;
    this._mws2State = 'retrying';
    const jitter = delay * (0.85 + Math.random() * 0.3);
    this._mws2Reconn = setTimeout(() => this.connectMarketAux(), jitter);
  }

  // A closed exchange or a full socket can reject a subscription. Free the
  // slot and retry later; the watchlist keeps the row and fills in when the
  // venue opens.
  _marketSubscriptionError(msg) {
    const sym = msg.echo_req.ticks_history;
    this._mwsSubs.delete(sym);
    this._mws2Subs.delete(sym);
    if (this._closing) return;
    this.emit('log', { t: `[MARKET] ${sym} subscription — ${msg.error.message}`, k: 'w' });
    if (this._subRetryTimers.has(sym)) return;
    const retryable = ['MarketIsClosed', 'SubscriptionLimitExceeded'].includes(msg.error.code);
    if (!retryable) return;
    const timer = setTimeout(() => {
      this._subRetryTimers.delete(sym);
      if (this._closing) return;
      this._pendingMarketSubs.add(sym);
      this._flushMarketSubs();
    }, 60000);
    timer.unref?.();
    this._subRetryTimers.set(sym, timer);
  }

  _flushMarketSubs() {
    if (!this._pendingMarketSubs.size) return;
    const deliver = (ws, own, other, limit) => {
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      for (const sym of [...this._pendingMarketSubs]) {
        if (own.size >= limit) break;
        if (other.has(sym)) { this._pendingMarketSubs.delete(sym); continue; }
        const retry = this._subRetryTimers.get(sym);
        if (retry) { clearTimeout(retry); this._subRetryTimers.delete(sym); }
        this._sendOn(ws, { ticks_history: sym, end: 'latest', count: HISTORY_PAGE, style: 'ticks', subscribe: 1 });
        own.add(sym);
        this._pendingMarketSubs.delete(sym);
      }
    };
    deliver(this.mws, this._mwsSubs, this._mws2Subs, 40);
    deliver(this.mws2, this._mws2Subs, this._mwsSubs, 40);
    if (this._pendingMarketSubs.size && !this.mws2) this.connectMarketAux();
  }

  // A feed that has gone quiet for a while is as broken as one that closed.
  // If no tick has arrived for 45s, drop the socket and let it reconnect. Runs
  // on the shared worker-backed ticker so it keeps watching in a hidden tab.
  _startStaleWatch() {
    if (this._staleTimer) return;
    this._staleSecs = 0;
    this._staleTimer = onTick(() => {
      if (this._closing) return;
      if (++this._staleSecs < 15) return;
      this._staleSecs = 0;
      const age = this._lastTickAt ? Date.now() - this._lastTickAt : Date.now() - this._mwsStartedAt;
      if (age > 45000 && this.mws && this.mws.readyState === WebSocket.OPEN) {
        this.emit('log', { t: `[MARKET] No ticks for ${Math.round(age / 1000)}s — reconnecting`, k: 'w' });
        try { this.mws.close(); } catch (e) { /* ignore */ }
      }
    });
  }

  // Rebuild the market stream without a page reload.
  reconnectMarket() {
    if (this._mwsReconn) { clearTimeout(this._mwsReconn); this._mwsReconn = null; }
    if (this._mws2Reconn) { clearTimeout(this._mws2Reconn); this._mws2Reconn = null; }
    const hadAux = !!this.mws2 || this._mws2Subs.size > 0;
    if (this.mws) { try { this.mws.close(); } catch (e) { /* ignore */ } this.mws = null; }
    if (this.mws2) { try { this.mws2.close(); } catch (e) { /* ignore */ } this.mws2 = null; }
    this.mwsAttempts = 0;
    this._mwsUseLegacy = false;
    this.connectMarket();
    if (hadAux) this.connectMarketAux();
    this.emit('log', { t: '[MARKET] Manual reconnect', k: 'i' });
  }

  // Record tick freshness for the health readout. Called on every tick message.
  _noteTick(t) {
    const now = Date.now();
    this._lastTickAt = now;
    this._lastTickSym = t.symbol || this._lastTickSym;
    this._tickCount++;
    this._tickWindow.push(now);
    if (this._tickWindow.length > 400) this._tickWindow.splice(0, this._tickWindow.length - 400);
  }

  // Health of the live stream, for the status bar. `age` is the milliseconds
  // since the last tick (null before the first one), `rate` the ticks/second
  // over the recent window.
  marketHealth() {
    const now = Date.now();
    const age = this._lastTickAt ? now - this._lastTickAt : null;
    const cut = now - 10000;
    const recent = this._tickWindow.filter(t => t >= cut).length;
    return {
      state: this._mwsState,
      connected: !!this.mws && this.mws.readyState === WebSocket.OPEN,
      age,
      rate: recent / 10,
      ticks: this._tickCount,
      reconnects: this._mwsReconns,
      reconnectIn: this._mwsReconnAt > now ? this._mwsReconnAt - now : 0,
      since: this._mwsStartedAt,
    };
  }

  // Headers for an authenticated REST call. An OAuth access token identifies
  // the client, so Deriv-App-ID is only added for the PAT fallback. The token
  // is refreshed through the provider when one is set.
  async _authHeaders() {
    let token = this.token;
    if (this._tokenProvider) {
      try { const fresh = await this._tokenProvider(); if (fresh) token = fresh; }
      catch (e) { /* keep the existing token and let the call surface the error */ }
    }
    this.token = token;
    const headers = { Authorization: `Bearer ${token}` };
    if (this.authMode === 'pat') headers['Deriv-App-ID'] = this.appId;
    return headers;
  }

  // ── Auth ───────────────────────────────────────────────────────────────
  // `options.authMode` selects the header set: 'oauth' (bearer only) or 'pat'
  // (bearer + Deriv-App-ID). `options.tokenProvider` is an async function that
  // returns a fresh access token; when present it is consulted before every
  // authenticated REST call so an expired OAuth session refreshes in place.
  async authorize(token, options = {}) {
    if (this.token && this.token !== token) this._oauthAccounts = null;
    this.token = token;
    this.loggedIn = true;
    this.authMode = options.authMode || this.authMode || 'oauth';
    if (options.tokenProvider !== undefined) this._tokenProvider = options.tokenProvider;
    let accounts = this._oauthAccounts;
    let restError = null;
    let rejected = false;
    try {
      if (!accounts || !accounts.length) {
        const resp = await fetch(REST_ACCOUNTS, {
          method: 'GET',
          headers: await this._authHeaders(),
        });
        const body = await resp.json().catch(() => null);
        if (resp.ok) {
          accounts = (body?.data || []).map(a => ({
            account: a.account_id, token, currency: a.currency || 'USD',
            isDemo: a.account_type === 'demo' || a.is_virtual, balance: parseFloat(a.balance || 0),
          }));
          this._oauthAccounts = accounts;
        } else {
          rejected = resp.status === 401 || resp.status === 403;
          restError = body?.errors?.[0]?.message || body?.error?.message || `HTTP ${resp.status}`;
          this.emit('log', { t: `[AUTH] REST accounts: ${restError}`, k: 'w' });
        }
      }
    } catch (e) { this.emit('log', { t: '[AUTH] REST accounts failed, trying WS…', k: 'w' }); }

    if (!accounts || !accounts.length) {
      try {
        const wsAuth = await this._wsAuthorize(token);
        if (wsAuth && wsAuth.length) { accounts = wsAuth; this._oauthAccounts = accounts; }
      } catch (e) {
        if (e.rejected) rejected = true;
        if (rejected) { this.loggedIn = false; this.auth = false; }
        this.emit('log', { t: `[AUTH] WS authorize failed: ${e.message}`, k: 'e' });
        throw new Error(e.message || restError || 'Authorization failed — check your token');
      }
    }
    if (!accounts || !accounts.length) {
      if (rejected) { this.loggedIn = false; this.auth = false; }
      throw new Error(restError || 'Could not fetch Deriv accounts — check your token');
    }

    const preferred = preferredAccountType();
    const account = pickAccount(accounts, preferred);
    if (!account) throw new Error(restError || 'No Deriv account available');

    this.accountId = account.account;
    this.accountType = isDemoAccount(account) ? 'demo' : 'real';
    this.balance = account.balance || 0;
    rememberAccountType(this.accountType);
    this.emit('accounts', accounts);
    this.emit('log', { t: `[AUTH] Selected ${account.account} (${this.accountType}) ${this.balance} ${account.currency || 'USD'}`, k: 's' });

    try {
      const otpResp = await fetch(`${REST_ACCOUNTS}/${account.account}/otp`, {
        method: 'POST',
        headers: await this._authHeaders(),
        body: '{}',
      });
      if (otpResp.ok) {
        const otpData = await otpResp.json();
        const wsUrl = otpData.data?.url || otpData.url;
        if (wsUrl) { this._connectOTP(wsUrl); return; }
      } else {
        const otpErr = await otpResp.json().catch(() => null);
        restError = otpErr?.errors?.[0]?.message || otpErr?.error?.message || `OTP HTTP ${otpResp.status}`;
        this.emit('log', { t: `[AUTH] OTP rejected: ${restError}`, k: 'w' });
      }
    } catch (e) { this.emit('log', { t: '[AUTH] OTP failed, trying direct WS…', k: 'w' }); }
    this._connectDirect(token);
  }

  // Switch to another account covered by the same token (demo ↔ real).
  async switchAccount(accountId) {
    const accounts = this._oauthAccounts || [];
    const account = accounts.find(a => a.account === accountId);
    if (!account) throw new Error('Account not available');
    this.accountId = account.account;
    this.accountType = isDemoAccount(account) ? 'demo' : 'real';
    this.balance = account.balance || 0;
    this.auth = false;
    rememberAccountType(this.accountType);
    this.emit('accounts', accounts);
    this.emit('log', { t: `[AUTH] Switching to ${account.account} (${this.accountType})`, k: 'i' });
    try {
      const otpResp = await fetch(`${REST_ACCOUNTS}/${account.account}/otp`, {
        method: 'POST',
        headers: await this._authHeaders(),
        body: '{}',
      });
      if (otpResp.ok) {
        const otpData = await otpResp.json();
        const wsUrl = otpData.data?.url || otpData.url;
        if (wsUrl) { this._connectOTP(wsUrl); return; }
      }
    } catch (e) { /* fall through to direct */ }
    this._connectDirect(this.token);
  }

  // Switch by account class, not by opaque account id. The desk's DEMO / REAL
  // control only needs the first account of the requested class.
  async switchAccountType(type) {
    const account = pickAccount(this._oauthAccounts || [], type);
    if (!account) throw new Error(`No ${type} account available on this login`);
    await this.switchAccount(account.account);
    return account;
  }

  // Recharge the virtual account. Deriv exposes this as a REST call
  // (POST /trading/v1/options/accounts/{id}/reset-demo-balance), so it needs the
  // OAuth Bearer token — the OTP trading socket has no equivalent. The response
  // reports the new balance, which we fold back into the account list.
  async topUpDemo(amount) {
    if (!this.accountId) throw new Error('Log in to top up your demo account');
    if (this.accountType !== 'demo') throw new Error('Top-up is only available on a demo account');
    const body = amount ? { balance: amount } : {};
    const resp = await fetch(`${REST_ACCOUNTS}/${this.accountId}/reset-demo-balance`, {
      method: 'POST',
      headers: { ...(await this._authHeaders()), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok) {
      const msg = data?.errors?.[0]?.message || data?.error?.message || `Top-up failed (HTTP ${resp.status})`;
      throw new Error(msg);
    }
    const next = data?.data?.balance ?? data?.balance;
    const balance = next != null ? parseFloat(next) : this.balance;
    this.balance = balance;
    const accounts = (this._oauthAccounts || []).map(a =>
      a.account === this.accountId ? { ...a, balance } : a);
    this._oauthAccounts = accounts;
    this.emit('accounts', accounts);
    this.emit('authorized', { accountId: this.accountId, accountType: this.accountType, balance });
    this.emit('log', { t: `[AUTH] Demo top-up → ${balance} ${this.currency || 'USD'}`, k: 's' });
    return balance;
  }

  _wsAuthorize(token) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}?app_id=${this.appId}`);
      let done = false;
      const t = setTimeout(() => { if (!done) { done = true; ws.close(); reject(new Error('timeout')); } }, 8000);
      ws.onmessage = e => {
        let msg; try { msg = JSON.parse(e.data); } catch (er) { return; }
        if (msg.msg_type === 'authorize' && !done && msg.authorize) {
          done = true; clearTimeout(t); ws.close();
          const acc = msg.authorize;
          const isVirtual = acc.is_virtual === 1 || acc.is_virtual === true || acc.loginid?.startsWith('VR');
          resolve([{ account: acc.loginid, token, currency: acc.currency || 'USD', isDemo: isVirtual, balance: parseFloat(acc.balance || 0) }]);
        } else if (msg.error) {
          if (!done) {
            done = true; clearTimeout(t); ws.close();
            const err = new Error(msg.error.message || msg.error.code || 'authorize error');
            err.rejected = true;
            reject(err);
          }
        }
      };
      ws.onopen = () => ws.send(JSON.stringify({ authorize: token }));
      ws.onerror = () => { if (!done) { done = true; clearTimeout(t); reject(new Error('ws error')); } };
    });
  }

  _connectDirect(token) {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this._closing = true;
      try { this.ws.close(); } catch (e) {}
    }
    this._wsProtocol = 'v3';
    const url = `${WS_BASE}?app_id=${this.appId}&token=${encodeURIComponent(token)}&l=EN`;
    const ws = new WebSocket(url);
    this.ws = ws;
    let authorized = false;
    const timeout = setTimeout(() => { if (!authorized) { try { ws.close(); } catch (e) {} } }, 15000);
    ws.onopen = () => { this._closing = false; ws.send(JSON.stringify({ authorize: token })); };
    ws.onmessage = e => {
      let msg; try { msg = JSON.parse(e.data); } catch (ex) { return; }
      if (msg.msg_type === 'authorize' && msg.authorize) {
        authorized = true; clearTimeout(timeout);
        this._onAuthorized(msg.authorize, ws);
      } else {
        this._onMessage(e, 'trade');
      }
    };
    ws.onerror = () => { clearTimeout(timeout); this.emit('auth-failed', 'WebSocket connection failed'); };
    ws.onclose = () => {
      clearTimeout(timeout);
      if (this.ws !== ws) return;
      this.auth = false; this.connected = false;
      this.emit('close');
      // A dropped trading socket is not a logout: rebuild it from the session
      // and keep trading, the same way the market stream does.
      if (!this._closing && this.loggedIn && this.token) this._scheduleRecon();
    };
  }

  _connectOTP(url) {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this._closing = true;
      try { this.ws.close(); } catch (e) {}
    }
    this._wsProtocol = 'v4';
    const ws = new WebSocket(url);
    this.ws = ws;
    const to = setTimeout(() => { try { ws.close(); } catch (e) {} }, 15000);
    ws.onopen = () => {
      clearTimeout(to);
      this._closing = false;
      this._markAuthorized();
    };
    ws.onmessage = e => this._onMessage(e, 'trade');
    ws.onerror = () => { this.connected = false; this.emit('close'); };
    ws.onclose = () => {
      clearTimeout(to);
      const intentional = this._closing;
      this._closing = false;
      this.connected = false; this.auth = false;
      this.emit('close');
      if (!intentional) this._scheduleRecon();
    };
  }

  _onAuthorized(acc, ws) {
    this.accountId = acc.loginid;
    this.accountType = (acc.loginid?.startsWith('VR') || acc.is_virtual) ? 'demo' : 'real';
    this.balance = parseFloat(acc.balance || 0);
    rememberAccountType(this.accountType);
    this.ws = ws;
    this._markAuthorized();
  }

  _markAuthorized() {
    this.auth = true;
    this.connected = true;
    this._reconnAttempts = 0;
    this.emit('authorized', { accountId: this.accountId, accountType: this.accountType, balance: this.balance });
    this.startHeartbeat();
    setTimeout(() => this.subscribeAll(), 200);
  }

  _scheduleRecon(force = false) {
    if (this._reconn && !force) return;
    if (this._reconn) { clearTimeout(this._reconn); this._reconn = null; }
    const delay = force ? 0 : Math.min(1000 * Math.pow(1.5, this._reconnAttempts++), 15000);
    this._reconn = setTimeout(() => this._reconnectTrading(), delay);
    this._reconn.unref?.();
  }

  // Rebuild the trading socket, refreshing an OAuth access token first so a
  // long-backgrounded session reconnects with a valid token instead of a stale
  // one. Prefers re-issuing the OTP trading socket (the documented auth path)
  // and falls back to the direct token socket. Never clears the session: a
  // failed refresh keeps the current token and the next attempt retries.
  async _reconnectTrading() {
    if (this._closing || !this.loggedIn) return;
    if (this._tokenProvider) {
      try { const fresh = await this._tokenProvider(); if (fresh) this.token = fresh; }
      catch (e) { /* keep the current token; retry on the next attempt */ }
    }
    if (!this.token) return;
    if (this.accountId) {
      try {
        const resp = await fetch(`${REST_ACCOUNTS}/${this.accountId}/otp`, {
          method: 'POST',
          headers: await this._authHeaders(),
          body: '{}',
        });
        if (resp.ok) {
          const data = await resp.json();
          const url = data.data?.url || data.url;
          if (url) { this._connectOTP(url); return; }
        }
      } catch (e) { /* fall through to the direct socket */ }
    }
    this._connectDirect(this.token);
  }

  // ── Subscriptions ──────────────────────────────────────────────────────
  subscribeAll() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({ balance: 1, subscribe: 1 });
    }
    this.connectMarket();
  }

  subscribeMarket(symbols, socket = 'both') {
    const msg = sym => ({
      ticks_history: sym, end: 'latest', count: HISTORY_PAGE, style: 'ticks', subscribe: 1,
    });
    if ((socket === 'both' || socket === 'ws') && this.ws && this.ws.readyState === WebSocket.OPEN) {
      symbols.forEach(s => this.send(msg(typeof s === 'string' ? s : s.sym)));
    }
    if (socket === 'both' || socket === 'mws') {
      symbols.forEach(s => {
        const sym = typeof s === 'string' ? s : s.sym;
        if (!this._mwsSubs.has(sym) && !this._mws2Subs.has(sym)) this._pendingMarketSubs.add(sym);
      });
      this._flushMarketSubs();
    }
    this.emit('log', { t: `[SUB] ${symbols.length} markets · ${HISTORY_PAGE}-tick pages`, k: 'i' });
  }

  // A non-streaming page ending just before `end`. The terminal asks for the
  // second half of the 10k import once the first page has landed.
  requestOlderHistory(symbol, end, count = HISTORY_PAGE) {
    const socket = this._chartSocket();
    if (!socket) return null;
    const id = this.nextId();
    this._sendOn(socket, {
      ticks_history: symbol, end: Math.floor(+end), count: Math.max(1, Math.min(HISTORY_PAGE, +count || HISTORY_PAGE)),
      style: 'ticks', req_id: id,
    });
    return id;
  }

  _adaptPayload(obj) {
    if (!obj || this._wsProtocol !== 'v3') return obj;
    if (obj.underlying_symbol && !obj.symbol) {
      const { underlying_symbol, ...rest } = obj;
      return { ...rest, symbol: underlying_symbol };
    }
    return obj;
  }

  send(obj) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const adapted = this._adaptPayload(obj);
    const payload = { ...adapted, req_id: adapted.req_id || this.nextId() };
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  _sendOn(ws, obj) {
    const isTradingV3 = ws === this.ws && this._wsProtocol === 'v3';
    const adapted = isTradingV3 ? this._adaptPayload(obj) : obj;
    ws.send(JSON.stringify({ ...adapted, req_id: adapted.req_id || this.nextId() }));
  }

  startHeartbeat() {
    if (this._heartbeat) return;
    this._beatSecs = 0;
    this._heartbeat = onTick(() => {
      if (++this._beatSecs < 15) return;
      this._beatSecs = 0;
      if (this.ws && this.ws.readyState === WebSocket.OPEN) { try { this.send({ ping: 1 }); } catch (e) {} }
      if (this.mws && this.mws.readyState === WebSocket.OPEN) { try { this._sendOn(this.mws, { ping: 1 }); } catch (e) {} }
      if (this.mws2 && this.mws2.readyState === WebSocket.OPEN) { try { this._sendOn(this.mws2, { ping: 1 }); } catch (e) {} }
    });
  }

  stopHeartbeat() { if (this._heartbeat) { this._heartbeat(); this._heartbeat = null; } }

  _onMessage(e, source) {
    let msg; try { msg = JSON.parse(e.data); } catch (ex) { return; }
    if (msg.msg_type === 'ping' || msg.msg_type === 'pong') return;
    if (msg.error && msg.echo_req?.ticks_history) this._marketSubscriptionError(msg);
    if (msg.msg_type === 'tick' && msg.tick) this._noteTick(msg.tick);
    if (msg.req_id && this._cfCbs && this._cfCbs[msg.req_id]) {
      const cb = this._cfCbs[msg.req_id]; delete this._cfCbs[msg.req_id]; cb(msg); return;
    }
    if (msg.req_id && this._proposalCbs && this._proposalCbs[msg.req_id]) { this._resolveProposal(msg); return; }
    if (msg.req_id && this._payoutCbs && this._payoutCbs[msg.req_id]) { this._resolvePayout(msg); return; }
    // Chart history streams keep the same req_id, so the callback stays
    // registered for the life of the subscription (forget stops it upstream).
    if (msg.req_id && this._histCbs && this._histCbs[msg.req_id]) { this._histCbs[msg.req_id](msg); return; }
    this.emit('message', msg, source);
  }

  // The `contracts_for` catalogue for one symbol: the authoritative list of
  // which contract types the market offers and the exact barrier/duration
  // ranges each accepts. The engine uses it to shape a valid proposal instead
  // of guessing. Routed over the public socket, same as payout lookups.
  requestContractsFor(symbol, cb) {
    const socket = (this.mws && this.mws.readyState === WebSocket.OPEN)
      ? this.mws
      : (this.ws && this.ws.readyState === WebSocket.OPEN ? this.ws : null);
    if (!socket) return null;
    const id = this.nextId();
    this._cfCbs = this._cfCbs || {};
    this._cfCbs[id] = cb;
    this._sendOn(socket, { contracts_for: symbol, req_id: id });
    return id;
  }

  // Buy a contract from a proposal id/price.
  buy(proposalId, price, limitOrder = null) {
    const msg = { buy: proposalId, price, subscribe: 1 };
    if (limitOrder && Object.keys(limitOrder).length) msg.limit_order = limitOrder;
    return this.send(msg);
  }

  // ── Live payout (public socket) ────────────────────────────────────────
  // Deriv quotes an accurate payout for a proposal. Public market data can
  // price a proposal without authentication, so route payout lookups over the
  // public socket — the user sees real odds before they log in or trade.
  requestPayout(fields, cb) {
    const socket = (this.mws && this.mws.readyState === WebSocket.OPEN)
      ? this.mws
      : (this.ws && this.ws.readyState === WebSocket.OPEN ? this.ws : null);
    if (!socket) return null;
    const id = this.nextId();
    this._payoutCbs = this._payoutCbs || {};
    this._payoutCbs[id] = cb;
    this._sendOn(socket, {
      proposal: 1, amount: 1, basis: 'stake', currency: CURRENCY, ...fields, req_id: id,
    });
    return id;
  }

  // Full proposal details for the multiplier ticket: commission and stop-out
  // are in the proposal, while `payout` is zero by design for these contracts.
  requestProposal(fields, cb) {
    const socket = (this.mws && this.mws.readyState === WebSocket.OPEN)
      ? this.mws
      : (this.ws && this.ws.readyState === WebSocket.OPEN ? this.ws : null);
    if (!socket) return null;
    const id = this.nextId();
    this._proposalCbs = this._proposalCbs || {};
    this._proposalCbs[id] = cb;
    this._sendOn(socket, { proposal: 1, ...fields, req_id: id });
    return id;
  }

  // ── Tick history / streaming (public socket) ───────────────────────────
  // Route a ticks_history respond/stream to the requesting callback (the
  // market store's 1000-tick import) and a forget to stop it.
  _chartSocket() {
    return (this.mws && this.mws.readyState === WebSocket.OPEN)
      ? this.mws
      : (this.ws && this.ws.readyState === WebSocket.OPEN ? this.ws : null);
  }

  requestHistory(fields, cb, subscribe = false) {
    const socket = this._chartSocket();
    if (!socket) return null;
    const id = this.nextId();
    this._histCbs = this._histCbs || {};
    this._histCbs[id] = cb;
    this._sendOn(socket, { ...fields, req_id: id, ...(subscribe ? { subscribe: 1 } : {}) });
    return id;
  }

  forgetHistory(subscriptionId) {
    const socket = this._chartSocket();
    if (socket && subscriptionId) this._sendOn(socket, { forget: subscriptionId });
  }

  // One-shot request (active_symbols / trading_times etc.) resolved to a
  // Promise. Reuses the history callback map, so responses never touch the
  // engine's own message router.
  requestOnce(fields) {
    return new Promise((resolve, reject) => {
      const id = this.requestHistory(fields, msg => {
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg);
      });
      if (id == null) reject(new Error('no socket'));
    });
  }

  _resolvePayout(msg) {
    const cb = this._payoutCbs?.[msg.req_id];
    if (!cb) return;
    delete this._payoutCbs[msg.req_id];
    if (msg.error || !msg.proposal) cb(null);
    else cb({ payout: +msg.proposal.payout || 0, askPrice: +msg.proposal.ask_price || 0 });
  }

  _resolveProposal(msg) {
    const cb = this._proposalCbs?.[msg.req_id];
    if (!cb) return;
    delete this._proposalCbs[msg.req_id];
    cb(msg);
  }

  // Currency is fixed per account on Deriv, but the UI reads it here so a
  // future multi-currency account list can drive it.
  setCurrency(currency) { this.currency = currency || 'USD'; this.emit('log', { t: `[AUTH] Currency ${this.currency}`, k: 'i' }); }

  close() {
    this._closing = true;
    this.stopHeartbeat();
    if (this._staleTimer) { this._staleTimer(); this._staleTimer = null; }
    if (this._mwsReconn) { clearTimeout(this._mwsReconn); this._mwsReconn = null; }
    if (this._mws2Reconn) { clearTimeout(this._mws2Reconn); this._mws2Reconn = null; }
    if (this._reconn) { clearTimeout(this._reconn); this._reconn = null; }
    if (this.ws) { try { this.ws.close(); } catch (e) { /* ignore */ } }
    if (this.mws) { try { this.mws.close(); } catch (e) { /* ignore */ } }
    if (this.mws2) { try { this.mws2.close(); } catch (e) { /* ignore */ } }
    this.ws = null; this.mws = null; this.mws2 = null;
    this._mwsSubs.clear(); this._mws2Subs.clear(); this._pendingMarketSubs.clear();
    this._subRetryTimers.forEach(t => clearTimeout(t));
    this._subRetryTimers.clear();
    this.auth = false; this.loggedIn = false; this.connected = false;
    this._setMwsState('idle');
  }
}

export { DEFAULT_APP_ID };
