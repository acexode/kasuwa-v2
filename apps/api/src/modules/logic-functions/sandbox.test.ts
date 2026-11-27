import { describe, expect, it } from 'vitest';
import { IsolatedVmSandbox } from './sandbox';

const sb = new IsolatedVmSandbox();

describe('IsolatedVmSandbox', () => {
  it('runs code with input, env and captured logs', async () => {
    const r = await sb.run({ code: 'console.log("hi", input.n); return { doubled: input.n * 2, key: ctx.env.API_KEY };', input: { n: 21 }, env: { API_KEY: 'k' } });
    expect(r).toEqual({ ok: true, value: { doubled: 42, key: 'k' }, logs: ['hi 21'] });
  });
  it('exposes only allowlisted SDK functions', async () => {
    const r = await sb.run({ code: 'return await ctx.sdk.lookup(input.id);', input: { id: 7 }, sdk: { lookup: async (id) => ({ found: id }) } });
    expect(r).toMatchObject({ ok: true, value: { found: 7 } });
  });
  it('has no access to node globals', async () => {
    const r = await sb.run({ code: 'return [typeof require, typeof process, typeof fetch, typeof setTimeout];', input: null });
    expect(r).toMatchObject({ ok: true, value: ['undefined', 'undefined', 'undefined', 'undefined'] });
  });
  it('surfaces thrown errors', async () => {
    const r = await sb.run({ code: 'throw new Error("nope")', input: null });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/nope/);
  });
  it('kills infinite loops at the CPU time limit', async () => {
    const t = Date.now();
    const r = await sb.run({ code: 'while(true){}', input: null, limits: { timeoutMs: 200 } });
    expect(r.ok).toBe(false);
    expect(Date.now() - t).toBeLessThan(3000);
  });
  it('enforces the memory limit', async () => {
    const r = await sb.run({ code: 'const a=[]; while(true){ a.push(new Array(100000).fill(1)); }', input: null, limits: { memoryMb: 16, timeoutMs: 5000 } });
    expect(r.ok).toBe(false);
  });
});
