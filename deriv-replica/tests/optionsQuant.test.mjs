import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeSellOpportunities,
  buildSellStructures,
  enrichChain,
  ivStats,
  marketRead,
  scoreSellStructure,
  sizePosition,
  stressStructure,
  volState,
} from '../src/platform/crypto/optionsQuant.js';
import { blackScholes, impliedVolatility } from '../src/platform/crypto/optionsMath.js';
import { dealerFlow } from '../src/platform/crypto/dealerFlow.js';
import { candlesUpstreamUrl } from '../server/cryptoCandlesRoute.js';

const NOW = Date.UTC(2026, 0, 1);
const EXPIRY = NOW + 7 * 86400000;

function syntheticCandles(count = 220, start = 50000, drift = 8) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const close = start + i * drift + Math.sin(i / 7) * 180;
    out.push({ t: NOW - (count - i) * 3600000, o: close - 20, h: close + 80, l: close - 90, c: close, v: 100 + i });
  }
  return out;
}

function syntheticChain(spot = 52000) {
  const rows = [];
  for (const strike of [44000, 46000, 48000, 50000, 52000, 54000, 56000, 58000, 60000]) {
    for (const type of ['call', 'put']) {
      const T = 7 / 365;
      const iv = type === 'put' && strike < spot ? 0.62 : 0.58;
      const mid = blackScholes({ type, S: spot, K: strike, T, sigma: iv }).price;
      rows.push({
        name: `BTC-${strike}-${type}`,
        currency: 'BTC',
        expiry: EXPIRY,
        dte: 7,
        strike,
        type,
        spot,
        mid,
        bid: mid * 0.99,
        ask: mid * 1.01,
        iv,
        openInterest: 900,
        volume: 20,
        spreadPct: 0.02,
        delta: blackScholes({ type, S: spot, K: strike, T, sigma: iv }).delta,
        gamma: blackScholes({ type, S: spot, K: strike, T, sigma: iv }).gamma,
        vega: blackScholes({ type, S: spot, K: strike, T, sigma: iv }).vega,
        theta: blackScholes({ type, S: spot, K: strike, T, sigma: iv }).theta,
        rho: blackScholes({ type, S: spot, K: strike, T, sigma: iv }).rho,
      });
    }
  }
  return rows;
}

test('Black-Scholes put-call parity and IV round trip', () => {
  const call = blackScholes({ type: 'call', S: 100, K: 100, T: 1, sigma: 0.2 });
  const put = blackScholes({ type: 'put', S: 100, K: 100, T: 1, sigma: 0.2 });
  assert.ok(Math.abs(call.price - put.price) < 1e-6);
  const iv = impliedVolatility({ price: call.price, type: 'call', S: 100, K: 100, T: 1 });
  assert.ok(Math.abs(iv - 0.2) < 1e-4);
});

test('DVOL arrays are normalized and ranked', () => {
  const dvol = Array.from({ length: 120 }, (_, index) => [index, 0, 0, 0, 40 + index * 0.2]);
  const stats = ivStats(dvol, 0.5);
  assert.equal(stats.ivObservations, 120);
  assert.ok(stats.ivRank > 0 && stats.ivRank < 100);
  assert.ok(stats.ivPercentile > 0);
});

test('market read detects a rising tape', () => {
  const read = marketRead(syntheticCandles(240, 50000, 20));
  assert.equal(read.ready, true);
  assert.ok(read.trend > 0);
});

test('sell structures are defined-risk and never buy structures', () => {
  const spot = 52000;
  const chain = enrichChain(syntheticChain(spot), 0.5);
  const structures = buildSellStructures({
    chain,
    spot,
    now: NOW,
    expiry: EXPIRY,
    modelSigma: 0.5,
    cashSecured: true,
    covered: false,
  });
  assert.ok(structures.length >= 3);
  for (const structure of structures) {
    assert.ok(!/buy|long straddle|long vol/i.test(structure.label));
    assert.ok(structure.maxLoss < 0);
    assert.ok(Number.isFinite(structure.maxLoss));
    assert.ok(structure.credit > 0);
    assert.ok(structure.fees > 0);
    assert.ok(structure.maxProfit < structure.credit);
  }
});

