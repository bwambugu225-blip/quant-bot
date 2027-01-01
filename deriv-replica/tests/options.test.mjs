import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeStrategy,
  blackScholes,
  buildVolatilityStrategies,
  expectedMove,
  impliedVolatility,
  normCdf,
  realizedVolatility,
  strategyPayoff,
  summarizeChain,
} from '../src/platform/crypto/optionsMath.js';
import {
  buildOptionChain,
  parseOptionBooks,
  parseOptionInstruments,
} from '../src/platform/crypto/optionsProvider.js';
import { optionsUpstreamUrls } from '../server/cryptoOptionsRoute.js';

const NOW = 1_800_000_000_000;
const DTE = 7;
const T = DTE / 365;

function syntheticChain({ spot = 100, iv = 0.6, strikes = [80, 85, 90, 95, 100, 105, 110, 115, 120] } = {}) {
  const expiry = NOW + DTE * 86400000;
  const rows = [];
  for (const strike of strikes) {
    for (const type of ['call', 'put']) {
      const greeks = blackScholes({ type, S: spot, K: strike, T, r: 0, sigma: iv });
      rows.push({
        name: `SYN-${strike}-${type}`,
        currency: 'BTC',
        expiry,
        dte: DTE,
        strike,
        type,
        spot,
        mid: greeks.price,
        mark: greeks.price,
        bid: greeks.price * 0.99,
        ask: greeks.price * 1.01,
        spreadPct: 0.02,
        iv,
        delta: greeks.delta,
        gamma: greeks.gamma,
        vega: greeks.vega,
        theta: greeks.theta,
        openInterest: 1000,
        volume: 10,
      });
    }
  }
  return rows;
}

test('normal CDF is calibrated', () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 1e-4);
  assert.ok(normCdf(-1.96) < 0.0251);
});

test('Black-Scholes satisfies put-call parity and greek signs', () => {
  const call = blackScholes({ type: 'call', S: 100, K: 100, T: 1, r: 0.03, sigma: 0.25 });
  const put = blackScholes({ type: 'put', S: 100, K: 100, T: 1, r: 0.03, sigma: 0.25 });
  assert.ok(Math.abs((call.price - put.price) - (100 - 100 * Math.exp(-0.03))) < 1e-8);
  assert.ok(call.price > 0 && put.price > 0);
  assert.ok(call.delta > 0 && put.delta < 0);
  assert.ok(call.gamma > 0 && put.gamma > 0);
  assert.ok(call.vega > 0 && put.vega > 0);
  assert.ok(call.theta < 0 && put.theta < 0);
});

test('implied volatility round-trips a Black-Scholes price', () => {
  const price = blackScholes({ type: 'call', S: 100, K: 105, T: 0.5, r: 0, sigma: 0.42 }).price;
  const iv = impliedVolatility({ price, type: 'call', S: 100, K: 105, T: 0.5, r: 0 });
  assert.ok(Math.abs(iv - 0.42) < 1e-6);
  assert.equal(impliedVolatility({ price: 0, type: 'call', S: 100, K: 100, T: 1, r: 0 }), null);
});

test('realized volatility is positive for a moving tape and zero for a flat tape', () => {
  const moving = Array.from({ length: 60 }, (_, index) => ({ c: 100 + (index % 2 ? 2 : -2) + index * 0.05 }));
  const flat = Array.from({ length: 60 }, () => ({ c: 100 }));
  assert.ok(realizedVolatility(moving, { window: 60, periodsPerYear: 24 * 365 }) > 0);
  assert.equal(realizedVolatility(flat, { window: 60 }), 0);
  assert.equal(expectedMove(100, 0.5, 0.25), 25);
});

