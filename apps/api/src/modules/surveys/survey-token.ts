import { createHmac, timingSafeEqual } from 'node:crypto';

export type SurveyTokenPayload = { t: string; i: string };

/** Signed link token. Expiry lives on the invite row so it can be extended or revoked without reissuing links. */
export function signSurveyToken(secret: string, p: SurveyTokenPayload): string {
  const body = Buffer.from(JSON.stringify(p)).toString('base64url');
  return `${body}.${createHmac('sha256', secret).update(`survey:${body}`).digest('base64url')}`;
}

export function verifySurveyToken(secret: string, token: string): SurveyTokenPayload | null {
  const [body, sig] = token.split('.');
  if (!body || !sig || !secret) return null;
  const expected = createHmac('sha256', secret).update(`survey:${body}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SurveyTokenPayload;
    return typeof p.t === 'string' && typeof p.i === 'string' ? p : null;
  } catch {
    return null;
  }
}
