// Recursive-descent parser for the Pine Script subset understood by the desk.
//
// The grammar is deliberately small: assignments, if/else blocks, expressions,
// calls with positional and named arguments, and series indexing (`close[1]`).
// Anything outside the subset raises a PineError with the source line so the
// editor can point at the problem.

import { PineError } from './tokenizer.js';

const TYPE_NAMES = new Set(['float', 'int', 'bool', 'string', 'color', 'series', 'simple']);

class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
  }

  peek(offset = 0) { return this.tokens[this.pos + offset] || this.tokens[this.tokens.length - 1]; }
  next() { return this.tokens[this.pos++]; }
  check(type, value) {
    const t = this.peek();
    return t.type === type && (value === undefined || t.value === value);
  }
  match(type, value) {
    if (!this.check(type, value)) return false;
    this.pos++;
    return true;
  }
  expect(type, value) {
    const t = this.peek();
    if (!this.check(type, value)) {
      const want = value ? `${type} "${value}"` : type;
      const got = t.type === 'eof' ? 'end of script' : `"${t.value ?? t.type}"`;
      throw new PineError(`Expected ${want} but found ${got}`, t.line, t.column);
    }
    return this.next();
  }
  skipNewlines() { while (this.check('newline')) this.pos++; }

  parseProgram() {
    const body = [];
    this.skipNewlines();
    while (!this.check('eof')) {
      body.push(this.parseStatement());
      this.skipNewlines();
    }
    return { type: 'Program', body };
  }

  parseStatement() {
    this.skipNewlines();
    const t = this.peek();

    if (t.type === 'ident' && (t.value === 'var' || t.value === 'varip')) {
      this.next();
      if (this.peek().type === 'ident' && TYPE_NAMES.has(this.peek().value)) this.next();
      const name = this.expect('ident').value;
      this.expect('op', '=');
      const expr = this.parseExpression();
      this.match('newline');
      return { type: 'Assign', name, op: '=', expr, decl: true, line: t.line };
    }

    if (t.type === 'ident' && t.value === 'if') {
      this.next();
      return this.parseIfBody(t.line);
    }

    if (t.type === 'ident' && this.peek(1).type === 'op' && (this.peek(1).value === '=' || this.peek(1).value === ':=')) {
      const name = this.next().value;
      const op = this.next().value;
      const expr = this.parseExpression();
      this.match('newline');
      return { type: 'Assign', name, op, expr, decl: false, line: t.line };
    }

    const expr = this.parseExpression();
    this.match('newline');
    return { type: 'ExprStmt', expr, line: t.line };
  }

  parseIfBody(line) {
    const test = this.parseExpression();
    this.expect('newline');
    const consequent = this.parseBlock();
    let alternate = null;
    this.skipNewlines();
    if (this.check('ident', 'else')) {
      this.next();
      if (this.check('ident', 'if')) {
        const t = this.next();
        alternate = this.parseIfBody(t.line);
      } else {
        this.expect('newline');
        alternate = this.parseBlock();
      }
    }
    return { type: 'If', test, consequent, alternate, line };
  }

  parseBlock() {
    this.expect('indent');
    const body = [];
    this.skipNewlines();
    while (!this.check('dedent') && !this.check('eof')) {
      body.push(this.parseStatement());
      this.skipNewlines();
    }
    this.match('dedent');
    return body;
  }

  parseExpression() { return this.parseTernary(); }

  parseTernary() {
    const test = this.parseOr();
    if (this.match('op', '?')) {
      const consequent = this.parseExpression();
      this.expect('op', ':');
      const alternate = this.parseExpression();
      return { type: 'Ternary', test, consequent, alternate, line: test.line };
    }
    return test;
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.check('ident', 'or')) {
      const t = this.next();
      const right = this.parseAnd();
      left = { type: 'Logical', op: 'or', left, right, line: t.line };
    }
    return left;
  }

  parseAnd() {
    let left = this.parseEquality();
    while (this.check('ident', 'and')) {
      const t = this.next();
      const right = this.parseEquality();
      left = { type: 'Logical', op: 'and', left, right, line: t.line };
    }
    return left;
  }

  parseEquality() {
    let left = this.parseComparison();
    while (this.check('op', '==') || this.check('op', '!=')) {
      const t = this.next();
      const right = this.parseComparison();
      left = { type: 'Binary', op: t.value, left, right, line: t.line };
    }
    return left;
  }

  parseComparison() {
    let left = this.parseAdditive();
    while (this.check('op', '>') || this.check('op', '<') || this.check('op', '>=') || this.check('op', '<=')) {
      const t = this.next();
      const right = this.parseAdditive();
      left = { type: 'Binary', op: t.value, left, right, line: t.line };
    }
    return left;
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.check('op', '+') || this.check('op', '-')) {
      const t = this.next();
      const right = this.parseMultiplicative();
      left = { type: 'Binary', op: t.value, left, right, line: t.line };
    }
    return left;
  }

  parseMultiplicative() {
    let left = this.parseUnary();
    while (this.check('op', '*') || this.check('op', '/') || this.check('op', '%')) {
      const t = this.next();
      const right = this.parseUnary();
      left = { type: 'Binary', op: t.value, left, right, line: t.line };
    }
    return left;
  }

  parseUnary() {
    if (this.check('op', '-') || this.check('op', '+') || this.check('ident', 'not')) {
      const t = this.next();
      return { type: 'Unary', op: t.value, expr: this.parseUnary(), line: t.line };
    }
    return this.parsePostfix();
  }

  parsePostfix() {
    let node = this.parsePrimary();
    while (this.check('op', '[')) {
      const t = this.next();
      const index = this.parseExpression();
      this.expect('op', ']');
      node = { type: 'Index', target: node, index, line: t.line };
    }
    return node;
  }

  parsePrimary() {
    const t = this.peek();

    if (t.type === 'number') { this.next(); return { type: 'Literal', value: t.value, line: t.line }; }
    if (t.type === 'string') { this.next(); return { type: 'Literal', value: t.value, line: t.line }; }

    if (t.type === 'ident') {
      this.next();
      if (t.value === 'na') return { type: 'Literal', value: NaN, line: t.line };
      if (t.value === 'true') return { type: 'Literal', value: true, line: t.line };
      if (t.value === 'false') return { type: 'Literal', value: false, line: t.line };
      if (this.check('op', '(')) return this.parseCall(t);
      return { type: 'Ident', name: t.value, line: t.line };
    }

    if (this.match('op', '(')) {
      const expr = this.parseExpression();
      this.expect('op', ')');
      return expr;
    }

    throw new PineError(`Unexpected token "${t.value ?? t.type}"`, t.line, t.column);
  }

  parseCall(callee) {
    this.expect('op', '(');
    const args = [];
    if (!this.check('op', ')')) {
      do {
        if (this.peek().type === 'ident' && this.peek(1).type === 'op' && this.peek(1).value === '=') {
          const name = this.next().value;
          this.next();
          args.push({ name, value: this.parseExpression() });
        } else {
          args.push({ name: null, value: this.parseExpression() });
        }
      } while (this.match('op', ','));
    }
    this.expect('op', ')');
    return { type: 'Call', callee: callee.value, args, line: callee.line };
  }
}

export function parse(tokens) {
  return new Parser(tokens).parseProgram();
}
