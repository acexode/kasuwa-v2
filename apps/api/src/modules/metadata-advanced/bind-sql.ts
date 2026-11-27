import { sql } from 'drizzle-orm';
import type { ParamSink } from './field-sql';

const BACKSLASH = String.fromCharCode(92);
const escapeElement = (x: unknown) =>
  `"${String(x).split(BACKSLASH).join(BACKSLASH + BACKSLASH).split('"').join(BACKSLASH + '"')}"`;

/** Postgres array literal; drizzle would otherwise expand a JS array into a parenthesised list. */
export const pgArray = (v: unknown[]) => `{${v.map(escapeElement).join(',')}}`;

/** Replaces `$n` placeholders in compiled SQL by drizzle parameters so it can run through `tx.execute`. */
export function bindSql(text: string, values: unknown[]) {
  const parts = text.split(/\$(\d+)/);
  const out = [sql.raw(parts[0]!)];
  for (let i = 1; i < parts.length; i += 2) {
    const v = values[Number(parts[i]) - 1];
    out.push(sql`${Array.isArray(v) ? pgArray(v) : v}`);
    out.push(sql.raw(parts[i + 1]!));
  }
  return sql.join(out, sql.raw(''));
}

/** Collects bound values while building SQL text. `offset` shifts placeholder numbers. */
export function makeSink(offset = 0): { values: unknown[]; sink: ParamSink } {
  const values: unknown[] = [];
  return { values, sink: { param: (v) => (values.push(v), `$${offset + values.length}`) } };
}