test('strategy payoff and analysis produce bounded risk and a probability', () => {
  const long = blackScholes({ type: 'call', S: 100, K: 100, T: 0.25, r: 0, sigma: 0.4 });
  const short = blackScholes({ type: 'call', S: 100, K: 110, T: 0.25, r: 0, sigma: 0.4 });
  const legs = [
    { type: 'call', strike: 100, qty: 1, premium: long.price, fairPremium: long.price },
    { type: 'call', strike: 110, qty: -1, premium: short.price, fairPremium: short.price },
  ];
  assert.equal(strategyPayoff(legs, 120), 10);
  const result = analyzeStrategy({ legs, S: 100, sigma: 0.4, T: 0.25 });
  assert.ok(result.netPremium > 0);
  assert.ok(result.maxProfit > 0);
  assert.ok(result.maxLoss < 0);
  assert.ok(result.pop > 0 && result.pop < 1);
  assert.ok(result.breakevens.length >= 1);
  assert.ok(Math.abs(result.ev) < 0.75);
});

test('chain summary finds ATM IV, term structure and 25-delta skew', () => {
  const chain = syntheticChain({ iv: 0.55 });
  const summary = summarizeChain(chain, 100, NOW);
  assert.equal(summary.expiries.length, 1);
  assert.equal(summary.defaultRow.atmStrike, 100);
  assert.ok(Math.abs(summary.atmIv - 0.55) < 1e-9);
  assert.ok(summary.expiries[0].openInterest > 0);
  assert.ok(Math.abs(summary.skew) < 1e-9);
});

test('rich implied volatility selects a short-vol structure', () => {
  const chain = syntheticChain({ iv: 0.7 });
  const built = buildVolatilityStrategies({ chain, spot: 100, now: NOW, realizedVol: 0.4 });
  assert.equal(built.verdict, 'SELL PREMIUM');
  assert.ok(built.vrp > 0.05);
  assert.equal(built.recommended?.kind, 'short-vol');
  assert.equal(built.recommended?.label, 'Iron condor');
  assert.ok(built.recommended.maxLoss < 0);
  assert.ok(built.recommended.pop >= 0.55);
});

test('cheap implied volatility selects a long-vol structure', () => {
  const chain = syntheticChain({ iv: 0.3 });
  const built = buildVolatilityStrategies({ chain, spot: 100, now: NOW, realizedVol: 0.7 });
  assert.equal(built.verdict, 'BUY PREMIUM');
  assert.ok(built.vrp < -0.05);
  assert.equal(built.recommended?.kind, 'long-vol');
  assert.equal(built.recommended?.label, 'Long straddle');
  assert.ok(built.recommended.maxLoss < 0);
});

test('matching implied and realized volatility stands aside', () => {
  const chain = syntheticChain({ iv: 0.5 });
  const built = buildVolatilityStrategies({ chain, spot: 100, now: NOW, realizedVol: 0.5 });
  assert.equal(built.verdict, 'STAND ASIDE');
  assert.equal(built.recommended, null);
});

test('Deribit instrument and book parsers convert coin premium to USD', () => {
  const expiry = NOW + 7 * 86400000;
  const instruments = parseOptionInstruments({
    result: [{
      instrument_name: 'BTC-9JAN27-100000-C',
      base_currency: 'BTC',
      expiration_timestamp: expiry,
      strike: 100000,
      option_type: 'call',
      contract_size: 1,
      state: 'open',
    }],
  });
  const books = parseOptionBooks({
    result: [{
      instrument_name: 'BTC-9JAN27-100000-C',
      mark_price: 0.05,
      mid_price: 0.05,
      bid_price: 0.04,
      ask_price: 0.06,
      mark_iv: 60,
      underlying_price: 100000,
      open_interest: 12,
      volume: 3,
    }],
  });
  const chain = buildOptionChain({ instruments, books }, NOW);
  assert.equal(chain.rows.length, 1);
  assert.equal(chain.rows[0].mid, 5000);
  assert.equal(chain.rows[0].iv, 0.6);
  assert.ok(chain.rows[0].delta > 0);
  assert.equal(chain.spot, 100000);
});

test('option proxy only exposes BTC and ETH', () => {
  assert.ok(optionsUpstreamUrls('BTC').instruments.includes('currency=BTC'));
  assert.ok(optionsUpstreamUrls('eth').books.includes('currency=ETH'));
  assert.equal(optionsUpstreamUrls('SOL'), null);
});
