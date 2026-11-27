import { Injectable } from '@nestjs/common';
import ivm from 'isolated-vm';
import { HOST_METHODS, type HostMethod } from '@kasuwa/sdk';
import {
  guardHost, MAX_LOG_LINES, MAX_RESULT_BYTES,
  type FunctionRunRequest, type FunctionRunResult, type FunctionRuntime, type LogLine,
} from './function-runtime';

/** Runs inside the isolate before user code. Builds `ctx` whose methods call the host bridge. */
const BOOTSTRAP = `
(function () {
  var methods = ${JSON.stringify(HOST_METHODS)};
  var call = function (method, args) {
    return $host.apply(undefined, [method, JSON.stringify(args === undefined ? [] : args)], { result: { promise: true, copy: true } })
      .then(function (s) { return s === undefined || s === null ? undefined : JSON.parse(s); });
  };
  var ctx = { };
  methods.forEach(function (m) {
    var parts = m.split('.');
    if (parts.length === 1) {
      ctx[m] = function () { return call(m, Array.prototype.slice.call(arguments)); };
    } else {
      ctx[parts[0]] = ctx[parts[0]] || {};
      ctx[parts[0]][parts[1]] = function () { return call(m, Array.prototype.slice.call(arguments)); };
    }
  });
  var rawFetch = ctx.fetch;
  ctx.fetch = function (url, init) {
    return rawFetch(url, init).then(function (r) { r.json = function () { return JSON.parse(r.text); }; return r; });
  };
  var logger = function (level) {
    return function () {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) {
        var a = arguments[i];
        try { parts.push(typeof a === 'string' ? a : JSON.stringify(a)); } catch (e) { parts.push(String(a)); }
      }
      $log(level, parts.join(' '));
    };
  };
  ctx.log = { info: logger('info'), warn: logger('warn'), error: logger('error') };
  globalThis.console = { log: ctx.log.info, info: ctx.log.info, warn: ctx.log.warn, error: ctx.log.error, debug: ctx.log.info };
  globalThis.__ctx = ctx;
})();
`;

const RUNNER = `
(async function () {
  var module = { exports: {} };
  (new Function('module', 'exports', $code))(module, module.exports);
  var mod = module.exports;
  var handler = typeof mod.handler === 'function' ? mod.handler : (mod.default && typeof mod.default.handler === 'function' ? mod.default.handler : (typeof mod.default === 'function' ? mod.default : null));
  if (!handler) throw new Error('Function bundle does not export a handler');
  var ctx = Object.assign({}, __ctx, { tenantId: $info.tenantId, appSlug: $info.appSlug, invocationId: $info.invocationId, variables: $info.variables });
  var out = await handler($event, ctx);
  return out === undefined ? 'null' : JSON.stringify(out);
})()
`;

/** `isolated-vm` implementation: a V8 isolate per run, no node globals, memory and wall-clock limits. */
@Injectable()
export class IsolatedVmRuntime implements FunctionRuntime {
  async run(req: FunctionRunRequest): Promise<FunctionRunResult> {
    const started = Date.now();
    const logs: LogLine[] = [];
    const isolate = new ivm.Isolate({ memoryLimit: req.limits.memoryMb });
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false;
    const host = guardHost(req.host, req.networkAllowlist);
    const done = (partial: Omit<FunctionRunResult, 'logs' | 'durationMs'>): FunctionRunResult => ({ ...partial, logs, durationMs: Date.now() - started });
    try {
      const context = await isolate.createContext();
      const jail = context.global;
      await jail.set('globalThis', jail.derefInto());
      await jail.set('$host', new ivm.Reference(async (method: string, argsJson: string) => {
        if (!(HOST_METHODS as readonly string[]).includes(method)) throw new Error(`Unknown host method ${method}`);
        const out = await host(method as HostMethod, JSON.parse(argsJson) as unknown[]);
        return out === undefined ? undefined : JSON.stringify(out);
      }));
      await jail.set('$log', new ivm.Callback((level: string, message: string) => {
        if (logs.length < MAX_LOG_LINES) logs.push({ level: level === 'warn' || level === 'error' ? level : 'info', message: String(message).slice(0, 2000), at: Date.now() });
      }));
      await jail.set('$code', req.code);
      await jail.set('$event', new ivm.ExternalCopy(req.event ?? null).copyInto());
      await jail.set('$info', new ivm.ExternalCopy(req.context).copyInto());

      await (await isolate.compileScript(BOOTSTRAP)).run(context, { timeout: 1000 });
      const script = await isolate.compileScript(RUNNER);
      const wall = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { timedOut = true; reject(new Error(`Function timed out after ${req.limits.timeoutMs}ms`)); }, req.limits.timeoutMs);
      });
      const json = await Promise.race([
        script.run(context, { timeout: req.limits.timeoutMs, promise: true, copy: true }) as Promise<string>,
        wall,
      ]);
      if (typeof json === 'string' && json.length > MAX_RESULT_BYTES) return done({ ok: false, error: 'Function result exceeds 1MB' });
      return done({ ok: true, result: JSON.parse(json) as unknown });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (/Script execution timed out/i.test(message)) timedOut = true;
      return done({ ok: false, error: timedOut ? `Function timed out after ${req.limits.timeoutMs}ms` : message, timedOut: timedOut || undefined });
    } finally {
      if (timer) clearTimeout(timer);
      if (!isolate.isDisposed) isolate.dispose();
    }
  }
}
