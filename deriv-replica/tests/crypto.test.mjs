import test from 'node:test';
import assert from 'node:assert/strict';
import { CRYPTO_ASSETS, cryptoAsset } from '../src/platform/crypto/assets.js';
import {
  computeCryptoModel,
  marketBreadth,
  rankModels,
  percentileRank,
  zscore,
  volumeProfile,
} from '../src/platform/crypto/model.js';
import { upstreamUrl } from '../server/cryptoRoute.js';
import { buildSniperPlan, replaySniper, sniperStats, SNIPER_MIN_SCORE } from '../src/platform/crypto/sniper.js';
import {
  parseCandles,
  parseCoinbaseCandles,
  parseCoinbaseTicker,
  parseFunding,
  parseLongShort,
  parseOpenInterest,
  parseOpenInterestSnapshot,
  parseTaker,
  parseTickers,
} from '../src/platform/crypto/provider.js';

function bars({ count = 220, start = 100, drift = 0.25, vol = 0.8, seed = 7, decay = 1 } = {}) {
  let price = start;
  let state = seed;
  const random = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const scale = decay === 1 ? 1 : (1 - i / count) * (1 - decay) + decay;
    const open = price;
    const shock = (random() - 0.5) * vol * scale;
    const close = open + drift * scale + shock;
    const high = Math.max(open, close) + random() * vol * 0.4 * scale;
    const low = Math.min(open, close) - random() * vol * 0.4 * scale;
    out.push({
      t: 1700000000000 + i * 3600000,
      o: open,
      h: high,
      l: low,
      c: close,
      v: 1000 * (0.8 + random() * 0.4),
      qv: 0,
      confirm: true,
    });
    price = close;
  }
  return out;
}

function dealerFixture({ crowded = 'long', partial = false } = {}) {
  const fundingHistory = Array.from({ length: 30 }, (_, i) => 0.00005 + i * 0.000001);
  const longCrowded = crowded === 'long';
  const shortCrowded = crowded === 'short';
  return {
    available: true,
    partial,
    source: 'okx',
    funding: {
      current: longCrowded ? 0.0009 : shortCrowded ? -0.0009 : 0.0001,
      next: 0.0001,
      premium: 0.0001,
      history: fundingHistory,
    },
    openInterest: Array.from({ length: 30 }, (_, i) => ({
      t: 1700000000000 + i * 3600000,
      oi: 1e9 * (1 + i * 0.01),
      volume: 1e8,
    })),
    longShort: Array.from({ length: 30 }, (_, i) => ({
      t: 1700000000000 + i * 3600000,
      ratio: longCrowded ? 2.6 : shortCrowded ? 0.6 : 1.5,
    })),
    taker: Array.from({ length: 30 }, (_, i) => ({
      t: 1700000000000 + i * 3600000,
      sell: longCrowded ? 35 : 65,
      buy: longCrowded ? 65 : 35,
      ratio: longCrowded ? 0.65 : 0.35,
    })),
    errors: partial ? ['long/short'] : [],
  };
}

const btc = { change24h: 1.2, returns: [] };

test('the crypto catalogue carries the 30 majors with unique venue mappings', () => {
  assert.equal(CRYPTO_ASSETS.length, 30);
  assert.equal(new Set(CRYPTO_ASSETS.map(asset => asset.id)).size, 30);
  assert.equal(new Set(CRYPTO_ASSETS.map(asset => asset.instId)).size, 30);
  for (const asset of CRYPTO_ASSETS) {
    assert.match(asset.instId, /^[A-Z0-9]+-USDT$/);
    assert.match(asset.swap, /^[A-Z0-9]+-USDT-SWAP$/);
    assert.ok(asset.coinbase);
    assert.ok(asset.sector);
  }
  assert.equal(cryptoAsset('BTC').sym, 'BTC');
  assert.equal(cryptoAsset('unknown').sym, 'BTC');
});

test('OKX ticker parsing computes the 24H change and quote volume', () => {
  const tickers = parseTickers({
    code: '0',
    data: [{
      instId: 'BTC-USDT',
      last: '50000',
      open24h: '40000',
      high24h: '51000',
      low24h: '39000',
      bidPx: '49990',
      askPx: '50010',
      vol24h: '100',
      volCcy24h: '5000000',
      ts: '1700000000000',
    }],
  });
  const btcTicker = tickers.get('BTC-USDT');
  assert.equal(btcTicker.price, 50000);
  assert.equal(btcTicker.change24h, 25);
  assert.equal(btcTicker.volume24h, 5000000);
});

