// =============================================================
// Reads a rule's expression in a function's definition (PRODUCT.md §9.4:
// expressions are CEL). This is the parser only: it turns the text into a
// tree, or says where it stops making sense, so a definition can be checked
// when it is saved. Evaluating the tree belongs to the kernel.
//
// The grammar is CEL's (cel-spec, langdef.md) without bytes, raw and
// triple-quoted strings, which a rule does not need. An expression is kept
// to a size a machine can check (principle 8): a length and a nesting limit.
// =============================================================

export type Expr =
  | { k: 'lit'; value: string | number | boolean | null; at: number }
  | { k: 'ident'; name: string; at: number }
  | { k: 'select'; operand: Expr; field: string; at: number }
  | { k: 'call'; target: Expr | null; fn: string; args: Expr[]; at: number }
  | { k: 'index'; operand: Expr; index: Expr; at: number }
  | { k: 'list'; items: Expr[]; at: number }
  | { k: 'map'; entries: { key: Expr; value: Expr }[]; at: number }
  | { k: 'unary'; op: '!' | '-'; operand: Expr; at: number }
  | { k: 'binary'; op: string; left: Expr; right: Expr; at: number }
  | { k: 'cond'; test: Expr; then: Expr; otherwise: Expr; at: number };

export type ParseResult = { ok: true; expr: Expr } | { ok: false; error: string; at: number };

export const MAX_EXPRESSION_LENGTH = 2000;
export const MAX_EXPRESSION_DEPTH = 32;

/** Words CEL keeps for itself: never a name. */
export const RESERVED_WORDS = new Set([
  'true', 'false', 'null', 'in', 'as', 'break', 'const', 'continue', 'else', 'for', 'function', 'if',
  'import', 'let', 'loop', 'package', 'namespace', 'return', 'var', 'void', 'while',
]);

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A name an expression can use: a CEL identifier that is not reserved. */
export function isIdentifier(name: string): boolean {
  return IDENT.test(name) && !RESERVED_WORDS.has(name);
}

type Token =
  | { t: 'num'; value: number; at: number }
  | { t: 'str'; value: string; at: number }
  | { t: 'ident'; value: string; at: number }
  | { t: 'op'; value: string; at: number }
  | { t: 'end'; at: number };

class Stop extends Error {
  constructor(message: string, readonly at: number) { super(message); }
}

const OPERATORS = ['&&', '||', '==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '%', '!', '?', ':', '.', ',', '(', ')', '[', ']', '{', '}'];
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", '"': '"', '`': '`', '?': '?', a: '\x07', b: '\b', f: '\f', v: '\v' };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    const at = i;
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const hex = /^0[xX][0-9a-fA-F]+[uU]?/.exec(src.slice(i));
      if (hex) { out.push({ t: 'num', value: parseInt(hex[0].replace(/[uU]$/, ''), 16), at }); i += hex[0].length; continue; }
      const m = /^(?:[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|\.[0-9]+(?:[eE][+-]?[0-9]+)?)[uU]?/.exec(src.slice(i))!;
      out.push({ t: 'num', value: Number(m[0].replace(/[uU]$/, '')), at });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let value = '';
      i++;
      for (;;) {
        if (i >= src.length || src[i] === '\n') throw new Stop('A text value is not closed.', at);
        const ch = src[i];
        if (ch === c) { i++; break; }
        if (ch === '\\') {
          const next = src[i + 1];
          if (next === 'u' || next === 'x') {
            const len = next === 'u' ? 4 : 2;
            const code = src.slice(i + 2, i + 2 + len);
            if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(code)) throw new Stop('An escape in a text value is not valid.', i);
            value += String.fromCharCode(parseInt(code, 16));
            i += 2 + len;
            continue;
          }
          if (next === undefined || !(next in ESCAPES)) throw new Stop('An escape in a text value is not valid.', i);
          value += ESCAPES[next];
          i += 2;
          continue;
        }
        value += ch;
        i++;
      }
      out.push({ t: 'str', value, at });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: 'ident', value: m[0], at });
      i += m[0].length;
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (!op) throw new Stop(`“${c}” cannot be used here.`, at);
    out.push({ t: 'op', value: op, at });
    i += op.length;
  }
  out.push({ t: 'end', at: src.length });
  return out;
}

class Parser {
  private i = 0;
  private depth = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token { return this.tokens[this.i]; }
  private isOp(value: string): boolean { const t = this.peek(); return t.t === 'op' && t.value === value; }
  private isWord(value: string): boolean { const t = this.peek(); return t.t === 'ident' && t.value === value; }
  private take(): Token { return this.tokens[this.i++]; }
  private expect(value: string): void {
    if (!this.isOp(value)) throw new Stop(`“${value}” is missing.`, this.peek().at);
    this.i++;
  }

  parse(): Expr {
    const expr = this.expr();
    const rest = this.peek();
    if (rest.t !== 'end') throw new Stop('The expression continues after it should have ended.', rest.at);
    return expr;
  }

