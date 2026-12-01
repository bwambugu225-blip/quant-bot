// Compact, deterministic market context for Groq, Gemini, and Local AI.
// The model gets the recent tape plus a small indicator snapshot; it never gets
// the whole 10,000-tick buffer.
import { indicatorSnapshot } from './indicators.js';

const isNum = v => v != null && Number.isFinite(+v);
const round = (v, n = 5) => (isNum(v) ? +(+v).toFixed(n) : null);

export function compactCandles(candles, limit = 120) {
  const list = Array.isArray(candles) ? candles.slice(-limit) : [];
  return list.map(c => ({
    t: c.epoch,
    o: round(c.open),
    h: round(c.high),
    l: round(c.low),
    c: round(c.close),
    v: round(c.volume ?? c.ticks ?? 0, 2),
  }));
}

function compactSnapshot(candles) {
  if (!candles.length) return null;
  const s = indicatorSnapshot(candles);
  const pick = ['price', 'sma', 'emaFast', 'emaSlow', 'rsi', 'atr', 'adx', 'vwap', 'obv', 'mfi', 'stochRsi'];
  const out = {};
  pick.forEach(k => { if (isNum(s[k])) out[k] = round(s[k]); });
  if (s.macd) out.macd = { macd: round(s.macd.macd), signal: round(s.macd.signal), hist: round(s.macd.hist) };
  if (s.bb) out.bb = { mid: round(s.bb.mid), upper: round(s.bb.upper), lower: round(s.bb.lower) };
  if (s.donchian) out.donchian = { upper: round(s.donchian.upper), lower: round(s.donchian.lower) };
  if (s.superTrend) out.superTrend = { value: round(s.superTrend.value), dir: s.superTrend.dir };
  return out;
}

export function buildAnalysisContext({ symbol, info, timeframe, candles, price, setup }) {
  return {
    symbol,
    name: info?.name || symbol,
    group: info?.group || 'unknown',
    timeframe,
    price: round(price),
    bars: compactCandles(candles, 120),
    indicators: compactSnapshot(candles),
    structure: setup ? {
      state: setup.state,
      bias: setup.bias,
      structure: setup.structure,
      regime: setup.regime || null,
      quality: setup.quality,
      reason: setup.reason,
      sweep: setup.sweep || null,
      adx: round(setup.adx, 2),
      efficiency: round(setup.efficiency, 3),
      support: round(setup.supportLevel ?? setup.zone?.lo),
      resistance: round(setup.resistanceLevel ?? setup.zone?.hi),
      bos: setup.bos ? { dir: setup.bos.dir, level: round(setup.bos.level) } : null,
      choch: setup.choch ? { dir: setup.choch.dir, level: round(setup.choch.level) } : null,
      strategy: setup.strategy || null,
    } : null,
  };
}

export function normalizeAnalysis(
  raw,
  { model = 'groq', source = 'groq', at = Date.now(), fallbackReason = null, recommendedPct = null } = {},
) {
  if (!raw || typeof raw !== 'object') return null;
  const biasRaw = String(raw.bias || raw.verdict || '').toLowerCase();
  const bias = biasRaw.includes('bull') ? 'bullish' : biasRaw.includes('bear') ? 'bearish' : 'neutral';
  const verdict = bias === 'bullish' ? 'BULLISH' : bias === 'bearish' ? 'BEARISH' : 'NEUTRAL';
  const confidence = Math.max(0, Math.min(100, Math.round(Number(raw.confidence) || 50)));
  const bullets = Array.isArray(raw.bullets)
    ? raw.bullets.slice(0, 5).map((b, i) => ({
      key: String(b?.key || b?.label || `Read ${i + 1}`).slice(0, 24),
      value: String(b?.value || b?.text || '—').slice(0, 90),
      tone: ['up', 'down', 'hot', 'flat'].includes(b?.tone) ? b.tone : 'flat',
    }))
    : [];
  const levels = raw.levels && typeof raw.levels === 'object'
    ? { support: isNum(raw.levels.support) ? +raw.levels.support : null, resistance: isNum(raw.levels.resistance) ? +raw.levels.resistance : null }
    : { support: null, resistance: null };
  const play = raw.play && typeof raw.play === 'object'
    ? { side: String(raw.play.side || 'wait'), text: String(raw.play.text || raw.play || 'Wait for confirmation').slice(0, 100) }
    : { side: 'wait', text: String(raw.play || 'Wait for confirmation').slice(0, 100) };
  const recPct = isNum(raw.recommendedPct) ? +raw.recommendedPct : (isNum(recommendedPct) ? +recommendedPct : null);
  return {
    bias, verdict, confidence,
    bullets,
    note: String(raw.note || raw.summary || 'Measured sample only; no promise about the next tick.').slice(0, 280),
    play, levels,
    model, at,
    source,
    fallbackReason: fallbackReason || null,
    recommendedPct: recPct,
  };
}

export function extractJson(text) {
  if (typeof text !== 'string') return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(body.slice(start, end + 1)); } catch { return null; }
}
