import { BlockList, isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';

/** Every range a server-side request must never reach (loopback, private, link-local, CGNAT, ULA, multicast...). */
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]] as const) blocked.addSubnet(net, bits, 'ipv6');

/** True when `addr` is not a routable public address. IPv4-mapped IPv6 is unwrapped first. */
export function isPrivateAddress(addr: string): boolean {
  let a = addr.replace(/^\[|\]$/g, '').toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped) a = mapped[1]!;
  else if (a.startsWith('::ffff:')) return true; // hex-form mapped address: refuse rather than parse
  const v = isIP(a);
  if (v === 0) return true;
  return blocked.check(a, v === 4 ? 'ipv4' : 'ipv6');
}

export type Resolver = (hostname: string) => Promise<string[]>;
const defaultResolver: Resolver = async (h) => (await lookup(h, { all: true })).map((r) => r.address);

const BLOCKED_NAMES = /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/;

/** Parses and validates the URL text only (no DNS). Cheap enough for save-time validation. */
export function parsePublicUrl(raw: string, opts: { httpsOnly?: boolean } = {}): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('Invalid URL'); }
  if (u.protocol !== 'https:' && (opts.httpsOnly || u.protocol !== 'http:')) throw new Error(opts.httpsOnly ? 'URL must use https' : 'URL must be http(s)');
  if (u.username || u.password) throw new Error('URL must not contain credentials');
  const host = u.hostname.toLowerCase();
  if (BLOCKED_NAMES.test(host.replace(/\.$/, '')) || (isIP(host.replace(/^\[|\]$/g, '')) !== 0 && isPrivateAddress(host))) throw new Error('URL points at a private address');
  return u;
}

/** Resolves the host and returns the first vetted address. Throws when any answer is non-public. */
export async function resolvePublicHost(u: URL, resolve: Resolver = defaultResolver): Promise<string> {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [host] : await resolve(host);
  if (addrs.length === 0) throw new Error('URL host did not resolve');
  if (addrs.some(isPrivateAddress)) throw new Error('URL points at a private address');
  return addrs[0]!;
}

export type SafeFetchOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  maxBytes?: number;
  httpsOnly?: boolean;
  resolve?: Resolver;
};

/**
 * Fetch for URLs a tenant controls. Validates the URL, resolves DNS once, refuses private answers and then
 * connects to that exact address, so a second (rebinding) lookup cannot change the destination. Redirects
 * are never followed: a 3xx is returned as is.
 */
export async function safeFetch(rawUrl: string, opts: SafeFetchOptions = {}): Promise<Response> {
  const u = parsePublicUrl(rawUrl, { httpsOnly: opts.httpsOnly });
  const ip = await resolvePublicHost(u, opts.resolve);
  const mod = u.protocol === 'https:' ? https : http;
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  return new Promise<Response>((resolveP, reject) => {
    const req = mod.request(u, {
      method: opts.method ?? 'GET',
      headers: opts.headers,
      timeout: opts.timeoutMs ?? 10_000,
      // Pin the connection to the vetted address; TLS still verifies the original hostname via servername.
      lookup: (_h, _o, cb) => (_o as { all?: boolean }).all ? (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: ip, family: isIP(ip) }]) : cb(null, ip, isIP(ip)),
      servername: isIP(u.hostname) ? undefined : u.hostname,
    }, (res) => {
      const chunks: Buffer[] = [];
      let n = 0;
      res.on('data', (c: Buffer) => {
        n += c.length;
        if (n > maxBytes) { req.destroy(new Error('Response too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) headers.append(k, x);
        const status = res.statusCode ?? 0;
        const nullBody = status === 204 || status === 205 || status === 304;
        resolveP(new Response(nullBody ? null : Buffer.concat(chunks), { status, headers }));
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}
