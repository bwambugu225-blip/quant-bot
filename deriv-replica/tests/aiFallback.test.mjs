import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeLocalMarket, localAssistantTurn } from '../src/lib/localAi.js';
import { analyzeWithFallback, assistantWithFallback } from '../src/lib/aiEngine.js';
import { analyzePriceAction } from '../src/lib/priceAction.js';

const bar = (i, open, close, wick = 0.14) => ({
  epoch: 1_700_000_000 + i * 5,
  open,
  close,
  high: Math.max(open, close) + wick,
  low: Math.min(open, close) - wick,
  volume: 1.2,
  ticks: 3,
});

function buildSampleTrend() {
  const out = [];
  let p = 100;
  for (let i = 0; i < 70; i++) {
    const n = p + 0.25;
    out.push(bar(i, p, n));
    p = n;
  }
  const hi = p;
  for (let i = 70; i < 82; i++) {
    const n = hi - (i - 69) * ((hi - 116) / 12);
    out.push(bar(i, i === 70 ? p : out[i - 1].close, n));
  }
  const prev = out[out.length - 1];
  out.push(bar(82, prev.close, 116.5, 0.18));
  return out;
}

test('strengthened priceAction exposes regime, ADX, efficiency, S/R levels and strategy', () => {
  const tape = buildSampleTrend();
  const pa = analyzePriceAction(tape, { pip: 2 });
  assert.equal(pa.state, 'confirmed');
  assert.ok(['trending', 'ranging', 'volatile', 'quiet'].includes(pa.regime));
  assert.ok(Number.isFinite(pa.adx));
  assert.ok(Number.isFinite(pa.efficiency));
  assert.ok(Number.isFinite(pa.supportLevel));
  assert.ok(Number.isFinite(pa.resistanceLevel));
  assert.ok(pa.strategy && ['touch', 'no_touch', 'wait'].includes(pa.strategy.side));
});

test('Local AI produces a normalized insight offline with zero network calls', () => {
  const tape = buildSampleTrend();
  const insight = analyzeLocalMarket({
    symbol: 'R_75',
    info: { name: 'Volatility 75 Index' },
    timeframe: '5s',
    candles: tape,
    price: tape[tape.length - 1].close,
  });
  assert.ok(insight);
  assert.equal(insight.source, 'local');
  assert.ok(['bullish', 'bearish', 'neutral'].includes(insight.bias));
  assert.ok(insight.confidence >= 35 && insight.confidence <= 95);
  assert.ok(Array.isArray(insight.bullets) && insight.bullets.length >= 4);
  assert.ok(insight.play && ['touch', 'no_touch', 'wait'].includes(insight.play.side));
});

test('Local AI assistant parses natural-language commands into tool calls and answers market reads', () => {
  const tape = buildSampleTrend();
  const switchReply = localAssistantTurn({
    messages: [{ role: 'user', content: 'Switch to EUR/USD and 1m and show RSI' }],
    context: { symbol: 'R_75', timeframe: '5s' },
    candles: tape,
  });
  assert.ok(Array.isArray(switchReply.tool_calls) && switchReply.tool_calls.length >= 2);
  const names = switchReply.tool_calls.map(c => c.function.name);
  assert.ok(names.includes('set_market'));
  assert.ok(names.includes('set_timeframe'));
  assert.ok(names.includes('add_study'));

  const readReply = localAssistantTurn({
    messages: [{ role: 'user', content: 'What is the chart saying?' }],
    context: { symbol: 'R_75', name: 'Volatility 75 Index', timeframe: '5s', price: tape[tape.length - 1].close },
    candles: tape,
  });
  assert.match(readReply.content, /LOCAL AI/);
});

test('aiEngine uses Gemini when available and falls back to Local AI when the server fails', async () => {
  const tape = buildSampleTrend();
  const origFetch = globalThis.fetch;
  try {
    // Case 1: Gemini /api/gemini/analyze succeeds
    let calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/api/gemini/analyze')) {
        return new Response(JSON.stringify({
          model: 'gemini-4-hydrogen',
          insight: {
            bias: 'bullish',
            confidence: 81,
            bullets: [{ key: 'Trend', value: 'UP', tone: 'up' }],
            note: 'Gemini read.',
            play: { side: 'touch', text: 'Touch above value.' },
            levels: { support: 115.2, resistance: 118.5 },
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 500 });
    };

    const resGemini = await analyzeWithFallback({
      symbol: 'R_75',
      info: { name: 'Volatility 75 Index' },
      timeframe: '5s',
      candles: tape,
      price: tape[tape.length - 1].close,
      force: true,
    });
    assert.equal(resGemini.provider, 'gemini');
    assert.equal(resGemini.insight.source, 'gemini');
    assert.equal(resGemini.insight.confidence, 81);
    assert.ok(calls.some(u => u.includes('/api/gemini/analyze')));

    // Case 2: Gemini fails -> Local AI activates seamlessly
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Offline' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
    const resLocal = await analyzeWithFallback({
      symbol: 'R_75',
      info: { name: 'Volatility 75 Index' },
      timeframe: '5s',
      candles: tape,
      price: tape[tape.length - 1].close,
      force: true,
    });
    assert.equal(resLocal.provider, 'local');
    assert.equal(resLocal.insight.source, 'local');

    const chatLocal = await assistantWithFallback({
      messages: [{ role: 'user', content: 'What is the chart saying?' }],
      context: { symbol: 'R_75', timeframe: '5s', price: tape[tape.length - 1].close },
      candles: tape,
    });
    assert.equal(chatLocal.provider, 'local');
    assert.match(chatLocal.reply.content, /LOCAL AI/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Local AI stages buy/sell stop and limit entries for confirmation, never placing them', () => {
  const tape = buildSampleTrend();
  const cases = [
    ['buy stop at 1010', { type: 'buy_stop', trigger: 1010 }],
    ['sell stop 0.5% below', { type: 'sell_stop', percent: 0.5 }],
    ['buy limit at 990', { type: 'buy_limit', trigger: 990 }],
    ['sell limit 1% above', { type: 'sell_limit', percent: 1 }],
  ];
  for (const [content, expect] of cases) {
    const reply = localAssistantTurn({
      messages: [{ role: 'user', content }],
      context: { symbol: 'R_75', timeframe: '5s', price: 1000 },
      candles: tape,
    });
    const call = reply.tool_calls?.find(c => c.function.name === 'propose_pending_order');
    assert.ok(call, content);
    const args = JSON.parse(call.function.arguments);
    assert.equal(args.type, expect.type);
    if (expect.trigger != null) assert.equal(args.trigger, expect.trigger);
    if (expect.percent != null) assert.equal(args.percent, expect.percent);
    assert.ok(!reply.tool_calls.some(c => /place|close_position|buy_now/.test(c.function.name)));
  }
});
