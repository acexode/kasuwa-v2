import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * Signing links carry their own authorisation: `base64url(tenantId:signerId).hmac`. The public routes have no
 * session or tenant header, so the token names the tenant and signer, and the HMAC proves we issued it.
 * Tokens are derived (not stored), so "resend" re-issues the same link; `esign_signer.token_hash` records the
 * hash so a voided envelope can be told apart from a forged token.
 */
const b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64url');
const mac = (secret: string, payload: string): string => createHmac('sha256', secret).update(`esign-link:${payload}`).digest('base64url');

export const signerToken = (secret: string, tenantId: string, signerId: string): string => {
  const payload = b64(`${tenantId}:${signerId}`);
  return `${payload}.${mac(secret, payload)}`;
};

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

const safeEq = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function verifySignerToken(secret: string, token: string): { tenantId: string; signerId: string } | null {
  if (!secret || typeof token !== 'string' || token.length > 400) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !safeEq(sig, mac(secret, payload))) return null;
  const [tenantId, signerId] = Buffer.from(payload, 'base64url').toString('utf8').split(':');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return tenantId && signerId && uuid.test(tenantId) && uuid.test(signerId) ? { tenantId, signerId } : null;
}

export const newOtp = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** OTPs are stored as keyed hashes bound to the signer, so a leaked row cannot be replayed for another signer. */
export const hashOtp = (secret: string, signerId: string, code: string): string => createHmac('sha256', secret).update(`esign-otp:${signerId}:${code}`).digest('hex');
export const otpMatches = (secret: string, signerId: string, code: string, stored: string): boolean => safeEq(hashOtp(secret, signerId, code.trim()), stored);

/** Audit chain: each event commits to the previous hash, so editing or deleting a row breaks every later hash. */
export type ChainInput = { prevHash: string | null; type: string; signerId: string | null; ip: string | null; at: string; detail: unknown };
export const chainHash = (i: ChainInput): string =>
  createHash('sha256').update(JSON.stringify([i.prevHash ?? '', i.type, i.signerId ?? '', i.ip ?? '', i.at, i.detail ?? {}])).digest('hex');

export function verifyChain(events: (ChainInput & { hash: string })[]): { ok: boolean; brokenAt?: number } {
  let prev: string | null = null;
  for (const [i, e] of events.entries()) {
    if (e.prevHash !== prev || chainHash({ ...e, prevHash: prev }) !== e.hash) return { ok: false, brokenAt: i };
    prev = e.hash;
  }
  return { ok: true };
}

export const sha256Hex = (b: Uint8Array | Buffer | string): string => createHash('sha256').update(b).digest('hex');
