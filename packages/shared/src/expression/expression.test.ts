import { describe, expect, it } from 'vitest';
import {
  ExprError, collectFieldRefs, compileToSql, createParamSink, evaluate, parseExpression, typeOfFrom,
  typecheck, validateExpression, type ExprType, type ExprValue,
} from './index';

const FIELDS: Record<string, ExprType> = {
  amount: 'number', qty: 'number', name: 'text', email: 'text', active: 'boolean',
  closeDate: 'date', createdAt: 'datetime', price: 'money', 'account.name': 'text', stage: 'text',
};
const resolve = (p: string[]) => FIELDS[p.join('.')];

const REC: Record<string, unknown> = {
  amount: 100, qty: 3, name: 'Ada Lovelace', email: '', active: true,
  closeDate: new Date('2026-03-31T00:00:00Z'), createdAt: new Date('2026-03-15T10:30:45Z'),
  price: { amountMinor: '25000', currencyCode: 'USD' }, 'account.name': 'Acme', stage: 'Won',
};
const NOW = new Date('2026-11-27T12:00:00Z');

function run(src: string, rec: Record<string, unknown> = REC, prior?: Record<string, unknown>): ExprValue {
  const ast = parseExpression(src);
  const { types } = typecheck(ast, resolve);
  return evaluate(ast, {
    get: (p) => rec[p.join('.')],
    prior: prior ? (p) => prior[p.join('.')] : undefined,
    now: NOW,
    typeOf: typeOfFrom(types),
    fx: (amt, from, to) => (from === to ? amt : from === 'USD' && to === 'NGN' ? amt * 1500 : null),
  });
}

describe('parser', () => {
  it('respects precedence', () => {
    expect(run('1 + 2 * 3')).toBe(7);
    expect(run('(1 + 2) * 3')).toBe(9);
    expect(run('-2 * -3')).toBe(6);
    expect(run('1 < 2 && 2 < 3 || false')).toBe(true);
    expect(run('!false && true')).toBe(true);
  });
  it('handles strings, escapes, doubled quotes', () => {
    expect(run(`'it''s'`)).toBe("it's");
    expect(run('"a\\"b"')).toBe('a"b');
    expect(run(`"a" & "b" & 1`)).toBe('ab1');
  });
  it('accepts == and <> aliases and case-insensitive function names', () => {
    expect(run('1 == 1')).toBe(true);
    expect(run('1 <> 2')).toBe(true);
    expect(run('upper("a")')).toBe('A');
  });
  it('reports errors with positions', () => {
    expect(() => parseExpression('1 +')).toThrow(ExprError);
    expect(() => parseExpression('IF(1,2')).toThrow(/Expected/);
    expect(() => parseExpression('"abc')).toThrow(/Unterminated/);
    expect(() => parseExpression('1 $ 2')).toThrow(/Unexpected character/);
    expect(() => parseExpression('('.repeat(200))).toThrow(/deeply/);
  });
  it('collects field refs, flagging PRIOR', () => {
    const refs = collectFieldRefs(parseExpression('PRIOR(stage) != stage && account.name = "x"'));
    expect(refs).toEqual([
      { path: ['stage'], prior: true },
      { path: ['stage'], prior: false },
      { path: ['account', 'name'], prior: false },
    ]);
  });
});

describe('typecheck', () => {
  const bad = (src: string, re: RegExp) => {
    const r = validateExpression(src, resolve);
    expect(r.ok, src).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(re);
  };
  it('rejects bad input', () => {
    bad('nope + 1', /Unknown field/);
    bad('amount + name', /right operand/);
    bad('IF(amount, 1, 2)', /boolean/);
    bad('IF(active, 1, "x")', /Incompatible/);
    bad('FOO(1)', /Unknown function/);
    bad('DATEADD(closeDate, 1, name)', /unit/);
    bad('DATEPART(closeDate, "fortnight")', /unit/);
    bad('ROUND()', /argument/);
    bad('PRIOR(1)', /field reference/);
    bad('price = price', /money/);
    bad('CASE(stage, "a", 1)', /CASE/);
  });
  it('infers result types and honours expected type', () => {
    const r = validateExpression('amount * qty', resolve, { expect: 'number' });
    expect(r.ok && r.type).toBe('number');
    expect(validateExpression('amount > 1', resolve, { expect: 'number' }).ok).toBe(false);
    const d = validateExpression('DATEADD(closeDate, 1, "day")', resolve);
    expect(d.ok && d.type).toBe('date');
  });
});

