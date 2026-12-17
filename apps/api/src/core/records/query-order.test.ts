import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { orderBy, type SortSpec } from './query';

const dialect = new PgDialect();
const spec = (path: string, dir: 'asc' | 'desc'): SortSpec => ({ rf: { path, expr: sql.raw(`r."${path}"`), kind: 'text' } as unknown as SortSpec['rf'], dir });
const text = (specs: SortSpec[]) => dialect.sqlToQuery(orderBy(specs)).sql;

describe('orderBy', () => {
  it('leaves out "nulls last" on never-null columns so the list index can serve the order', () => {
    expect(text([spec('createdAt', 'desc'), spec('id', 'desc')])).not.toMatch(/nulls last/);
  });
  it('keeps "nulls last" on nullable columns', () => {
    expect(text([spec('jobTitle', 'desc'), spec('id', 'desc')])).toMatch(/jobTitle" desc nulls last, r."id" desc$/);
  });
});
