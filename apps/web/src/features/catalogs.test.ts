import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Catalog parity for the namespaces owned by the record, views, data-model, workflow, email, calendar, campaign and AI features.
const DIR = join(__dirname, '../../messages');
const OWNED = ['fields', 'ai', 'approvals', 'blueprint', 'calendar', 'campaigns', 'dashboards', 'dataModel', 'email', 'filter', 'import', 'marketplace', 'recordPage', 'reports', 'views', 'workflows'];

type Json = { [k: string]: string | Json };
const load = (loc: string, ns: string): Json => JSON.parse(readFileSync(join(DIR, loc, `${ns}.json`), 'utf8')) as Json;
const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
// Argument names only ({name}, {count, plural, ...} -> name/count); plural branches are free text.
const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

describe.each(['fr', 'pcm'])('%s catalogs (record, views, data model, workflows...)', (loc) => {
  it.each(OWNED)('%s has every English key with the same ICU arguments', (ns) => {
    const en = Object.fromEntries(flat(load('en', ns)));
    const tr = Object.fromEntries(flat(load(loc, ns)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), k).toBe(args(v));
      expect(tr[k]!.trim(), k).not.toBe('');
    }
  });
});
