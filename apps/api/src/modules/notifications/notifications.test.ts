import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../core/db/db.service';
import { createTestTenant, dropTestTenant, makeDbService, TestTenant } from '../common/test-fixtures';
import { InMemoryPresence } from './delivery';
import { NotificationService, type EmailChannel, type PushPayload, type PushSender, type PushSubscriptionRow, type WhatsappChannel } from './notifications.service';

class FakePush implements PushSender {
  sent: { subs: PushSubscriptionRow[]; payload: PushPayload }[] = [];
  dead: string[] = [];
  async send(subs: PushSubscriptionRow[], payload: PushPayload): Promise<string[]> {
    this.sent.push({ subs, payload });
    return this.dead;
  }
}

describe('InMemoryPresence', () => {
  it('expires after the ttl', async () => {
    let now = 1000;
    const p = new InMemoryPresence(100, () => now);
    expect(await p.isActive('t', 'm')).toBe(false);
    await p.heartbeat('t', 'm');
    expect(await p.isActive('t', 'm')).toBe(true);
    now += 150;
    expect(await p.isActive('t', 'm')).toBe(false);
  });
});

describe('NotificationService (integration)', () => {
  let dbs: DbService;
  let t: TestTenant;
  let other: TestTenant;
  const push = new FakePush();
  const presence = new InMemoryPresence();
  let svc: NotificationService;

  beforeAll(async () => {
    dbs = makeDbService();
    svc = new NotificationService(dbs, push, presence);
    t = await createTestTenant(dbs, { memberCount: 3 });
    other = await createTestTenant(dbs);
  });
  afterAll(async () => {
    await dropTestTenant(dbs, t.tenantId);
    await dropTestTenant(dbs, other.tenantId);
    await dbs.onApplicationShutdown();
  });

  it('creates, lists, counts and marks read; skips the actor; dedupes', async () => {
    const [a, b] = t.members;
    const out = await svc.notify(t.tenantId, { memberIds: [a!.id, a!.id, b!.id], skipMemberId: b!.id, type: 'mention', title: 'Hi', link: '/x' });
    expect(out).toHaveLength(1);
    expect(await svc.unreadCount(t.ctx(0))).toBe(1);
    expect(await svc.unreadCount(t.ctx(1))).toBe(0);
    await svc.notify(t.tenantId, { memberIds: [a!.id], type: 'task.reminder', title: 'Two' });
    const list = await svc.list(t.ctx(0));
    expect(list.map((n) => n.title)).toEqual(['Two', 'Hi']);
    expect(await svc.markRead(t.ctx(0), [list[0]!.id])).toBe(1);
    expect(await svc.unreadCount(t.ctx(0))).toBe(1);
    expect((await svc.list(t.ctx(0), { unreadOnly: true })).map((n) => n.title)).toEqual(['Hi']);
    expect(await svc.markAllRead(t.ctx(0))).toBe(1);
    expect(await svc.unreadCount(t.ctx(0))).toBe(0);
  });

  it('honours per-type and wildcard preferences', async () => {
    const m = t.members[2]!;
    await svc.setPreference(t.ctx(2), 'marketing', 'in_app', false);
    expect(await svc.notify(t.tenantId, { memberIds: [m.id], type: 'marketing', title: 'x' })).toHaveLength(0);
    expect(await svc.notify(t.tenantId, { memberIds: [m.id], type: 'mention', title: 'y' })).toHaveLength(1);
    await svc.setPreference(t.ctx(2), '*', 'in_app', false);
    await svc.setPreference(t.ctx(2), 'mention', 'in_app', true);
    expect(await svc.notify(t.tenantId, { memberIds: [m.id], type: 'mention', title: 'z' })).toHaveLength(1);
    expect(await svc.notify(t.tenantId, { memberIds: [m.id], type: 'other', title: 'w' })).toHaveLength(0);
    expect((await svc.getPreferences(t.ctx(2))).length).toBe(3);
  });

  it('pushes unless the tab is active, prunes dead subscriptions, respects the web_push preference', async () => {
    const m = t.members[0]!;
    await svc.subscribePush(t.ctx(0), { endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } });
    await svc.notify(t.tenantId, { memberIds: [m.id], type: 'mention', title: 'pushed' });
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0]!.payload.title).toBe('pushed');

    await presence.heartbeat(t.tenantId, m.id);
    await svc.notify(t.tenantId, { memberIds: [m.id], type: 'mention', title: 'suppressed' });
    expect(push.sent).toHaveLength(1);

    const fresh = new InMemoryPresence();
    const svc2 = new NotificationService(dbs, push, fresh);
    const subId = push.sent[0]!.subs[0]!.id;
    push.dead = [subId];
    await svc2.notify(t.tenantId, { memberIds: [m.id], type: 'mention', title: 'prunes' });
    expect(push.sent).toHaveLength(2);
    push.dead = [];
    await svc2.notify(t.tenantId, { memberIds: [m.id], type: 'mention', title: 'no subs left' });
    expect(push.sent).toHaveLength(2);
    await svc2.subscribePush(t.ctx(0), { endpoint: 'https://push.example/2', keys: { p256dh: 'p', auth: 'a' } });
    await svc2.setPreference(t.ctx(0), 'mention', 'web_push', false);
    await svc2.notify(t.tenantId, { memberIds: [m.id], type: 'mention', title: 'pref off' });
    expect(push.sent).toHaveLength(2);
  });

  it('holds push back during the member quiet hours, and lets urgent approvals through', async () => {
    const m = t.members[1]!;
    await svc.subscribePush(t.ctx(1), { endpoint: 'https://push.example/quiet', keys: { p256dh: 'p', auth: 'a' } });
    await dbs.withGlobalTx((tx) => tx.execute(sql`update "user" set preferences = ${JSON.stringify({ notifications: { quiet: { on: true, from: '00:00', to: '23:59', urgent: true } } })}::jsonb where id = ${m.userId}`));
    const before = push.sent.length;
    await svc.notify(t.tenantId, { memberIds: [m.id], type: 'mention', title: 'held' });
    expect(push.sent).toHaveLength(before);
    await svc.notify(t.tenantId, { memberIds: [m.id], type: 'approval.requested', title: 'urgent' });
    expect(push.sent).toHaveLength(before + 1);
  });

  it('is tenant isolated', async () => {
    expect(await svc.list(other.ctx(0))).toEqual([]);
  });
});

