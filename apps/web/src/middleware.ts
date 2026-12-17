import { NextResponse, type NextRequest } from 'next/server';
import { frameAncestorsValue, frameKeyFor } from '@/lib/frame-policy';

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; origins: string[] }>();

async function originsFor(kind: string, key: string): Promise<string[]> {
  const id = `${kind}:${key}`;
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.origins;
  const api = process.env.API_URL ?? 'http://localhost:4100';
  let origins: string[] = [];
  try {
    const res = await fetch(`${api}/api/v1/public/frame-origins/${kind}/${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) origins = ((await res.json()) as { data?: { origins?: string[] } }).data?.origins ?? [];
  } catch {
    // The API being unreachable must not open the page to everyone: fall back to "this app only".
  }
  if (cache.size > 500) cache.clear();
  cache.set(id, { at: Date.now(), origins });
  return origins;
}

/** Booking, survey and portal pages may only be framed by this app and the origins in Settings > Workspace > Embed allowlist. */
export async function middleware(req: NextRequest) {
  const k = frameKeyFor(req.nextUrl.pathname);
  // The root layout reads this to trim the message catalog sent to the browser.
  const forward = new Headers(req.headers);
  forward.set('x-kasuwa-path', req.nextUrl.pathname);
  const res = NextResponse.next({ request: { headers: forward } });
  if (k) res.headers.set('content-security-policy', `frame-ancestors ${frameAncestorsValue(await originsFor(k.kind, k.key))}`);
  return res;
}

export const config = { matcher: ['/((?!api/|_next/|.*\\..*).*)'] };
