import { tokenize, PineError } from './tokenizer.js';
import { parse } from './parser.js';
import { PineRuntime } from './runtime.js';

export { PineError };

export const PINE_PRESETS = Object.freeze([
  {
    id: 'ema-cross',
    label: 'EMA cross',
    script: `//@version=5
strategy("EMA Cross", overlay=true)

fastLen = input.int(9, "Fast EMA")
slowLen = input.int(21, "Slow EMA")

fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)

longCond = ta.crossover(fast, slow)
shortCond = ta.crossunder(fast, slow)

plot(fast, title="Fast EMA", color=color.blue)
plot(slow, title="Slow EMA", color=color.orange)

if longCond
    strategy.entry("Long", strategy.long)

if shortCond
    strategy.entry("Short", strategy.short)
`,
  },
  {
    id: 'rsi-reversal',
    label: 'RSI reversal',
    script: `//@version=5
strategy("RSI Reversal", overlay=false)

len = input.int(14, "RSI length")
overbought = input.int(70, "Overbought")
oversold = input.int(30, "Oversold")

r = ta.rsi(close, len)

longCond = ta.crossover(r, oversold)
shortCond = ta.crossunder(r, overbought)

plot(r, title="RSI", color=color.purple)

if longCond
    strategy.entry("Long", strategy.long)

if shortCond
    strategy.entry("Short", strategy.short)
`,
  },
  {
    id: 'donchian',
    label: 'Donchian breakout',
    script: `//@version=5
strategy("Donchian Breakout", overlay=true)

len = input.int(20, "Channel length")

upper = ta.highest(high, len)
lower = ta.lowest(low, len)

longCond = ta.crossover(close, upper[1])
shortCond = ta.crossunder(close, lower[1])

plot(upper, title="Upper", color=color.green)
plot(lower, title="Lower", color=color.red)

if longCond
    strategy.entry("Long", strategy.long)

if shortCond
    strategy.entry("Short", strategy.short)
`,
  },
  {
    id: 'trend-filter',
    label: 'EMA trend filter',
    script: `//@version=5
strategy("EMA Trend Filter", overlay=true)

fastLen = input.int(9, "Fast EMA")
slowLen = input.int(21, "Slow EMA")

fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)

longCond = ta.crossover(fast, slow) and close > slow
shortCond = ta.crossunder(fast, slow) and close < slow

plot(fast, title="Fast EMA", color=color.blue)
plot(slow, title="Slow EMA", color=color.orange)

if longCond
    strategy.entry("Long", strategy.long)

if shortCond
    strategy.entry("Short", strategy.short)
`,
  },
]);

export function runPine(script, candles, options = {}) {
  if (!Array.isArray(candles) || candles.length < 2) {
    throw new PineError('Need at least two candles to run a script', 1);
  }
  const ast = parse(tokenize(script));
  return new PineRuntime(ast, candles, options).run();
}

export function tryRunPine(script, candles, options = {}) {
  try {
    return { ok: true, result: runPine(script, candles, options) };
  } catch (err) {
    return {
      ok: false,
      error: {
        message: err?.message || 'Pine script failed',
        line: err?.line || 1,
        column: err?.column || 1,
      },
    };
  }
}

// The latest entry signal is the one an automation acts on. A close signal is
// informational: Touch / No Touch contracts settle on their own expiry.
export function latestEntrySignal(result) {
  return result?.latestEntry || null;
}
