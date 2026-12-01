// Offline-capable Local AI analyst & assistant.
// Runs deterministically in-browser with zero network calls whenever Gemini is
// offline, unreachable, or unconfigured. It reads the same candle
// tape, quantitative indicators, and price-action structure to produce a
// calibrated market insight and execute natural-language desk commands.
import { indicatorSnapshot, efficiencyRatio, choppiness, zscore, closes } from './indicators.js';
import { analyzePriceAction } from './priceAction.js';
import { normalizeAnalysis } from './aiContext.js';
import { SYMBOLS, decimalsFor } from './symbols.js';
import { TIMEFRAMES } from './marketStore.js';

const isNum = v => v != null && Number.isFinite(+v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function analyzeLocalMarket({
  symbol = 'R_75', info, timeframe = '5s', candles = [], price = null, setup = null,
  fallbackReason = null,
} = {}) {
  if (!Array.isArray(candles) || candles.length < 25) return null;
  const dp = decimalsFor(symbol);
  const closed = candles.length >= 46 ? candles.slice(0, -1) : candles;
  const pa = setup || analyzePriceAction(closed, { pip: dp });
  const snap = indicatorSnapshot(candles);
  const cls = closes(candles);
  const px = isNum(price) ? +price : (snap.price ?? candles[candles.length - 1]?.close);
  if (!isNum(px)) return null;

  const eff = pa.efficiency ?? efficiencyRatio(candles, 20);
  const chop = choppiness(candles, 14);
  const z = zscore(cls, 20);
  const rsi = pa.rsi ?? snap.rsi;
  const adx = pa.adx ?? snap.adx;
  const macdHist = pa.macdHist ?? snap.macd?.hist;
  const e20 = pa.ema20 ?? snap.emaFast;
  const e50 = pa.ema50 ?? snap.emaSlow;
  const atr = pa.atr ?? snap.atr ?? px * 0.001;

  // Multi-factor directional score in [-100, +100]
  let score = 0;
  if (pa.structure === 'up') score += 28;
  else if (pa.structure === 'down') score -= 28;

  if (isNum(e20) && isNum(e50)) {
    score += e20 > e50 ? 14 : e20 < e50 ? -14 : 0;
    score += px > e20 ? 10 : px < e20 ? -10 : 0;
  }

  if (snap.superTrend?.dir === 1) score += 12;
  else if (snap.superTrend?.dir === -1) score -= 12;

  if (isNum(macdHist)) {
    score += macdHist > 0 ? 10 : macdHist < 0 ? -10 : 0;
  }

  if (isNum(rsi)) {
    if (rsi >= 55 && rsi <= 72) score += 10;
    else if (rsi <= 45 && rsi >= 28) score -= 10;
    else if (rsi > 76) score -= 8; // overbought fade risk
    else if (rsi < 24) score += 8; // oversold bounce risk
  }

  if (pa.bos) score += pa.bos.dir === 'up' ? 10 : -10;
  if (pa.sweep === 'bull_sweep') score += 14;
  else if (pa.sweep === 'bear_sweep') score -= 14;

  if (pa.state === 'confirmed' && pa.bias) {
    score += pa.bias === 'up' ? 18 : -18;
  }

  // Chop / low-efficiency dampening
  const isChoppy = (isNum(chop) && chop > 61.8) || (isNum(eff) && eff < 0.2) || (isNum(adx) && adx < 16);
  if (isChoppy) score *= 0.6;

  const absScore = Math.abs(score);
  const bias = score >= 18 ? 'bullish' : score <= -18 ? 'bearish' : 'neutral';

  // Confidence calibration (conservative in ranging/late states)
  let confidence = 44 + absScore * 0.45;
  if (pa.state === 'confirmed') confidence = Math.max(confidence, Math.min(90, pa.quality + 4));
  else if (pa.state === 'late') confidence = Math.min(confidence, 64);
  else if (pa.state === 'wait' && isChoppy) confidence = Math.min(confidence, 58);
  if (pa.choch) confidence -= 8;
  confidence = clamp(Math.round(confidence), 35, 92);

  // Strategy side selection
  let playSide = 'wait';
  let playText = 'Stand aside — wait for structure confirmation.';
  let recommendedPct = null;

  if (pa.strategy?.side && pa.strategy.side !== 'wait') {
    playSide = pa.strategy.side;
    playText = pa.strategy.reason;
    recommendedPct = pa.strategy.distancePct;
  } else if (bias !== 'neutral' && confidence >= 72 && !isChoppy && pa.state !== 'late') {
    const dir = bias === 'bullish' ? 'above' : 'below';
    playSide = 'touch';
    recommendedPct = +clamp((atr / px) * 100 * 0.9, 0.15, 1.0).toFixed(2);
    playText = `Momentum Touch ${dir} (${recommendedPct}%) with trend alignment.`;
  } else if (isChoppy && (pa.atSupport || pa.atResistance)) {
    const dir = pa.atResistance ? 'above' : 'below';
    playSide = 'no_touch';
    recommendedPct = +clamp(Math.max((atr / px) * 100 * 1.4, 0.5), 0.5, 1.8).toFixed(2);
    playText = `Range fade — No Touch ${dir} defended level (${recommendedPct}%).`;
  }

  const support = pa.supportLevel ?? snap.donchian?.lower ?? snap.bb?.lower ?? null;
  const resistance = pa.resistanceLevel ?? snap.donchian?.upper ?? snap.bb?.upper ?? null;

  const trendTone = pa.structure === 'up' ? 'up' : pa.structure === 'down' ? 'down' : 'flat';
  const momVal = isNum(rsi)
    ? `RSI ${rsi.toFixed(0)}${isNum(macdHist) ? ` · MACD ${macdHist >= 0 ? '+' : ''}${macdHist.toFixed(Math.min(4, dp))}` : ''}`
    : 'Warming up';
  const momTone = isNum(rsi) ? (rsi > 56 ? 'up' : rsi < 44 ? 'down' : 'flat') : 'flat';
  const volVal = `${isNum(adx) ? `ADX ${adx.toFixed(0)}` : 'ADX —'} · ${pa.regime?.toUpperCase() || 'QUIET'}${isNum(z) ? ` · Z ${z >= 0 ? '+' : ''}${z.toFixed(1)}` : ''}`;
  const volTone = pa.bbSqueeze ? 'hot' : pa.regime === 'volatile' ? 'hot' : 'flat';
  const structVal = `${pa.state.toUpperCase()} (${pa.quality}%)${pa.sweep ? ` · ${pa.sweep === 'bull_sweep' ? 'BULL SWEEP' : 'BEAR SWEEP'}` : ''}`;
  const structTone = pa.state === 'confirmed' ? (pa.bias === 'up' ? 'up' : 'down') : pa.state === 'late' ? 'hot' : 'flat';

  const bullets = [
    { key: 'Trend', value: `${pa.structure.toUpperCase()} · EMA20 ${isNum(e20) ? e20.toFixed(dp) : '—'}`, tone: trendTone },
    { key: 'Momentum', value: momVal, tone: momTone },
    { key: 'Volatility', value: volVal, tone: volTone },
    { key: 'Structure', value: structVal, tone: structTone },
  ];

  const note = `${info?.name || symbol} (${timeframe}) ${pa.reason}`.slice(0, 260);

  return normalizeAnalysis({
    bias,
    confidence,
    bullets,
    note,
    play: { side: playSide, text: playText },
    levels: {
      support: isNum(support) ? +support.toFixed(dp) : null,
      resistance: isNum(resistance) ? +resistance.toFixed(dp) : null,
    },
    recommendedPct,
  }, {
    model: 'local-quant-v2',
    source: 'local',
    fallbackReason,
    recommendedPct,
  });
}

function makeToolCall(name, args = {}) {
  return {
    id: `local-call-${Date.now()}-${Math.round(Math.random() * 1e4)}`,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  };
}

// Offline deterministic assistant: executes natural-language desk commands via
// the same ASSISTANT_TOOLS contract or answers with the live Local AI read.
export function localAssistantTurn({ messages = [], context = {}, candles = [], setup = null } = {}) {
  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  const rawText = String(lastUser?.content || '').trim();
  const q = rawText.toLowerCase();
  const toolCalls = [];
  const pendingPhrase = q.match(/\b(buy|sell)\s*(stop|limit)\b/i);
  const pendingMatch = pendingPhrase && (/\d/.test(q) || /\b(place|set|arm|enter)\b/.test(q)) ? pendingPhrase : null;

  // 1. Market switching
  if (/(switch|open|change|select|load|go to|market)\b/i.test(q)) {
    const clean = q.replace(/.*?\b(?:to|market|open|select|load)\b\s*/i, '').trim();
    const hit = SYMBOLS.find(s =>
      q.includes(s.sym.toLowerCase()) ||
      q.includes(s.name.toLowerCase()) ||
      (clean && (s.sym.toLowerCase().includes(clean.split(/\s+/)[0]) || s.name.toLowerCase().includes(clean.split(/\s+/)[0]))),
    );
    if (hit) toolCalls.push(makeToolCall('set_market', { symbol: hit.sym }));
  } else {
    const directHit = SYMBOLS.find(s => q.includes(s.sym.toLowerCase()));
    if (directHit && directHit.sym !== context.symbol) {
      toolCalls.push(makeToolCall('set_market', { symbol: directHit.sym }));
    }
  }

  // 2. Timeframe switching
  const tfMatch = q.match(/\b(5s|10s|15s|30s|1m|2m|3m|5m|10m|15m|30m|1h|4h)\b/i);
  if (tfMatch) {
    const tfHit = TIMEFRAMES.find(t => t.id.toLowerCase() === tfMatch[1].toLowerCase() || t.label.toLowerCase() === tfMatch[1].toLowerCase());
    if (tfHit) toolCalls.push(makeToolCall('set_timeframe', { timeframe: tfHit.id }));
  }

  // 3. Studies & overlays
  const overlays = ['ema9', 'ema21', 'sma50', 'bb', 'st', 'vwap', 'psar'];
  for (const ov of overlays) {
    if (q.includes(ov)) toolCalls.push(makeToolCall('toggle_overlay', { overlay: ov }));
  }
  if (/\bbollinger\b/.test(q)) toolCalls.push(makeToolCall('toggle_overlay', { overlay: 'bb' }));
  if (/\bsupertrend\b/.test(q)) toolCalls.push(makeToolCall('toggle_overlay', { overlay: 'st' }));

  const studies = ['rsi', 'macd', 'atr', 'adx', 'stoch', 'cci', 'mfi', 'obv', 'hurst', 'kalman', 'zscore'];
  if (/\b(show|add|plot|enable)\b/.test(q)) {
    for (const st of studies) {
      if (new RegExp(`\\b${st}\\b`, 'i').test(q)) toolCalls.push(makeToolCall('add_study', { name: st }));
    }
  }

  // 4. Barrier % or absolute price
  const pctMatch = q.match(/(\d+(?:\.\d+)?)\s*%\s*(above|below|up|down)?/i);
  if (pctMatch && !pendingMatch && /\b(barrier|target|set|above|below)\b/i.test(q)) {
    const dir = pctMatch[2] === 'below' || pctMatch[2] === 'down' || /\bbelow\b/.test(q) ? 'below' : 'above';
    toolCalls.push(makeToolCall('set_barrier_percent', { percent: Number(pctMatch[1]), direction: dir }));
  } else {
    const absMatch = q.match(/\bbarrier\s*(?:to|at|=)?\s*(\d+(?:\.\d+)?)/i);
    if (absMatch && !pendingMatch) toolCalls.push(makeToolCall('set_barrier', { price: Number(absMatch[1]) }));
  }

  // 5. Stake / Multiplier / Mode
  const stakeMatch = q.match(/\bstake\s*(?:to|at|=)?\s*(\d+(?:\.\d+)?)/i);
  if (stakeMatch) toolCalls.push(makeToolCall('set_stake', { amount: Number(stakeMatch[1]) }));
  const multMatch = q.match(/\b(?:multiplier|leverage|x)\s*(\d+)/i);
  if (multMatch && /\b(multiplier|leverage)\b/i.test(q)) toolCalls.push(makeToolCall('set_multiplier', { value: Number(multMatch[1]) }));
  if (/\bmultiplier(s)?\b/i.test(q) && /\b(mode|switch|use)\b/i.test(q)) toolCalls.push(makeToolCall('set_trade_mode', { mode: 'multiplier' }));
  if (/\btouch\b/i.test(q) && /\b(mode|switch|use)\b/i.test(q)) toolCalls.push(makeToolCall('set_trade_mode', { mode: 'touch' }));

  // 6. Pending stop / limit entries (staged for confirmation, never placed here)
  if (pendingMatch) {
    const type = `${pendingMatch[1].toLowerCase()}_${pendingMatch[2].toLowerCase()}`;
    const pctArg = q.match(/(\d+(?:\.\d+)?)\s*%/);
    const absArg = q.match(/\b(?:at|@|=)\s*(\d+(?:\.\d+)?)/i);
    const args = {
      type,
      ...(pctArg ? { percent: Number(pctArg[1]) } : absArg ? { trigger: Number(absArg[1]) } : { percent: 0.25 }),
    };
    const pendingStake = q.match(/\bstake\s*(?:to|at|=)?\s*(\d+(?:\.\d+)?)/i);
    if (pendingStake) args.stake = Number(pendingStake[1]);
    const pendingMult = q.match(/\b(?:multiplier|leverage|x)\s*(\d+)/i);
    if (pendingMult) args.multiplier = Number(pendingMult[1]);
    toolCalls.push(makeToolCall('propose_pending_order', args));
  }

  // 7. AI Auto arm/disarm
  if (/\b(disarm|stop|disable|off)\b.*\b(ai\s*auto|auto)\b|\b(ai\s*auto|auto)\b.*\b(off|disable|disarm)\b/i.test(q)) {
    toolCalls.push(makeToolCall('set_ai_auto', { enabled: false }));
  } else if (/\b(arm|enable|start|on)\b.*\b(ai\s*auto|auto)\b/i.test(q)) {
    const confMatch = q.match(/(\d{2})\s*%/);
    toolCalls.push(makeToolCall('set_ai_auto', {
      enabled: true,
      ...(confMatch ? { min_confidence: Number(confMatch[1]) } : {}),
    }));
  }

  // 7. Workspace controls
  if (/\b(full\s*screen|fullscreen)\b/i.test(q)) toolCalls.push(makeToolCall('toggle_fullscreen', {}));
  if (/\b(watchlist|markets)\b/i.test(q) && /\b(open|show|hide|toggle|close)\b/i.test(q)) toolCalls.push(makeToolCall('toggle_watchlist', {}));
  if (/\bclear\b.*\bdrawing/i.test(q)) toolCalls.push(makeToolCall('clear_drawings', {}));
  if (/\b(analyze|refresh)\b.*\b(chart|read|ai)\b/i.test(q)) toolCalls.push(makeToolCall('analyze_chart', {}));

  if (toolCalls.length > 0) {
    return {
      role: 'assistant',
      content: '',
      tool_calls: toolCalls,
    };
  }

  // Otherwise answer with live Local AI analysis
  const local = analyzeLocalMarket({
    symbol: context.symbol || 'R_75',
    info: { name: context.name || context.symbol },
    timeframe: context.timeframe || '5s',
    candles,
    price: context.price,
    setup,
    fallbackReason: 'Local offline engine',
  });

  if (!local) {
    return {
      role: 'assistant',
      content: `Local AI is active (offline mode). Waiting for at least 25 bars on ${context.symbol || 'the chart'} to compute a full read. You can still ask me to switch markets, change timeframes, add indicators (RSI, MACD, ATR), or set a barrier.`,
    };
  }

  const dp = decimalsFor(context.symbol || 'R_75');
  const sup = local.levels?.support != null ? Number(local.levels.support).toFixed(dp) : '—';
  const res = local.levels?.resistance != null ? Number(local.levels.resistance).toFixed(dp) : '—';
  const summary = [
    `[LOCAL AI · ${context.symbol} ${context.timeframe}] ${local.verdict} (${local.confidence}%)`,
    local.note,
    `Play: ${local.play.text}`,
    `Key levels: Support ${sup} · Resistance ${res}`,
  ].join('\n');

  return { role: 'assistant', content: summary };
}
