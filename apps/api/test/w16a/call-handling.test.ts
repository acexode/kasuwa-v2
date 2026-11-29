import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, rows } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import type { ProviderEvent } from '../../src/modules/telephony/provider';
import { signWebhook } from '../../src/modules/telephony/webhook-signature';
import { api, rand, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let dbs: DbService;
let a: TestTenant;
let A: ReturnType<typeof api>;
let connId = '';
let secret = '';
const tag = rand(3);
let seq = 0;
const at = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const ev = (e: Record<string, unknown>): ProviderEvent => ({ eventId: `w16-${tag}-${++seq}`, at: new Date().toISOString(), ...e }) as unknown as ProviderEvent;
const hook = (events: ProviderEvent[]) => {
  const body = { events };
  return request(app.getHttpServer()).post(`/api/v1/telephony/webhooks/${a.tenantId}/${connId}`).set('x-kasuwa-signature', signWebhook(secret, body)).send(body);
};
const callByExt = async (ext: string) =>
  (await dbs.withTenantTx(systemContext(a.tenantId), (tx) => rows<{ queue: string | null; carrier: string | null; wrap_seconds: number | null }>(tx, sql`select queue, carrier, wrap_seconds from call_record where external_call_id = ${ext}`)))[0]!;

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  a = await signup(app, 'W16A Alpha');
  A = api(app, a.token, a.slug);
  const c = await A.post('/telephony/connections', { provider: 'fake', name: 'Fake', isDefault: true });
  connId = c.body.data.id;
  secret = c.body.data.webhookSecret;
});
afterAll(async () => {
  await app?.close();
});

describe('call queue, carrier and wrap time', () => {
  it('takes what the platform sends and keeps it', async () => {
    const res = await hook([
      ev({ kind: 'call.ringing', externalCallId: 'w16-1', direction: 'INBOUND', from: '+2348031234567', to: '+2347000000001', campaign: 'c-1', queue: 'Billing', carrier: 'Glo', at: at(60) }),
      ev({ kind: 'call.answered', externalCallId: 'w16-1', at: at(50) }),
      ev({ kind: 'call.ended', externalCallId: 'w16-1', wrapSeconds: 44, at: at(10) }),
    ]);
    expect(res.status).toBe(200);
    expect(await callByExt('w16-1')).toMatchObject({ queue: 'Billing', carrier: 'Glo', wrap_seconds: 44 });
  });

  it('derives the carrier from the number, the queue from the routing queue, and wrap from hang-up to disposition', async () => {
    await hook([
      ev({ kind: 'call.ringing', externalCallId: 'w16-2', direction: 'INBOUND', from: '08031234567', to: '+2347000000001', campaign: 'Support', at: at(100) }),
      ev({ kind: 'call.answered', externalCallId: 'w16-2', at: at(90) }),
      ev({ kind: 'call.ended', externalCallId: 'w16-2', at: at(60) }),
      ev({ kind: 'call.dispositioned', externalCallId: 'w16-2', dispositionCode: 'RESOLVED', at: at(20) }),
    ]);
    expect(await callByExt('w16-2')).toMatchObject({ queue: 'Support', carrier: 'MTN', wrap_seconds: 40 });
  });

  it('shows them on the Calls screen and filters by queue', async () => {
    const d = (await A.get('/telephony/calls/overview?range=today')).body.data;
    expect(d.rows.map((r: { queue: string }) => r.queue).sort()).toEqual(['Billing', 'Support']);
    expect(d.rows.some((r: { carrier: string; wrapSeconds: number }) => r.carrier === 'Glo' && r.wrapSeconds === 44)).toBe(true);
    expect(d.stats.avgWrapSeconds).toBe(42);
    expect((await A.get('/telephony/calls/overview?range=today&queue=Billing')).body.data.rows).toHaveLength(1);
  });
});

describe('queue, network and wrap time as call fields (W16-C)', () => {
  it('are read-only standard fields on the call object', async () => {
    const obj = (await A.get('/metadata/objects')).body.data.find((o: { apiName: string }) => o.apiName === 'call');
    const fields = (await A.get(`/metadata/objects/${obj.id}/fields`)).body.data as { apiName: string; isSystem: boolean; settings: Record<string, unknown> }[];
    for (const n of ['queue', 'carrier', 'wrapSeconds']) {
      expect(fields.find((f) => f.apiName === n), n).toMatchObject({ isSystem: true, settings: expect.objectContaining({ readOnly: true }) });
    }
  });

  it('show on the call record and cannot be written through the records API', async () => {
    const id = (await dbs.withTenantTx(systemContext(a.tenantId), (tx) => rows<{ id: string }>(tx, sql`select id from call_record where external_call_id = 'w16-1'`)))[0]!.id;
    const rec = (await A.get(`/records/call/${id}`)).body.data;
    expect(rec).toMatchObject({ queue: 'Billing', carrier: 'Glo', wrapSeconds: 44 });
    for (const patch of [{ queue: 'Sales' }, { carrier: 'MTN' }, { wrapSeconds: 5 }]) {
      const r = await A.patch(`/records/call/${id}`, patch);
      expect(r.status, JSON.stringify(patch)).toBe(400);
    }
    expect((await A.patch(`/records/call/${id}`, { notes: 'still editable' })).status).toBe(200);
    expect((await A.get(`/records/call/${id}`)).body.data).toMatchObject({ queue: 'Billing', carrier: 'Glo', wrapSeconds: 44 });
  });
});
