import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isReservedSlug } from './reserved-slugs';

const APP_DIR = join(__dirname, '../../../../web/src/app');

/** Top-level URL segments of the web app: folders minus route groups, dynamic segments and private folders. */
function topLevelRoutes(): string[] {
  const out: string[] = [];
  for (const e of readdirSync(APP_DIR, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    if (e.name.startsWith('(')) {
      for (const g of readdirSync(join(APP_DIR, e.name), { withFileTypes: true })) if (g.isDirectory()) out.push(g.name);
    } else out.push(e.name);
  }
  return out.filter((n) => !n.startsWith('[') && !n.startsWith('_'));
}

describe('reserved workspace slugs', () => {
  it('reserves every top-level route of the web app', () => {
    const routes = topLevelRoutes();
    expect(routes).toContain('portal');
    for (const r of routes) expect(isReservedSlug(r), `/${r} must be reserved`).toBe(true);
  });

  it('is case-insensitive and leaves ordinary names free', () => {
    expect(isReservedSlug('API')).toBe(true);
    expect(isReservedSlug('acme-bank')).toBe(false);
  });
});