test('OKX candle parsing sorts oldest first and drops the forming bar', () => {
  const barsOut = parseCandles({
    code: '0',
    data: [
      ['1700003600000', '101', '102', '100', '101.5', '10', '0', '1000', '1'],
      ['1700000000000', '100', '101', '99', '100.5', '12', '0', '1200', '1'],
      ['1700007200000', '101.5', '103', '101', '102', '8', '0', '800', '0'],
    ],
  });
  assert.equal(barsOut.length, 2);
  assert.equal(barsOut[0].t, 1700000000000);
  assert.equal(barsOut[1].c, 101.5);
});

test('dealer parsers normalise funding, open interest, long/short and taker flow', () => {
  const funding = parseFunding(
    { code: '0', data: [{ fundingRate: '0.0002', nextFundingRate: '0.0001', premium: '0.00005' }] },
    { code: '0', data: [
      { fundingTime: '1700003600000', realizedRate: '0.0001' },
      { fundingTime: '1700000000000', realizedRate: '0.0002' },
    ] },
  );
  assert.equal(funding.current, 0.0002);
  assert.equal(funding.next, 0.0001);
  assert.deepEqual(funding.history, [0.0002, 0.0001]);

  const oi = parseOpenInterest({ code: '0', data: [
    ['1700003600000', '2000', '300'],
    ['1700000000000', '1000', '100'],
  ] });
  assert.equal(oi.at(-1).oi, 2000);

  const snapshot = parseOpenInterestSnapshot({ code: '0', data: [{ ts: '1700000000000', oiUsd: '1234' }] });
  assert.equal(snapshot[0].oi, 1234);

  const ls = parseLongShort({ code: '0', data: [['1700000000000', '2.1']] });
  assert.equal(ls[0].ratio, 2.1);

  const taker = parseTaker({ code: '0', data: [['1700000000000', '40', '60']] });
  assert.equal(taker[0].ratio, 0.6);
});

test('Coinbase fallback parsers map the product payload', () => {
  const barsOut = parseCoinbaseCandles([
    [1700003600, 100, 103, 99, 102, 12],
    [1700000000, 98, 101, 97, 100, 10],
  ]);
  assert.equal(barsOut.length, 2);
  assert.equal(barsOut[0].t, 1700000000000);
  assert.equal(barsOut.at(-1).c, 102);

  const ticker = parseCoinbaseTicker(
    { price: '50000', bid: '49990', ask: '50010' },
    { open: '40000', high: '51000', low: '39000', volume: '1000' },
  );
  assert.equal(ticker.price, 50000);
  assert.equal(ticker.change24h, 25);
});

test('ORACLE warms up instead of inventing a read on thin data', () => {
  const model = computeCryptoModel({
    asset: CRYPTO_ASSETS[0],
    ticker: { price: 100, change24h: 0 },
    candles: bars({ count: 12 }),
    dealer: null,
  });
  assert.equal(model.ready, false);
  assert.equal(model.grade, 'D');
  assert.equal(model.bias, 'neutral');
  assert.match(model.reason, /Need 40/);
});

test('a trending tape with crowded longs builds a long-squeeze scenario', () => {
  const model = computeCryptoModel({
    asset: CRYPTO_ASSETS[0],
    ticker: { price: bars({ count: 220 }).at(-1).c, change24h: -3 },
    candles: bars({ count: 220, drift: -0.3 }),
    dealer: dealerFixture({ crowded: 'long' }),
    btc,
  });
  assert.equal(model.ready, true);
  assert.equal(model.trend.direction, 'bearish');
  assert.equal(model.dealer.available, true);
  assert.equal(model.dealer.positioning, 'long-crowded');
  assert.ok(model.dealer.squeezeRisk > 50);
  assert.equal(model.scenario.id, 'long-squeeze');
  assert.ok(model.levels.length > 0);
  assert.ok(model.effects.length > 0);
  assert.ok(model.reversal.probability >= 0 && model.reversal.probability <= 100);
  assert.ok(model.confidence >= 0 && model.confidence <= 100);
  assert.ok(model.levels.every(level => Number.isFinite(level.price)));
  assert.ok(model.levels.every(level => Math.abs(level.distancePct) <= 9));
});

test('crowded shorts against an up trend build a short-squeeze scenario', () => {
  const candles = bars({ count: 220, drift: 0.3 });
  const model = computeCryptoModel({
    asset: CRYPTO_ASSETS[1],
    ticker: { price: candles.at(-1).c, change24h: 4 },
    candles,
    dealer: dealerFixture({ crowded: 'short' }),
    btc,
  });
  assert.equal(model.trend.direction, 'bullish');
  assert.equal(model.dealer.positioning, 'short-crowded');
  assert.equal(model.scenario.id, 'short-squeeze');
  assert.equal(model.dealer.longShortBias, 'short-crowded');
});

