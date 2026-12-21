// Shared fixtures. Deterministic tapes so a failure is reproducible, and a fake
// WebSocket client that stands in only for the socket boundary (send/buy). The
// store, indicators, terminal routing and trade lifecycle are the real code.
import { Terminal } from '../src/lib/terminal.js';

export function lcg(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

// A tick tape: { times: [], prices: [] } with `n` ticks, one per second.
export function tickTape(n = 1000, seed = 1, drift = 0, vol = 0.0008) {
  const r = lcg(seed);
  const times = [];
  const prices = [];
  let px = 1000;
  const t0 = 1_700_000_000;
  for (let i = 0; i < n; i++) {
    px += drift * px + (r() - 0.5) * 2 * vol * px;
    times.push(t0 + i);
    prices.push(+px.toFixed(5));
  }
  return { times, prices };
}

export function candles(n = 200, seed = 3, drift = 0, vol = 0.0011) {
  const r = lcg(seed);
  const out = [];
  let px = 1000;
  for (let i = 0; i < n; i++) {
    px += drift * px + (r() - 0.5) * 2 * vol * px;
    const o = px, c = px + (r() - 0.5) * vol * px;
    out.push({ epoch: 1_700_000_000 + i * 60, open: o, high: Math.max(o, c) * 1.0002, low: Math.min(o, c) * 0.9998, close: c, ticks: 5, volume: 5 });
  }
  return out;
}

// Fake DerivClient. `send` records every message; `buy` records buys. With
// `autoTrade` on, a proposal is answered and the buy settles a fake contract, so
// the full placeTouch → proposal → buy → contract path can be exercised.
export class FakeClient {
  constructor() {
    this.handlers = {};
    this.sent = [];
    this.bought = [];
    this.auth = true;
    this.loggedIn = true;
    this.accountId = 'VRTC1';
    this.accountType = 'demo';
    this.balance = 1000;
    this.currency = 'USD';
    this.autoTrade = false;
    this.payoutMultiple = 1.95;
    this.ws = null;
  }

  on(evt, fn) { (this.handlers[evt] = this.handlers[evt] || []).push(fn); return this; }
  emit(evt, ...a) { (this.handlers[evt] || []).forEach(fn => fn(...a)); }

  send(obj) {
    this.sent.push(obj);
    if (this.autoTrade && obj.proposal) {
      this.emit('message', { msg_type: 'proposal', proposal: { id: 'P1', ask_price: obj.amount, payout: obj.amount * this.payoutMultiple } });
    }
    return true;
  }

  buy(id, price, limitOrder = null) {
    this.bought.push({ id, price, limitOrder });
    if (this.autoTrade) {
      this.emit('message', { msg_type: 'buy', buy: { contract_id: 9001, buy_price: price, payout: price * this.payoutMultiple } });
    }
    return true;
  }

  proposals() { return this.sent.filter(s => s.proposal); }
  lastProposal() { return this.proposals().at(-1); }

  requestContractsFor(symbol, cb) { Promise.resolve().then(() => cb({ contracts_for: { available: [] } })); return 1; }
  requestPayout(fields, cb) { cb({ payout: 1.95, askPrice: 1 }); return 1; }
  subscribeMarket() { return 1; }
  connectMarket() {}
  marketHealth() { return { state: 'open', connected: true, age: 500, rate: 1, ticks: 1000, reconnects: 0 }; }
  close() { this.auth = false; this.loggedIn = false; }
}

export function makeTerminal() {
  const terminal = new Terminal();
  const client = new FakeClient();
  terminal.attach(client);
  return { terminal, client };
}

// Push a tape into the terminal as a history response.
export function loadTape(terminal, sym, tape) {
  terminal._onHistory({ echo_req: { ticks_history: sym }, history: { times: tape.times, prices: tape.prices } });
}

// Feed a live tick to the terminal.
export function tick(terminal, sym, price, epoch) {
  terminal._onTick({ tick: { symbol: sym, quote: price, epoch } });
}
