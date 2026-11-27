import ivm from 'isolated-vm';
import type { SandboxLimits, SandboxPort, SandboxResult } from '../workflows/ports';

export const DEFAULT_LIMITS: SandboxLimits = { timeoutMs: 5000, memoryMb: 64 };

type Sdk = Record<string, (...args: unknown[]) => Promise<unknown>>;

/**
 * Reusable sandbox runner (S8 reuses it for app functions). User code is the body of
 * `async function main(input, ctx)`; it returns a JSON-serialisable value.
 *  - ctx.env: string map (decrypted secrets are injected by the caller)
 *  - ctx.sdk.<name>(...): allowlisted async host functions, JSON in / JSON out
 *  - console.log is captured
 * No fs, network, timers or require: only what the isolate and the SDK allowlist expose.
 */
export class IsolatedVmSandbox implements SandboxPort {
  async run(input: { code: string; input: unknown; env?: Record<string, string>; limits?: Partial<SandboxLimits>; sdk?: Sdk }): Promise<SandboxResult> {
    const limits = { ...DEFAULT_LIMITS, ...input.limits };
    const logs: string[] = [];
    const isolate = new ivm.Isolate({ memoryLimit: limits.memoryMb });
    try {
      const context = await isolate.createContext();
      const jail = context.global;
      await jail.set('global', jail.derefInto());
      await jail.set('__log', new ivm.Callback((...a: unknown[]) => { if (logs.length < 200) logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ').slice(0, 2000)); }));
      const sdkNames = Object.keys(input.sdk ?? {});
      for (const name of sdkNames) {
        const fn = input.sdk![name]!;
        await jail.set(`__sdk_${name}`, new ivm.Reference(async (json: string) => JSON.stringify((await fn(...(JSON.parse(json) as unknown[]))) ?? null)));
      }
      const bootstrap = `
        const __input = JSON.parse(${JSON.stringify(JSON.stringify(input.input ?? null))});
        const __env = JSON.parse(${JSON.stringify(JSON.stringify(input.env ?? {}))});
        const console = { log: (...a) => __log(...a), warn: (...a) => __log(...a), error: (...a) => __log(...a) };
        const sdk = {
          ${sdkNames.map((n) => `${JSON.stringify(n)}: async (...a) => JSON.parse(await __sdk_${n}.apply(undefined, [JSON.stringify(a)], { result: { promise: true, copy: true } }))`).join(',\n')}
        };
        (async () => {
          const main = async (input, ctx) => { ${input.code}\n };
          const out = await main(__input, { env: __env, sdk });
          return JSON.stringify(out === undefined ? null : out);
        })()`;
      const script = await isolate.compileScript(bootstrap);
      // `timeout` covers CPU time; the race also bounds time spent awaiting host SDK calls.
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<never>((_, rej) => { timer = setTimeout(() => { if (!isolate.isDisposed) isolate.dispose(); rej(new Error('timeout exceeded')); }, limits.timeoutMs + 50); });
      const raw = (await Promise.race([script.run(context, { timeout: limits.timeoutMs, promise: true, copy: true }), deadline]).finally(() => clearTimeout(timer))) as string;
      return { ok: true, value: JSON.parse(raw), logs };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, error: /disposed|memory limit/i.test(msg) ? 'memory limit exceeded' : msg, logs };
    } finally {
      if (!isolate.isDisposed) isolate.dispose();
    }
  }
}
