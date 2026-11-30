import { describe, expect, it } from 'vitest';
import { attemptDelivery, BACKOFF_SECONDS, buildHeaders, buildTestPayload, TEST_EVENT_TYPE, matchesPattern, MAX_ATTEMPTS, newDelivery, replay, signPayload, verifySignature } from './delivery';

const now = new Date('2026-03-01T00:00:00Z');
const hook = { url: 'https://x.test/h', secret: 's3cret' };

describe('webhook patterns', () => {
  it('matches wildcards', () => {
    expect(matchesPattern('*', 'record.created')).toBe(true);
    expect(matchesPattern('record.*', 'record.created')).toBe(true);
    expect(matchesPattern('record.*', 'workflow.run.failed')).toBe(false);
    expect(matchesPattern('record.created', 'record.created')).toBe(true);
    expect(matchesPattern('record.created', 'record.createdX')).toBe(false);
    expect(matchesPattern('*.updated', 'person.updated')).toBe(true);
    expect(matchesPattern('a.b', 'aXb')).toBe(false);
  });
});

describe('signatures', () => {
  it('signs and verifies, rejecting tampering and replays outside the window', () => {
    const body = '{"a":1}';
    const h = buildHeaders(hook.secret, body, now, 'd1');
    expect(verifySignature(hook.secret, h, body, now)).toBe(true);
    expect(verifySignature(hook.secret, h, '{"a":2}', now)).toBe(false);
    expect(verifySignature('other', h, body, now)).toBe(false);
    expect(verifySignature(hook.secret, h, body, new Date(now.getTime() + 600_000))).toBe(false);
    expect(signPayload('k', 1, 'n', 'b')).toHaveLength(64);
    expect(h['x-kasuwa-nonce']).toBeTruthy();
  });
});

describe('delivery', () => {
  it('delivers on 2xx', async () => {
    const d = await attemptDelivery(newDelivery('w', 'record.created', { id: 1 }), hook, async () => ({ status: 204 }), now);
    expect(d.status).toBe('DELIVERED');
    expect(d.log).toHaveLength(1);
  });
  it('retries with exponential backoff and dead-letters after 8 attempts', async () => {
    const d = newDelivery('w', 'record.created', {});
    const send = async () => ({ status: 500 });
    let prev = 0;
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      await attemptDelivery(d, hook, send, now);
      if (i < MAX_ATTEMPTS) {
        expect(d.status).toBe('RETRYING');
        const delay = (new Date(d.nextAttemptAt!).getTime() - now.getTime()) / 1000;
        expect(delay).toBeGreaterThanOrEqual(BACKOFF_SECONDS[i - 1]! * 0.9);
        expect(delay).toBeLessThanOrEqual(BACKOFF_SECONDS[i - 1]! * 1.1);
        expect(delay).toBeGreaterThan(prev * 0.8);
        prev = delay;
      }
    }
    expect(d.status).toBe('DEAD');
    expect(d.attempts).toBe(8);
    expect(d.nextAttemptAt).toBeUndefined();
  });
  it('treats network errors as failures and recovers; replay makes a fresh delivery', async () => {
    const d = newDelivery('w', 'x.y', { k: 1 });
    await attemptDelivery(d, hook, async () => { throw new Error('ECONNRESET'); }, now);
    expect(d.log[0]!.error).toBe('ECONNRESET');
    await attemptDelivery(d, hook, async () => ({ status: 200 }), now);
    expect(d.status).toBe('DELIVERED');
    const r = replay(d);
    expect(r).toMatchObject({ status: 'PENDING', attempts: 0, payload: { k: 1 } });
    expect(r.id).not.toBe(d.id);
  });
});

describe('test events', () => {
  it('builds a clearly marked sample payload', () => {
    const p = buildTestPayload(now);
    expect(p.test).toBe(true);
    expect(p.message).toMatch(/test event/i);
    expect(p.sample.occurredAt).toBe(now.toISOString());
  });
  it('marks the envelope, signs it and does not retry on failure', async () => {
    let sent: { headers: Record<string, string>; body: string } | undefined;
    const d = newDelivery('w', TEST_EVENT_TYPE, buildTestPayload(now));
    await attemptDelivery(d, hook, async (_u, headers, body) => { sent = { headers, body }; return { status: 500 }; }, now, { retry: false });
    expect(JSON.parse(sent!.body)).toMatchObject({ type: 'webhook.test', test: true, data: { test: true } });
    expect(verifySignature(hook.secret, sent!.headers, sent!.body, now)).toBe(true);
    expect(d.status).toBe('DEAD');
    expect(d.nextAttemptAt).toBeUndefined();
  });
  it('real events carry no test flag', async () => {
    let body = '';
    await attemptDelivery(newDelivery('w', 'deal.won', {}), hook, async (_u, _h, b) => { body = b; return { status: 200 }; }, now);
    expect(JSON.parse(body).test).toBeUndefined();
  });
});
