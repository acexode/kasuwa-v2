import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalJson } from './number';

export const SIGNATURE_HEADER = 'x-kasuwa-signature';
const TOLERANCE_SECONDS = 300;

/** Header value `t=<unix seconds>,v1=<hex hmac-sha256 of "<t>.<canonical json body>">`. */
export function signWebhook(secret: string, body: unknown, at = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac('sha256', secret).update(`${at}.${canonicalJson(body)}`).digest('hex');
  return `t=${at},v1=${mac}`;
}

export function verifyWebhook(secret: string, header: string | undefined, body: unknown, now = Math.floor(Date.now() / 1000)): boolean {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=', 2) as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now - t) > TOLERANCE_SECONDS || !parts.v1) return false;
  const want = Buffer.from(createHmac('sha256', secret).update(`${t}.${canonicalJson(body)}`).digest('hex'));
  const got = Buffer.from(parts.v1);
  return got.length === want.length && timingSafeEqual(got, want);
}
