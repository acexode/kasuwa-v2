import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../../core/db/db.service';
import { createTestTenant, dropTestTenant, makeDbService, TestTenant } from '../common/test-fixtures';
import { NotificationService } from '../notifications/notifications.service';
import { OutboxService } from '../../core/events/outbox.service';
import { TimelineActivityService } from '../timeline/timeline.service';
import { CommentsService, threadComments, type Comment } from './comments.service';
import { MentionsService } from './mentions.service';
import { NotesService } from './notes.service';
import { BullReminderScheduler, startReminderWorker } from './reminder-queue';
import { extractMentions, toMarkdown, toPlainText } from './rich-text';
import { computeReminderTimes, TasksService, type ReminderScheduler } from './tasks.service';

const doc = (memberId?: string) => ({
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan' }] },
    { type: 'paragraph', content: [
      { type: 'text', text: 'Hello ', marks: [] }, { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
      ...(memberId ? [{ type: 'text', text: ' ' }, { type: 'mention', attrs: { id: memberId, label: 'Ada' } }] : []),
    ] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
  ],
});

describe('rich text helpers', () => {
  it('extracts mentions, plain text and markdown', () => {
    const d = doc('m-1');
    expect(extractMentions(d)).toEqual(['m-1']);
    expect(toPlainText(d)).toContain('Hello bold @Ada');
    expect(toMarkdown(d)).toBe('## Plan\n\nHello **bold** @Ada\n\n- one');
    expect(extractMentions(null)).toEqual([]);
  });
});

describe('computeReminderTimes', () => {
  it('merges absolute and relative times, dedupes, drops the past', () => {
    const due = '2030-01-01T10:00:00Z';
    const t = computeReminderTimes({ dueAt: due, reminders: ['2030-01-01T09:00:00Z'], reminderOffsetsMinutes: [60, 1440] });
    expect(t.map((x) => x.toISOString())).toEqual(['2029-12-31T10:00:00.000Z', '2030-01-01T09:00:00.000Z']);
    expect(computeReminderTimes({ dueAt: due, reminders: [], reminderOffsetsMinutes: [0] }, new Date('2031-01-01')).length).toBe(0);
  });
});

describe('threadComments', () => {
  it('nests replies', () => {
    const c = (id: string, parentId: string | null): Comment => ({ id, parentId, authorMemberId: null, body: {}, bodyText: '', createdAt: '', updatedAt: '', replies: [] });
    const t = threadComments([c('a', null), c('b', 'a'), c('c', null)]);
    expect(t.map((x) => x.id)).toEqual(['a', 'c']);
    expect(t[0]!.replies.map((x) => x.id)).toEqual(['b']);
  });
});

describe('notes, tasks, comments (integration)', () => {
  let dbs: DbService;
  let t: TestTenant;
  let notifications: NotificationService;
  let timeline: TimelineActivityService;
  let notes: NotesService;
  let tasks: TasksService;
  let comments: CommentsService;
  const scheduled: { reminderId: string; at: Date }[] = [];
  const cancelled: string[] = [];
  const scheduler: ReminderScheduler = {
    async schedule(_t, reminderId, at) { scheduled.push({ reminderId, at }); },
    async cancel(_t, reminderId) { cancelled.push(reminderId); },
  };
  const company = crypto.randomUUID();
  const person = crypto.randomUUID();

  beforeAll(async () => {
    dbs = makeDbService();
    notifications = new NotificationService(dbs);
    timeline = new TimelineActivityService(dbs);
    const mentions = new MentionsService(notifications, dbs);
    const outbox = new OutboxService();
    notes = new NotesService(dbs, outbox, mentions);
    tasks = new TasksService(dbs, outbox, mentions, notifications, scheduler);
    comments = new CommentsService(dbs, timeline, mentions);
    t = await createTestTenant(dbs, { memberCount: 3 });
  });
  afterAll(async () => {
    await dropTestTenant(dbs, t.tenantId);
    await dbs.onApplicationShutdown();
  });

  it('notes: multi-record targets, rich text columns, search, timeline link, mention notification (not self)', async () => {
    const [me, ada, bob] = t.members;
    const n = await notes.create(t.ctx(0), {
      title: 'Call notes', body: doc(ada!.id) as Record<string, unknown>,
      targets: [{ object: 'company', id: company }, { object: 'person', id: person }],
    });
    expect(n.bodyText).toContain('Hello bold @Ada');
    expect(n.bodyMarkdown).toContain('**bold**');
    expect(n.targets).toHaveLength(2);
    expect((await notes.listForTarget(t.ctx(0), { object: 'person', id: person })).map((x) => x.id)).toEqual([n.id]);
    expect((await notes.search(t.ctx(0), 'bold')).length).toBe(1);

    // Links go through the outbox so the foundation timeline subscriber writes `linked-note.created`.
    const ev = await dbs.ownerPool.query("select type, object, payload from outbox_event where tenant_id = $1 and object = 'noteTarget' order by id", [t.tenantId]);
    expect(ev.rows.map((r) => r.type)).toEqual(['record.created', 'record.created']);
    expect(ev.rows[0].payload.record).toMatchObject({ noteId: n.id, targetObject: 'company', targetId: company });

    expect(await notifications.unreadCount(t.ctx(1))).toBe(1);
    expect(await notifications.unreadCount(t.ctx(0))).toBe(0);

    // re-saving does not notify again; a new mention does; self mention does not
    await notes.update(t.ctx(0), n.id, { body: doc(ada!.id) as Record<string, unknown> });
    expect(await notifications.unreadCount(t.ctx(1))).toBe(1);
    await notes.update(t.ctx(0), n.id, { body: { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'mention', attrs: { id: bob!.id, label: 'Bob' } }, { type: 'mention', attrs: { id: me!.id, label: 'Me' } }] }] } });
    expect(await notifications.unreadCount(t.ctx(2))).toBe(1);
    expect(await notifications.unreadCount(t.ctx(0))).toBe(0);
    await notes.removeTarget(t.ctx(0), n.id, { object: 'person', id: person });
    expect((await notes.get(t.ctx(0), n.id)).targets).toHaveLength(1);
    const del = await dbs.ownerPool.query("select 1 from outbox_event where tenant_id = $1 and type = 'record.deleted' and object = 'noteTarget'", [t.tenantId]);
    expect(del.rowCount).toBe(1);
  });

  it('tasks: a task with no assignee is mine; an explicit null stays unassigned', async () => {
    const mine = await tasks.create(t.ctx(2), { title: 'Call back', status: 'TODO', targets: [], reminders: [], reminderOffsetsMinutes: [] });
    expect(mine.assigneeId).toBe(t.ctx(2).memberId);
    expect((await tasks.myTasks(t.ctx(2))).map((x) => x.id)).toContain(mine.id);
    const nobody = await tasks.create(t.ctx(2), { title: 'Unowned', status: 'TODO', assigneeId: null, targets: [], reminders: [], reminderOffsetsMinutes: [] });
    expect(nobody.assigneeId).toBeNull();
    expect((await tasks.myTasks(t.ctx(2))).map((x) => x.id)).not.toContain(nobody.id);
    await tasks.remove(t.ctx(2), mine.id);
    await tasks.remove(t.ctx(2), nobody.id);
  });

  it('tasks: assignment notifies, reminders are scheduled and fire once, done cancels', async () => {
    const [, ada] = t.members;
    const soon = new Date(Date.now() + 3600_000).toISOString();
    const task = await tasks.create(t.ctx(0), {
      title: 'Follow up', dueAt: soon, status: 'TODO', assigneeId: ada!.id, targets: [{ object: 'company', id: company }],
      reminders: [new Date(Date.now() + 1800_000).toISOString()], reminderOffsetsMinutes: [10],
    });
    expect(task.reminders).toHaveLength(2);
    expect(scheduled.map((s) => s.reminderId).sort()).toEqual(task.reminders.map((r) => r.id).sort());
    expect((await notifications.list(t.ctx(1))).some((n) => n.type === 'task.assigned')).toBe(true);
    expect((await tasks.myTasks(t.ctx(1))).map((x) => x.id)).toEqual([task.id]);
    expect(await tasks.myTasks(t.ctx(0))).toEqual([]);

    const before = await notifications.unreadCount(t.ctx(1));
    expect(await tasks.fireReminder(t.tenantId, task.reminders[0]!.id)).toBe(true);
    expect(await tasks.fireReminder(t.tenantId, task.reminders[0]!.id)).toBe(false);
    expect(await notifications.unreadCount(t.ctx(1))).toBe(before + 1);

    const done = await tasks.update(t.ctx(1), task.id, { status: 'DONE' });
    expect(done.status).toBe('DONE');
    expect(cancelled).toContain(task.reminders[1]!.id);
    expect(await tasks.fireReminder(t.tenantId, task.reminders[1]!.id)).toBe(false);
    expect(await tasks.myTasks(t.ctx(1))).toEqual([]);
    expect((await tasks.myTasks(t.ctx(1), { includeDone: true })).length).toBe(1);
    expect((await tasks.list(t.ctx(0), { target: { object: 'company', id: company } })).length).toBe(1);
  });

  it('lists mentionable members with search', async () => {
    const ms = new MentionsService(notifications, dbs);
    expect((await ms.listMembers(t.ctx())).length).toBe(3);
    expect(await ms.listMembers(t.ctx(), 'no-such-person')).toEqual([]);
    expect(await ms.listMembers(t.ctx(), 'User 1')).toHaveLength(1);
  });

  it('resolves members by id in bulk, ignoring junk ids', async () => {
    const ms = new MentionsService(notifications, dbs);
    const [a, b] = t.members;
    const found = await ms.listMembers(t.ctx(), '', 20, [a!.id, b!.id, 'not-a-uuid']);
    expect(found.map((m) => m.id).sort()).toEqual([a!.id, b!.id].sort());
    expect(found.every((m) => m.name)).toBe(true);
    expect(await ms.listMembers(t.ctx(), '', 20, ['not-a-uuid'])).toEqual([]);
    expect(await ms.listMembers(t.ctx(), '', 20, [crypto.randomUUID()])).toEqual([]);
  });

  it('comments: threading, mentions, author-only edit', async () => {
    const [, ada] = t.members;
    const target = { object: 'company', id: company };
    const root = await comments.create(t.ctx(0), { target, body: doc(ada!.id) as Record<string, unknown> });
    const reply = await comments.create(t.ctx(1), { target, parentId: root.id, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'agreed' }] }] } });
    const thread = await comments.list(t.ctx(0), target);
    expect(thread).toHaveLength(1);
    expect(thread[0]!.replies.map((r) => r.id)).toEqual([reply.id]);
    await expect(comments.edit(t.ctx(1), root.id, { type: 'doc', content: [] })).rejects.toThrow(/author/);
    await expect(comments.create(t.ctx(0), { target: { object: 'company', id: crypto.randomUUID() }, parentId: root.id, body: doc() as Record<string, unknown> })).rejects.toThrow(/another record/);
    await comments.remove(t.ctx(0), root.id);
    expect((await comments.list(t.ctx(0), target)).length).toBe(1); // the reply is orphaned to the top level
  });
});

describe('BullMQ reminder scheduling (Redis)', () => {
  it('delivers a delayed job to the worker and cancels another', async () => {
    const url = process.env.REDIS_URL!;
    const fired: string[] = [];
    const sched = new BullReminderScheduler(url);
    // Minimal TasksService stand-in: the worker only calls fireReminder.
    const worker = startReminderWorker(url, { fireReminder: async (_t: string, id: string) => { fired.push(id); return true; } } as unknown as TasksService);
    try {
      const a = crypto.randomUUID();
      const b = crypto.randomUUID();
      await sched.schedule('tenant', a, new Date(Date.now() + 300));
      await sched.schedule('tenant', b, new Date(Date.now() + 300));
      await sched.cancel('tenant', b);
      await new Promise((r) => setTimeout(r, 2500));
      expect(fired).toEqual([a]);
    } finally {
      await worker.close();
      await sched.close();
    }
  });
});
