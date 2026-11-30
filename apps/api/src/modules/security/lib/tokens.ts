import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// API keys look like `ksw_<prefix>_<secret>`; only a hash of the secret is stored.
export const API_KEY_PREFIX = 'ksw';

export function generateApiKey(): { token: string; prefix: string; secretHash: string } {
  const prefix = randomBytes(6).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  return { token: `${API_KEY_PREFIX}_${prefix}_${secret}`, prefix, secretHash: sha256(secret) };
}

export function parseApiKey(token: string): { prefix: string; secret: string } | null {
  const m = /^ksw_([0-9a-f]{12})_([A-Za-z0-9_-]{40,})$/.exec(token);
  return m ? { prefix: m[1]!, secret: m[2]! } : null;
}

export const hashPassword = (pw: string): Promise<string> => hash(pw);
export const verifyPassword = (h: string, pw: string): Promise<boolean> => verify(h, pw).catch(() => false);
