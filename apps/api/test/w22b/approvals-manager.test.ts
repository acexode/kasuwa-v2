import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W22B Approvals');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

describe('approval step "manager of the submitter"', () => {
  it('goes to the lead of the submitter\'s team, and to the owner when the submitter has no team lead', async () => {
    const submitter = await addMember(app, t, { role: 'Admin' });
    const lead = await addMember(app, t, { role: 'Admin' });
    const S = api(app, submitter.token, t.slug);
    const proc = await A.post('/approval-processes', { object: 'company', name: 'Manager sign-off', steps: [{ id: 's1', approvers: [{ type: 'manager' }] }] });
    expect(proc.status, JSON.stringify(proc.body)).toBe(201);

    // No team yet: the workspace owner (first member) decides.
    const c1 = (await A.post('/records/company', { name: 'No team Ltd' })).body.data.id as string;
    expect((await S.post(`/records/company/${c1}/submit-approval`, { processId: proc.body.data.id })).status).toBe(201);
    const inbox = async (who: ReturnType<typeof api>) => ((await who.get('/approvals/inbox')).body.data as { recordId: string }[]).map((i) => i.recordId);
    expect(await inbox(A)).toContain(c1);
    expect(await inbox(api(app, lead.token, t.slug))).not.toContain(c1);

    // With a team and a lead, the lead decides.
    const team = await A.post('/teams', { name: 'Sales' });
    expect(team.status).toBe(201);
    const db = app.get(DbService);
    await db.withTenantTx(systemContext(t.tenantId), async (tx) => {
      await tx.execute(sql`insert into team_member (tenant_id, team_id, user_id, role) values (${t.tenantId}, ${team.body.data.id}, ${submitter.userId}, 'member'), (${t.tenantId}, ${team.body.data.id}, ${lead.userId}, 'lead')`);
    });
    const c2 = (await A.post('/records/company', { name: 'Team Ltd' })).body.data.id as string;
    expect((await S.post(`/records/company/${c2}/submit-approval`, { processId: proc.body.data.id })).status).toBe(201);
    expect(await inbox(api(app, lead.token, t.slug))).toContain(c2);
    expect(await inbox(A)).not.toContain(c2);
  });
});
