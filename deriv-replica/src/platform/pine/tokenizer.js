// Pine Script subset tokenizer.
//
// Pine is indentation-sensitive, so this emits INDENT/DEDENT tokens alongside
// the normal expression tokens. Lines inside parentheses are treated as a
// continuation of the previous statement, which lets a strategy() declaration
// or a call with named arguments span several lines.

export class PineError extends Error {
  constructor(message, line = 1, column = 1) {
    super(message);
    this.name = 'PineError';
    this.line = line;
    this.column = column;
  }
}

const TWO_CHAR = new Set([':=', '==', '!=', '>=', '<=', '=>']);
const ONE_CHAR = new Set(['+', '-', '*', '/', '%', '>', '<', '=', '?', ':', '(', ')', '[', ']', ',']);

function countIndent(line) {
  const match = /^[ \t]*/.exec(line);
  if (!match) return 0;
  let n = 0;
  for (const ch of match[0]) n += ch === '\t' ? 4 : 1;
  return n;
}

function stripComment(line) {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '/' && line[i + 1] === '/') return line.slice(0, i);
  }
  return line;
}

function readString(line, start, lineNo) {
  const quote = line[start];
  let value = '';
  let i = start + 1;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '\\') {
      const next = line[i + 1];
      value += next === 'n' ? '\n' : next === 't' ? '\t' : next ?? '';
      i += 2;
      continue;
    }
    if (ch === quote) return { value, end: i + 1 };
    value += ch;
    i++;
  }
  throw new PineError('Unterminated string', lineNo, start + 1);
}

function tokenizeLine(line, lineNo, start) {
  const tokens = [];
  let i = start;
  while (i < line.length) {
    const ch = line[i];
    if (/\s/.test(ch)) { i++; continue; }

    if (ch === '"' || ch === "'") {
      const { value, end } = readString(line, i, lineNo);
      tokens.push({ type: 'string', value, line: lineNo, column: i + 1 });
      i = end;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(line[i + 1] || ''))) {
      const match = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(line.slice(i));
      const raw = match[0];
      tokens.push({ type: 'number', value: Number(raw), line: lineNo, column: i + 1 });
      i += raw.length;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(line.slice(i));
      const value = match[0];
      tokens.push({ type: 'ident', value, line: lineNo, column: i + 1 });
      i += value.length;
      continue;
    }

    const two = line.slice(i, i + 2);
    if (TWO_CHAR.has(two)) {
      tokens.push({ type: 'op', value: two, line: lineNo, column: i + 1 });
      i += 2;
      continue;
    }
    if (ONE_CHAR.has(ch)) {
      tokens.push({ type: 'op', value: ch, line: lineNo, column: i + 1 });
      i++;
      continue;
    }

    throw new PineError(`Unexpected character "${ch}"`, lineNo, i + 1);
  }
  return tokens;
}

export function tokenize(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const tokens = [];
  const indents = [0];
  let parenDepth = 0;
  let continuation = false;

  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n];
    const line = stripComment(raw);
    if (!line.trim()) continue;

    const indent = countIndent(raw);
    if (parenDepth === 0 && !continuation) {
      if (indent > indents[indents.length - 1]) {
        indents.push(indent);
        tokens.push({ type: 'indent', line: n + 1, column: 1 });
      } else {
        while (indent < indents[indents.length - 1]) {
          indents.pop();
          tokens.push({ type: 'dedent', line: n + 1, column: 1 });
        }
      }
    }

    const lineTokens = tokenizeLine(line, n + 1, indent);
    tokens.push(...lineTokens);

    for (const t of lineTokens) {
      if (t.type !== 'op') continue;
      if (t.value === '(' || t.value === '[') parenDepth++;
      else if (t.value === ')' || t.value === ']') parenDepth = Math.max(0, parenDepth - 1);
    }

    if (parenDepth === 0) {
      tokens.push({ type: 'newline', line: n + 1, column: line.length + 1 });
      continuation = false;
    } else {
      continuation = true;
    }
  }

  while (indents.length > 1) {
    indents.pop();
    tokens.push({ type: 'dedent', line: lines.length, column: 1 });
  }
  tokens.push({ type: 'eof', line: lines.length, column: 1 });
  return tokens;
}