test('a quiet, decaying tape is classified as compression', () => {
  const candles = bars({ count: 220, drift: 0, vol: 3, decay: 0.05 });
  const model = computeCryptoModel({
    asset: CRYPTO_ASSETS[3],
    ticker: { price: candles.at(-1).c, change24h: 0 },
    candles,
    dealer: dealerFixture({ crowded: 'neutral' }),
    btc,
  });
  assert.equal(model.volatility.regime, 'compression');
  assert.ok(model.volatility.percentile < 30);
});

test('the dealer feed degrades to a price proxy instead of breaking the model', () => {
  const candles = bars({ count: 220 });
  const model = computeCryptoModel({
    asset: CRYPTO_ASSETS[0],
    ticker: { price: candles.at(-1).c, change24h: 1 },
    candles,
    dealer: null,
    btc,
  });
  assert.equal(model.ready, true);
  assert.equal(model.dealer.available, false);
  assert.equal(model.dealer.source, 'price-proxy');
  assert.ok(Number.isFinite(model.score));
  assert.ok(model.levels.length > 0);
});

test('partial dealer data is flagged and does not fake an open-interest signal', () => {
  const dealer = dealerFixture({ crowded: 'long', partial: true });
  dealer.openInterest = [];
  dealer.longShort = [];
  dealer.taker = [];
  const candles = bars({ count: 220 });
  const model = computeCryptoModel({
    asset: CRYPTO_ASSETS[0],
    ticker: { price: candles.at(-1).c, change24h: 1 },
    candles,
    dealer,
    btc,
  });
  assert.equal(model.dealer.available, true);
  assert.equal(model.dealer.partial, true);
  assert.equal(model.dealer.oiSignal, 'unknown');
  assert.equal(model.dealer.oiChangePct, null);
  assert.match(model.dealer.summary, /Partial dealer feed/);
});

test('volume profile finds a point of control and a value area', () => {
  const candles = bars({ count: 120, vol: 0.2, drift: 0 });
  const profile = volumeProfile(candles, 20);
  assert.equal(profile.bins.length, 20);
  assert.ok(profile.poc >= profile.val && profile.poc <= profile.vah);
  assert.ok(profile.total > 0);
});

test('ranking and breadth prefer conviction and count the risk regime', () => {
  const candles = bars({ count: 220 });
  const strong = computeCryptoModel({
    asset: CRYPTO_ASSETS[0],
    ticker: { price: candles.at(-1).c, change24h: 2 },
    candles,
    dealer: dealerFixture({ crowded: 'short' }),
    btc,
  });
  const weak = computeCryptoModel({
    asset: CRYPTO_ASSETS[1],
    ticker: { price: candles.at(-1).c, change24h: 0 },
    candles: bars({ count: 220, drift: 0, vol: 0.4 }),
    dealer: dealerFixture({ crowded: 'neutral' }),
    btc,
  });
  const ranked = rankModels([weak, strong]);
  assert.equal(ranked[0].id, 'btc');
  const breadth = marketBreadth([strong, weak]);
  assert.equal(breadth.total, 2);
  assert.equal(breadth.bullish + breadth.bearish + breadth.neutral, 2);
  assert.ok(['risk-on', 'risk-off', 'mixed'].includes(breadth.riskOn));
});

test('the dealer proxy only accepts the allow-listed OKX statistics', () => {
  assert.match(
    upstreamUrl({ kind: 'open-interest', ccy: 'BTC', swap: 'BTC-USDT-SWAP' }),
    /open-interest-volume\?ccy=BTC/,
  );
  assert.match(
    upstreamUrl({ kind: 'long-short', ccy: 'ETH', swap: 'ETH-USDT-SWAP' }),
    /long-short-account-ratio\?ccy=ETH/,
  );
  assert.equal(upstreamUrl({ kind: 'unknown', ccy: 'BTC', swap: 'BTC-USDT-SWAP' }), null);
  assert.equal(upstreamUrl({ kind: 'open-interest', ccy: 'BTC; DROP', swap: 'BTC-USDT-SWAP' }), null);
  assert.equal(upstreamUrl({ kind: 'open-interest', ccy: 'BTC', swap: 'https://evil.example' }), null);
});

test('statistical helpers stay bounded and stable', () => {
  assert.equal(percentileRank(5, [1, 2, 3, 4, 5]), 100);
  assert.equal(percentileRank(0, [1, 2, 3]), 0);
  assert.equal(zscore(5, [5, 5, 5]), 0);
  assert.ok(zscore(10, [1, 2, 3, 4, 5]) > 1);
});


