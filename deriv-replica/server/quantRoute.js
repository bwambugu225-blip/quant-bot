import { GoogleGenAI } from '@google/genai';
import { QUANT_TOOL_DECLARATIONS, QUANT_SYSTEM_INSTRUCTION } from '../src/platform/quant/quantToolDefs.js';

const MODEL = 'gemini-helium';
const MAX_HISTORY_MESSAGES = 14;
const MAX_TEXT_CHARS = 6000;
const MAX_CONTEXT_CHARS = 24000;

let sharedClient = null;
let sharedKey = null;

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!sharedClient || sharedKey !== apiKey) {
    sharedKey = apiKey;
    sharedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedClient;
}

function clampString(value, limit) {
  if (typeof value !== 'string') return '';
  return value.length > limit ? value.slice(0, limit) : value;
}

function formatContextBlock(context) {
  if (!context || typeof context !== 'object') return 'LIVE_APP_CONTEXT: unavailable';
  let json = '{}';
  try {
    json = JSON.stringify(context);
  } catch {
    json = '{}';
  }
  if (json.length > MAX_CONTEXT_CHARS) json = `${json.slice(0, MAX_CONTEXT_CHARS)}...`;
  return `LIVE_APP_CONTEXT:\n${json}`;
}

function formatHistory(history) {
  if (!Array.isArray(history)) return [];
  const trimmed = history
    .filter(item => item && (item.role === 'user' || item.role === 'assistant') && typeof item.text === 'string' && item.text.trim())
    .slice(-MAX_HISTORY_MESSAGES);
  return trimmed.map(item => ({
    type: item.role === 'user' ? 'user_input' : 'model_output',
    content: [{ type: 'text', text: clampString(item.text.trim(), 2500) }],
  }));
}

function sanitizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.slice(0, 40).filter(s => s && typeof s === 'object' && typeof s.type === 'string');
}

function sanitizeToolResults(results) {
  if (!Array.isArray(results)) return [];
  return results.slice(0, 20)
    .filter(r => r && typeof r.call_id === 'string' && typeof r.name === 'string')
    .map(r => ({
      type: 'function_result',
      call_id: clampString(r.call_id, 200),
      name: clampString(r.name, 100),
      result: typeof r.result === 'string'
        ? clampString(r.result, 4000)
        : clampString(JSON.stringify(r.result ?? {}), 4000),
    }));
}

async function createWithRetry(ai, params) {
  try {
    return await ai.interactions.create(params);
  } catch (err) {
    const status = Number(err?.status || err?.statusCode || 0);
    if (status === 429 || status === 503) {
      await new Promise(resolve => setTimeout(resolve, 650));
      return ai.interactions.create(params);
    }
    throw err;
  }
}

function extractErrorInfo(err) {
  const status = Number(err?.status || err?.statusCode || 500);
  const raw = String(err?.message || 'Upstream assistant error');
  if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(raw)) {
    return {
      status: status === 403 ? 403 : 400,
      message: 'The Gemini API key could not be authorized. Check Settings > Secrets.',
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(raw)) {
    return {
      status: 429,
      message: 'Rate limit reached for Quant. Please wait a moment and try again.',
    };
  }
  if (status >= 400 && status < 600) {
    return { status, message: raw.slice(0, 320) };
  }
  return { status: 500, message: raw.slice(0, 320) };
}

export async function handleQuantRequest(req, res) {
  const ai = getClient();
  if (!ai) {
    return res.status(503).json({
      ok: false,
      error: 'Quant is unavailable because GEMINI_API_KEY is not configured in Settings > Secrets.',
    });
  }

  const body = req.body;
  if (!body || typeof body !== 'object') {
    return res.status(400).json({ ok: false, error: 'Invalid request body.' });
  }

  const mode = body.mode === 'tool_result' ? 'tool_result' : body.mode === 'watch' ? 'watch' : 'chat';
  const contextText = formatContextBlock(body.context);
  const tools = mode === 'watch'
    ? QUANT_TOOL_DECLARATIONS.filter(t => ['place_touch_trade', 'add_alert', 'quote_touch', 'run_ai_drawing'].includes(t.name))
    : QUANT_TOOL_DECLARATIONS;

  let input;
  if (mode === 'tool_result') {
    const priorSteps = sanitizeSteps(body.priorSteps);
    const resultSteps = sanitizeToolResults(body.toolResults);
    if (!resultSteps.length) {
      return res.status(400).json({ ok: false, error: 'Missing tool results.' });
    }
    const baseHistory = sanitizeSteps(body.userTurnInput);
    input = [...baseHistory, ...priorSteps, ...resultSteps];
  } else {
    const message = clampString(typeof body.message === 'string' ? body.message.trim() : '', MAX_TEXT_CHARS);
    if (!message) {
      return res.status(400).json({ ok: false, error: 'Message is required.' });
    }
    const prefix = mode === 'watch'
      ? 'WATCH_MODE_CHECK — Review the live candidate and microanalysis carefully. Either take one permitted tool action (only call place_touch_trade if watchMode is "trade" and the setup clearly passes quality/risk checks) or respond briefly with why you are standing aside.'
      : 'USER_REQUEST';
    const userText = `${contextText}\n\n${prefix}:\n${message}`;
    const historySteps = mode === 'chat' ? formatHistory(body.history) : [];
    input = [
      ...historySteps,
      { type: 'user_input', content: [{ type: 'text', text: userText }] },
    ];
  }

  try {
    const interaction = await createWithRetry(ai, {
      model: MODEL,
      input,
      system_instruction: QUANT_SYSTEM_INSTRUCTION,
      tools,
      generation_config: {
        thinking_level: mode === 'watch' ? 'low' : 'medium',
      },
      store: false,
    });

    const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
    const functionCalls = steps
      .filter(s => s && s.type === 'function_call' && typeof s.name === 'string')
      .map(s => ({
        id: s.id || `call_${Math.random().toString(36).slice(2, 10)}`,
        name: s.name,
        arguments: s.arguments && typeof s.arguments === 'object' ? s.arguments : {},
      }));

    return res.status(200).json({
      ok: true,
      id: interaction.id || null,
      text: typeof interaction.output_text === 'string' ? interaction.output_text : '',
      functionCalls,
      steps,
      userTurnInput: mode === 'tool_result' ? sanitizeSteps(body.userTurnInput) : input,
    });
  } catch (err) {
    const { status, message } = extractErrorInfo(err);
    return res.status(status).json({ ok: false, error: message });
  }
}
