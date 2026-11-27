import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

/** Directory for generated and uploaded files. Override with KASUWA_DATA_DIR (a shared volume in production). */
export function dataDir(): string {
  return resolve(process.env.KASUWA_DATA_DIR ?? join(tmpdir(), 'kasuwa-data'));
}

export async function tenantDir(tenantId: string, kind: 'exports' | 'imports' | 'reports'): Promise<string> {
  const dir = join(dataDir(), tenantId, kind);
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Rejects stored paths that escape the data directory. */
export function assertInsideDataDir(path: string): string {
  const full = resolve(path);
  const root = dataDir() + sep;
  if (!full.startsWith(root)) throw new Error('Path outside the data directory');
  return full;
}

const secret = () => process.env.ENCRYPTION_KEY ?? 'dev-only-signing-secret';

/** Signed, expiring download token bound to a tenant and a resource id (links work without an auth header). */
export function signDownload(tenantId: string, resourceId: string, ttlSeconds = 15 * 60, now = Date.now()): { exp: number; sig: string } {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  const sig = createHmac('sha256', secret()).update(`${tenantId}.${resourceId}.${exp}`).digest('base64url');
  return { exp, sig };
}

export function verifyDownload(tenantId: string, resourceId: string, exp: number, sig: string, now = Date.now()): boolean {
  if (!Number.isFinite(exp) || exp * 1000 < now) return false;
  const want = createHmac('sha256', secret()).update(`${tenantId}.${resourceId}.${exp}`).digest();
  let got: Buffer;
  try {
    got = Buffer.from(sig, 'base64url');
  } catch {
    return false;
  }
  return got.length === want.length && timingSafeEqual(got, want);
}
