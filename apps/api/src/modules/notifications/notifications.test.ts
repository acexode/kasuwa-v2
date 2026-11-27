import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../core/db/db.service';
import { createTestTenant, dropTestTenant, makeDbService, TestTenant } from '../common/test-fixtures';
import { InMemoryPresence } from './delivery';
import { NotificationService, type PushPayload, type PushSender, type PushSubscriptionRow } from './notifications.service';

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

  it('is tenant isolated', async () => {
    expect(await svc.list(other.ctx(0))).toEqual([]);
  });
});