describe('forecast lock reminders by email and WhatsApp (integration)', () => {
  let dbs: DbService;
  let t: TestTenant;
  const emailed: string[] = [];
  const whatsapped: string[] = [];
  const email: EmailChannel = { send: async (_t, m) => { emailed.push(m); } };
  const whatsapp: WhatsappChannel = { send: async (_t, m) => { whatsapped.push(m); } };
  let svc: NotificationService;

  beforeAll(async () => {
    dbs = makeDbService();
    svc = new NotificationService(dbs, undefined, undefined, email, whatsapp);
    t = await createTestTenant(dbs, { memberCount: 2 });
  });
  afterAll(async () => {
    await dropTestTenant(dbs, t.tenantId);
    await dbs.onApplicationShutdown();
  });

  it('goes out on both channels by default, and leaves other types on in-app and push only', async () => {
    const [a, b] = t.members;
    await svc.notify(t.tenantId, { memberIds: [a!.id, b!.id], type: 'forecast.lock_reminder', title: 'Submit' });
    expect([...emailed].sort()).toEqual([a!.id, b!.id].sort());
    expect([...whatsapped].sort()).toEqual([a!.id, b!.id].sort());
    emailed.length = 0;
    whatsapped.length = 0;
    await svc.notify(t.tenantId, { memberIds: [a!.id], type: 'mention', title: 'Hi' });
    expect(emailed).toEqual([]);
    expect(whatsapped).toEqual([]);
  });

  it('lets a member turn either channel off for this type only', async () => {
    const [a, b] = t.members;
    emailed.length = 0;
    whatsapped.length = 0;
    await svc.setPreference(t.ctx(0), 'forecast.lock_reminder', 'whatsapp', false);
    await svc.setPreference(t.ctx(1), 'forecast.lock_reminder', 'email', false);
    await svc.notify(t.tenantId, { memberIds: [a!.id, b!.id], type: 'forecast.lock_reminder', title: 'Submit' });
    expect(emailed).toEqual([a!.id]);
    expect(whatsapped).toEqual([b!.id]);
  });

  it('keeps delivering the other channel when one fails', async () => {
    const failing = new NotificationService(dbs, undefined, undefined, { send: async () => { throw new Error('smtp down'); } }, whatsapp);
    await failing.setPreference(t.ctx(1), 'forecast.lock_reminder', 'email', true);
    whatsapped.length = 0;
    await failing.notify(t.tenantId, { memberIds: [t.members[1]!.id], type: 'forecast.lock_reminder', title: 'Submit' });
    expect(whatsapped).toEqual([t.members[1]!.id]);
  });
});
