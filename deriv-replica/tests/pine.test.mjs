import test from 'node:test';
import assert from 'node:assert/strict';
import { runPine, tryRunPine, PINE_PRESETS } from '../src/platform/pine/index.js';
import { tokenize } from '../src/platform/pine/tokenizer.js';
import { parse } from '../src/platform/pine/parser.js';
import { PineAutomation, pineOrderDirection, pineOrderPlan } from '../src/platform/pine/automation.js';

function candles(n = 220) {
  return Array.from({ length: n }, (_, i) => {
    const close = 100 + Math.sin(i / 7) * 6 + i * 0.04;
    return {
      timestamp: 1_700_000_000_000 + i * 300_000,
      open: close - 0.25,
      high: close + 0.6,
      low: close - 0.6,
      close,
      volume: 100 + i,
    };
  });
}

test('tokenizer emits indentation and dotted identifiers', () => {
  const tokens = tokenize('if close > open\n    fast = ta.ema(close, 9)\n');
  assert.ok(tokens.some(t => t.type === 'ident' && t.value === 'ta.ema'));
  assert.ok(tokens.some(t => t.type === 'indent'));
  assert.ok(tokens.some(t => t.type === 'dedent'));
});

test('parser handles strategy declarations and if blocks', () => {
  const ast = parse(tokenize(`strategy("Test", overlay=true)\nif close > open\n    strategy.entry("Long", strategy.long)\n`));
  assert.equal(ast.type, 'Program');
  assert.equal(ast.body[0].type, 'ExprStmt');
  assert.equal(ast.body[1].type, 'If');
  assert.equal(ast.body[1].consequent[0].type, 'ExprStmt');
});

test('EMA cross preset produces plots, signals and trades', () => {
  const result = runPine(PINE_PRESETS[0].script, candles());
  assert.equal(result.ok, true);
  assert.ok(result.plots.length >= 2);
  assert.ok(result.signals.length > 0);
  assert.ok(result.stats.trades > 0);
  assert.ok(Number.isFinite(result.stats.netPct));
});

test('RSI preset evaluates ta.rsi and exposes the plot', () => {
  const result = runPine(PINE_PRESETS[1].script, candles());
  assert.equal(result.ok, true);
  const rsi = result.plots.find(p => p.title === 'RSI');
  assert.ok(rsi);
  assert.ok(rsi.values.some(v => Number.isFinite(v) && v >= 0 && v <= 100));
});

test('Donchian preset supports previous-bar indexing', () => {
  const result = runPine(PINE_PRESETS[2].script, candles());
  assert.equal(result.ok, true);
  assert.ok(result.plots.find(p => p.title === 'Upper'));
  assert.ok(result.plots.find(p => p.title === 'Lower'));
});

test('input defaults and math are evaluated', () => {
  const result = runPine(`//@version=5
len = input.int(9, "Length")
x = math.max(close, open)
plot(len, title="Len")
plot(x, title="Max")
`, candles(20));
  assert.equal(result.plots.find(p => p.title === 'Len').values.at(-1), 9);
  const max = result.plots.find(p => p.title === 'Max').values;
  assert.ok(max.every((v, i) => v >= 0));
});

test('strategy.exit records stop and closes on the stop price', () => {
  const script = `//@version=5
strategy("Stop", overlay=true)
if bar_index == 10
    strategy.entry("Long", strategy.long)
    strategy.exit("Exit", "Long", stop=close - 1)
`;
  const data = candles(40);
  data[15].low = data[10].close - 2;
  const result = runPine(script, data);
  assert.ok(result.trades.length >= 1);
  const t = result.trades[0];
  assert.equal(t.reason, 'stop');
  assert.ok(t.exit <= t.entry);
});

test('plotshape and alertcondition record events', () => {
  const result = runPine(`//@version=5
c = ta.crossover(ta.ema(close, 3), ta.ema(close, 8))
plotshape(c, title="Cross", style=shape.triangleup, location=location.belowbar)
alertcondition(c, title="Cross alert", message="EMA crossed")
`, candles(120));
  assert.ok(result.shapes.length > 0);
  assert.ok(result.alerts.some(a => a.title === 'Cross alert' && a.bars.length > 0));
});

test('unsupported functions return a readable error', () => {
  const out = tryRunPine(`//@version=5\nx = request.security("BTCUSD", "1D", close)\n`, candles(30));
  assert.equal(out.ok, false);
  assert.match(out.error.message, /request\.security/);
  assert.ok(out.error.line >= 1);
});

test('Pine direction mapping mirrors long/short for Touch and No Touch', () => {
  assert.equal(pineOrderDirection('long', 'touch'), 'above');
  assert.equal(pineOrderDirection('long', 'no_touch'), 'below');
  assert.equal(pineOrderDirection('short', 'touch'), 'below');
  assert.equal(pineOrderDirection('short', 'no_touch'), 'above');

  const above = pineOrderPlan({ entry: { side: 'long' }, mode: 'touch', price: 100, pct: 0.5, decimals: 2 });
  assert.equal(above.direction, 'above');
  assert.equal(above.barrier, 100.5);

  const below = pineOrderPlan({ entry: { side: 'long' }, mode: 'no_touch', price: 100, pct: 0.5, decimals: 2 });
  assert.equal(below.direction, 'below');
  assert.equal(below.barrier, 99.5);
});