  private expr(): Expr {
    if (++this.depth > MAX_EXPRESSION_DEPTH) throw new Stop(`The expression nests more than ${MAX_EXPRESSION_DEPTH} levels.`, this.peek().at);
    try {
      const test = this.or();
      if (!this.isOp('?')) return test;
      this.i++;
      const then = this.or();
      this.expect(':');
      return { k: 'cond', test, then, otherwise: this.expr(), at: test.at };
    } finally {
      this.depth--;
    }
  }

  private binaryLevel(next: () => Expr, ops: readonly string[], words: readonly string[] = []): Expr {
    let left = next();
    for (;;) {
      const t = this.peek();
      const op = t.t === 'op' && ops.includes(t.value) ? t.value : t.t === 'ident' && words.includes(t.value) ? t.value : null;
      if (!op) return left;
      this.i++;
      left = { k: 'binary', op, left, right: next(), at: t.at };
    }
  }

  private or = (): Expr => this.binaryLevel(this.and, ['||']);
  private and = (): Expr => this.binaryLevel(this.relation, ['&&']);
  private relation = (): Expr => this.binaryLevel(this.addition, ['<', '<=', '>', '>=', '==', '!='], ['in']);
  private addition = (): Expr => this.binaryLevel(this.multiplication, ['+', '-']);
  private multiplication = (): Expr => this.binaryLevel(this.unary, ['*', '/', '%']);

  private unary = (): Expr => {
    const t = this.peek();
    if (t.t === 'op' && (t.value === '!' || t.value === '-')) {
      this.i++;
      return { k: 'unary', op: t.value, operand: this.unary(), at: t.at };
    }
    return this.member();
  };

  private member(): Expr {
    let expr = this.primary();
    for (;;) {
      if (this.isOp('.')) {
        this.i++;
        const name = this.take();
        if (name.t !== 'ident') throw new Stop('A name is missing after “.”.', name.at);
        if (RESERVED_WORDS.has(name.value)) throw new Stop(`“${name.value}” is a reserved word.`, name.at);
        if (this.isOp('(')) expr = { k: 'call', target: expr, fn: name.value, args: this.args(')'), at: name.at };
        else expr = { k: 'select', operand: expr, field: name.value, at: name.at };
      } else if (this.isOp('[')) {
        const at = this.take().at;
        const index = this.expr();
        this.expect(']');
        expr = { k: 'index', operand: expr, index, at };
      } else {
        return expr;
      }
    }
  }

  /** A comma-separated list after an opening bracket, a trailing comma allowed. */
  private args(close: string): Expr[] {
    this.i++;
    const items: Expr[] = [];
    while (!this.isOp(close)) {
      items.push(this.expr());
      if (!this.isOp(',')) break;
      this.i++;
    }
    this.expect(close);
    return items;
  }

  private primary(): Expr {
    const t = this.peek();
    if (t.t === 'num') { this.i++; return { k: 'lit', value: t.value, at: t.at }; }
    if (t.t === 'str') { this.i++; return { k: 'lit', value: t.value, at: t.at }; }
    if (t.t === 'ident') {
      this.i++;
      if (t.value === 'true' || t.value === 'false') return { k: 'lit', value: t.value === 'true', at: t.at };
      if (t.value === 'null') return { k: 'lit', value: null, at: t.at };
      if (RESERVED_WORDS.has(t.value)) throw new Stop(`“${t.value}” is a reserved word.`, t.at);
      if (this.isOp('(')) return { k: 'call', target: null, fn: t.value, args: this.args(')'), at: t.at };
      return { k: 'ident', name: t.value, at: t.at };
    }
    if (t.t === 'op' && t.value === '(') {
      this.i++;
      const inner = this.expr();
      this.expect(')');
      return inner;
    }
    if (t.t === 'op' && t.value === '[') return { k: 'list', items: this.args(']'), at: t.at };
    if (t.t === 'op' && t.value === '{') {
      this.i++;
      const entries: { key: Expr; value: Expr }[] = [];
      while (!this.isOp('}')) {
        const key = this.expr();
        this.expect(':');
        entries.push({ key, value: this.expr() });
        if (!this.isOp(',')) break;
        this.i++;
      }
      this.expect('}');
      return { k: 'map', entries, at: t.at };
    }
    if (t.t === 'end') throw new Stop('The expression ends too early.', t.at);
    if (this.isWord('in')) throw new Stop('“in” needs a value on its left.', t.at);
    throw new Stop(`“${t.t === 'op' ? t.value : ''}” cannot start a value.`, t.at);
  }
}

/** Parses one expression. A failure says why and at which character. */
export function parseExpression(src: string): ParseResult {
  if (!src.trim()) return { ok: false, error: 'The expression is empty.', at: 0 };
  if (src.length > MAX_EXPRESSION_LENGTH) return { ok: false, error: `The expression is longer than ${MAX_EXPRESSION_LENGTH} characters.`, at: MAX_EXPRESSION_LENGTH };
  try {
    return { ok: true, expr: new Parser(tokenize(src)).parse() };
  } catch (e) {
    if (e instanceof Stop) return { ok: false, error: e.message, at: e.at };
    throw e;
  }
}
