import { ExprError, type BinaryOp, type ExprNode } from './types';

type Tok =
  | { t: 'num'; v: number; pos: number }
  | { t: 'str'; v: string; pos: number }
  | { t: 'id'; v: string; pos: number }
  | { t: 'op'; v: string; pos: number }
  | { t: 'eof'; pos: number };

const OPS = ['&&', '||', '==', '!=', '<>', '<=', '>=', '+', '-', '*', '/', '%', '&', '=', '<', '>', '!', '(', ')', ','];

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i))!;
      out.push({ t: 'num', v: Number(m[0]), pos: i });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      for (;;) {
        if (j >= src.length) throw new ExprError('Unterminated string', i);
        const d = src[j]!;
        if (d === '\\' && j + 1 < src.length) { s += src[j + 1]; j += 2; continue; }
        if (d === c) {
          if (src[j + 1] === c) { s += c; j += 2; continue; } // doubled quote
          break;
        }
        s += d; j++;
      }
      out.push({ t: 'str', v: s, pos: i });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(src.slice(i))!;
      out.push({ t: 'id', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new ExprError(`Unexpected character '${c}'`, i);
    out.push({ t: 'op', v: op, pos: i });
    i += op.length;
  }
  out.push({ t: 'eof', pos: src.length });
  return out;
}

const LEVELS: string[][] = [
  ['||'],
  ['&&'],
  ['=', '==', '!=', '<>'],
  ['<', '<=', '>', '>='],
  ['+', '-', '&'],
  ['*', '/', '%'],
];

const MAX_DEPTH = 64;

export function parseExpression(src: string): ExprNode {
  const toks = lex(src);
  let p = 0;
  let depth = 0;
  const peek = () => toks[p]!;
  const isOp = (v: string) => {
    const t = peek();
    return t.t === 'op' && t.v === v;
  };
  const show = (t: Tok) => (t.t === 'eof' ? 'end of expression' : `'${String((t as { v: unknown }).v)}'`);

  function parseLevel(level: number): ExprNode {
    if (level >= LEVELS.length) return parseUnary();
    let left = parseLevel(level + 1);
    for (;;) {
      const tk = peek();
      if (tk.t !== 'op' || !LEVELS[level]!.includes(tk.v)) return left;
      p++;
      const right = parseLevel(level + 1);
      const op = (tk.v === '==' ? '=' : tk.v === '<>' ? '!=' : tk.v) as BinaryOp;
      left = { k: 'binary', op, l: left, r: right, pos: tk.pos };
    }
  }

  function parseUnary(): ExprNode {
    const tk = peek();
    if (tk.t === 'op' && (tk.v === '!' || tk.v === '-' || tk.v === '+')) {
      p++;
      if (++depth > MAX_DEPTH) throw new ExprError('Expression too deeply nested', tk.pos);
      const arg = parseUnary();
      depth--;
      if (tk.v === '+') return arg;
      return { k: 'unary', op: tk.v, arg, pos: tk.pos };
    }
    return parsePrimary();
  }

  function parsePrimary(): ExprNode {
    const tk = peek();
    p++;
    if (tk.t === 'num') return { k: 'num', v: tk.v, pos: tk.pos };
    if (tk.t === 'str') return { k: 'str', v: tk.v, pos: tk.pos };
    if (tk.t === 'op' && tk.v === '(') {
      if (++depth > MAX_DEPTH) throw new ExprError('Expression too deeply nested', tk.pos);
      const e = parseLevel(0);
      depth--;
      if (!isOp(')')) throw new ExprError("Expected ')'", peek().pos);
      p++;
      return e;
    }
    if (tk.t === 'id') {
      if (isOp('(') && !tk.v.includes('.')) {
        p++;
        const args: ExprNode[] = [];
        if (!isOp(')')) {
          if (++depth > MAX_DEPTH) throw new ExprError('Expression too deeply nested', tk.pos);
          for (;;) {
            args.push(parseLevel(0));
            if (isOp(',')) { p++; continue; }
            break;
          }
          depth--;
        }
        if (!isOp(')')) throw new ExprError("Expected ')' or ','", peek().pos);
        p++;
        return { k: 'call', name: tk.v.toUpperCase(), args, pos: tk.pos };
      }
      const lower = tk.v.toLowerCase();
      if (lower === 'true') return { k: 'bool', v: true, pos: tk.pos };
      if (lower === 'false') return { k: 'bool', v: false, pos: tk.pos };
      if (lower === 'null') return { k: 'null', pos: tk.pos };
      return { k: 'field', path: tk.v.split('.'), pos: tk.pos };
    }
    throw new ExprError(`Unexpected ${show(tk)}`, tk.pos);
  }

  const ast = parseLevel(0);
  if (peek().t !== 'eof') throw new ExprError(`Unexpected ${show(peek())}`, peek().pos);
  return ast;
}

export type FieldRef = { path: string[]; prior: boolean };

/** All field paths an expression reads (for dependency tracking). Paths inside PRIOR() are flagged. */
export function collectFieldRefs(node: ExprNode, out: FieldRef[] = [], prior = false): FieldRef[] {
  switch (node.k) {
    case 'field': out.push({ path: node.path, prior }); break;
    case 'call': for (const a of node.args) collectFieldRefs(a, out, prior || node.name === 'PRIOR'); break;
    case 'unary': collectFieldRefs(node.arg, out, prior); break;
    case 'binary': collectFieldRefs(node.l, out, prior); collectFieldRefs(node.r, out, prior); break;
    default: break;
  }
  return out;
}
