import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// W4-8 (portals, partners, community, chat integrations): catalog parity plus "every key the code uses exists".
const MESSAGES = join(__dirname, '../../messages');
const OWNED = ['portal', 'partners', 'community', 'chatops', 'settingsLayouts'];
const FOLDERS = ['portal', 'partners', 'community', 'chatops'];

type Json = { [k: string]: string | Json };
const load = (loc: string, ns: string): Json => JSON.parse(readFileSync(join(MESSAGES, loc, `${ns}.json`), 'utf8')) as Json;
const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');

describe.each(['fr', 'pcm'])('%s catalogs for portals, partners, community and chat', (loc) => {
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

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));
}

describe('translation keys used in code exist in the English catalog', () => {
  const en: Record<string, string> = {};
  for (const ns of OWNED) for (const [k, v] of flat(load('en', ns))) en[`${ns}.${k}`] = v;
  const files = FOLDERS.flatMap((f) => sources(join(__dirname, f)));

  it.each(files.map((f) => [f.slice(__dirname.length + 1), f]))('%s', (_name, file) => {
    const src = readFileSync(file!, 'utf8');
    const spaces = [...src.matchAll(/useTranslations\('([^']+)'\)/g)].map((m) => m[1]!);
    if (!spaces.length) return;
    const missing: string[] = [];
    for (const m of src.matchAll(/\bt\('([A-Za-z0-9_.]+)'/g)) {
      if (!spaces.some((ns) => `${ns}.${m[1]}` in en)) missing.push(m[1]!);
    }
    for (const m of src.matchAll(/\bt\(`([A-Za-z0-9_.]+)\.\$\{/g)) {
      if (!spaces.some((ns) => Object.keys(en).some((k) => k.startsWith(`${ns}.${m[1]}.`)))) missing.push(`${m[1]}.*`);
    }
    expect(missing).toEqual([]);
  });
});
