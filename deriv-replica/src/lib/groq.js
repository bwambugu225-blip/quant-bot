// Groq is the only AI provider in the terminal. Analysis and assistant calls are
// throttled and coalesced here, so a fast chart cannot burn the rate limit.
import { buildAnalysisContext, normalizeAnalysis, extractJson } from './aiContext.js';

const KEY_STORAGE = 'synth_groq_key';
const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
export const GROQ_MODEL = 'openai/gpt-oss-120b';
export const ANALYSIS_INTERVAL = 20000;
const CHAT_INTERVAL = 1500;
const TIMEOUT = 45000;

let lastAnalysisAt = 0;
let analysisInFlight = false;
let cooldownUntil = 0;
let lastChatAt = 0;

export class GroqError extends Error {
  constructor(message, status, retryAfter = 0) {
    super(message);
    this.name = 'GroqError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export function getGroqKey() {
  try {
    const stored = localStorage.getItem(KEY_STORAGE);
    if (stored) return stored;
  } catch { /* storage can be blocked */ }
  return import.meta.env.VITE_GROQ_API_KEY || '';
}

export function setGroqKey(key) {
  try {
    const v = String(key || '').trim();
    if (v) localStorage.setItem(KEY_STORAGE, v);
    else localStorage.removeItem(KEY_STORAGE);
  } catch { /* storage can be blocked */ }
}

export function hasGroqKey() { return !!getGroqKey(); }
export function groqCooldownRemainingMs() { return Math.max(0, cooldownUntil - Date.now()); }
export function isGroqCoolingDown() { return Date.now() < cooldownUntil; }

function retryAfterMs(res) {
  const raw = res.headers.get('retry-after');
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n * 1000 : 60000;
}

async function callGroq({ key, body, signal }) {
  if (!key) throw new GroqError('Add a Groq API key in AI settings.', 0);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      let message = `Groq HTTP ${res.status}`;
      try {
        const err = await res.json();
        message = err?.error?.message || message;
      } catch { /* non-json error */ }
      if (res.status === 429) {
        const wait = retryAfterMs(res);
        cooldownUntil = Math.max(cooldownUntil, Date.now() + wait);
        throw new GroqError(`Groq rate limit. Cooling down for ${Math.ceil(wait / 1000)}s.`, 429, wait);
      }
      throw new GroqError(message, res.status);
    }
    return res.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new GroqError('Groq request timed out.', 0);
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

const ANALYSIS_SYSTEM = `You are the sole AI market analyst in a manual trading terminal.
Use only the supplied bars and indicators. Describe the measured sample; never promise a future tick.
Return ONLY a JSON object with this exact shape:
{
  "bias": "bullish" | "bearish" | "neutral",
  "confidence": 0-100,
  "bullets": [{"key":"Trend","value":"...","tone":"up|down|flat|hot"}],
  "note": "one or two short sentences",
  "play": {"side":"touch|no_touch|wait","text":"one short instruction; name the barrier direction"},
  "levels": {"support": number|null, "resistance": number|null}
}
Keep bullets to 4-5 rows. Use the actual price scale. Be terse and institutional.
For a Touch ticket, Touch follows the bias (barrier above when bullish, below when bearish); No Touch puts the barrier against the bias. Use wait when the evidence is mixed.`;

export async function analyzeMarket({ key, symbol, info, timeframe, candles, price, setup, signal, force = false }) {
  if (!key) throw new GroqError('Add a Groq API key in AI settings.', 0);
  if (!Array.isArray(candles) || candles.length < 30) return { skipped: true, reason: 'warming up' };
  const now = Date.now();
  if (analysisInFlight || now < cooldownUntil || (!force && now - lastAnalysisAt < ANALYSIS_INTERVAL)) {
    return { skipped: true, reason: now < cooldownUntil ? 'cooling down' : 'throttled' };
  }
  analysisInFlight = true;
  lastAnalysisAt = now;
  try {
    const context = buildAnalysisContext({ symbol, info, timeframe, candles, price, setup });
    const data = await callGroq({
      key,
      signal,
      body: {
        model: GROQ_MODEL,
        temperature: 0.2,
        max_tokens: 650,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: ANALYSIS_SYSTEM },
          { role: 'user', content: JSON.stringify(context) },
        ],
      },
    });
    const raw = extractJson(data?.choices?.[0]?.message?.content);
    const insight = normalizeAnalysis(raw, { model: data?.model || GROQ_MODEL });
    if (!insight) throw new GroqError('Groq returned an unreadable analysis.', 0);
    return { skipped: false, insight };
  } finally {
    analysisInFlight = false;
  }
}

