import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { addMember, api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let dbs: DbService;
let a: TestTenant;
let b: TestTenant;
let A: ReturnType<typeof api>;
let B: ReturnType<typeof api>;
let M: ReturnType<typeof api>;
let member: { token: string; memberId: string };

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  a = await signup(app, 'W24B Alpha');
  b = await signup(app, 'W24B Bravo');
  A = api(app, a.token, a.slug);
  B = api(app, b.token, b.slug);
  member = await addMember(app, a, { role: 'Member' });
  M = api(app, member.token, a.slug);
});
afterAll(async () => {
  await app?.close();
});

describe('shared inbox list', () => {
  it('lists the workspace inboxes and hides the forwarding address from members who cannot manage accounts', async () => {
    const made = await A.post('/shared-inboxes', { teamAddress: 'sales@alpha.test', name: 'Sales enquiries' });
    expect(made.status).toBe(201);
    const admin = (await A.get('/shared-inboxes')).body.data as { channelId: string; name: string; teamAddress: string; inboundAddress: string | null; unread: number; lastMessageAt: string | null }[];
    expect(admin).toHaveLength(1);
    expect(admin[0]).toMatchObject({ channelId: made.body.data.channelId, name: 'Sales enquiries', teamAddress: 'sales@alpha.test', unread: 0, lastMessageAt: null });
    expect(admin[0]!.inboundAddress).toBe(made.body.data.inboundAddress);

    const plain = await M.get('/shared-inboxes');
    expect(plain.status).toBe(200);
    expect(plain.body.data).toHaveLength(1);
    expect(plain.body.data[0].inboundAddress).toBeNull();
    // Creating still needs the flag.
    expect((await M.post('/shared-inboxes', { teamAddress: 'x@alpha.test' })).status).toBe(403);
  });

  it('never shows another workspace its inboxes', async () => {
    expect((await B.get('/shared-inboxes')).body.data).toEqual([]);
  });
});

describe('routing profile load', () => {
  it('reports the conversations the agent holds, by channel', async () => {
    const before = (await A.get('/routing/me')).body.data;
    expect(before.openConversations).toBe(0);
    expect(before.openByChannel).toEqual({});
    await dbs.withTenantTx(systemContext(a.tenantId), async (tx) => {
      for (const [channel, status] of [['WHATSAPP', 'OPEN'], ['WHATSAPP', 'OPEN'], ['SMS', 'OPEN'], ['SMS', 'DONE']] as const) {
        await tx.execute(sql`insert into conversation (tenant_id, channel, status, assignee_id, last_message_at) values (${a.tenantId}, ${channel}, ${status}, ${a.memberId}, now())`);
      }
    });
    const mine = (await A.get('/routing/me')).body.data;
    expect(mine.openConversations).toBe(3);
    expect(mine.openByChannel).toEqual({ WHATSAPP: 2, SMS: 1 });
    // Someone else's load is their own.
    expect((await M.get('/routing/me')).body.data.openConversations).toBe(0);
  });
});

describe('ticket assignees', () => {
  it('lists every member with the tickets they hold', async () => {
    const t = await A.post('/tickets', { subject: 'Router offline', assigneeId: a.memberId });
    expect(t.status).toBe(201);
    const list = (await A.get('/service/assignees')).body.data as { memberId: string; name: string; openTickets: number }[];
    expect(list.find((m) => m.memberId === a.memberId)!.openTickets).toBe(1);
    expect(list.find((m) => m.memberId === member.memberId)!.openTickets).toBe(0);
    // A closed ticket stops counting.
    expect((await A.patch(`/records/ticket/${t.body.data.id}`, { status: 'closed' })).status).toBe(200);
    const after = (await A.get('/service/assignees')).body.data as { memberId: string; openTickets: number }[];
    expect(after.find((m) => m.memberId === a.memberId)!.openTickets).toBe(0);
  });

  it('stays inside the workspace', async () => {
    const other = (await B.get('/service/assignees')).body.data as { memberId: string }[];
    expect(other.map((m) => m.memberId)).toEqual([b.memberId]);
  });
});
