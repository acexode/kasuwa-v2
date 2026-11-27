import { Injectable } from '@nestjs/common';
import { HOST_METHODS, type HostMethod } from '@kasuwa/sdk';
import { IsolatedVmSandbox } from '../../logic-functions/sandbox';
import type { SandboxPort } from '../../workflows/ports';
import {
  guardHost, MAX_LOG_LINES, MAX_RESULT_BYTES,
  type FunctionRunRequest, type FunctionRunResult, type FunctionRuntime, type LogLine,
} from './function-runtime';

/** Sandbox sdk names are identifiers: `records.find` is exposed to the isolate as `records_find`. */
const sdkName = (m: string): string => m.replace('.', '_');

/** Printable marker the wrapper puts in front of a log line's level (the sandbox only carries plain strings). */
const LOG_MARK = '@@';

/**
 * The code that runs INSIDE the shared sandbox (the body of its `main(input, ctx)`): loads the CommonJS bundle, builds
 * the app-facing `ctx` (nested `records.*`, `kv.*`, ..., `fetch`, `log`) from the flat sdk the sandbox exposes, and
 * calls the bundle's `handler(event, ctx)`.
 */
const WRAPPER = `
const __console = console;
const __emit = (level, a) => __console.log(${JSON.stringify(LOG_MARK)} + level + ${JSON.stringify(LOG_MARK)} + a.map((x) => { try { return typeof x === 'string' ? x : JSON.stringify(x); } catch (e) { return String(x); } }).join(' '));
return await (async (console) => {
  const methods = ${JSON.stringify(HOST_METHODS)};
  const ctx = {};
  methods.forEach((m) => {
    const call = (...args) => sdk[m.replace('.', '_')](...args);
    const parts = m.split('.');
    if (parts.length === 1) ctx[m] = call;
    else { ctx[parts[0]] = ctx[parts[0]] || {}; ctx[parts[0]][parts[1]] = call; }
  });
  const rawFetch = ctx.fetch;
  ctx.fetch = (url, init) => rawFetch(url, init).then((r) => { r.json = () => JSON.parse(r.text); return r; });
  ctx.log = { info: console.log, warn: console.warn, error: console.error };
  const module = { exports: {} };
  (new Function('module', 'exports', __input.code))(module, module.exports);
  const mod = module.exports;
  const handler = typeof mod.handler === 'function' ? mod.handler : (mod.default && typeof mod.default.handler === 'function' ? mod.default.handler : (typeof mod.default === 'function' ? mod.default : null));
  if (!handler) throw new Error('Function bundle does not export a handler');
  const full = Object.assign({}, ctx, { tenantId: __input.info.tenantId, appSlug: __input.info.appSlug, invocationId: __input.info.invocationId, variables: __input.info.variables });
  return await handler(__input.event, full);
})({ log: (...a) => __emit('info', a), info: (...a) => __emit('info', a), debug: (...a) => __emit('info', a), warn: (...a) => __emit('warn', a), error: (...a) => __emit('error', a) });
`;

/**
 * S8's function runtime as a thin adapter over S5's `IsolatedVmSandbox` (one isolate implementation for all tenant code).
 * This class only adds what is specific to apps: the CommonJS `handler(event, ctx)` contract, the host-method bridge with
 * its network guard, levelled logs and the result size cap.
 */
@Injectable()
export class IsolatedVmRuntime implements FunctionRuntime {
  /** Replaceable in tests. */
  sandbox: SandboxPort = new IsolatedVmSandbox();

  async run(req: FunctionRunRequest): Promise<FunctionRunResult> {
    const started = Date.now();
    const host = guardHost(req.host, req.networkAllowlist);
    const sdk: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
    for (const m of HOST_METHODS) sdk[sdkName(m)] = (...args) => host(m as HostMethod, args);

    const r = await this.sandbox.run({
      code: WRAPPER.replace(/__input\./g, 'input.'),
      input: { code: req.code, event: req.event ?? null, info: req.context },
      limits: { timeoutMs: req.limits.timeoutMs, memoryMb: req.limits.memoryMb },
      sdk,
    });

    const logs: LogLine[] = [];
    for (const line of r.logs) {
      if (logs.length >= MAX_LOG_LINES) break;
      const m = /^@@(info|warn|error)@@([\s\S]*)$/.exec(line);
      logs.push({ level: (m?.[1] as LogLine['level'] | undefined) ?? 'info', message: (m ? m[2]! : line).slice(0, 2000), at: Date.now() });
    }
    const done = (partial: Omit<FunctionRunResult, 'logs' | 'durationMs'>): FunctionRunResult => ({ ...partial, logs, durationMs: Date.now() - started });

    if (!r.ok) {
      const timedOut = /timeout exceeded|timed out/i.test(r.error);
      return done({ ok: false, error: timedOut ? `Function timed out after ${req.limits.timeoutMs}ms` : r.error, timedOut: timedOut || undefined });
    }
    if (JSON.stringify(r.value ?? null).length > MAX_RESULT_BYTES) return done({ ok: false, error: 'Function result exceeds 1MB' });
    return done({ ok: true, result: r.value });
  }
}