export const ASSISTANT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'set_market', description: 'Select a market by its Deriv symbol, e.g. R_75, frxEURUSD, frxXAUUSD, OTC_SPC, cryBTCUSD.',
      parameters: { type: 'object', properties: { symbol: { type: 'string' } }, required: ['symbol'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_timeframe', description: 'Change the chart timeframe.',
      parameters: { type: 'object', properties: { timeframe: { type: 'string', description: '5s, 1m, 5m, 15m...' } }, required: ['timeframe'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_bar_source', description: 'Switch between time candles, fixed tick bars or the raw tick line.',
      parameters: { type: 'object', properties: { source: { type: 'string', enum: ['time', 'tickbar', 'tick'] }, tick_size: { type: 'number' } }, required: ['source'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_trade_mode', description: 'Choose the manual contract family.',
      parameters: { type: 'object', properties: { mode: { type: 'string', enum: ['touch', 'multiplier'] } }, required: ['mode'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_ai_auto', description: 'Arm or disarm AI auto trading. When armed, the desk turns a fresh high-confidence Groq Touch/No Touch read into an order after its risk checks pass. This never places an order by itself.',
      parameters: { type: 'object', properties: { enabled: { type: 'boolean' }, min_confidence: { type: 'number', description: '50-95 confidence gate' } }, required: ['enabled'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_stake', description: 'Set the stake in the account currency.',
      parameters: { type: 'object', properties: { amount: { type: 'number' } }, required: ['amount'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_multiplier', description: 'Set the multiplier leverage.',
      parameters: { type: 'object', properties: { value: { type: 'number' } }, required: ['value'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_barrier', description: 'Set the Touch/No Touch barrier to an absolute price.',
      parameters: { type: 'object', properties: { price: { type: 'number' } }, required: ['price'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_barrier_percent', description: 'Set the Touch/No Touch barrier a percentage away from spot.',
      parameters: { type: 'object', properties: { percent: { type: 'number' }, direction: { type: 'string', enum: ['above', 'below'] } }, required: ['percent', 'direction'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'toggle_overlay', description: 'Toggle a chart overlay: ema9, ema21, sma50, bb, st, vwap, psar.',
      parameters: { type: 'object', properties: { overlay: { type: 'string' } }, required: ['overlay'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_study', description: 'Add an indicator study by registry name, e.g. rsi, macd, atr, adx.',
      parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_drawing_tool', description: 'Select a chart drawing tool.',
      parameters: { type: 'object', properties: { tool: { type: 'string', enum: ['cursor', 'hline', 'trend', 'longbox', 'shortbox'] } }, required: ['tool'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'clear_drawings', description: 'Remove all drawings from the current market chart.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'toggle_watchlist', description: 'Show or hide the market watchlist.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'toggle_fullscreen', description: 'Enter or leave full-screen chart mode.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_chart', description: 'Ask Groq for a fresh chart analysis now.',
      parameters: { type: 'object', properties: {} },
    },
  },
];

const ASSISTANT_SYSTEM = `You are the in-app trading assistant for SYNTH DESK.
You can inspect the current market context and call the supplied tools to set up the app.
Rules:
- Never claim a trade is guaranteed.
- Never place, close or modify a trade directly. The only automated path is the confidence-gated AI auto trader, which you may arm or disarm.
- Touch and No Touch are unavailable on crypto; Multipliers are unavailable on stock indices.
- You may set the market, timeframe, bars, trade mode, stake, multiplier and barrier, and arm/disarm the confidence-gated AI auto trader. You never place, close or modify a trade directly.
- Keep replies short and concrete. After using a tool, report what changed.
- Do not invent prices or P&L.`;

export async function assistantTurn({ key, messages, context, signal }) {
  if (!key) throw new GroqError('Add a Groq API key in AI settings.', 0);
  const now = Date.now();
  if (now - lastChatAt < CHAT_INTERVAL) {
    await new Promise(resolve => setTimeout(resolve, CHAT_INTERVAL - (now - lastChatAt)));
  }
  lastChatAt = Date.now();
  if (now < cooldownUntil) throw new GroqError(`Groq rate limit. Try again in ${Math.ceil((cooldownUntil - now) / 1000)}s.`, 429);
  const data = await callGroq({
    key,
    signal,
    body: {
      model: GROQ_MODEL,
      temperature: 0.2,
      max_tokens: 700,
      tools: ASSISTANT_TOOLS,
      tool_choice: 'auto',
      messages: [
        { role: 'system', content: ASSISTANT_SYSTEM },
        { role: 'system', content: `Current app context: ${JSON.stringify(context)}` },
        ...messages,
      ],
    },
  });
  return data?.choices?.[0]?.message || { role: 'assistant', content: 'No response.' };
}
