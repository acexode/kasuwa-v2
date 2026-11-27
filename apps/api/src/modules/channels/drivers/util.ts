import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FetchFn, RawWebhook } from '../spi';

export const defaultFetch: FetchFn = (url, init) => fetch(url, init) as ReturnType<FetchFn>;

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Meta's `X-Hub-Signature-256: sha256=<hex hmac of the raw body keyed by the app secret>`. */
export function verifyMetaSignature(req: RawWebhook, appSecret: string | undefined): boolean {
  const header = req.headers['x-hub-signature-256'];
  if (!appSecret || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(req.rawBody).digest('hex');
  return safeEqual(header.slice(7), expected);
}

/** Form-encoded bodies (Twilio, Africa's Talking) are parsed from the raw text so the signature base stays exact. */
export function formBody(req: RawWebhook): Record<string, string> {
  if (req.body && typeof req.body === 'object' && Object.keys(req.body as object).length && !req.rawBody) return req.body as Record<string, string>;
  return Object.fromEntries(new URLSearchParams(req.rawBody));
}

export const isoFromEpoch = (s: string | number | undefined): string => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : new Date().toISOString();
};

export async function readJson(res: Awaited<ReturnType<FetchFn>>): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { raw: text };
  }
}
