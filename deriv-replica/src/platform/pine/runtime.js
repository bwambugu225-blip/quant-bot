// Bar-by-bar interpreter for the Pine Script subset.
//
// Every value is either a scalar for the current bar or a Series holding the
// whole visible history. Indicator calls return Series, so a later
// ta.crossover() can look one bar back without re-running the script.

import { PineError } from './tokenizer.js';

let seriesSeq = 0;

export class Series {
  constructor(id, values, name = id) {
    this.id = id;
    this.values = values;
    this.name = name;
  }
}

function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function truthy(v) { return typeof v === 'boolean' ? v : isNum(v) ? v !== 0 : Boolean(v); }

export function valueAt(v, i) {
  if (v instanceof Series) return v.values[i];
  return v;
}

function toSeries(v, n, idHint) {
  if (v instanceof Series) return v;
  if (Array.isArray(v)) return new Series(idHint || `arr:${++seriesSeq}`, v);
  return new Series(`const:${String(v)}`, new Array(n).fill(v));
}

function rsiValue(gain, loss) {
  if (!(loss > 0)) return gain > 0 ? 100 : 50;
  const rs = gain / loss;
  return 100 - 100 / (1 + rs);
}

export class PineRuntime {
  constructor(ast, candles, options = {}) {
    this.ast = ast;
    this.candles = Array.isArray(candles) ? candles : [];
    this.n = this.candles.length;
    this.options = options;
    this.initialCapital = Number.isFinite(+options.initialCapital) ? +options.initialCapital : 1000;
    this.equity = this.initialCapital;
    this.peakEquity = this.initialCapital;
    this.maxDrawdown = 0;
    this.cache = new Map();
    this.vars = new Map();
    this.persistent = new Map();
    this.plots = new Map();
    this.shapes = [];
    this.alerts = [];
    this.signals = [];
    this.trades = [];
    this.position = null;
    this.i = 0;
    this.base = {
      open: this.series('open'),
      high: this.series('high'),
      low: this.series('low'),
      close: this.series('close'),
      volume: this.series('volume'),
      time: this.series('time'),
      bar_index: new Series('bar_index', this.candles.map((_, i) => i), 'bar_index'),
    };
  }

  series(field) {
    return new Series(field, this.candles.map(c => {
      const v = Number(c?.[field]);
      if (Number.isFinite(v)) return v;
      if (field === 'volume') return Number(c?.tickVolume) || 0;
      return NaN;
    }), field);
  }

  // ── indicator cache ─────────────────────────────────────────────────────
  cached(key, build) {
    if (this.cache.has(key)) return this.cache.get(key);
    const value = build();
    this.cache.set(key, value);
    return value;
  }

  ema(source, len) {
    const src = toSeries(source, this.n);
    const period = Math.max(1, Math.round(len));
    return this.cached(`ema:${src.id}:${period}`, () => {
      const out = new Array(this.n).fill(NaN);
      const k = 2 / (period + 1);
      let sum = 0;
      let prev = NaN;
      for (let i = 0; i < this.n; i++) {
        const v = src.values[i];
        if (!isNum(v)) continue;
        if (i < period - 1) { sum += v; continue; }
        if (i === period - 1) { sum += v; prev = sum / period; out[i] = prev; continue; }
        prev = v * k + prev * (1 - k);
        out[i] = prev;
      }
      return new Series(`ema(${src.id},${period})`, out, `EMA ${period}`);
    });
  }

  sma(source, len) {
    const src = toSeries(source, this.n);
    const period = Math.max(1, Math.round(len));
    return this.cached(`sma:${src.id}:${period}`, () => {
      const out = new Array(this.n).fill(NaN);
      let sum = 0;
      for (let i = 0; i < this.n; i++) {
        const v = src.values[i];
        if (!isNum(v)) { sum = 0; continue; }
        sum += v;
        if (i >= period) sum -= src.values[i - period];
        if (i >= period - 1) out[i] = sum / period;
      }
      return new Series(`sma(${src.id},${period})`, out, `SMA ${period}`);
    });
  }

