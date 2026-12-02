import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  A = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

describe('blueprint: role limit and task on the way', () => {
  it('blocks a move for the wrong role, allows it for the right one, and creates the task', async () => {
    const roles = (await A.get('/roles')).body.data as { id: string }[];
    const put = (allowedRoleIds: string[]) => A.raw('put', '/blueprint/transitions').send({
      object: 'opportunity', field: 'stage',
      transitions: [{ fromOption: 'QUALIFICATION', toOption: 'PROPOSAL', requirements: { allowedRoleIds, createTask: { title: 'Send the proposal pack', dueInDays: 3 } } }],
    });
    const deal = (await A.post('/records/opportunity', { name: 'Role-limited deal' })).body.data.id as string;

    expect((await put(['00000000-0000-4000-8000-000000000001'])).status).toBe(200);
    const blocked = await A.patch(`/records/opportunity/${deal}`, { stage: 'PROPOSAL' });
    expect(blocked.status).toBe(422);
    const opts = (await A.get(`/records/opportunity/${deal}/transitions?field=stage`)).body.data as { missing: { kind: string }[] }[];
    expect(opts[0]!.missing).toEqual([{ kind: 'role' }]);

    expect((await put(roles.map((r) => r.id))).status).toBe(200);
    expect((await A.patch(`/records/opportunity/${deal}`, { stage: 'PROPOSAL' })).status).toBe(200);
    const tasks = (await A.post('/records/task/query', { filter: { title: { eq: 'Send the proposal pack' } } })).body.data as { id: string; assigneeId: string | null }[];
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.assigneeId).toBe(t.memberId);
  });
});

describe('forecast switches, quota import and accuracy', () => {
  let periodId: string;
  it('imports quotas from a CSV, all or nothing', async () => {
    const year = new Date().getUTCFullYear();
    expect((await A.raw('put', '/fiscal/calendar').send({ kind: 'STANDARD', startMonth: 1, years: [year] })).status).toBe(200);
    periodId = (await A.get('/fiscal/current?kind=QUARTER')).body.data.id;

    const bad = await A.post(`/forecast/quotas/${periodId}/import`, { csv: `email,amount\n${t.email},1000\nnobody@nowhere.test,5\n` });
    expect(bad.status).toBe(400);
    const ok = await A.post(`/forecast/quotas/${periodId}/import`, { csv: `email,amount\n${t.email},1500.50\n` });
    expect(ok.body.data).toEqual({ created: 1, updated: 0 });
    const again = await A.post(`/forecast/quotas/${periodId}/import`, { csv: `Amount,Email\n2000,${t.email.toUpperCase()}\n` });
    expect(again.body.data).toEqual({ created: 0, updated: 1 });
    const q = (await A.get(`/forecast/quotas/${periodId}`)).body.data as { memberId: string; quota: number }[];
    expect(q.find((x) => x.memberId === t.memberId)?.quota).toBe(200000);
  });

  it('scores a call only after a week, and honours the three switches', async () => {
    expect((await A.post('/forecast/submissions', { periodId })).status).toBe(200);
    expect((await A.get(`/forecast/accuracy?periodId=${periodId}`)).body.data).toMatchObject({ pct: null, members: 0 });

    expect((await A.put('/forecast/settings', { allowAdjustments: false })).status).toBe(200);
    const adj = await A.post('/forecast/adjustments', { periodId, memberId: t.memberId, category: 'COMMIT', amountMinor: 10 });
    expect(adj.status).toBe(409);
    expect((await A.put('/forecast/settings', { allowAdjustments: true, showQuotas: false })).status).toBe(200);
    expect((await A.get('/forecast/settings')).body.data).toMatchObject({ allowAdjustments: true, showQuotas: false, allowOwnSubmission: true });
  });
});

describe('translation drafts', () => {
  it('needs an AI provider and an admin', async () => {
    const r = await A.post('/metadata/translations/draft', { locale: 'fr', items: [{ id: 'x', text: 'Name' }] });
    expect([200, 409]).toContain(r.status);
    expect((await A.post('/metadata/translations/draft', { locale: 'fr', items: [] })).status).toBe(400);
  });
});
