import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import type { HostMethod } from '@kasuwa/sdk';

/**
 * The sandbox contract. Anything that can run untrusted function code implements this, so S5's workflow
 * code runner and this one can be unified at merge: swap the implementation, keep the callers.
 */
export type HostCall = (method: HostMethod, args: unknown[]) => Promise<unknown>;

export type LogLine = { level: 'info' | 'warn' | 'error'; message: string; at: number };

export type FunctionRunRequest = {
  /** CommonJS bundle that exports `handler(event, ctx)`. */
  code: string;
  event: unknown;
  context: { tenantId: string; appSlug: string; invocationId: string; variables: Record<string, string> };
  limits: { timeoutMs: number; memoryMb: number };
  /** Hostnames `ctx.fetch` may reach. Empty means no network at all. */
  networkAllowlist: string[];
  host: HostCall;
};

export type FunctionRunResult = {
  ok: boolean;
  result?: unknown;
  error?: string;
  timedOut?: boolean;
  logs: LogLine[];
  durationMs: number;
};

export interface FunctionRuntime {
  run(req: FunctionRunRequest): Promise<FunctionRunResult>;
}

export const FUNCTION_RUNTIME = Symbol('FUNCTION_RUNTIME');

export const MAX_RESULT_BYTES = 1_000_000;
export const MAX_LOG_LINES = 200;

function isPrivateAddress(addr: string): boolean {
  if (isIP(addr) === 4) {
    const [a = 0, b = 0] = addr.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = addr.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:127.') || v.startsWith('::ffff:10.') || v.startsWith('::ffff:192.168.');
}

export type Resolver = (hostname: string) => Promise<string[]>;
const defaultResolver: Resolver = async (h) => (await lookup(h, { all: true })).map((r) => r.address);

/**
 * Decides whether a sandboxed `fetch(url)` may go out: http(s) only, hostname on the allowlist
 * (exact or `*.suffix`), and not resolving to a private or loopback address (SSRF).
 */
export async function assertFetchAllowed(rawUrl: string, allowlist: string[], resolve: Resolver = defaultResolver): Promise<URL> {
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error('Network request blocked: invalid URL'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`Network request blocked: protocol ${url.protocol}`);
  const host = url.hostname.toLowerCase();
  const allowed = allowlist.some((rule) => {
    const r = rule.toLowerCase();
    return r.startsWith('*.') ? host.endsWith(r.slice(1)) && host.length > r.length - 1 : host === r;
  });
  if (!allowed) throw new Error(`Network request blocked: ${host} is not in the app's network allowlist`);
  const bare = host.replace(/^\[|\]$/g, '');
  const addrs = isIP(bare) ? [bare] : await resolve(bare);
  if (addrs.some(isPrivateAddress)) throw new Error('Network request blocked: private address');
  return url;
}

/** Wraps a host so `fetch` is allowlist-checked and performed here, outside the sandbox. */
export function guardHost(host: HostCall, allowlist: string[], doFetch: typeof fetch = fetch, resolve?: Resolver): HostCall {
  return async (method, args) => {
    if (method !== 'fetch') return host(method, args);
    const [rawUrl, init] = args as [string, { method?: string; headers?: Record<string, string>; body?: string } | undefined];
    const url = await assertFetchAllowed(String(rawUrl), allowlist, resolve);
    const res = await doFetch(url, { method: init?.method, headers: init?.headers, body: init?.body, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    const text = (await res.text()).slice(0, MAX_RESULT_BYTES);
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => { headers[k] = v; });
    return { status: res.status, ok: res.ok, headers, text };
  };
}
