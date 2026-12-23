import { analyze } from '../analysis.js';
import { buildProDecision } from './decision.js';
import { TOUCH_MODEL_SHRINK, tickSecondsFor, touchProbability } from '../../lib/touch.js';
import { buildMultiplierProposal, buildRiseFallProposal } from '../../lib/contracts.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export const PRO_SCAN_DEFAULTS = Object.freeze({
  timeframeId: '5m',
  count: 180,
  gapMs: 650,
});

const MARKET_RANK = { synthetic_index: 0, forex: 1, indices: 2, crypto: 3, commodities: 4 };

function marketRank(symbol) {
  if (symbol.market === 'synthetic_index') return symbol.symbol.startsWith('R_') ? 0 : 1;
  return MARKET_RANK[symbol.market] ?? 5;
}

export function scanUniverse(symbols = []) {
  const seen = new Set();
  return symbols
    .filter(s => {
      if (!s?.symbol || seen.has(s.symbol)) return false;
      if (s.open === false || s.suspended) return false;
      seen.add(s.symbol);
      return true;
    })
    .sort((a, b) => marketRank(a) - marketRank(b));
}

async function getContractsWithRetry(feed, symbol, tickSeconds) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await feed.contractsFor(symbol, { tickSeconds });
    } catch (err) {
      lastError = err;
      if (!/rate limit/i.test(err.message || '') || attempt === 2) throw err;
      await sleep(1000 * (attempt + 1));
    }
  }
  throw lastError || new Error('Could not load contracts');
}

async function getCandlesWithRetry(feed, symbol, timeframeId, count) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await feed.getCandles(symbol, timeframeId, count);
    } catch (err) {
      lastError = err;
      if (!/rate limit/i.test(err.message || '') || attempt === 2) throw err;
      await sleep(1200 * (attempt + 1));
    }
  }
  throw lastError || new Error('Could not load candles');
}

function modelledProbability(decision, seconds) {
  if (!(decision?.sigma > 0) || !(decision?.barrierPct > 0) || !(seconds > 0)) return null;
  const raw = touchProbability(decision.barrierPct, decision.sigma, seconds);
  const modelled = decision.side === 'touch' ? raw : 1 - raw;
  return +(0.5 + (modelled - 0.5) * TOUCH_MODEL_SHRINK).toFixed(4);
}

async function quoteTouchDecision(feed, decision, symbol) {
  const chosen = decision.plan.chosen;
  const options = [
    chosen,
    ...(decision.plan.options || []).filter(o => Number(o.seconds) > Number(chosen.seconds)),
  ].slice(0, 3);
  let lastError = null;

  for (let barrierAttempt = 0; barrierAttempt < 2; barrierAttempt += 1) {
    for (const option of options) {
      try {
        const msg = await feed.request({
          proposal: 1,
          amount: 1,
          basis: 'stake',
          currency: 'USD',
          contract_type: decision.side === 'touch' ? 'ONETOUCH' : 'NOTOUCH',
          underlying_symbol: symbol,
          duration: option.duration,
          duration_unit: option.unit,
          barrier: String(decision.barrier),
        }, 15000);
        const proposal = msg.proposal;
        if (!proposal) throw new Error('No proposal returned');
        const ask = Number(proposal.ask_price) || 0;
        const payout = Number(proposal.payout) || 0;
        if (!(ask > 0) || !(payout > 0)) throw new Error('Quote has no payout');
        const multiple = payout / ask;
        const prob = modelledProbability(decision, option.seconds);
        if (prob != null) decision.prob = prob;
        const ev = multiple != null && decision.prob != null ? decision.prob * multiple - 1 : null;
        if (decision.plan?.chosen) {
          decision.plan.chosen.prob = decision.prob;
          decision.plan.chosen.ev = ev;
        }
        if (option !== chosen) {
          decision.duration = option.duration;
          decision.unit = option.unit;
          decision.expirySeconds = option.seconds;
          decision.expiryLabel = option.label;
          decision.expiryType = option.type;
          decision.plan.chosen = option;
        }
        return { ask, payout, multiple, ev, error: null };
      } catch (err) {
        lastError = err;
      }
    }
    const text = lastError?.message || '';
    const canWiden = barrierAttempt === 0
      && decision.price > 0
      && decision.barrierPct > 0
      && decision.direction
      && /barrier|offers no return/i.test(text);
    if (!canWiden) break;
    const pct = Math.min(2, Math.max(decision.barrierPct * 1.5, decision.barrierPct + 0.05));
    const distance = decision.price * pct / 100;
    const decimals = Number.isInteger(decision.decimals) ? decision.decimals : 2;
    decision.barrierPct = +pct.toFixed(3);
    decision.barrier = +(decision.direction === 'below'
      ? decision.price - distance
      : decision.price + distance).toFixed(decimals);
    if (decision.plan) decision.plan.pct = decision.barrierPct;
  }
  return { ask: null, payout: null, multiple: null, ev: null, error: lastError?.message || 'Quote rejected' };
}