describe('evaluate: logic and nulls', () => {
  it('three-valued logic', () => {
    expect(run('null && false')).toBe(false);
    expect(run('null && true')).toBe(null);
    expect(run('null || true')).toBe(true);
    expect(run('null || false')).toBe(null);
    expect(run('NOT(null)')).toBe(null);
    expect(run('IF(null, 1, 2)')).toBe(2);
    expect(run('null = null')).toBe(null);
  });
  it('arithmetic propagates null; division by zero is null', () => {
    expect(run('1 + null')).toBe(null);
    expect(run('1 / 0')).toBe(null);
    expect(run('5 % 0')).toBe(null);
    expect(run('7 % 4')).toBe(3);
  });
  it('ISBLANK / COALESCE treat empty text as blank', () => {
    expect(run('ISBLANK(email)')).toBe(true);
    expect(run('ISBLANK(name)')).toBe(false);
    expect(run('COALESCE(email, name)')).toBe('Ada Lovelace');
    expect(run('COALESCE(null, null)')).toBe(null);
  });
  it('CASE', () => {
    expect(run('CASE(stage, "Lost", 0, "Won", 1, -1)')).toBe(1);
    expect(run('CASE(stage, "Lost", 0, -1)')).toBe(-1);
  });
});

describe('evaluate: text and numbers', () => {
  it('text functions', () => {
    expect(run('UPPER(name)')).toBe('ADA LOVELACE');
    expect(run('LOWER(name)')).toBe('ada lovelace');
    expect(run('LEN(name)')).toBe(12);
    expect(run('LEFT(name, 3)')).toBe('Ada');
    expect(run('RIGHT(name, 8)')).toBe('Lovelace');
    expect(run('LEFT(name, -2)')).toBe('');
    expect(run('CONTAINS(name, "Love")')).toBe(true);
    expect(run('CONCAT(name, "-", qty)')).toBe('Ada Lovelace-3');
    expect(run('VALUE(" 12.5 ")')).toBe(12.5);
    expect(run('VALUE("abc")')).toBe(null);
    expect(run('TEXT(closeDate)')).toBe('2026-03-31');
    expect(run('TEXT(createdAt)')).toBe('2026-03-15T10:30:45Z');
    expect(run('TEXT(qty)')).toBe('3');
  });
  it('rounding is half away from zero', () => {
    expect(run('ROUND(2.5)')).toBe(3);
    expect(run('ROUND(-2.5)')).toBe(-3);
    expect(run('ROUND(1.005, 2)')).toBe(1.01);
    expect(run('ROUND(1234.567, -2)')).toBe(1200);
    expect(run('CEIL(1.2)')).toBe(2);
    expect(run('FLOOR(-1.2)')).toBe(-2);
    expect(run('ABS(-4)')).toBe(4);
    expect(run('MAX(1, null, 5)')).toBe(5);
    expect(run('MIN(null, null)')).toBe(null);
  });
});

describe('evaluate: dates', () => {
  it('TODAY / NOW', () => {
    expect((run('TODAY()') as Date).toISOString()).toBe('2026-11-27T00:00:00.000Z');
    expect(run('NOW()')).toEqual(NOW);
  });
  it('DATEADD clamps month ends', () => {
    expect((run('DATEADD(closeDate, 1, "month")') as Date).toISOString().slice(0, 10)).toBe('2026-04-30');
    expect((run('DATEADD(closeDate, -1, "quarter")') as Date).toISOString().slice(0, 10)).toBe('2025-12-31');
    expect((run('DATEADD(createdAt, 90, "minute")') as Date).toISOString()).toBe('2026-03-15T12:00:45.000Z');
    expect((run('DATEADD(closeDate, 1, "week")') as Date).toISOString().slice(0, 10)).toBe('2026-04-07');
  });
  it('DATEDIFF / DATEPART / DATETRUNC', () => {
    expect(run('DATEDIFF(closeDate, createdAt, "day")')).toBe(15);
    expect(run('DATEDIFF(createdAt, closeDate, "hour")')).toBe(-373);
    expect(run('DATEDIFF(closeDate, DATEADD(closeDate, -14, "month"), "year")')).toBe(1);
    expect(run('DATEDIFF(closeDate, createdAt, "month")')).toBe(0);
    expect(run('DATEPART(createdAt, "hour")')).toBe(10);
    expect(run('DATEPART(closeDate, "quarter")')).toBe(1);
    expect(run('DATEPART(closeDate, "dow")')).toBe(2); // Tuesday
    expect(run('DATEPART(closeDate, "week")')).toBe(14);
    expect(run('DATEPART(closeDate, "doy")')).toBe(90);
    expect((run('DATETRUNC(createdAt, "week")') as Date).toISOString()).toBe('2026-03-09T00:00:00.000Z');
    expect((run('DATETRUNC(closeDate, "quarter")') as Date).toISOString().slice(0, 10)).toBe('2026-01-01');
  });
  it('BUSINESSDAYS counts weekdays in [from, to)', () => {
    // Sun 2026-03-01 .. Sun 2026-03-08 -> Mon..Fri = 5
    expect(run('BUSINESSDAYS(DATEADD(closeDate, -30, "day"), DATEADD(closeDate, -23, "day"))')).toBe(5);
    expect(run('BUSINESSDAYS(closeDate, closeDate)')).toBe(0);
    expect(run('BUSINESSDAYS(closeDate, DATEADD(closeDate, 14, "day"))')).toBe(10);
  });
  it('compares dates', () => {
    expect(run('closeDate > createdAt')).toBe(true);
    expect(run('closeDate = DATEADD(closeDate, 0, "day")')).toBe(true);
  });
});

