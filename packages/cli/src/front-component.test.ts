import { runInNewContext } from 'node:vm';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateUiTree as sharedValidate } from '@kasuwa/shared';
import { buildApp } from './build';
import { buildFrameHtml, buildWorkerSource, FRAME_CSP, IFRAME_SANDBOX } from '../../../apps/web/src/features/front-components/sandbox';
import { handleRpc, safeInternalPath, type RpcDeps } from '../../../apps/web/src/features/front-components/rpc';
import { validateUiTree as webValidate } from '../../../apps/web/src/features/front-components/ui-tree';

process.env.KASUWA_SDK_SRC = join(__dirname, '../../sdk/src/index.ts');

type Msg = Record<string, unknown>;

/** Runs a worker source in a bare vm context that stands in for a Web Worker scope. */
function startWorker(source: string) {
  const out: Msg[] = [];
  const listeners: ((e: { data: Msg }) => void)[] = [];
  const self: Record<string, unknown> = {
    postMessage: (m: Msg) => out.push(JSON.parse(JSON.stringify(m)) as Msg),
    addEventListener: (_: string, fn: (e: { data: Msg }) => void) => listeners.push(fn),
    fetch: () => 'leaked', XMLHttpRequest: class {}, WebSocket: class {}, navigator: {}, Worker: class {},
    Promise, JSON, Object, Array, Error, String, Number, Math,
  };
  self.self = self;
  const result = runInNewContext(`${source}\n;({ typeofFetch: typeof fetch, typeofXhr: typeof XMLHttpRequest, typeofWs: typeof WebSocket, typeofProcess: typeof process, typeofRequire: typeof require })`, self);
  return { out, send: (data: Msg) => listeners.forEach((l) => l({ data })), globals: result as Record<string, string> };
}
const tick = () => new Promise((r) => setTimeout(r, 20));

describe('front component sandbox', () => {
  it('runs a built component: render, validate, events and host-mediated rpc', async () => {
    const { manifest } = await buildApp(join(__dirname, '../../../apps/examples/hello-world'));
    const code = manifest.frontComponents[0]!.code!;
    const w = startWorker(buildWorkerSource(code));
    expect(w.out).toEqual([{ t: 'ready' }]);

    w.send({ t: 'init', props: { name: 'Ada' } });
    await tick();
    const rpc1 = w.out.find((m) => m.t === 'rpc')!;
    expect(rpc1).toMatchObject({ method: 'records.find', args: ['greeting', { limit: 5 }] });
    w.send({ t: 'rpc-result', id: rpc1.id, ok: true, value: { data: [{ id: 'a' }, { id: 'b' }] } });
    await tick();

    const treeMsg = w.out.find((m) => m.t === 'tree')!;
    const tree = sharedValidate(treeMsg.tree);
    expect(webValidate(treeMsg.tree)).toEqual(tree);
    expect(JSON.stringify(tree)).toContain('2 greeting(s) so far');
    const button = tree.children.find((c) => typeof c === 'object' && c.tag === 'button') as unknown as { props: { onClick: { $fn: string } } };
    expect(button.props.onClick.$fn).toMatch(/^h\d+$/);

    // Clicking runs the handler inside the worker, which calls back through rpc.
    w.send({ t: 'event', id: button.props.onClick.$fn });
    await tick();
    const create = w.out.filter((m) => m.t === 'rpc').find((m) => m.method === 'records.create')!;
    expect(create.args).toEqual(['greeting', { message: 'Hello, Ada!', timesSent: 1 }]);
    expect(w.out.filter((m) => m.t === 'error')).toEqual([]);
  });

  it('removes ambient network capabilities before app code runs', () => {
    const w = startWorker(buildWorkerSource('var __kasuwaComponent = { render: function () { return { tag: "text", props: {}, children: ["x"] }; } };'));
    expect(w.globals).toEqual({ typeofFetch: 'undefined', typeofXhr: 'undefined', typeofWs: 'undefined', typeofProcess: 'undefined', typeofRequire: 'undefined' });
  });

  it('reports bundles that throw or return junk instead of crashing the host', async () => {
    const boom = startWorker(buildWorkerSource('var __kasuwaComponent = { render: function () { throw new Error("kaput"); } };'));
    boom.send({ t: 'init', props: {} });
    await tick();
    expect(boom.out).toContainEqual({ t: 'error', message: 'kaput' });

    const junk = startWorker(buildWorkerSource('var __kasuwaComponent = { render: function () { return { tag: "script", props: {}, children: ["alert(1)"] }; } };'));
    junk.send({ t: 'init', props: {} });
    await tick();
    const tree = junk.out.find((m) => m.t === 'tree')!;
    expect(() => webValidate(tree.tree)).toThrow(/not allowed/);
    expect(() => sharedValidate(tree.tree)).toThrow(/not allowed/);
  });

  it('builds a frame that is sandboxed, offline and script-injection safe', () => {
    const html = buildFrameHtml('var __kasuwaComponent = { x: "</script><script>alert(1)</script>" };', 'chan-1');
    expect(IFRAME_SANDBOX).toBe('allow-scripts');
    expect(FRAME_CSP).toContain("connect-src 'none'");
    expect(FRAME_CSP).toContain("default-src 'none'");
    expect(html).toContain('Content-Security-Policy');
    // The bundle is embedded as an escaped string literal, so it cannot close the host script tag.
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('"chan-1"');
  });
});

describe('host rpc allow-list', () => {
  const calls: string[] = [];
  const deps = {
    tenant: 'acme',
    api: {
      get: async (p: string) => { calls.push(`GET ${p}`); return { data: { id: 'x' } }; },
      post: async (p: string, b?: unknown) => { calls.push(`POST ${p} ${JSON.stringify(b)}`); return { data: { id: 'y' } }; },
      patch: async (p: string) => { calls.push(`PATCH ${p}`); return { data: {} }; },
      delete: async (p: string) => { calls.push(`DELETE ${p}`); return {}; },
    },
    navigate: (h: string) => calls.push(`NAV ${h}`),
    toast: (m: string) => calls.push(`TOAST ${m}`),
  } as unknown as RpcDeps;

  it('maps allowed methods to the records API as the viewing user', async () => {
    await handleRpc('records.find', ['person', { limit: 9999, filter: { a: 1 } }], deps);
    expect(calls.at(-1)).toBe('POST /records/person/query {"filter":{"a":1},"limit":200}');
    expect(await handleRpc('records.get', ['person', '0192f2a0-0000-7000-8000-000000000001'], deps)).toEqual({ id: 'x' });
    await handleRpc('navigate', ['/acme/objects/person'], deps);
    expect(calls.at(-1)).toBe('NAV /acme/objects/person');
  });

  it('rejects everything else', async () => {
    await expect(handleRpc('fetch', ['https://evil.example'], deps)).rejects.toThrow(/not available/);
    await expect(handleRpc('records.get', ['../metadata/objects', 'x'], deps)).rejects.toThrow(/invalid object/);
    await expect(handleRpc('records.get', ['person', '../../auth/me'], deps)).rejects.toThrow(/invalid record id/);
    await expect(handleRpc('records.create', ['person', 'not-an-object'], deps)).rejects.toThrow(/object/);
    await expect(handleRpc('toast', [{ html: 1 }], deps)).rejects.toThrow(/text/);
    for (const bad of ['https://evil.example', '//evil.example/x', '/other/objects', '/acme/../x', 'javascript:alert(1)', '/acme//x']) {
      expect(() => safeInternalPath('acme', bad)).toThrow();
    }
  });
});
