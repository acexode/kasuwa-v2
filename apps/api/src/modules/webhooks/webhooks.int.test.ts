import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, signup, startApp, type TestTenant } from '../../../test/helpers/app';
import { DbService } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { verifySignature } from './delivery';
import { assertPublicUrl, WebhooksService } from './webhooks.service';

// Integration: "Send test event". Real sender is kept for the SSRF case; a local receiver stands in for a public host otherwise.
let app: NestExpressApplication;
let t: TestTenant;
let a: ReturnType<typeof api>;
let svc: WebhooksService;
let dbs: DbService;
let receiver: Server;
let port = 0;
let status = 200;
const seen: { headers: Record<string, string>; body: string }[] = [];
const realSender = () => svc.sender;
let original: WebhooksService['sender'];

beforeAll(async () => {
  receiver = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { seen.push({ headers: req.headers as Record<string, string>, body }); res.statusCode = status; res.end('ok'); });
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
  port = (receiver.address() as AddressInfo).port;
  app = await startApp();
  t = await signup(app);
  a = api(app, t.token, t.slug);
  svc = app.get(WebhooksService);
  dbs = app.get(DbService);
  original = realSender();
  // Same URL check as production, then redirect the request to the local receiver.
  svc.sender = async (url, headers, body, timeoutMs) => {
    assertPublicUrl(url);
    const res = await fetch(`http://127.0.0.1:${port}/hook`, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    return { status: res.status };
  };
});
afterAll(async () => { await app?.close(); await new Promise((r) => receiver?.close(r)); });

describe('POST /webhooks/:id/test', () => {
  it('sends a signed test event, logs it as a test and reports the result; failures are reported and not retried', async () => {
    const created = (await a.post('/webhooks', { url: 'https://example.com/hook', eventPatterns: ['deal.*'] })).body.data;
    const secret = created.secret as string;

    const ok = await a.post(`/webhooks/${created.id}/test`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data).toMatchObject({ ok: true, status: 200, error: null });
    expect(typeof ok.body.data.durationMs).toBe('number');
    const got = seen[0]!;
    expect(got.headers['x-kasuwa-signature']).toMatch(/^v1=/);
    expect(verifySignature(secret, got.headers, got.body, new Date())).toBe(true);
    expect(JSON.parse(got.body)).toMatchObject({ type: 'webhook.test', test: true });

    status = 500;
    const bad = await a.post(`/webhooks/${created.id}/test`);
    expect(bad.body.data).toMatchObject({ ok: false, status: 500, error: 'http 500' });
    status = 200;

    const rowsOut = (await a.get(`/webhooks/${created.id}/deliveries`)).body.data as { isTest: boolean; eventType: string; status: string; nextAttemptAt: string | null; attempts: number }[];
    expect(rowsOut).toHaveLength(2);
    expect(rowsOut.every((r) => r.isTest && r.eventType === 'webhook.test')).toBe(true);
    const failed = rowsOut.find((r) => r.status === 'DEAD')!;
    expect(failed).toMatchObject({ attempts: 1, nextAttemptAt: null });
    expect(rowsOut.find((r) => r.status === 'DELIVERED')).toBeTruthy();
  });

  it('keeps the URL safety check: a private address is reported as an error, nothing is sent', async () => {
    const created = (await a.post('/webhooks', { url: 'https://example.com/private', eventPatterns: ['*'] })).body.data;
    await dbs.withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`update webhook set url = 'http://127.0.0.1:1/x' where id = ${created.id}`));
    const before = seen.length;
    const prev = svc.sender;
    svc.sender = original;
    try {
      const res = await a.post(`/webhooks/${created.id}/test`);
      expect(res.body.data).toMatchObject({ ok: false, status: null });
      expect(res.body.data.error).toMatch(/not allowed/i);
    } finally { svc.sender = prev; }
    expect(seen.length).toBe(before);
  });

  it('404 for an unknown webhook, 403 without the webhooks permission', async () => {
    expect((await a.post('/webhooks/018f0000-0000-7000-8000-000000000000/test')).status).toBe(404);
    const member = await addMember(app, t, { role: 'Member' });
    const created = (await a.post('/webhooks', { url: 'https://example.com/x', eventPatterns: ['*'] })).body.data;
    expect((await api(app, member.token, t.slug).post(`/webhooks/${created.id}/test`)).status).toBe(403);
  });
});
