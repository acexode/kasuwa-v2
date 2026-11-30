import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { JourneyStep } from '@kasuwa/shared';
import forms from '../../../messages/en/forms.json';
import marketing from '../../../messages/en/marketing.json';
import segments from '../../../messages/en/segments.json';
import sequences from '../../../messages/en/sequences.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { slugify } from '../forms/forms-page';
import { safeHref } from '../forms/landing-pages-page';
import { evenSplit } from './ab-tests-page';
import { MarketingHubPage } from './hub-page';
import { nextStepId } from './journey-builder-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, marketing, segments, forms, sequences };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('journey steps', () => {
  const s = (id: string, type: JourneyStep['type']): JourneyStep => ({ id, type, settings: {} });

  it('generates unused step ids', () => {
    expect(nextStepId([])).toBe('s1');
    expect(nextStepId([s('s2', 'wait')])).toBe('s3');
  });
});

describe('small helpers', () => {
  it('splits 100% evenly across variants', () => {
    expect(evenSplit(2)).toEqual([50, 50]);
    expect(evenSplit(3)).toEqual([34, 33, 33]);
    expect(evenSplit(3).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('makes web-safe slugs', () => {
    expect(slugify('Contact us - Été 2026!')).toBe('contact-us-ete-2026');
    expect(slugify('   ')).toBe('');
  });

  it('only allows http(s) and relative URLs on landing pages', () => {
    expect(safeHref('https://x.com/a')).toBe('https://x.com/a');
    expect(safeHref('/pricing')).toBe('/pricing');
    expect(safeHref('javascript:alert(1)')).toBe('');
    expect(safeHref(undefined)).toBe('');
  });
});

describe('catalogs', () => {
  const root = join(__dirname, '../../../messages');
  type Json = { [k: string]: string | Json };
  const load = (loc: string, ns: string): Json => JSON.parse(readFileSync(join(root, loc, `${ns}.json`), 'utf8')) as Json;
  const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
  const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');
  const NS = ['marketing', 'segments', 'forms', 'sequences'];

  it.each(['fr', 'pcm'])('%s has every English key with the same ICU arguments, none empty', (loc) => {
    for (const ns of NS) {
      const en = Object.fromEntries(flat(load('en', ns)));
      const tr = Object.fromEntries(flat(load(loc, ns)));
      expect(Object.keys(tr).sort(), `${loc}/${ns}`).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(en)) {
        expect(args(tr[k]!), `${loc}/${ns}/${k}`).toBe(args(v));
        expect(tr[k]!.trim(), `${loc}/${ns}/${k}`).not.toBe('');
      }
    }
  });

  it('English strings contain no literal braces outside ICU arguments', () => {
    for (const ns of NS) for (const [k, v] of flat(load('en', ns))) expect(v.replace(/\{[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, ''), `${ns}/${k}`).not.toMatch(/[{}]/);
  });

  it('every translation key used in the code exists in the English catalog', () => {
    const dirs: [string, string][] = [['marketing', 'marketing'], ['segments', 'segments'], ['forms', 'forms'], ['sequences', 'sequences']];
    for (const [dir, ns] of dirs) {
      const en = load('en', ns);
      const has = (key: string): boolean => key.split('.').reduce<unknown>((o, p) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[p] : undefined), en) !== undefined;
      const folder = join(__dirname, '..', dir);
      for (const f of readdirSync(folder).filter((x) => x.endsWith('.tsx') && !x.endsWith('.test.tsx'))) {
        const src = readFileSync(join(folder, f), 'utf8');
        // marketing pages share the `marketing` namespace; sub-feature pages use their own.
        if (!src.includes(`useTranslations('${ns}')`)) continue;
        for (const m of src.matchAll(/\bt\(\s*(?:'([^']+)'|`([^`]+)`)/g)) {
          const key = m[1] ?? m[2]!;
          const dynamic = key.indexOf('${');
          if (dynamic === -1) expect(has(key), `${ns}: ${f} uses missing key "${key}"`).toBe(true);
          else expect(has(key.slice(0, dynamic).replace(/\.$/, '')), `${ns}: ${f} dynamic key prefix "${key}"`).toBe(true);
        }
      }
    }
  });
});

describe('pages', () => {
  it('the hub shows the integration state and the tracking snippet', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/marketing/status', () => HttpResponse.json({ data: { consentConfigured: false, channelsConfigured: false } })),
      http.get('/api/v1/marketing/tracking/site', () => HttpResponse.json({ data: { siteKey: 'abc', snippet: '<script src="https://api.test/k.js" async></script>' } })),
    );
    renderApp(<MarketingHubPage />, { msgs });
    expect(await screen.findByText('Consent is not configured')).toBeInTheDocument();
    expect(await screen.findByDisplayValue(/k\.js/)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Segments/ })[0]).toHaveAttribute('href', '/acme/marketing/segments');
  });
});
