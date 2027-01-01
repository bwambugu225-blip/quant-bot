import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeribitInstrument, parseDeribitTrades, analyzeOrderFlow } from '../src/platform/crypto/orderflow.js';
import { orderflowUpstreamUrl } from '../server/cryptoOrderflowRoute.js';

const NOW = Date.UTC(2027, 0, 1, 12);

test('Deribit instrument names decode expiry, strike and side', () => {
  const call = parseDeribitInstrument('BTC-2JAN27-48000-C');
  assert.equal(call.type, 'call');
  assert.equal(call.strike, 48000);
  assert.equal(call.expiry, Date.UTC(2027, 0, 2, 8));
  const put = parseDeribitInstrument('ETH-26MAR27-2500-P');
  assert.equal(put.type, 'put');
  assert.equal(put.strike, 2500);
  assert.equal(parseDeribitInstrument('BTC-PERPETUAL'), null);
});

test('trade tape converts premium to USD and rejects malformed prints', () => {
  const trades = parseDeribitTrades({
    trades: [
      { instrument_name: 'BTC-2JAN27-48000-C', timestamp: NOW, amount: 2, price: 0.01, index_price: 50000, iv: 50, direction: 'buy', trade_id: 'a' },
      { instrument_name: 'BTC-2JAN27-48000-C', timestamp: NOW, amount: 1, price: 0, index_price: 50000, direction: 'sell', trade_id: 'b' },
      { instrument_name: 'not-an-option', timestamp: NOW, amount: 1, price: 1, index_price: 50000, direction: 'buy', trade_id: 'c' },
    ],
  });
  assert.equal(trades.length, 1);
  assert.equal(trades[0].premiumUsd, 1000);
  assert.equal(trades[0].iv, 0.5);
});

test('order flow joins chain delta and reports premium, delta and top prints', () => {
  const chain = [
    { name: 'BTC-2JAN27-48000-C', expiry: Date.UTC(2027, 0, 2, 8), strike: 48000, type: 'call', delta: 0.5 },
    { name: 'BTC-2JAN27-45000-P', expiry: Date.UTC(2027, 0, 2, 8), strike: 45000, type: 'put', delta: -0.4 },
  ];
  const trades = [
    { instrument_name: 'BTC-2JAN27-48000-C', timestamp: NOW - 1000, amount: 2, price: 0.02, index_price: 50000, iv: 50, direction: 'buy', trade_id: 'a' },
    { instrument_name: 'BTC-2JAN27-45000-P', timestamp: NOW - 2000, amount: 1, price: 0.03, index_price: 50000, iv: 55, direction: 'buy', trade_id: 'b' },
    { instrument_name: 'BTC-2JAN27-45000-P', timestamp: NOW - 3000, amount: 1, price: 0.01, index_price: 50000, iv: 55, direction: 'sell', trade_id: 'c' },
  ];
  const flow = analyzeOrderFlow({ trades, chain, spot: 50000, now: NOW });
  assert.equal(flow.prints, 3);
  assert.equal(flow.coverage, 1);
  assert.equal(flow.buyPremium, 3500);
  assert.equal(flow.sellPremium, 500);
  assert.equal(flow.netPremium, 3000);
  assert.equal(flow.netDeltaUsd, 2 * 0.5 * 50000 + 1 * -0.4 * 50000 - 1 * -0.4 * 50000);
  assert.equal(flow.bias, 'BULLISH');
  assert.equal(flow.topPrints[0].tradeId, 'a');
});

test('order flow route is allow-listed to BTC and ETH', () => {
  assert.match(orderflowUpstreamUrl('BTC'), /get_last_trades_by_currency\?currency=BTC/);
  assert.match(orderflowUpstreamUrl('ETH'), /get_last_trades_by_currency\?currency=ETH/);
  assert.equal(orderflowUpstreamUrl('SPY'), null);
});
