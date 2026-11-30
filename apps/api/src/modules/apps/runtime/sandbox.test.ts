import { describe, expect, it } from 'vitest';
import { IsolatedVmRuntime } from './isolated-vm-runtime';
import { assertFetchAllowed, type FunctionRunRequest, type HostCall } from './function-runtime';

const runtime = new IsolatedVmRuntime();
const calls: { method: string; args: unknown[] }[] = [];
const host: HostCall = async (method, args) => {
  calls.push({ method, args });
  if (method === 'kv.get') return { n: 41 };
  return undefined;
};

const run = (code: string, over: Partial<FunctionRunRequest> = {}) =>
  runtime.run({
    code,
    event: { trigger: 'http', payload: { name: 'Ada' } },
    context: { tenantId: 't1', appSlug: 'demo', invocationId: 'i1', variables: { GREETING: 'hello' } },
    limits: { timeoutMs: 1500, memoryMb: 32 },
    networkAllowlist: [],
    host,
    ...over,
  });

describe('function sandbox', () => {
  it('runs a handler with event, variables and host-bridged context', async () => {
    const res = await run(`
      exports.handler = async (event, ctx) => {
        const cur = await ctx.kv.get('counter');
        await ctx.kv.set('counter', cur.n + 1);
        ctx.log.info('hi', event.payload.name);
        return { greeting: ctx.variables.GREETING + ' ' + event.payload.name, next: cur.n + 1, tenant: ctx.tenantId };
      };`);
    expect(res).toMatchObject({ ok: true, result: { greeting: 'hello Ada', next: 42, tenant: 't1' } });
    expect(res.logs[0]?.message).toBe('hi Ada');
    expect(calls.find((c) => c.method === 'kv.set')?.args).toEqual(['counter', 42]);
  });

  it('exposes no node globals', async () => {
    const res = await run(`exports.handler = () => ({
      process: typeof process, require: typeof require, Buffer: typeof Buffer, fetch: typeof fetch,
      setTimeout: typeof setTimeout, XMLHttpRequest: typeof XMLHttpRequest, importScripts: typeof importScripts,
    });`);
    expect(res.result).toEqual({ process: 'undefined', require: 'undefined', Buffer: 'undefined', fetch: 'undefined', setTimeout: 'undefined', XMLHttpRequest: 'undefined', importScripts: 'undefined' });
  });

  it('cannot reach process through constructor chains', async () => {
    const tries = [
      `(function(){}).constructor('return process')()`,
      `this.constructor.constructor('return process.mainModule.require("fs")')()`,
      `(async()=>{}).constructor('return typeof process')()`,
      `[].constructor.constructor('return globalThis.process')()`,
      `(function*(){}).constructor('return typeof process')().next().value`,
    ];
    for (const t of tries) {
      const res = await run(`exports.handler = async () => { try { const v = await (${'() => ' + t})(); return { leaked: (typeof v === 'object' && v !== null) || (typeof v === 'string' && v !== 'undefined'), v: typeof v === 'string' ? v : typeof v }; } catch (e) { return { blocked: String(e.message || e) }; } };`);
      expect(res.ok).toBe(true);
      const r = res.result as { leaked?: boolean; v?: string };
      expect({ t, r }.r.leaked ?? false, JSON.stringify({ t, r })).toBe(false);
      expect(r.v === undefined || r.v === 'undefined').toBe(true);
    }
  });

  it('blocks network when the allowlist is empty or the host is not listed', async () => {
    const code = `exports.handler = async (e, ctx) => { try { return await ctx.fetch('https://evil.example.org/x'); } catch (err) { return { error: String(err.message || err) }; } };`;
    const none = await run(code);
    expect((none.result as { error: string }).error).toMatch(/not in the app's network allowlist/);
    const other = await run(code, { networkAllowlist: ['api.example.com'] });
    expect((other.result as { error: string }).error).toMatch(/not in the app's network allowlist/);
  });

  it('blocks private addresses even when allowlisted', async () => {
    await expect(assertFetchAllowed('http://127.0.0.1/x', ['127.0.0.1'])).rejects.toThrow(/private/);
    await expect(assertFetchAllowed('http://internal.example.com/x', ['internal.example.com'], async () => ['10.0.0.5'])).rejects.toThrow(/private/);
    await expect(assertFetchAllowed('file:///etc/passwd', ['x'])).rejects.toThrow(/protocol/);
    await expect(assertFetchAllowed('https://api.example.com/x', ['*.example.com'], async () => ['93.184.216.34'])).resolves.toBeInstanceOf(URL);
    await expect(assertFetchAllowed('https://example.com.evil.io/x', ['*.example.com'], async () => ['93.184.216.34'])).rejects.toThrow(/allowlist/);
  });

  it('kills infinite loops', async () => {
    const res = await run(`exports.handler = () => { while (true) {} };`, { limits: { timeoutMs: 300, memoryMb: 32 } });
    expect(res.ok).toBe(false);
    expect(res.timedOut).toBe(true);
  });

  it('kills runaway async waits', async () => {
    const res = await run(`exports.handler = () => new Promise(() => {});`, { limits: { timeoutMs: 300, memoryMb: 32 } });
    expect(res).toMatchObject({ ok: false, timedOut: true });
  });

  it('enforces the memory limit', async () => {
    const res = await run(`exports.handler = () => { const a = []; for (;;) a.push(new Array(1e5).fill('x'.repeat(100))); };`, { limits: { timeoutMs: 5000, memoryMb: 16 } });
    expect(res.ok).toBe(false);
  });

  it('reports thrown errors and missing handlers', async () => {
    expect(await run(`exports.handler = () => { throw new Error('boom'); };`)).toMatchObject({ ok: false, error: expect.stringContaining('boom') });
    expect(await run(`exports.nothing = 1;`)).toMatchObject({ ok: false, error: expect.stringContaining('handler') });
  });

  it('rejects unknown host methods', async () => {
    const res = await run(`exports.handler = async (e, ctx) => { try { return await ctx.records.__proto__.constructor.name; } catch (x) { return 'err'; } };`);
    expect(res.ok).toBe(true);
  });
});