async function quoteBinaryDecision(feed, decision, symbol) {
  try {
    const raw = buildRiseFallProposal({
      side: decision.direction,
      stake: 1,
      duration: decision.duration,
      unit: decision.unit,
      symbol,
      currency: 'USD',
    });
    const msg = await feed.request({ proposal: 1, ...raw }, 15000);
    const proposal = msg.proposal;
    if (!proposal) throw new Error('No proposal returned');
    const ask = Number(proposal.ask_price) || 0;
    const payout = Number(proposal.payout) || 0;
    if (!(ask > 0) || !(payout > 0)) throw new Error('Quote has no payout');
    const multiple = payout / ask;
    const ev = Number.isFinite(Number(decision.prob)) ? Number(decision.prob) * multiple - 1 : null;
    decision.ev = ev;
    return { ask, payout, multiple, ev, error: null };
  } catch (err) {
    return { ask: null, payout: null, multiple: null, ev: null, error: err.message || 'Quote rejected' };
  }
}

async function quoteMultiplierDecision(feed, decision, symbol) {
  try {
    const raw = buildMultiplierProposal({
      side: decision.direction,
      stake: 1,
      multiplier: decision.multiplier,
      symbol,
      currency: 'USD',
      stopLoss: decision.stopLoss,
      takeProfit: decision.takeProfit,
    });
    const msg = await feed.request({ proposal: 1, ...raw }, 15000);
    const proposal = msg.proposal;
    if (!proposal) throw new Error('No proposal returned');
    const ask = Number(proposal.ask_price) || 0;
    if (!(ask > 0)) throw new Error('Quote has no ask price');
    return { ask, payout: null, multiple: null, ev: null, error: null };
  } catch (err) {
    return { ask: null, payout: null, multiple: null, ev: null, error: err.message || 'Quote rejected' };
  }
}

async function quoteDecision(feed, decision, symbol) {
  if (!feed?.request || decision.action !== 'trade') return null;
  if (decision.tradeType === 'multiplier') return quoteMultiplierDecision(feed, decision, symbol);
  if (decision.tradeType === 'risefall') return quoteBinaryDecision(feed, decision, symbol);
  if (!decision.plan?.chosen) return null;
  return quoteTouchDecision(feed, decision, symbol);
}

export function rankScans(rows = []) {
  return rows
    .filter(row => row?.decision?.action === 'trade')
    .sort((a, b) => {
      const confidence = Number(b.confidence) - Number(a.confidence);
      if (confidence) return confidence;
      const ev = Number(b.ev) - Number(a.ev);
      if (ev) return ev;
      return Number(b.decision?.candidates?.[0]?.score || 0) - Number(a.decision?.candidates?.[0]?.score || 0);
    });
}