  rsi(source, len) {
    const src = toSeries(source, this.n);
    const period = Math.max(1, Math.round(len));
    return this.cached(`rsi:${src.id}:${period}`, () => {
      const out = new Array(this.n).fill(NaN);
      let gain = 0;
      let loss = 0;
      for (let i = 1; i < this.n; i++) {
        const prev = src.values[i - 1];
        const cur = src.values[i];
        if (!isNum(prev) || !isNum(cur)) continue;
        const diff = cur - prev;
        const g = Math.max(0, diff);
        const l = Math.max(0, -diff);
        if (i <= period) {
          gain += g;
          loss += l;
          if (i === period) { gain /= period; loss /= period; out[i] = rsiValue(gain, loss); }
        } else {
          gain = (gain * (period - 1) + g) / period;
          loss = (loss * (period - 1) + l) / period;
          out[i] = rsiValue(gain, loss);
        }
      }
      return new Series(`rsi(${src.id},${period})`, out, `RSI ${period}`);
    });
  }

  atr(len) {
    const period = Math.max(1, Math.round(len));
    return this.cached(`atr:${period}`, () => {
      const high = this.base.high.values;
      const low = this.base.low.values;
      const close = this.base.close.values;
      const tr = new Array(this.n).fill(NaN);
      for (let i = 0; i < this.n; i++) {
        if (!isNum(high[i]) || !isNum(low[i])) continue;
        if (i === 0 || !isNum(close[i - 1])) tr[i] = high[i] - low[i];
        else tr[i] = Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1]));
      }
      const out = new Array(this.n).fill(NaN);
      let sum = 0;
      for (let i = 0; i < this.n; i++) {
        if (!isNum(tr[i])) continue;
        if (i < period) { sum += tr[i]; if (i === period - 1) out[i] = sum / period; }
        else out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
      }
      return new Series(`atr(${period})`, out, `ATR ${period}`);
    });
  }

  highest(source, len) {
    const src = toSeries(source, this.n);
    const period = Math.max(1, Math.round(len));
    return this.cached(`highest:${src.id}:${period}`, () => {
      const out = new Array(this.n).fill(NaN);
      for (let i = period - 1; i < this.n; i++) {
        let max = -Infinity;
        for (let j = i - period + 1; j <= i; j++) if (isNum(src.values[j])) max = Math.max(max, src.values[j]);
        if (max > -Infinity) out[i] = max;
      }
      return new Series(`highest(${src.id},${period})`, out, `Highest ${period}`);
    });
  }

  lowest(source, len) {
    const src = toSeries(source, this.n);
    const period = Math.max(1, Math.round(len));
    return this.cached(`lowest:${src.id}:${period}`, () => {
      const out = new Array(this.n).fill(NaN);
      for (let i = period - 1; i < this.n; i++) {
        let min = Infinity;
        for (let j = i - period + 1; j <= i; j++) if (isNum(src.values[j])) min = Math.min(min, src.values[j]);
        if (min < Infinity) out[i] = min;
      }
      return new Series(`lowest(${src.id},${period})`, out, `Lowest ${period}`);
    });
  }

  change(source) {
    const src = toSeries(source, this.n);
    return this.cached(`change:${src.id}`, () => {
      const out = new Array(this.n).fill(NaN);
      for (let i = 1; i < this.n; i++) {
        if (isNum(src.values[i]) && isNum(src.values[i - 1])) out[i] = src.values[i] - src.values[i - 1];
      }
      return new Series(`change(${src.id})`, out, 'Change');
    });
  }

  crossover(a, b) {
    const A = toSeries(a, this.n);
    const B = toSeries(b, this.n);
    const out = new Array(this.n).fill(false);
    for (let i = 1; i < this.n; i++) {
      if (!isNum(A.values[i]) || !isNum(B.values[i]) || !isNum(A.values[i - 1]) || !isNum(B.values[i - 1])) continue;
      out[i] = A.values[i] > B.values[i] && A.values[i - 1] <= B.values[i - 1];
    }
    return new Series(`crossover(${A.id},${B.id})`, out, 'Crossover');
  }

  crossunder(a, b) {
    const A = toSeries(a, this.n);
    const B = toSeries(b, this.n);
    const out = new Array(this.n).fill(false);
    for (let i = 1; i < this.n; i++) {
      if (!isNum(A.values[i]) || !isNum(B.values[i]) || !isNum(A.values[i - 1]) || !isNum(B.values[i - 1])) continue;
      out[i] = A.values[i] < B.values[i] && A.values[i - 1] >= B.values[i - 1];
    }
    return new Series(`crossunder(${A.id},${B.id})`, out, 'Crossunder');
  }

  // ── expression evaluation ───────────────────────────────────────────────
  evalExpr(node) {
    switch (node.type) {
      case 'Literal': return node.value;
      case 'Ident': return this.lookup(node.name, node);
      case 'Unary': return this.evalUnary(node);
      case 'Binary': return this.evalBinary(node);
      case 'Logical': return this.evalLogical(node);
      case 'Ternary': return this.evalTernary(node);
      case 'Call': return this.evalCall(node);
      case 'Index': return this.evalIndex(node);
      default: throw new PineError(`Unsupported expression "${node.type}"`, node.line);
    }
  }

  lookup(name, node) {
    if (this.vars.has(name)) return this.vars.get(name);
    if (this.persistent.has(name)) return this.persistent.get(name);
    if (Object.prototype.hasOwnProperty.call(this.base, name)) return this.base[name];

    if (name === 'na') return NaN;
    if (name === 'true') return true;
    if (name === 'false') return false;
    if (name === 'strategy.long') return 'long';
    if (name === 'strategy.short') return 'short';
    if (name === 'strategy.percent_of_equity' || name === 'strategy.fixed' || name === 'strategy.cash') return name;
    if (name === 'strategy.position_size') {
      if (!this.position) return 0;
      return this.position.side === 'long' ? this.position.qty : -this.position.qty;
    }
    if (name === 'strategy.position_avg_price') return this.position?.entry ?? NaN;
    if (name === 'strategy.equity') return this.equity;
    if (name === 'strategy.netprofit') return this.equity - this.initialCapital;
    if (name === 'strategy.openprofit') {
      if (!this.position) return 0;
      const price = this.base.close.values[this.i];
      if (!isNum(price)) return 0;
      const pct = this.position.side === 'long' ? (price / this.position.entry - 1) : (1 - price / this.position.entry);
      return this.initialCapital * pct;
    }
    if (name === 'syminfo.tickerid' || name === 'syminfo.ticker') return this.options.symbol || '';
    if (name === 'syminfo.currency') return this.options.currency || 'USD';
    if (name === 'syminfo.mintick') return Math.pow(10, -(Number(this.options.decimals) || 2));
    if (name === 'timeframe.period') return this.options.timeframeId || '';
    if (name === 'timeframe.multiplier') return 1;
    if (name.startsWith('color.') || name.startsWith('shape.') || name.startsWith('location.') || name.startsWith('plot.') || name.startsWith('size.')) return name;
    if (name.startsWith('alert.freq_')) return name;

    throw new PineError(`Unknown identifier "${name}"`, node?.line);
  }

  evalUnary(node) {
    const v = this.evalExpr(node.expr);
    if (node.op === 'not') {
      if (v instanceof Series) return this.elementwise(v, null, x => !truthy(x), 'not');
      return !truthy(v);
    }
    if (node.op === '-') {
      if (v instanceof Series) return this.elementwise(v, null, x => -x, 'neg');
      return -v;
    }
    return v;
  }

  evalBinary(node) {
    const a = this.evalExpr(node.left);
    const b = this.evalExpr(node.right);
    const op = node.op;
    if (a instanceof Series || b instanceof Series) {
      return this.elementwise(a, b, (x, y) => this.binaryValue(op, x, y), `bin:${op}`);
    }
    return this.binaryValue(op, a, b);
  }

  binaryValue(op, a, b) {
    if (op === '==' || op === '!=') {
      const eq = a === b || (isNum(a) && isNum(b) && a === b);
      return op === '==' ? eq : !eq;
    }
    if (!isNum(a) || !isNum(b)) return NaN;
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return b === 0 ? NaN : a / b;
      case '%': return b === 0 ? NaN : a % b;
      case '>': return a > b;
      case '<': return a < b;
      case '>=': return a >= b;
      case '<=': return a <= b;
      default: return NaN;
    }
  }

  evalLogical(node) {
    const a = this.evalExpr(node.left);
    const b = this.evalExpr(node.right);
    if (a instanceof Series || b instanceof Series) {
      return this.elementwise(a, b, (x, y) => node.op === 'and' ? truthy(x) && truthy(y) : truthy(x) || truthy(y), node.op);
    }
    return node.op === 'and' ? truthy(a) && truthy(b) : truthy(a) || truthy(b);
  }

  evalTernary(node) {
    const test = this.evalExpr(node.test);
    if (test instanceof Series) {
      const a = this.evalExpr(node.consequent);
      const b = this.evalExpr(node.alternate);
      const out = new Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = truthy(test.values[i]) ? valueAt(a, i) : valueAt(b, i);
      return new Series(`ternary:${++seriesSeq}`, out, 'Ternary');
    }
    return truthy(test) ? this.evalExpr(node.consequent) : this.evalExpr(node.alternate);
  }

  elementwise(a, b, fn, name) {
    const out = new Array(this.n);
    for (let i = 0; i < this.n; i++) out[i] = fn(valueAt(a, i), valueAt(b, i));
    return new Series(`${name}:${++seriesSeq}`, out, name);
  }

  evalIndex(node) {
    const target = this.evalExpr(node.target);
    const index = this.evalExpr(node.index);
    const offset = Math.round(valueAt(index, this.i));
    if (!Number.isFinite(offset)) throw new PineError('Series index must be a number', node.line);
    if (!(target instanceof Series)) throw new PineError('Only series can be indexed', node.line);
    const out = new Array(this.n).fill(NaN);
    for (let i = 0; i < this.n; i++) {
      const j = i - offset;
      out[i] = j >= 0 && j < this.n ? target.values[j] : NaN;
    }
    return new Series(`index(${target.id},${offset})`, out, `${target.name}[${offset}]`);
  }

  // ── calls ───────────────────────────────────────────────────────────────
  evalArgs(args) {
    const positional = [];
    const named = {};
    for (const arg of args) {
      const value = this.evalExpr(arg.value);
      if (arg.name) named[arg.name] = value;
      else positional.push(value);
    }
    return { positional, named };
  }

  numArg(args, index, fallback = 0, name = null) {
    const v = (name ? args.named[name] : undefined) ?? args.named.defval ?? args.positional[index];
    if (v === undefined) return fallback;
    const n = valueAt(v, this.i);
    return isNum(n) ? n : fallback;
  }

  strArg(args, index, fallback = '', name = null) {
    const v = (name ? args.named[name] : undefined) ?? args.named.defval ?? args.named.id ?? args.positional[index];
    const s = valueAt(v, this.i);
    return typeof s === 'string' ? s : fallback;
  }

  boolArg(args, index, fallback = false) {
    const v = args.named.defval ?? args.positional[index];
    if (v === undefined) return fallback;
    return truthy(valueAt(v, this.i));
  }

  evalCall(node) {
    const name = node.callee;
    const args = this.evalArgs(node.args);

    if (name === 'strategy' || name === 'indicator' || name === 'study' || name === 'library') return true;
    if (name === 'input.int' || name === 'input.float') return this.numArg(args, 0, name === 'input.int' ? 1 : 0);
    if (name === 'input.bool') return this.boolArg(args, 0, false);
    if (name === 'input.string') return this.strArg(args, 0, '');
    if (name === 'input.source') return args.positional[0] ?? this.base.close;
    if (name === 'input.timeframe' || name === 'input.session' || name === 'input.color') return this.strArg(args, 0, '');

    if (name === 'ta.ema') return this.ema(args.named.source ?? args.positional[0] ?? this.base.close, this.numArg(args, 1, 9, 'length'));
    if (name === 'ta.sma') return this.sma(args.named.source ?? args.positional[0] ?? this.base.close, this.numArg(args, 1, 9, 'length'));
    if (name === 'ta.rsi') return this.rsi(args.named.source ?? args.positional[0] ?? this.base.close, this.numArg(args, 1, 14, 'length'));
    if (name === 'ta.atr') return this.atr(this.numArg(args, 0, 14, 'length'));
    if (name === 'ta.highest') return this.highest(args.named.source ?? args.positional[0] ?? this.base.high, this.numArg(args, 1, 14, 'length'));
    if (name === 'ta.lowest') return this.lowest(args.named.source ?? args.positional[0] ?? this.base.low, this.numArg(args, 1, 14, 'length'));
    if (name === 'ta.change') return this.change(args.named.source ?? args.positional[0] ?? this.base.close);
    if (name === 'ta.crossover') return this.crossover(args.named.source1 ?? args.positional[0], args.named.source2 ?? args.positional[1]);
    if (name === 'ta.crossunder') return this.crossunder(args.named.source1 ?? args.positional[0], args.named.source2 ?? args.positional[1]);

    if (name.startsWith('math.')) return this.mathCall(name.slice(5), args);
    if (name === 'nz') return this.nz(args.positional[0], args.positional[1] ?? 0);
    if (name === 'na') return this.na(args.positional[0]);

    if (name === 'plot') return this.plot(args);
    if (name === 'plotshape' || name === 'plotchar') return this.plotshape(args);
    if (name === 'alertcondition') return this.alertcondition(args);
    if (name === 'alert') return this.alert(args);

    if (name === 'strategy.entry') return this.strategyEntry(args);
    if (name === 'strategy.close' || name === 'strategy.close_all') return this.strategyClose(args);
    if (name === 'strategy.exit') return this.strategyExit(args);
    if (name === 'strategy.cancel' || name === 'strategy.cancel_all') return true;
    if (name.startsWith('strategy.risk.')) return true;

    if (name === 'color.new' || name === 'color.rgb' || name === 'color.from_gradient') return name;
    if (name === 'request.security') throw new PineError('request.security is not supported in this workspace', node.line);
    if (name === 'for' || name === 'while') throw new PineError('Loops are not supported in this workspace', node.line);

    throw new PineError(`Unsupported function "${name}"`, node.line);
  }

  mathCall(fn, args) {
    const vals = args.positional;
    const allScalar = vals.every(v => !(v instanceof Series));
    const apply = (v) => {
      if (fn === 'abs') return Math.abs(v);
      if (fn === 'round') return Math.round(v);
      if (fn === 'floor') return Math.floor(v);
      if (fn === 'ceil') return Math.ceil(v);
      if (fn === 'sqrt') return Math.sqrt(v);
      if (fn === 'sign') return Math.sign(v);
      if (fn === 'log') return Math.log(v);
      if (fn === 'exp') return Math.exp(v);
      return NaN;
    };
    if (fn === 'max' || fn === 'min') {
      if (allScalar) return fn === 'max' ? Math.max(...vals.map(Number)) : Math.min(...vals.map(Number));
      const out = new Array(this.n);
      for (let i = 0; i < this.n; i++) {
        const nums = vals.map(v => valueAt(v, i)).filter(isNum);
        out[i] = nums.length ? (fn === 'max' ? Math.max(...nums) : Math.min(...nums)) : NaN;
      }
      return new Series(`math.${fn}:${++seriesSeq}`, out, fn);
    }
    if (fn === 'pow') {
      const base = vals[0];
      const exp = vals[1];
      if (!(base instanceof Series) && !(exp instanceof Series)) return Math.pow(base, exp);
      return this.elementwise(base, exp, (a, b) => Math.pow(a, b), 'pow');
    }
    if (allScalar) return apply(Number(vals[0]));
    return this.elementwise(vals[0], null, apply, fn);
  }

  nz(x, fallback) {
    if (x instanceof Series) {
      const out = new Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = isNum(x.values[i]) ? x.values[i] : valueAt(fallback, i);
      return new Series(`nz:${x.id}:${++seriesSeq}`, out, 'nz');
    }
    return isNum(x) ? x : fallback;
  }

  na(x) {
    if (x instanceof Series) {
      const out = new Array(this.n);
      for (let i = 0; i < this.n; i++) out[i] = !isNum(x.values[i]);
      return new Series(`na:${x.id}`, out, 'na');
    }
    return !isNum(x);
  }

  plot(args) {
    const source = args.positional[0] ?? args.named.series ?? NaN;
    const title = typeof args.named.title === 'string' ? args.named.title : `plot${this.plots.size + 1}`;
    const color = typeof args.named.color === 'string' ? args.named.color : null;
    const series = toSeries(source, this.n);
    this.plots.set(title, { title, color, values: series.values.slice(-240) });
    return source;
  }

  plotshape(args) {
    const cond = args.positional[0] ?? args.named.series ?? false;
    const title = typeof args.named.title === 'string' ? args.named.title : `shape${this.shapes.length + 1}`;
    const style = typeof args.named.style === 'string' ? args.named.style : 'shape.circle';
    const location = typeof args.named.location === 'string' ? args.named.location : 'location.abovebar';
    const color = typeof args.named.color === 'string' ? args.named.color : null;
    const series = toSeries(cond, this.n);
    for (let i = 0; i < this.n; i++) {
      if (!truthy(series.values[i])) continue;
      this.shapes.push({ bar: i, title, style, location, color });
      if (this.shapes.length >= 300) break;
    }
    return cond;
  }

  alertcondition(args) {
    const cond = args.positional[0] ?? args.named.condition ?? false;
    const title = typeof args.named.title === 'string' ? args.named.title : 'Alert';
    const message = typeof args.named.message === 'string' ? args.named.message : '';
    const series = toSeries(cond, this.n);
    const bars = [];
    for (let i = 0; i < this.n; i++) if (truthy(series.values[i])) bars.push(i);
    this.alerts.push({ title, message, bars });
    return cond;
  }

  alert(args) {
    const message = typeof args.positional[0] === 'string' ? args.positional[0] : '';
    this.alerts.push({ title: 'alert', message, bars: [this.i] });
    return true;
  }

  strategyEntry(args) {
    const id = this.strArg(args, 0, 'entry');
    const direction = valueAt(args.named.direction ?? args.positional[1], this.i);
    const qty = this.numArg(args, 2, 1, 'qty');
    this.entry(id, direction, qty);
    return true;
  }

  strategyClose(args) {
    const id = args.named.id ?? args.positional[0];
    this.closePositionAt(this.i, this.base.close.values[this.i], 'close', id ?? null);
    return true;
  }

  strategyExit(args) {
    if (!this.position) return true;
    const stop = args.named.stop ?? args.positional[2];
    const limit = args.named.limit ?? args.positional[3];
    if (stop !== undefined) this.position.stop = valueAt(stop, this.i);
    if (limit !== undefined) this.position.limit = valueAt(limit, this.i);
    return true;
  }

  // ── strategy state ──────────────────────────────────────────────────────
  entry(id, direction, qty = 1) {
    const side = String(direction) === 'short' ? 'short' : 'long';
    const price = this.base.close.values[this.i];
    if (!isNum(price)) return;
    if (this.position) {
      if (this.position.side === side) return;
      this.closePositionAt(this.i, price, 'reverse');
    }
    this.position = {
      id, side, entry: price, entryBar: this.i,
      qty: isNum(qty) && qty > 0 ? qty : 1,
      stop: null, limit: null,
    };
    this.signals.push({ bar: this.i, time: this.candles[this.i]?.timestamp ?? null, type: 'entry', side, id, price });
  }

  closePositionAt(i, price, reason = 'close', id = null) {
    const p = this.position;
    if (!p || !isNum(price)) return;
    if (id && p.id && String(id) !== String(p.id)) return;
    const pnlPct = p.side === 'long' ? (price / p.entry - 1) : (1 - price / p.entry);
    const pnl = this.initialCapital * pnlPct;
    this.equity += pnl;
    this.trades.push({ ...p, exit: price, exitBar: i, pnl, pnlPct, reason });
    this.signals.push({ bar: i, time: this.candles[i]?.timestamp ?? null, type: 'close', side: p.side, id: p.id, price, pnlPct });
    this.position = null;
    this.recordDrawdown();
  }

  checkStops(i) {
    const p = this.position;
    if (!p || i <= p.entryBar) return;
    const high = this.base.high.values[i];
    const low = this.base.low.values[i];
    const stop = valueAt(p.stop, i);
    const limit = valueAt(p.limit, i);
    if (p.side === 'long') {
      if (isNum(stop) && isNum(low) && low <= stop) { this.closePositionAt(i, stop, 'stop'); return; }
      if (isNum(limit) && isNum(high) && high >= limit) { this.closePositionAt(i, limit, 'limit'); }
    } else {
      if (isNum(stop) && isNum(high) && high >= stop) { this.closePositionAt(i, stop, 'stop'); return; }
      if (isNum(limit) && isNum(low) && low <= limit) { this.closePositionAt(i, limit, 'limit'); }
    }
  }

  recordDrawdown() {
    this.peakEquity = Math.max(this.peakEquity, this.equity);
    if (this.peakEquity > 0) this.maxDrawdown = Math.max(this.maxDrawdown, (this.peakEquity - this.equity) / this.peakEquity);
  }

  // ── statements ──────────────────────────────────────────────────────────
  execBlock(body) {
    for (const stmt of body) this.execStatement(stmt);
  }

  execStatement(stmt) {
    if (stmt.type === 'Assign') {
      const value = this.evalExpr(stmt.expr);
      if (stmt.decl) {
        if (!this.persistent.has(stmt.name)) this.persistent.set(stmt.name, value);
        return;
      }
      if (stmt.op === ':=' && !this.vars.has(stmt.name) && this.persistent.has(stmt.name)) {
        this.persistent.set(stmt.name, value);
        return;
      }
      this.vars.set(stmt.name, value);
      return;
    }
    if (stmt.type === 'If') {
      const test = this.evalExpr(stmt.test);
      if (truthy(valueAt(test, this.i))) this.execBlock(stmt.consequent);
      else if (stmt.alternate) this.execBlock(stmt.alternate);
      return;
    }
    if (stmt.type === 'ExprStmt') {
      this.evalExpr(stmt.expr);
    }
  }

  // ── run ─────────────────────────────────────────────────────────────────
  run() {
    for (let i = 0; i < this.n; i++) {
      this.i = i;
      this.vars = new Map();
      this.checkStops(i);
      this.execBlock(this.ast.body);
      this.recordDrawdown();
    }
    if (this.position) {
      const last = this.n - 1;
      this.closePositionAt(last, this.base.close.values[last], 'end');
    }

    const trades = this.trades;
    const wins = trades.filter(t => t.pnl > 0);
    const losses = trades.filter(t => t.pnl < 0);
    const grossProfit = wins.reduce((s, t) => s + t.pnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
    const netPct = this.initialCapital > 0 ? (this.equity / this.initialCapital - 1) * 100 : 0;
    const latestEntry = [...this.signals].reverse().find(s => s.type === 'entry') || null;

    return {
      ok: true,
      plots: [...this.plots.values()],
      shapes: this.shapes,
      alerts: this.alerts,
      signals: this.signals,
      trades,
      latestSignal: this.signals[this.signals.length - 1] || null,
      latestEntry,
      stats: {
        trades: trades.length,
        wins: wins.length,
        losses: losses.length,
        winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
        netPct,
        netProfit: this.equity - this.initialCapital,
        equity: this.equity,
        maxDrawdown: this.maxDrawdown * 100,
        profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0,
        avgWin: wins.length ? grossProfit / wins.length : 0,
        avgLoss: losses.length ? -grossLoss / losses.length : 0,
      },
    };
  }
}
