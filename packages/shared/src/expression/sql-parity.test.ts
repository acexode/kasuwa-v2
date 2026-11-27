import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  compileToSql, createParamSink, evaluate, parseExpression, typeOfFrom, typecheck, type ExprType, type ExprValue,
} from './index';

// Parity: the TypeScript evaluator and the SQL compiler must agree on the same fixtures.
// Skipped automatically when no Postgres is reachable. 127.0.0.1, not localhost: on Windows localhost tries ::1 first and the connect hangs without a timeout.
const URL = process.env.S3_PARITY_DB ?? 'postgres://postgres:postgres@127.0.0.1:5440/postgres';

const TYPES: Record<string, ExprType> = {
  amount: 'number', qty: 'number', name: 'text', email: 'text', active: 'boolean', nothing: 'text',
  closeDate: 'date', createdAt: 'datetime', price: 'money', stage: 'text', n: 'number',
};
const REC: Record<string, unknown> = {
  amount: 100.5, qty: 3, name: 'Ada Lovelace', email: '', active: true, nothing: null, n: null,
  closeDate: '2026-03-31', createdAt: '2026-03-15T10:30:45Z',
  price: { amountMinor: '25000', currencyCode: 'USD' }, stage: 'Won',
};
const CAST: Record<ExprType, string> = {
  number: 'numeric', text: 'text', boolean: 'boolean', date: 'date', datetime: 'timestamptz', money: 'jsonb',
  null: 'text', any: 'text',
};

const CASES = [
  '1 + 2 * 3', 'amount * qty - 1', 'amount / qty', 'qty / 0', 'qty % 2', '-amount', 'n + 1',
  'amount > 100 && active', 'null && false', 'null || true', 'NOT(active)', 'n = 1', 'IF(amount > 50, "big", "small")',
  'IF(n > 1, 1, 2)', 'CASE(stage, "Lost", 0, "Won", 1, -1)', 'ISBLANK(email)', 'ISBLANK(name)', 'ISBLANK(n)',
  'COALESCE(email, name)', 'COALESCE(nothing, "z")', 'UPPER(name)', 'LOWER(name)', 'LEN(name)', 'LEFT(name, 3)',
  'RIGHT(name, 4)', 'LEFT(name, -1)', 'CONTAINS(name, "Love")', 'CONCAT(name, "-", qty)', 'name & "!" & qty',
  'VALUE("12.5")', 'VALUE("abc")', 'TEXT(closeDate)', 'TEXT(createdAt)', 'TEXT(qty)', 'TEXT(amount)',
  'ROUND(2.5)', 'ROUND(-2.5)', 'ROUND(amount, 0)', 'ROUND(1234.567, -2)', 'ROUND(1.005, 2)', 'CEIL(amount)', 'FLOOR(-amount)',
  'ABS(-4)', 'MAX(1, n, 5)', 'MIN(qty, amount)', 'MIN(n, n)',
  'DATEADD(closeDate, 1, "month")', 'DATEADD(closeDate, -1, "quarter")', 'DATEADD(createdAt, 90, "minute")',
  'DATEADD(closeDate, 1, "week")', 'DATEADD(closeDate, 1, "year")',
  'DATEDIFF(closeDate, createdAt, "day")', 'DATEDIFF(createdAt, closeDate, "hour")', 'DATEDIFF(closeDate, createdAt, "month")',
  'DATEDIFF(closeDate, DATEADD(closeDate, -14, "month"), "year")', 'DATEDIFF(closeDate, DATEADD(closeDate, -7, "month"), "quarter")',
  'DATEPART(createdAt, "hour")', 'DATEPART(closeDate, "quarter")', 'DATEPART(closeDate, "dow")', 'DATEPART(closeDate, "week")',
  'DATEPART(closeDate, "doy")', 'DATEPART(closeDate, "year")',
  'DATETRUNC(createdAt, "week")', 'DATETRUNC(closeDate, "quarter")', 'DATETRUNC(createdAt, "hour")',
  'BUSINESSDAYS(DATEADD(closeDate, -30, "day"), DATEADD(closeDate, -23, "day"))', 'BUSINESSDAYS(closeDate, closeDate)',
  'BUSINESSDAYS(closeDate, DATEADD(closeDate, 14, "day"))', 'BUSINESSDAYS(DATEADD(closeDate, 3, "day"), closeDate)',
  'closeDate > createdAt', 'name < "b"', 'name = "Ada Lovelace"', 'CURRENCYCONVERT(price, "NGN")',
  'CURRENCYCONVERT(amount, "USD", "NGN")',
];

function norm(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

pg.types.setTypeParser(1082, (v: string) => v);

describe('SQL / evaluator parity', async () => {
  const client = new pg.Client({ connectionString: URL, connectionTimeoutMillis: 3000 });
  let up = false;
  try {
    await client.connect();
    await client.query(`CREATE FUNCTION pg_temp.kasuwa_fx_convert(a numeric, f text, t text, d date) RETURNS numeric
      LANGUAGE sql AS $$ SELECT CASE WHEN f = t THEN a WHEN f = 'USD' AND t = 'NGN' THEN a * 1500 END $$`);
    await client.query('SET search_path = pg_temp, public');
    up = true;
  } catch {
    up = false;
  }
  afterAll(async () => {
    if (up) await client.end().catch(() => undefined);
  });
  beforeAll(() => {
    if (!up) console.warn('Postgres not reachable; SQL parity tests skipped');
  });

  for (const src of CASES) {
    it.skipIf(!up)(src, async () => {
      const ast = parseExpression(src);
      const { types } = typecheck(ast, (p) => TYPES[p.join('.')]);
      const expected = evaluate(ast, {
        get: (p) => REC[p.join('.')],
        now: new Date(),
        typeOf: typeOfFrom(types),
        fx: (a, f, t) => (f === t ? a : f === 'USD' && t === 'NGN' ? a * 1500 : null),
      }) as ExprValue;

      const sink = createParamSink();
      const sql = compileToSql(ast, {
        types,
        column: (p) => {
          const name = p.join('.');
          const t = TYPES[name];
          if (!t) return undefined;
          const raw = REC[name];
          return `${sink.param(raw !== null && typeof raw === 'object' ? JSON.stringify(raw) : raw)}::${CAST[t]}`;
        },
        param: sink.param,
      });
      const res = await client.query(`SELECT ${sql.replaceAll('kasuwa_fx_convert', 'pg_temp.kasuwa_fx_convert')} AS v`, sink.values as unknown[]);
      const exp0 = expected instanceof Date ? expected : null;
      let actual = norm(res.rows[0].v);
      if (exp0 && typeof actual === 'string' && /^\d{4}-\d\d-\d\d$/.test(actual)) actual = `${actual}T00:00:00.000Z`;
      const exp = norm(expected);
      if (typeof exp === 'number' && typeof actual === 'number') expect(actual).toBeCloseTo(exp, 9);
      else if (typeof exp === 'string' && /^\d{4}-\d\d-\d\dT/.test(exp) && typeof actual === 'string') {
        expect(new Date(actual).getTime()).toBe(new Date(exp).getTime());
      } else expect(actual).toEqual(exp);
    });
  }
});
