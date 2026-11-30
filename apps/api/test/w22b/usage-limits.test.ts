import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CampaignsService } from '../../src/modules/campaigns/campaigns.service';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W22B Limits');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

describe('usage limits are enforced', () => {
  it('stops invitations at the seat limit (members plus open invitations)', async () => {
    const roles = await A.get('/roles');
    const roleId = roles.body.data[0].id as string;
    expect((await A.put('/usage/limits', { kind: 'stock', metric: 'seats', subjectType: 'tenant', maxValue: 2 })).status).toBe(200);
    expect((await A.post('/invitations', { email: 'one@example.net', roleId })).status).toBe(201);
    const over = await A.post('/invitations', { email: 'two@example.net', roleId });
    expect(over.status).toBe(409);
    expect(JSON.stringify(over.body)).toContain('seat limit');
  });

  it('holds campaign email back once the email_sent quota is used up', async () => {
    expect((await A.put('/usage/limits', { kind: 'quota', metric: 'email_sent', subjectType: 'tenant', windowUnit: 'day', maxValue: 1 })).status).toBe(200);
    const list = await A.post('/campaigns/lists', { name: 'Quota list' });
    await A.post(`/campaigns/lists/${list.body.data.id}/members`, { members: [{ email: 'a@example.net' }, { email: 'b@example.net' }] });
    const c = await A.post('/campaigns', { name: 'Quota', subject: 'Hi', bodyHtml: '<p>Hi</p>', fromEmail: 'news@example.com', listId: list.body.data.id });
    expect((await A.post(`/campaigns/${c.body.data.id}/schedule`, {})).status).toBe(201);
    const svc = app.get(CampaignsService);
    expect(await svc.sendTick(t.tenantId)).toMatchObject({ sent: 1, failed: 0, completed: 0 });
    // Still within the same day: the second email stays queued rather than being dropped.
    expect(await svc.sendTick(t.tenantId)).toMatchObject({ sent: 0, failed: 0, completed: 0 });
    const stats = await A.get(`/campaigns/${c.body.data.id}`);
    expect(JSON.stringify(stats.body)).toContain('queued');
  });
});
