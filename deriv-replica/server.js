import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const GEMINI_MODEL = 'gemini-4-hydrogen';

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const ANALYSIS_SYSTEM = `You are the fallback AI market analyst in a manual multi-asset trading terminal.
Use only the supplied bars, indicators, and market structure. Describe the measured sample; never promise a future tick.
For Touch / No Touch: Touch follows a confirmed directional bias (barrier above when bullish, below when bearish). No Touch puts the barrier against the bias or behind defended swing levels during ranging/exhaustion conditions. Use wait when the evidence is mixed or extended without a pullback trigger.
Be terse, quantitative, and institutional.`;

const ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    bias: { type: Type.STRING, description: 'bullish, bearish, or neutral' },
    confidence: { type: Type.INTEGER, description: 'Confidence 0 to 100' },
    bullets: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          key: { type: Type.STRING },
          value: { type: Type.STRING },
          tone: { type: Type.STRING, description: 'up, down, flat, or hot' },
        },
        required: ['key', 'value', 'tone'],
      },
    },
    note: { type: Type.STRING },
    play: {
      type: Type.OBJECT,
      properties: {
        side: { type: Type.STRING, description: 'touch, no_touch, or wait' },
        text: { type: Type.STRING },
      },
      required: ['side', 'text'],
    },
    levels: {
      type: Type.OBJECT,
      properties: {
        support: { type: Type.NUMBER },
        resistance: { type: Type.NUMBER },
      },
    },
  },
  required: ['bias', 'confidence', 'bullets', 'note', 'play', 'levels'],
};

const ASSISTANT_SYSTEM = `You are the in-app trading assistant for SYNTH DESK.
You can inspect the current market context and call the supplied tools to configure the terminal.
Rules:
- Never claim a trade is guaranteed.
- Never place, close, or modify a trade directly. The only automated path is the confidence-gated AI auto trader, which you may arm or disarm.
- You may propose a pending stop or limit entry with propose_pending_order. That only stages a confirmation; the trader must confirm before the order is armed.
- Touch and No Touch are unavailable on crypto; Multipliers are unavailable on stock indices.
- Keep replies short and concrete. After using a tool, report what changed.
- Do not invent prices or P&L.`;

const GEMINI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: 'set_market',
        description: 'Select a market by its Deriv symbol, e.g. R_75, frxEURUSD, frxXAUUSD, OTC_SPC, cryBTCUSD.',
        parameters: { type: Type.OBJECT, properties: { symbol: { type: Type.STRING } }, required: ['symbol'] },
      },
      {
        name: 'set_timeframe',
        description: 'Change the chart timeframe (e.g. 5s, 1m, 5m, 15m).',
        parameters: { type: Type.OBJECT, properties: { timeframe: { type: Type.STRING } }, required: ['timeframe'] },
      },
      {
        name: 'set_bar_source',
        description: 'Switch between time candles, fixed tick bars or raw tick line.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            source: { type: Type.STRING },
            tick_size: { type: Type.NUMBER },
          },
          required: ['source'],
        },
      },
      {
        name: 'set_trade_mode',
        description: 'Choose the manual contract family: touch or multiplier.',
        parameters: { type: Type.OBJECT, properties: { mode: { type: Type.STRING } }, required: ['mode'] },
      },
      {
        name: 'set_ai_auto',
        description: 'Arm or disarm AI auto trading. Never places an order directly.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            enabled: { type: Type.BOOLEAN },
            min_confidence: { type: Type.NUMBER },
          },
          required: ['enabled'],
        },
      },
      {
        name: 'set_stake',
        description: 'Set the stake amount.',
        parameters: { type: Type.OBJECT, properties: { amount: { type: Type.NUMBER } }, required: ['amount'] },
      },
      {
        name: 'set_multiplier',
        description: 'Set the multiplier leverage.',
        parameters: { type: Type.OBJECT, properties: { value: { type: Type.NUMBER } }, required: ['value'] },
      },
      {
        name: 'set_barrier',
        description: 'Set the Touch/No Touch barrier to an absolute price.',
        parameters: { type: Type.OBJECT, properties: { price: { type: Type.NUMBER } }, required: ['price'] },
      },
      {
        name: 'set_barrier_percent',
        description: 'Set the Touch/No Touch barrier a percentage above or below spot.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            percent: { type: Type.NUMBER },
            direction: { type: Type.STRING },
          },
          required: ['percent', 'direction'],
        },
      },
      {
        name: 'propose_pending_order',
        description: 'Propose a pending Multipliers entry for confirmation: buy_stop, sell_stop, buy_limit or sell_limit. Give an absolute trigger or a percent away from spot. This only stages the order; it is armed only after the trader confirms.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            type: { type: Type.STRING },
            trigger: { type: Type.NUMBER },
            percent: { type: Type.NUMBER },
            stake: { type: Type.NUMBER },
            multiplier: { type: Type.NUMBER },
            reason: { type: Type.STRING },
          },
          required: ['type'],
        },
      },
      {
        name: 'toggle_overlay',
        description: 'Toggle a chart overlay: ema9, ema21, sma50, bb, st, vwap, psar.',
        parameters: { type: Type.OBJECT, properties: { overlay: { type: Type.STRING } }, required: ['overlay'] },
      },
      {
        name: 'add_study',
        description: 'Add an indicator study by name, e.g. rsi, macd, atr, adx.',
        parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING } }, required: ['name'] },
      },
      {
        name: 'set_drawing_tool',
        description: 'Select a chart drawing tool: cursor, hline, trend, longbox, shortbox.',
        parameters: { type: Type.OBJECT, properties: { tool: { type: Type.STRING } }, required: ['tool'] },
      },
      { name: 'clear_drawings', description: 'Remove all drawings from the current market chart.', parameters: { type: Type.OBJECT, properties: {} } },
      { name: 'toggle_watchlist', description: 'Show or hide the market watchlist.', parameters: { type: Type.OBJECT, properties: {} } },
      { name: 'toggle_fullscreen', description: 'Enter or leave full-screen chart mode.', parameters: { type: Type.OBJECT, properties: {} } },
      { name: 'analyze_chart', description: 'Request a fresh chart analysis now.', parameters: { type: Type.OBJECT, properties: {} } },
    ],
  },
];

