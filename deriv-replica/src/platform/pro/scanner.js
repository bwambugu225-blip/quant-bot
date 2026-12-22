import { analyze } from '../analysis.js';
import { buildProDecision } from './decision.js';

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
  let first = null;

  for (let i = 0; i < universe.length; i += 1) {
    if (shouldStop?.()) break;
    const info = universe[i];
    try {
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
        decimals: info.decimals ?? 2,
        timeframeId,
        mode,
        minConfidence,
        minEdge,
        bounds,
      });
      const row = {
        symbol: info.symbol,
        name: info.name || info.symbol,
        symbolInfo: info,
        decimals: info.decimals ?? 2,
        lastPrice,
        analysis,
        decision,
        action: decision.action,
        side: decision.side || null,
        direction: decision.direction || null,
        label: decision.label || 'STAND ASIDE',
        confidence: decision.confidence,
        grade: decision.grade,
        ev: decision.ev ?? null,
        prob: decision.prob ?? null,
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
      attempted: i + 1,
      total: universe.length,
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
    attempted: Math.min(universe.length, rows.length + errors.length),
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
