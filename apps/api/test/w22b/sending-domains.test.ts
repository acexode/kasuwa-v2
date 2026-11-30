import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W22B Domains');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

const campaign = async (fromEmail: string) => {
  const list = await A.post('/campaigns/lists', { name: `L ${fromEmail}` });
  await A.post(`/campaigns/lists/${list.body.data.id}/members`, { members: [{ email: 'r1@example.net' }] });
  const c = await A.post('/campaigns', { name: 'C', subject: 'Hi', bodyHtml: '<p>Hi</p>', fromEmail, listId: list.body.data.id });
  expect(c.status).toBe(201);
  return c.body.data.id as string;
};

describe('sending domains gate campaigns', () => {
  it('allows any sender while no domain is registered', async () => {
    const id = await campaign('news@anywhere.example');
    expect((await A.post(`/campaigns/${id}/schedule`, {})).status).toBe(201);
  });

  it('blocks senders on unverified or unregistered domains once a domain exists, and allows verified ones', async () => {
    const dom = await A.post('/sending-domains', { domain: 'send.acme.example' });
    expect(dom.status).toBe(201);
    const pending = await campaign('news@send.acme.example');
    const r = await A.post(`/campaigns/${pending}/schedule`, {});
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('sender_domain_not_verified');
    const other = await campaign('news@elsewhere.example');
    expect((await A.post(`/campaigns/${other}/schedule`, {})).status).toBe(400);

    await app.get(DbService).withTenantTx(systemContext(t.tenantId), (tx) => tx.execute(sql`update sending_domain set status = 'verified' where domain = 'send.acme.example'`));
    expect((await A.post(`/campaigns/${pending}/schedule`, {})).status).toBe(201);
    expect((await A.post(`/campaigns/${other}/schedule`, {})).status).toBe(400);
  });
});
