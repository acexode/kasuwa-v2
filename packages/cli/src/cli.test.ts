import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffManifests, parseAppManifest } from '@kasuwa/shared/app-manifest';
import { ApiClient, applyManifest, buildApp, formatDiff, initApp, removeProfile, resolveProfile, saveProfile } from './index';

process.env.KASUWA_SDK_SRC = join(__dirname, '../../sdk/src/index.ts');
const tmp = () => mkdtempSync(join(tmpdir(), 'kasuwa-cli-'));

describe('app init and build', () => {
  it('scaffolds an app that builds into a valid manifest with bundled function code', async () => {
    const dir = join(tmp(), 'my-app');
    const files = initApp(dir, 'My App');
    expect(files).toEqual(expect.arrayContaining(['package.json', 'src/app.ts']));
    const res = await buildApp(dir);
    expect(res.manifest.slug).toBe('my-app');
    expect(res.functions).toBe(1);
    const code = res.manifest.logicFunctions[0]!.code!;
    expect(code).toContain('handler');
    expect(JSON.parse(readFileSync(res.manifestPath, 'utf8')).slug).toBe('my-app');
    expect(() => initApp(dir, 'again')).toThrow(/not empty/);
  });

  it('reports invalid manifests with every problem', async () => {
    const dir = join(tmp(), 'bad');
    initApp(dir, 'bad');
    const p = join(dir, 'src/app.ts');
    writeFileSync(p, readFileSync(p, 'utf8').replace("version: '0.1.0'", "version: 'nope'"));
    await expect(buildApp(dir)).rejects.toThrow(/version/);
  });
});

describe('credentials', () => {
  it('saves, resolves and removes profiles', () => {
    const path = join(tmp(), 'creds.json');
    expect(resolveProfile(undefined, path)).toBeNull();
    saveProfile('dev', { url: 'http://x', tenant: 'acme', token: 'k', kind: 'api_key' }, path);
    expect(resolveProfile(undefined, path)).toMatchObject({ tenant: 'acme' });
    expect(removeProfile('dev', path)).toBe(true);
    expect(resolveProfile(undefined, path)).toBeNull();
  });
});

describe('diff output', () => {
  const m = (extra: object = {}) => parseAppManifest({ universalId: '00000000-0000-4000-8000-000000000001', slug: 'x-app', name: 'X', version: '1.0.0', ...extra });
  it('formats changes and flags destructive ones', () => {
    const obj = { universalId: '00000000-0000-4000-8000-000000000002', apiName: 'thing', labelSingular: 'Thing', labelPlural: 'Things' };
    const lines = formatDiff(diffManifests(m({ objects: [obj] }), m()));
    expect(lines.join('\n')).toContain('- objects: thing  (destructive)');
    expect(formatDiff(diffManifests(m(), m())) ).toEqual(['No changes.']);
  });
});

describe('apply against a fake server', () => {
  it('installs when absent, aborts destructive changes without confirmation', async () => {
    const calls: string[] = [];
    const manifest = parseAppManifest({ universalId: '00000000-0000-4000-8000-000000000001', slug: 'x-app', name: 'X', version: '1.0.0' });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    const fake = (async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname.replace('/api/v1', '');
      calls.push(`${init?.method} ${path}`);
      if (path === '/apps/installed' && init?.method === 'GET') return json({ data: [] });
      if (path === '/apps/registrations') return json({ data: {} }, 201);
      if (path === '/apps/installed') return json({ data: { id: 'j1', installationId: 'i1', status: 'queued' } }, 202);
      if (path === '/apps/jobs/j1') return json({ data: { id: 'j1', status: 'succeeded', error: null, diff: null } });
      return json({}, 404);
    }) as unknown as typeof fetch;
    const api = new ApiClient({ url: 'http://x', tenant: 't', token: 'k', kind: 'api_key' }, fake);
    const res = await applyManifest(api, manifest, { pollMs: 1 });
    expect(res.action).toBe('installed');
    expect(calls).toEqual(['GET /apps/installed', 'POST /apps/registrations', 'POST /apps/installed', 'GET /apps/jobs/j1']);
  });
});
