import { createHmac, timingSafeEqual } from 'node:crypto';

export type UnsubscribePayload = { t: string; e: string; d?: string; topic?: string | null };

/** Signed, non-expiring token embedded in every campaign email (links must keep working for years). */
export function signUnsubscribe(secret: string, p: UnsubscribePayload): string {
  const body = Buffer.from(JSON.stringify(p)).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(`unsub:${body}`).digest('base64url')}`;
}

export function verifyUnsubscribe(secret: string, token: string): UnsubscribePayload {
  const [body, sig] = token.split('.');
  if (!body || !sig) throw new Error('Invalid unsubscribe link');
  const expected = createHmac('sha256', secret).update(`unsub:${body}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error('Invalid unsubscribe link');
  return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as UnsubscribePayload;
}