function toGeminiContents(messages = []) {
  const contents = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: String(m.content || '') }] });
    } else if (m.role === 'assistant') {
      const parts = [];
      if (m.content) parts.push({ text: String(m.content) });
      if (Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          let args = {};
          try { args = JSON.parse(tc.function?.arguments || '{}'); } catch { args = {}; }
          parts.push({ functionCall: { name: tc.function?.name, args } });
        }
      }
      if (parts.length) contents.push({ role: 'model', parts });
    } else if (m.role === 'tool') {
      let parsed = {};
      try { parsed = JSON.parse(m.content || '{}'); } catch { parsed = { result: String(m.content || '') }; }
      const fnName = m.name || 'tool_result';
      contents.push({
        role: 'user',
        parts: [{ functionResponse: { name: fnName, response: parsed } }],
      });
    }
  }
  return contents.length ? contents : [{ role: 'user', parts: [{ text: 'Summarize the chart.' }] }];
}

function parseGeminiError(err) {
  const status = Number(err?.status || err?.code) || 500;
  const msg = String(err?.message || 'Gemini request failed');
  const isRateLimit = status === 429 || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429');
  return {
    status: isRateLimit ? 429 : status >= 400 && status < 600 ? status : 500,
    message: msg,
  };
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, geminiConfigured: Boolean(process.env.GEMINI_API_KEY) });
  });

  app.post('/api/gemini/analyze', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'Gemini fallback key is not configured on the server.', code: 'NO_GEMINI_KEY' });
    }
    const context = req.body?.context;
    if (!context || typeof context !== 'object') {
      return res.status(400).json({ error: 'Missing market context.' });
    }
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: JSON.stringify(context),
        config: {
          systemInstruction: ANALYSIS_SYSTEM,
          responseMimeType: 'application/json',
          responseSchema: ANALYSIS_SCHEMA,
        },
      });
      const text = (response.text || '').trim();
      if (!text) return res.status(502).json({ error: 'Gemini returned an empty analysis.' });
      const parsed = JSON.parse(text);
      return res.json({ insight: parsed, model: GEMINI_MODEL });
    } catch (err) {
      const parsed = parseGeminiError(err);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  app.post('/api/gemini/chat', async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({ error: 'Gemini fallback key is not configured on the server.', code: 'NO_GEMINI_KEY' });
    }
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const context = req.body?.context ?? {};
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: toGeminiContents(messages),
        config: {
          systemInstruction: `${ASSISTANT_SYSTEM}\nCurrent app context: ${JSON.stringify(context)}`,
          tools: GEMINI_TOOLS,
        },
      });
      const calls = Array.isArray(response.functionCalls) ? response.functionCalls : [];
      const tool_calls = calls.map((fc, idx) => ({
        id: `gemini-call-${Date.now()}-${idx}`,
        type: 'function',
        function: {
          name: fc.name,
          arguments: JSON.stringify(fc.args || {}),
        },
      }));
      return res.json({
        model: GEMINI_MODEL,
        message: {
          role: 'assistant',
          content: response.text || '',
          ...(tool_calls.length ? { tool_calls } : {}),
        },
      });
    } catch (err) {
      const parsed = parseGeminiError(err);
      return res.status(parsed.status).json({ error: parsed.message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
      return res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      root: __dirname,
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
      const indexHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
      return vite.transformIndexHtml(req.originalUrl, indexHtml)
        .then(html => res.status(200).set({ 'Content-Type': 'text/html' }).end(html))
        .catch(next);
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`SYNTH DESK listening on http://${HOST}:${PORT}`);
  });
}

createApp();