test('a squeeze setup produces a future strike with trigger, stop and targets', () => {
  const candles = bars({ count: 220, drift: 0.3, vol: 1.1 });
  const model = computeCryptoModel({
    asset: CRYPTO_ASSETS[1],
    ticker: { price: candles.at(-1).c, change24h: 4 },
    candles,
    dealer: dealerFixture({ crowded: 'short' }),
    btc,
  });
  assert.equal(model.scenario.id, 'short-squeeze');
  const plan = buildSniperPlan(model, { now: 1700000000000 });
  assert.ok(plan);
  assert.equal(plan.direction, 'long');
  assert.equal(plan.mode, 'breakout');
  assert.ok(plan.entry > plan.price, 'long breakout strike must sit above spot');
  assert.ok(plan.stop < plan.entry);
  assert.ok(plan.targets[0] > plan.entry);
  assert.ok(plan.targets[1] > plan.targets[0]);
  assert.ok(plan.rr >= 1.6);
  assert.ok(plan.entryZone[0] < plan.entry && plan.entryZone[1] > plan.entry);
  assert.match(plan.trigger, /close above/i);
  assert.ok(plan.score >= 0 && plan.score <= 100);
  assert.ok(plan.pTarget >= 18 && plan.pTarget <= 92);
  assert.ok(plan.reasons.length >= 4);
  assert.equal(plan.expiresAt, 1700000000000 + plan.horizonHours * 3600000);
});

test('a long-squeeze setup strikes below spot for a breakdown', () => {
  const candles = bars({ count: 220, drift: -0.3, vol: 1.1 });
  const model = computeCryptoModel({
    asset: CRYPTO_ASSETS[0],
    ticker: { price: candles.at(-1).c, change24h: -4 },
    candles,
    dealer: dealerFixture({ crowded: 'long' }),
    btc,
  });
  assert.equal(model.scenario.id, 'long-squeeze');
  const plan = buildSniperPlan(model);
  assert.ok(plan);
  assert.equal(plan.direction, 'short');
  assert.equal(plan.mode, 'breakdown');
  assert.ok(plan.entry < plan.price, 'short breakdown strike must sit below spot');
  assert.ok(plan.stop > plan.entry);
  assert.ok(plan.targets[0] < plan.entry);
});

test('a flat model cannot qualify a sniper even if it returns a watch plan', () => {
  const candles = bars({ count: 220, drift: 0, vol: 0.3, decay: 0.2 });
  const model = computeCryptoModel({
    asset: CRYPTO_ASSETS[4],
    ticker: { price: candles.at(-1).c, change24h: 0 },
    candles,
    dealer: dealerFixture({ crowded: 'neutral' }),
    btc,
  });
  const plan = buildSniperPlan(model);
  if (plan) {
    assert.equal(plan.qualifies, false);
    assert.ok(plan.score < SNIPER_MIN_SCORE || plan.rr < 1.6);
  }
});

test('replay marks past signals and summarises their moves', () => {
  const candles = bars({ count: 240, drift: 0.3, vol: 1.2, seed: 11 });
  const history = replaySniper(candles, { lookback: 80, step: 5, horizon: 12, minScore: 0 });
  assert.equal(history.version, 'sniper-1');
  assert.ok(history.points.length > 0 && history.points.length <= 96);
  assert.ok(history.startIndex >= 0);
  assert.ok(history.signals.length > 0);
  for (const signal of history.signals) {
    assert.ok(Number.isFinite(signal.entry));
    assert.ok(Number.isFinite(signal.stop));
    assert.ok(Number.isFinite(signal.target));
    assert.ok(['long', 'short'].includes(signal.direction));
    assert.ok(['win', 'loss', 'open', 'missed'].includes(signal.outcome));
    assert.ok(Number.isFinite(signal.movePct));
    assert.ok(Number.isFinite(signal.rMultiple));
  }
  assert.equal(history.stats.count, history.signals.length);
  assert.equal(
    history.stats.wins + history.stats.losses + history.stats.open + history.stats.missed,
    history.stats.count,
  );
});

test('sniper statistics separate resolved wins from missed entries', () => {
  const stats = sniperStats([
    { outcome: 'win', rMultiple: 2, movePct: 2 },
    { outcome: 'win', rMultiple: 1.5, movePct: 1.5 },
    { outcome: 'loss', rMultiple: -1, movePct: -1 },
    { outcome: 'open', rMultiple: 0.4, movePct: 0.4 },
    { outcome: 'missed', rMultiple: 0, movePct: 0 },
  ]);
  assert.equal(stats.count, 5);
  assert.equal(stats.wins, 2);
  assert.equal(stats.losses, 1);
  assert.equal(stats.missed, 1);
  assert.equal(stats.winRate, (2 / 3) * 100);
  assert.equal(stats.profitFactor, 3.5);
  assert.ok(stats.avgR > 0);
});
