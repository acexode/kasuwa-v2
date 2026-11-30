import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const MAX_ATTEMPTS = 8;
/** Seconds before attempt n+1 (index n-1). ~ 10s, 30s, 2m, 10m, 30m, 2h, 6h. */
export const BACKOFF_SECONDS = [10, 30, 120, 600, 1800, 7200, 21600];

/** `record.*`, `record.created`, `*`, `contact.*.updated`: `*` matches one or more segments. */
export function matchesPattern(pattern: string, eventType: string): boolean {
  if (pattern === '*') return true;
  const re = new RegExp(`^${pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`);
  return re.test(eventType);
}

export function signPayload(secret: string, timestamp: number, nonce: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${nonce}.${body}`).digest('hex');
}

export function buildHeaders(secret: string, body: string, now: Date, deliveryId: string): Record<string, string> {
  const timestamp = Math.floor(now.getTime() / 1000);
  const nonce = randomUUID();
  return {
    'content-type': 'application/json',
    'x-kasuwa-delivery': deliveryId,
    'x-kasuwa-timestamp': String(timestamp),
    'x-kasuwa-nonce': nonce,
    'x-kasuwa-signature': `v1=${signPayload(secret, timestamp, nonce, body)}`,
  };
}

/** For receivers (and our own tests): constant-time check with a replay window. */
export function verifySignature(secret: string, headers: Record<string, string>, body: string, now: Date, toleranceSeconds = 300): boolean {
  const ts = Number(headers['x-kasuwa-timestamp']);
  const nonce = headers['x-kasuwa-nonce'];
  const sig = headers['x-kasuwa-signature']?.replace(/^v1=/, '');
  if (!Number.isFinite(ts) || !nonce || !sig) return false;
  if (Math.abs(now.getTime() / 1000 - ts) > toleranceSeconds) return false;
  const expected = Buffer.from(signPayload(secret, ts, nonce, body), 'hex');
  const given = Buffer.from(sig, 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export type DeliveryStatus = 'PENDING' | 'DELIVERED' | 'RETRYING' | 'DEAD';
export type Delivery = {
  id: string;
  webhookId: string;
  eventType: string;
  payload: unknown;
  status: DeliveryStatus;
  attempts: number;
  nextAttemptAt?: string;
  log: { at: string; attempt: number; status?: number; error?: string; durationMs: number }[];
};

/** Event type of the sample sent from Settings. Real events never use it (the fan-out skips `webhook.*`). */
export const TEST_EVENT_TYPE = 'webhook.test';
export const TEST_TIMEOUT_MS = 10_000;

export function buildTestPayload(now: Date): { test: true; message: string; sample: Record<string, unknown> } {
  return {
    test: true,
    message: 'This is a test event sent from Kasuwa settings. It does not describe a real change.',
    sample: { object: 'deal', recordId: '00000000-0000-0000-0000-000000000000', name: 'Sample deal', amount: 250000, currency: 'NGN', occurredAt: now.toISOString() },
  };
}

export type AttemptOptions = { timeoutMs?: number; retry?: boolean };

export type Sender = (url: string, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<{ status: number }>;

export function newDelivery(webhookId: string, eventType: string, payload: unknown): Delivery {
  return { id: randomUUID(), webhookId, eventType, payload, status: 'PENDING', attempts: 0, log: [] };
}

/** One attempt. 2xx = delivered; anything else retries with backoff until MAX_ATTEMPTS, then DEAD (dead-letter). */
export async function attemptDelivery(d: Delivery, hook: { url: string; secret: string }, send: Sender, now: Date, opts: AttemptOptions = {}): Promise<Delivery> {
  const isTest = d.eventType === TEST_EVENT_TYPE;
  const body = JSON.stringify({ id: d.id, type: d.eventType, createdAt: now.toISOString(), ...(isTest ? { test: true } : {}), data: d.payload });
  const started = Date.now();
  d.attempts += 1;
  let status: number | undefined;
  let error: string | undefined;
  try {
    ({ status } = await send(hook.url, buildHeaders(hook.secret, body, now, d.id), body, opts.timeoutMs ?? 10_000));
    if (status < 200 || status >= 300) error = `http ${status}`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  d.log.push({ at: now.toISOString(), attempt: d.attempts, status, error, durationMs: Date.now() - started });
  if (!error) {
    d.status = 'DELIVERED';
    d.nextAttemptAt = undefined;
  } else if (opts.retry === false || d.attempts >= MAX_ATTEMPTS) {
    d.status = 'DEAD';
    d.nextAttemptAt = undefined;
  } else {
    d.status = 'RETRYING';
    const base = BACKOFF_SECONDS[d.attempts - 1] ?? 21600;
    const jitter = 1 + (Math.random() - 0.5) * 0.2;
    d.nextAttemptAt = new Date(now.getTime() + base * 1000 * jitter).toISOString();
  }
  return d;
}

/** Replay creates a fresh delivery of the same payload so the original log is preserved. */
export function replay(d: Delivery): Delivery {
  return newDelivery(d.webhookId, d.eventType, d.payload);
}
