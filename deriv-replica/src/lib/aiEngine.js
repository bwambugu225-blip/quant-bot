// AI analysis cascade: Gemini (server-side /api/gemini/*) then Local AI
// (zero-network deterministic fallback when offline or the server is absent).
import { buildAnalysisContext, normalizeAnalysis } from './aiContext.js';
import { analyzeLocalMarket, localAssistantTurn } from './localAi.js';

let geminiCooldownUntil = 0;

function isOnline() {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

function isRateLimitError(err) {
  if (!err) return false;
  if (err.status === 429) return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('rate limit') || msg.includes('429') || msg.includes('resource_exhausted');
}

function isOfflineOrNetworkError(err) {
  if (!isOnline()) return true;
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  return err.name === 'TypeError' || msg.includes('failed to fetch') || msg.includes('network') || msg.includes('timed out') || msg.includes('offline');
}

async function analyzeWithGemini({ symbol, info, timeframe, candles, price, setup, signal }) {
  const context = buildAnalysisContext({ symbol, info, timeframe, candles, price, setup });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch('/api/gemini/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ context }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 429) geminiCooldownUntil = Date.now() + 45000;
      const err = new Error(data?.error || `Gemini HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const insight = normalizeAnalysis(data?.insight, {
      model: data?.model || 'gemini-4-hydrogen',
      source: 'gemini',
      fallbackReason: null,
      recommendedPct: setup?.strategy?.distancePct ?? null,
    });
    if (!insight) throw new Error('Gemini returned an unreadable analysis.');
    return insight;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function chatWithGemini({ messages, context, signal }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch('/api/gemini/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, context }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 429) geminiCooldownUntil = Date.now() + 45000;
      const err = new Error(data?.error || `Gemini HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return {
      ...(data?.message || { role: 'assistant', content: 'No response.' }),
      source: 'gemini',
      model: data?.model || 'gemini-4-hydrogen',
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function analyzeWithFallback({
  symbol, info, timeframe, candles, price, setup, signal, force = false,
} = {}) {
  if (!Array.isArray(candles) || candles.length < 25) {
    return { skipped: true, reason: 'warming up' };
  }

  if (!isOnline()) {
    const insight = analyzeLocalMarket({
      symbol, info, timeframe, candles, price, setup,
      fallbackReason: 'Device offline',
    });
    return insight ? { skipped: false, insight, provider: 'local' } : { skipped: true, reason: 'warming up' };
  }

  let fallbackReason = null;
  if (Date.now() >= geminiCooldownUntil) {
    try {
      const insight = await analyzeWithGemini({ symbol, info, timeframe, candles, price, setup, signal });
      return { skipped: false, insight, provider: 'gemini' };
    } catch (e) {
      // `force` only skips the local throttle; the cascade is the same on demand.
      fallbackReason = isOfflineOrNetworkError(e)
        ? 'Offline — Local AI active'
        : isRateLimitError(e)
          ? 'Remote rate-limited — Local AI'
          : 'Local AI active';
    }
  } else {
    fallbackReason = 'Remote rate-limited — Local AI';
  }

  const localInsight = analyzeLocalMarket({
    symbol, info, timeframe, candles, price, setup, fallbackReason,
  });
  if (localInsight) return { skipped: false, insight: localInsight, provider: 'local' };
  return { skipped: true, reason: 'warming up' };
}

export async function assistantWithFallback({
  messages = [], context = {}, candles = [], setup = null, signal,
} = {}) {
  if (!isOnline()) {
    const reply = localAssistantTurn({ messages, context, candles, setup });
    return { reply, provider: 'local', fallbackReason: 'Device offline' };
  }

  if (Date.now() >= geminiCooldownUntil) {
    try {
      const reply = await chatWithGemini({ messages, context, signal });
      return { reply, provider: 'gemini', fallbackReason: null };
    } catch (e) {
      // Fall through to the deterministic local assistant.
    }
  }

  const reply = localAssistantTurn({ messages, context, candles, setup });
  return { reply, provider: 'local', fallbackReason: 'Local AI active' };
}