test('Pine automation places one Touch order per new signal', () => {
  const calls = [];
  const broker = {
    state: { auth: true, accountType: 'demo', currency: 'USD' },
    openPositions: () => [],
    placeTouch: order => { calls.push(order); return order; },
  };
  const data = candles(240);
  const automation = new PineAutomation(broker);
  automation.arm({
    script: PINE_PRESETS[0].script,
    config: { name: 'EMA cross', mode: 'touch', stake: 1, maxTrades: 5, maxSignalAgeBars: 999, allowReal: false },
  });
  const input = {
    candles: data,
    symbol: 'R_75',
    timeframeId: '5m',
    decimals: 2,
    lastPrice: data[data.length - 1].close,
    analysis: { snap: { atr: 0.6 }, confluence: { volatility: { label: 'Normal', atrPct: 0.3 } } },
  };
  const first = automation.scan(input);
  assert.equal(first.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].source, 'pine');
  assert.equal(calls[0].side, 'touch');
  assert.equal(calls[0].minEdge, 0.04);
  assert.ok(calls[0].prob > 0);
  assert.ok(Number.isFinite(calls[0].barrier));

  automation.scan(input);
  assert.equal(calls.length, 1);
});

test('named arguments are accepted for ta, plot and strategy calls', () => {
  const src = [
    '//@version=5',
    'strategy("Named", overlay=true)',
    'len = input.int(defval=5, title="Len")',
    'fast = ta.ema(source=close, length=len)',
    'slow = ta.sma(source=close, length=20)',
    'cross = ta.crossover(source1=fast, source2=slow)',
    'plot(series=fast, title="Fast")',
    'plotshape(series=cross, title="Cross")',
    'alertcondition(condition=cross, title="Cross alert")',
    'if cross',
    '    strategy.entry(id="Long", direction=strategy.long, qty=1)',
    'if not cross',
    '    strategy.close(id="Long")',
  ].join('\n');
  const r = runPine(src, candles(120));
  assert.equal(r.error, undefined);
  assert.ok(r.plots.find(p => p.title === 'Fast'));
  assert.ok(r.shapes.some(s => s.title === 'Cross'));
  assert.ok(r.alerts.some(a => a.title === 'Cross alert'));
  assert.ok(r.trades.length > 0);
});

test('Pine automation refuses a signal older than the freshness window', () => {
  const calls = [];
  const broker = {
    state: { auth: true, accountType: 'demo', currency: 'USD' },
    openPositions: () => [],
    placeTouch: order => { calls.push(order); return order; },
  };
  const data = candles(240);
  const automation = new PineAutomation(broker);
  automation.arm({
    script: PINE_PRESETS[0].script,
    config: { name: 'EMA cross', mode: 'touch', stake: 1, maxTrades: 5, maxSignalAgeBars: -1, allowReal: false },
  });
  const result = automation.scan({
    candles: data,
    symbol: 'R_75',
    timeframeId: '5m',
    decimals: 2,
    lastPrice: data[data.length - 1].close,
    analysis: { snap: { atr: 0.6 }, confluence: { volatility: { label: 'Normal', atrPct: 0.3 } } },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'stale-signal');
  assert.equal(calls.length, 0);
});

test('Pine automation halts on the session loss cap', () => {
  const broker = {
    state: { auth: true, accountType: 'demo', currency: 'USD', positions: [] },
    openPositions: () => [],
    placeTouch: () => { throw new Error('should not place'); },
  };
  const data = candles(240);
  const automation = new PineAutomation(broker);
  automation.arm({
    script: PINE_PRESETS[0].script,
    config: { name: 'EMA cross', mode: 'touch', stake: 1, maxTrades: 5, maxSignalAgeBars: 999, allowReal: false },
  });
  broker.state.positions = [{ closedAt: Date.now() + 1, profit: -6 }];
  const result = automation.scan({
    candles: data,
    symbol: 'R_75',
    timeframeId: '5m',
    decimals: 2,
    lastPrice: data[data.length - 1].close,
    analysis: { snap: { atr: 0.6 }, confluence: { volatility: { label: 'Normal', atrPct: 0.3 } } },
  });
  assert.equal(result.reason, 'loss-cap');
  assert.equal(automation.armed, false);
});

test('Pine automation halts after the consecutive-loss limit', () => {
  const broker = {
    state: { auth: true, accountType: 'demo', currency: 'USD', positions: [] },
    openPositions: () => [],
    placeTouch: () => { throw new Error('should not place'); },
  };
  const data = candles(240);
  const automation = new PineAutomation(broker);
  automation.arm({
    script: PINE_PRESETS[0].script,
    config: { name: 'EMA cross', mode: 'touch', stake: 1, maxTrades: 5, maxSignalAgeBars: 999, allowReal: false },
  });
  const at = Date.now() + 1;
  broker.state.positions = [
    { closedAt: at + 2, profit: -1 },
    { closedAt: at + 1, profit: -1 },
  ];
  const result = automation.scan({
    candles: data,
    symbol: 'R_75',
    timeframeId: '5m',
    decimals: 2,
    lastPrice: data[data.length - 1].close,
    analysis: { snap: { atr: 0.6 }, confluence: { volatility: { label: 'Normal', atrPct: 0.3 } } },
  });
  assert.equal(result.reason, 'loss-streak');
  assert.equal(automation.armed, false);
});
