// 3-Tier AI Cascade Engine:
//   1. Groq (primary when user key is set, online, and not rate-limited)
//   2. Gemini (server-side /api/gemini/* fallback on Groq rate limit / error / missing key)
//   3. Local AI (zero-network deterministic fallback when offline or both remote providers fail)
import { buildAnalysisContext, normalizeAnalysis } from './aiContext.js';
import {
  analyzeMarket as analyzeWithGroq,
  assistantTurn as chatWithGroq,
  isGroqCoolingDown,
  GroqError,
} from './groq.js';
import { analyzeLocalMarket, localAssistantTurn } from './localAi.js';

let geminiCooldownUntil = 0;

function isOnline() {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

function isRateLimitError(err) {
  if (!err) return false;
  if (err.status === 429) return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('rate limit') || msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('cooling down');
}

function isOfflineOrNetworkError(err) {
  if (!isOnline()) return true;
  if (!err) return false;
  const msg = String(err.message || '').toLowerCase();
  return err.name === 'TypeError' || msg.includes('failed to fetch') || msg.includes('network') || msg.includes('timed out') || msg.includes('offline');
}

async function analyzeWithGemini({ symbol, info, timeframe, candles, price, setup, signal, fallbackReason }) {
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
      fallbackReason,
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
  key = '', symbol, info, timeframe, candles, price, setup, signal, force = false,
} = {}) {
  if (!Array.isArray(candles) || candles.length < 25) {
    return { skipped: true, reason: 'warming up' };
  }

  // 1. Offline fast-path -> Local AI immediately
  if (!isOnline()) {
    const insight = analyzeLocalMarket({
      symbol, info, timeframe, candles, price, setup,
      fallbackReason: 'Device offline',
    });
    return insight ? { skipped: false, insight, provider: 'local' } : { skipped: true, reason: 'warming up' };
  }

  let fallbackReason = null;

  // 2. Try Groq primary if key is set and not rate-limited
  if (key && !isGroqCoolingDown()) {
    try {
      const res = await analyzeWithGroq({ key, symbol, info, timeframe, candles, price, setup, signal, force });
      if (!res.skipped && res.insight) {
        return { skipped: false, insight: res.insight, provider: 'groq' };
      }
      if (res.skipped && !force) {
        // Throttled locally between closed bars — keep existing insight or use local if none
        if (res.reason === 'cooling down') {
          fallbackReason = 'Groq rate-limited';
        } else {
          return res;
        }
      }
    } catch (e) {
      if (isOfflineOrNetworkError(e)) {
        const insight = analyzeLocalMarket({
          symbol, info, timeframe, candles, price, setup,
          fallbackReason: 'Network offline',
        });
        if (insight) return { skipped: false, insight, provider: 'local' };
      }
      fallbackReason = isRateLimitError(e) ? 'Groq rate-limited' : (e?.message || 'Groq unavailable');
    }
  } else if (key && isGroqCoolingDown()) {
    fallbackReason = 'Groq rate-limited';
  } else {
    fallbackReason = 'Gemini fallback active';
  }

  // 3. Gemini fallback when Groq is rate-limited, unavailable, or no Groq key is set
  if (Date.now() >= geminiCooldownUntil) {
    try {
      const insight = await analyzeWithGemini({
        symbol, info, timeframe, candles, price, setup, signal,
        fallbackReason: key ? fallbackReason : null,
      });
      return { skipped: false, insight, provider: 'gemini' };
    } catch (e) {
      fallbackReason = isOfflineOrNetworkError(e)
        ? 'Offline — Local AI active'
        : isRateLimitError(e)
          ? 'Remote rate-limited — Local AI'
          : (fallbackReason ? `${fallbackReason} · Local AI` : 'Local AI active');
    }
  } else {
    fallbackReason = 'Remote rate-limited — Local AI';
  }

  // 4. Local AI final deterministic fallback (always succeeds once 25+ bars exist)
  const localInsight = analyzeLocalMarket({
    symbol, info, timeframe, candles, price, setup, fallbackReason,
  });
  if (localInsight) {
    return { skipped: false, insight: localInsight, provider: 'local' };
  }
  return { skipped: true, reason: 'warming up' };
}

export async function assistantWithFallback({
  key = '', messages = [], context = {}, candles = [], setup = null, signal,
} = {}) {
  if (!isOnline()) {
    const reply = localAssistantTurn({ messages, context, candles, setup });
    return { reply, provider: 'local', fallbackReason: 'Device offline' };
  }

  let fallbackReason = null;

  if (key && !isGroqCoolingDown()) {
    try {
      const reply = await chatWithGroq({ key, messages, context, signal });
      return { reply, provider: 'groq', fallbackReason: null };
    } catch (e) {
      if (isOfflineOrNetworkError(e)) {
        const reply = localAssistantTurn({ messages, context, candles, setup });
        return { reply, provider: 'local', fallbackReason: 'Network offline' };
      }
      fallbackReason = isRateLimitError(e)
        ? 'Groq rate-limited'
        : (e instanceof GroqError ? e.message : 'Groq unavailable');
    }
  } else if (key && isGroqCoolingDown()) {
    fallbackReason = 'Groq rate-limited';
  }

  if (Date.now() >= geminiCooldownUntil) {
    try {
      const reply = await chatWithGemini({ messages, context, signal });
      return { reply, provider: 'gemini', fallbackReason };
    } catch (e) {
      fallbackReason = isRateLimitError(e) ? 'Remote rate-limited' : 'Local AI active';
    }
  }

  const reply = localAssistantTurn({ messages, context, candles, setup });
  return { reply, provider: 'local', fallbackReason: fallbackReason || 'Local AI active' };
}