export async function scanMarkets({
  feed,
  symbols = [],
  timeframeId = PRO_SCAN_DEFAULTS.timeframeId,
  count = PRO_SCAN_DEFAULTS.count,
  mode = 'auto',
  minConfidence = 0,
  minEdge = 0,
  gapMs = PRO_SCAN_DEFAULTS.gapMs,
  getBounds,
  onProgress,
  onQualified,
  shouldStop,
} = {}) {
  if (!feed?.getCandles) throw new Error('Market feed is not ready');
  const universe = scanUniverse(symbols);
  const rows = [];
  const errors = [];
  let skipped = 0;
  let attempted = 0;
  let first = null;

  for (let i = 0; i < universe.length; i += 1) {
    if (shouldStop?.()) break;
    const info = universe[i];
    attempted = i + 1;
    try {
      const tickSeconds = tickSecondsFor(info.symbol);
      const contracts = feed.contractsFor
        ? await getContractsWithRetry(feed, info.symbol, tickSeconds)
        : null;
      if (contracts && !contracts.hasTouch && !contracts.hasRiseFall && !contracts.hasMultiplier) {
        skipped += 1;
        onProgress?.({
          scanning: true,
          scanned: rows.length,
          attempted,
          total: universe.length,
          skipped,
          qualified: rankScans(rows).length,
          rows: rows.slice(),
          ranked: rankScans(rows),
          best: rankScans(rows)[0] || null,
          errors: errors.slice(),
          first,
        });
        if (gapMs) await sleep(gapMs);
        continue;
      }
      const candles = await getCandlesWithRetry(feed, info.symbol, timeframeId, count);
      if (!Array.isArray(candles) || candles.length < 60) throw new Error('Not enough candles');
      const analysis = analyze(candles, { pip: info.decimals ?? 2 });
      const lastPrice = Number(candles[candles.length - 1]?.close);
      const bounds = typeof getBounds === 'function' ? getBounds(info.symbol) : null;
      const decision = buildProDecision({
        analysis,
        multi: { scanOnly: true },
        symbolInfo: info,
        lastPrice,
        decimals: contracts?.barrierDecimals ?? info.decimals ?? 2,
        timeframeId,
        mode,
        minConfidence,
        minEdge,
        contracts,
        tickSeconds,
        bounds,
      });
      let quote = null;
      if (decision.action === 'trade') {
        quote = await quoteDecision(feed, decision, info.symbol);
        if (quote?.error) {
          decision.action = 'stand-aside';
          decision.reason = 'quote-unavailable';
          decision.quote = quote;
        } else if (quote && quote.ev != null && quote.ev < Number(minEdge || 0)) {
          decision.action = 'stand-aside';
          decision.reason = 'thin-quote-edge';
          decision.ev = quote.ev;
          decision.quote = quote;
        } else if (quote) {
          decision.ev = quote.ev;
          decision.quote = quote;
        }
      }
      const row = {
        symbol: info.symbol,
        name: info.name || info.symbol,
        symbolInfo: info,
        decimals: contracts?.barrierDecimals ?? info.decimals ?? 2,
        contracts,
        lastPrice,
        analysis,
        decision,
        action: decision.action,
        tradeType: decision.tradeType || decision.side || null,
        side: decision.side || null,
        direction: decision.direction || null,
        label: decision.label || 'STAND ASIDE',
        confidence: decision.confidence,
        grade: decision.grade,
        ev: decision.ev ?? null,
        prob: decision.prob ?? null,
        multiplier: decision.multiplier ?? null,
        riskReward: decision.riskReward ?? null,
        riskPct: decision.riskPct ?? null,
        rewardPct: decision.rewardPct ?? null,
        stopPrice: decision.stopPrice ?? null,
        targetPrice: decision.targetPrice ?? null,
        quote: decision.quote || null,
        barrierPct: decision.barrierPct ?? null,
        expiryLabel: decision.expiryLabel || null,
        at: Date.now(),
      };
      rows.push(row);
      if (row.action === 'trade') {
        if (!first) first = row;
        onQualified?.(row, { scanned: i + 1, total: universe.length });
      }
    } catch (err) {
      errors.push({ symbol: info.symbol, error: err.message || 'Scan failed' });
    }
    const rankedSoFar = rankScans(rows);
    onProgress?.({
      scanning: true,
      scanned: rows.length,
      attempted,
      total: universe.length,
      skipped,
      qualified: rankedSoFar.length,
      rows: rows.slice(),
      ranked: rankedSoFar,
      best: rankedSoFar[0] || null,
      errors: errors.slice(),
      first,
    });
    if (gapMs) await sleep(gapMs);
  }

  const ranked = rankScans(rows);
  const summary = {
    aPlus: ranked.filter(r => r.grade === 'A+').length,
    aGrade: ranked.filter(r => r.grade === 'A').length,
    avgConfidence: ranked.length ? Math.round(ranked.reduce((s, r) => s + (Number(r.confidence) || 0), 0) / ranked.length) : 0,
  };
  return {
    at: Date.now(),
    timeframeId,
    total: universe.length,
    scanned: rows.length,
    attempted,
    skipped,
    qualified: ranked.length,
    rows,
    ranked,
    summary,
    first: first || ranked[0] || null,
    best: ranked[0] || null,
    errors,
    scanning: false,
  };
}