test('hard filters veto a negative-EV structure', () => {
  const spot = 52000;
  const chain = enrichChain(syntheticChain(spot), 0.5);
  const structures = buildSellStructures({
    chain, spot, now: NOW, expiry: EXPIRY, modelSigma: 0.5, cashSecured: true,
  });
  const structure = structures[0];
  const vol = volState({
    candles: syntheticCandles(),
    dailyCandles: syntheticCandles(),
    dvol: Array.from({ length: 120 }, (_, index) => [index, 0, 0, 0, 40 + index * 0.2]),
    atmIv: 0.58,
  });
  const signal = scoreSellStructure(
    { ...structure, ev: -1 },
    vol,
    { trend: 0, rsi: 50, rangePosition: 0.5 },
    { dte: 7, eventChecked: true },
  );
  assert.equal(signal.decision, 'NO TRADE');
  assert.ok(signal.hardFilters.some(item => item.includes('Expected value')));
});

test('position sizing respects the risk budget', () => {
  const structure = { maxLoss: -500, collateral: 1000 };
  const sizing = sizePosition(structure, 1200);
  assert.equal(sizing.contracts, 2);
  assert.equal(sizing.totalMaxLoss, 1000);
});

test('stress grid includes spot, IV and time shocks', () => {
  const chain = enrichChain(syntheticChain(), 0.5);
  const structure = buildSellStructures({
    chain, spot: 52000, now: NOW, expiry: EXPIRY, modelSigma: 0.5, cashSecured: true,
  })[0];
  const rows = stressStructure(structure, 52000, 7 / 365, 0.5);
  assert.ok(rows.some(row => row.spotShock === -0.05));
  assert.ok(rows.some(row => row.ivShock === 0.10));
  assert.ok(rows.some(row => row.days === 7));
});

test('full sell-only analysis returns a decision and limitations', () => {
  const spot = 52000;
  const chain = syntheticChain(spot);
  const signal = analyzeSellOpportunities({
    chain,
    spot,
    now: NOW,
    candles: syntheticCandles(),
    dailyCandles: syntheticCandles(),
    dvol: Array.from({ length: 120 }, (_, index) => [index, 0, 0, 0, 35 + index * 0.25]),
    eventChecked: true,
    riskBudget: 5000,
  });
  assert.ok(signal);
  assert.equal(signal.sellOnly, true);
  assert.ok(['SELL', 'CONDITIONAL', 'NO TRADE', 'STAND ASIDE'].includes(signal.verdict));
  assert.ok(signal.reports.length >= 1);
  assert.ok(signal.limitations.length >= 0);
});

test('candle proxy only exposes BTC/ETH and known bars', () => {
  assert.ok(candlesUpstreamUrl('BTC', '1H', 300).includes('BTC-USDT'));
  assert.ok(candlesUpstreamUrl('eth', '1D', 120).includes('ETH-USDT'));
  assert.equal(candlesUpstreamUrl('SOL', '1H', 300), null);
  assert.equal(candlesUpstreamUrl('BTC', '2H', 300), null);
});


test('dealer flow builds gamma walls, max pain and a forced-move score', () => {
  const spot = 52000;
  const chain = syntheticChain(spot);
  const flow = dealerFlow({
    chain,
    spot,
    now: NOW,
    expiry: EXPIRY,
    micro: false,
    maxDte: 14,
    timeframe: '15m',
    market: { trend: 30 },
  });
  assert.ok(flow);
  assert.ok(flow.score >= 0 && flow.score <= 100);
  assert.ok(flow.maxPain > 0);
  assert.ok(flow.callWall > 0);
  assert.ok(flow.putWall > 0);
  assert.ok(flow.topStrikes.length > 0);
  assert.equal(typeof flow.scenario, 'string');
});

test('small-TF mode picks the nearest listed expiry and exposes an intraday plan', () => {
  const spot = 52000;
  const shortExpiry = NOW + 86400000;
  const chain = syntheticChain(spot).map(row => ({ ...row, expiry: shortExpiry, dte: 1 }));
  const signal = analyzeSellOpportunities({
    chain,
    spot,
    now: NOW,
    candles: syntheticCandles(),
    marketCandles: syntheticCandles(),
    dailyCandles: syntheticCandles(),
    dvol: Array.from({ length: 120 }, (_, index) => [index, 0, 0, 0, 40 + index * 0.2]),
    cashSecured: true,
    covered: false,
    eventChecked: true,
    riskBudget: 5000,
    timeframe: '15m',
    micro: true,
  });
  assert.ok(signal);
  assert.equal(signal.micro.enabled, true);
  assert.equal(signal.micro.timeframe, '15m');
  assert.ok(signal.micro.expiryHours > 0);
  assert.ok(signal.micro.horizonHours <= 24);
  assert.ok(signal.micro.horizonMove > 0);
  assert.ok(signal.flow);
});
