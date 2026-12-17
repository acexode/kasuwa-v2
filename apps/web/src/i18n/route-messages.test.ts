import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- plain .mjs build script without type declarations
import { buildManifest, loadCatalog } from '../../scripts/route-namespaces.mjs';

type Route = { source: string; paths: string[] };
const manifest = buildManifest() as { routes: Route[] };
const catalog = loadCatalog() as Record<string, unknown>;
const forPath = (p: string) => manifest.routes.find((r) => new RegExp(r.source).test(p));
const get = (path: string) => path.split('.').reduce<unknown>((n, k) => (n as Record<string, unknown> | undefined)?.[k], catalog);

describe('route message manifest', () => {
  it('covers every page and trims the catalog well below the full size', () => {
    expect(manifest.routes.length).toBeGreaterThan(100);
    const full = JSON.stringify(catalog).length;
    const sizes = manifest.routes.map((r) => r.paths.reduce((n, p) => n + JSON.stringify(get(p)).length, 0)).sort((a, b) => a - b);
    expect(sizes[sizes.length >> 1]!).toBeLessThan(full * 0.45);
  });

  it('keeps shell and common text on every workspace route', () => {
    for (const url of ['/acme', '/acme/settings', '/acme/settings/partners']) {
      const paths = forPath(url)?.paths ?? [];
      const has = (ns: string) => paths.some((p) => p === ns || p.startsWith(`${ns}.`) || ns.startsWith(`${p}.`));
      expect(has('shell'), url).toBe(true);
      expect(has('common'), url).toBe(true);
    }
  });

  it('prefers static segments over dynamic ones', () => {
    expect(forPath('/acme/settings/partners')?.source).toContain('settings/partners');
  });

  it('only lists paths that exist in the catalog', () => {
    for (const r of manifest.routes) for (const p of r.paths) expect(get(p), `${r.source} ${p}`).toBeDefined();
  });

  it('messagesForPath returns the full catalog for unknown routes and a subset for known ones (production)', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    const { writeFileSync, rmSync, existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const file = join(process.cwd(), 'src', 'i18n', 'route-namespaces.generated.json');
    const had = existsSync(file);
    if (!had) writeFileSync(file, JSON.stringify({ routes: manifest.routes }));
    try {
      const { messagesForPath } = await import('./route-messages');
      expect(messagesForPath(catalog, '/a/b/c/d/e/f/g/h')).toBe(catalog);
      const trimmed = messagesForPath(catalog, '/acme/settings/partners');
      expect(Object.keys(trimmed).length).toBeLessThan(Object.keys(catalog).length);
      expect(messagesForPath(catalog, null)).toBe(catalog);
    } finally {
      if (!had) rmSync(file);
      vi.unstubAllEnvs();
    }
  });
});