describe('evaluate: money, relations, PRIOR', () => {
  it('CURRENCYCONVERT both forms', () => {
    expect(run('CURRENCYCONVERT(price, "NGN")')).toBe(375000);
    expect(run('CURRENCYCONVERT(amount, "USD", "NGN", closeDate)')).toBe(150000);
    expect(run('CURRENCYCONVERT(amount, "USD", "XXX")')).toBe(null);
  });
  it('relation lookups', () => {
    expect(run('account.name & " / " & name')).toBe('Acme / Ada Lovelace');
  });
  it('PRIOR for transition rules', () => {
    expect(run('PRIOR(stage) = "Won" && stage != "Won"', { ...REC, stage: 'Open' }, { stage: 'Won' })).toBe(true);
    expect(run('ISBLANK(PRIOR(stage))', REC)).toBe(true);
  });
});

describe('SQL compile', () => {
  const compile = (src: string) => {
    const ast = parseExpression(src);
    const { types } = typecheck(ast, resolve);
    const sink = createParamSink();
    const sql = compileToSql(ast, { types, column: (p) => `"${p.join('_')}"`, param: sink.param });
    return { sql, values: sink.values };
  };
  it('parameterises literals; never inlines user strings', () => {
    const { sql, values } = compile(`name = "x'); DROP TABLE y; --"`);
    expect(sql).not.toContain('DROP');
    expect(values).toEqual(["x'); DROP TABLE y; --"]);
    expect(sql).toBe('(("name") = $1::text)');
  });
  it('numbers placeholders in order, honouring an offset', () => {
    const sink = createParamSink(5);
    const ast = parseExpression('amount + 1 > 2');
    const { types } = typecheck(ast, resolve);
    const sql = compileToSql(ast, { types, column: () => 'a', param: sink.param });
    expect(sql).toContain('$6');
    expect(sql).toContain('$7');
  });
  it('guards division and orders text in C collation', () => {
    expect(compile('amount / qty').sql).toContain('NULLIF');
    expect(compile('name < "b"').sql).toContain('COLLATE "C"');
  });
  it('rejects PRIOR', () => {
    expect(() => compile('PRIOR(stage) = "a"')).toThrow(/PRIOR/);
  });
  it('compiles every function', () => {
    for (const src of [
      'IF(active, 1, 2)', 'CASE(stage, "a", 1, 2)', 'AND(active, true)', 'OR(active, false)', 'NOT(active)',
      'ISBLANK(name)', 'COALESCE(email, name)', 'CONCAT(name, qty)', 'LEN(name)', 'LEFT(name, 2)', 'RIGHT(name, 2)',
      'CONTAINS(name, "a")', 'TEXT(closeDate)', 'VALUE("1")', 'ROUND(amount, 1)', 'CEIL(amount)', 'MIN(amount, qty)',
      'TODAY()', 'NOW()', 'DATEADD(closeDate, 1, "month")', 'DATEDIFF(closeDate, createdAt, "day")',
      'DATETRUNC(createdAt, "month")', 'DATEPART(createdAt, "dow")', 'BUSINESSDAYS(closeDate, TODAY())',
      'CURRENCYCONVERT(price, "NGN")', 'CURRENCYCONVERT(amount, "USD", "NGN")',
    ]) expect(() => compile(src), src).not.toThrow();
  });
});
