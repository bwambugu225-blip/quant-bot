import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseOsiCode, parseCboePayload } from '../src/platform/crypto/cboeChain.js';
import { MARKETS, MARKET_GROUPS, CBOE_SYMBOLS, MARKET_IDS, marketById } from '../src/platform/crypto/marketCatalog.js';
import { buildChainFromRows } from '../src/platform/crypto/optionsProvider.js';
import { parseYahooCandles } from '../src/platform/crypto/cryptoCandles.js';
import { analyzeStrategy, strategyPayoff } from '../src/platform/crypto/optionsMath.js';

const NOW = Date.UTC(2027, 0, 1, 12);

test('market catalogue covers crypto, indices, ETFs, commodities, bonds and equities', () => {
  assert.ok(MARKETS.length >= 40);
  assert.equal(new Set(MARKETS.map(market => market.id)).size, MARKETS.length);
  assert.ok(MARKET_GROUPS.includes('CRYPTO'));
  assert.ok(MARKET_GROUPS.includes('INDEX'));
  assert.ok(MARKET_GROUPS.includes('US ETF'));
  assert.ok(MARKET_GROUPS.includes('US EQUITY'));
  assert.ok(MARKET_IDS.has('SPX'));
  assert.ok(MARKET_IDS.has('SPY'));
  assert.ok(CBOE_SYMBOLS.has('_SPX'));
  assert.equal(marketById('spx').cboeSymbol, '_SPX');
  assert.equal(marketById('BTC').source, 'deribit');
});

test('OSI option codes decode expiry, side and strike', () => {
  const parsed = parseOsiCode('SPY270104C00700000');
  assert.equal(parsed.type, 'call');
  assert.equal(parsed.strike, 700);
  assert.equal(parsed.expiry, Date.UTC(2027, 0, 4, 21));
  assert.equal(parseOsiCode('not-an-option'), null);
});

test('CBOE payload is compacted, IV-normalized and contract-scaled', () => {
  const payload = {
    data: {
      symbol: 'SPY',
      current_price: 700,
      iv30: 14.2,
      options: [
        { option: 'SPY270104C00700000', bid: 1, ask: 1.2, iv: 0.14, open_interest: 120, volume: 8 },
        { option: 'SPY270104P00690000', bid: 0.5, ask: 0.7, iv: 0.16, open_interest: 80, volume: 4 },
        { option: 'SPY270104C00800000', bid: 0, ask: 0, iv: 0, open_interest: 0, volume: 0 },
        { option: 'SPY270401C00700000', bid: 1, ask: 1.2, iv: 0.14, open_interest: 10, volume: 1 },
      ],
    },
  };
  const out = parseCboePayload(payload, { symbol: 'SPY', now: NOW, maxDte: 60 });
  assert.equal(out.spot, 700);
  assert.equal(out.iv30, 14.2);
  assert.equal(out.options.length, 2);
  const call = out.options.find(option => option.type === 'call');
  assert.equal(call.multiplier, 100);
  assert.equal(call.iv, 0.14);
  assert.equal(call.mid, 1.1);
  assert.equal(call.strike, 700);
});

test('CBOE rows become enriched chain rows with greeks and multiplier', () => {
  const rows = [{
    name: 'SPY270104C00700000', currency: 'SPY', expiry: NOW + 3 * 86400000,
    strike: 700, type: 'call', spot: 700, bid: 1, ask: 1.2, mid: 1.1,
    iv: 0.14, openInterest: 100, volume: 10, multiplier: 100, contractSize: 100,
  }];
  const chain = buildChainFromRows(rows, NOW, 700);
  assert.equal(chain.rows.length, 1);
  assert.equal(chain.spot, 700);
  assert.equal(chain.rows[0].multiplier, 100);
  assert.ok(chain.rows[0].delta > 0);
  assert.ok(chain.rows[0].gamma > 0);
});

test('a 100x contract multiplier scales premium, payoff and max loss', () => {
  const leg = {
    type: 'call', strike: 100, qty: 1, premium: 5, fairPremium: 5,
    iv: 0.2, multiplier: 100,
  };
  const result = analyzeStrategy({ legs: [leg], S: 100, sigma: 0.2, T: 1, multiplier: 100 });
  assert.equal(result.netPremium, 500);
  assert.equal(strategyPayoff([leg], 120), 2000);
  assert.ok(result.maxLoss <= -500);
});

test('Yahoo candle payload is parsed and sorted', () => {
  const rows = parseYahooCandles({
    data: [
      ['2000', 2, 3, 1, 2.5, 10],
      ['1000', 1, 2, 0.5, 1.5, 5],
      ['3000', 0, 0, 0, 0, 0],
    ],
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].t, 1000);
  assert.equal(rows[1].c, 2.5);
});

test('backtest artifact exposes every past trade', () => {
  const data = JSON.parse(fs.readFileSync(new URL('../public/backtest.json', import.meta.url), 'utf8'));
  const trades = Object.entries(data).flatMap(([currency, row]) => (
    (row.trades || []).map(trade => ({ ...trade, currency }))
  ));
  assert.ok(trades.length > 0);
  for (const trade of trades) {
    assert.ok(trade.currency);
    assert.ok(Number.isFinite(trade.entry_ts));
    assert.ok(Number.isFinite(trade.pnl));
  }
});
