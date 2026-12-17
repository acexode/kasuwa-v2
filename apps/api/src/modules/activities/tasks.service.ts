import { Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { NotificationService } from '../notifications/notifications.service';
import { OutboxService } from '../../core/events/outbox.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { MentionsService } from './mentions.service';
import { TargetSchema, type Target } from './notes.service';

export const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'DONE'] as const;

export const TaskInputSchema = z.object({
  title: z.string().min(1),
  body: z.record(z.string(), z.unknown()).nullable().optional(),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  status: z.enum(TASK_STATUSES).default('TODO'),
  assigneeId: z.string().uuid().nullable().optional(),
  targets: z.array(TargetSchema).default([]),
  /** Absolute reminder times (ISO). Use `reminderOffsetsMinutes` to remind relative to `dueAt`. */
  reminders: z.array(z.string().datetime({ offset: true })).default([]),
  reminderOffsetsMinutes: z.array(z.number().int().min(0)).default([]),
});
export type TaskInput = z.infer<typeof TaskInputSchema>;

export type Task = {
  id: string; title: string; body: unknown; dueAt: string | null; status: (typeof TASK_STATUSES)[number]; assigneeId: string | null;
  targets: Target[]; reminders: { id: string; remindAt: string; firedAt: string | null }[]; createdAt: string;
};

/** Schedules the delayed job that fires a reminder. The BullMQ implementation lives in `reminder-queue.ts`. */
export const REMINDER_SCHEDULER = Symbol('REMINDER_SCHEDULER');
export type ReminderScheduler = {
  schedule(tenantId: string, reminderId: string, at: Date): Promise<void>;
  cancel(tenantId: string, reminderId: string): Promise<void>;
};

type Row = { id: string; title: string; body: unknown; due_at: string | null; status: Task['status']; assignee_id: string | null; created_at: string };
const actorJson = (ctx: RequestContext) => JSON.stringify({ source: ctx.actor.type.toUpperCase(), name: ctx.actor.id, workspaceMemberId: ctx.memberId });

/** Pure: the reminder times for a task, de-duplicated, future-only when `now` is given. */
export function computeReminderTimes(input: Pick<TaskInput, 'dueAt' | 'reminders' | 'reminderOffsetsMinutes'>, now?: Date): Date[] {
  const times = input.reminders.map((r) => new Date(r));
  if (input.dueAt) for (const m of input.reminderOffsetsMinutes) times.push(new Date(new Date(input.dueAt).getTime() - m * 60_000));
  const uniq = [...new Map(times.map((t) => [t.getTime(), t])).values()].sort((a, b) => a.getTime() - b.getTime());
  return now ? uniq.filter((t) => t.getTime() > now.getTime()) : uniq;
}

@Injectable()
export class TasksService {
  constructor(
    private readonly dbs: DbService,
    private readonly outbox: OutboxService,
    private readonly mentions: MentionsService,
    private readonly notifications: NotificationService,
    @Optional() @Inject(REMINDER_SCHEDULER) private readonly scheduler?: ReminderScheduler,
    @Optional() private readonly permissions?: PermissionService,
  ) {}

  /** Tasks are a standard object: writes obey the actor's object permissions like any records write. */
  private guard(ctx: RequestContext, action: 'create' | 'update' | 'softDelete'): Promise<void> | undefined {
    return this.permissions?.assertObject(ctx, 'task', action);
  }

  private async hydrate(ctx: RequestContext, rs: Row[]): Promise<Task[]> {
    if (!rs.length) return [];
    const list = `'{${rs.map((r) => r.id).join(',')}}'::uuid[]`;
    const [targets, reminders] = await this.dbs.withTenantTx(ctx, async (tx) => [
      await rows<{ task_id: string; target_object: string; target_id: string }>(tx, sql`select task_id, target_object, target_id from task_target where deleted_at is null and task_id = any(${sql.raw(list)})`),
      await rows<{ id: string; task_id: string; remind_at: string; fired_at: string | null }>(tx, sql`select id, task_id, remind_at, fired_at from task_reminder where task_id = any(${sql.raw(list)}) order by remind_at`),
    ] as const);
    return rs.map((r) => ({
      id: r.id, title: r.title, body: r.body, dueAt: r.due_at, status: r.status, assigneeId: r.assignee_id, createdAt: r.created_at,
      targets: targets.filter((t) => t.task_id === r.id).map((t) => ({ object: t.target_object, id: t.target_id })),
      reminders: reminders.filter((x) => x.task_id === r.id).map((x) => ({ id: x.id, remindAt: x.remind_at, firedAt: x.fired_at })),
    }));
  }

  async create(ctx: RequestContext, raw: TaskInput): Promise<Task> {
    const input = TaskInputSchema.parse(raw);
    await this.guard(ctx, 'create');
    const times = computeReminderTimes(input);
    // Left blank means "mine" (what the form's Me option sends); only an explicit null leaves it unassigned.
    const assigneeId = input.assigneeId === undefined ? ctx.memberId ?? null : input.assigneeId;
    const out = await this.dbs.withTenantTx(ctx, async (tx) => {
      const t = await row<{ id: string }>(tx, sql`
        insert into task (tenant_id, title, body, due_at, status, assignee_id, created_by, updated_by)
        values (${ctx.tenantId}, ${input.title}, ${input.body ? JSON.stringify(input.body) : null}::jsonb, ${input.dueAt ?? null}, ${input.status},
                ${assigneeId}, ${actorJson(ctx)}::jsonb, ${actorJson(ctx)}::jsonb) returning id`);
      await this.outbox.emit(tx, ctx, { type: 'record.created', object: 'task', recordId: t!.id, payload: { record: { id: t!.id, title: input.title, status: input.status }, programmeId: null } });
      for (const tg of input.targets) {
        const link = await row<{ id: string }>(tx, sql`insert into task_target (tenant_id, task_id, target_object, target_id) values (${ctx.tenantId}, ${t!.id}, ${tg.object}, ${tg.id}) returning id`);
        await this.outbox.emit(tx, ctx, { type: 'record.created', object: 'taskTarget', recordId: link!.id,
          payload: { record: { id: link!.id, taskId: t!.id, targetObject: tg.object, targetId: tg.id }, programmeId: null } });
      }
      const reminderIds: { id: string; at: Date }[] = [];
      const remindMember = assigneeId;
      if (remindMember) {
        for (const at of times) {
          const r = await row<{ id: string }>(tx, sql`insert into task_reminder (tenant_id, task_id, member_id, remind_at) values (${ctx.tenantId}, ${t!.id}, ${remindMember}, ${at.toISOString()}) returning id`);
          reminderIds.push({ id: r!.id, at });
        }
      }
      const link = input.targets[0] ? `/objects/${input.targets[0].object}/${input.targets[0].id}` : '/tasks';
      const mentioned = input.body ? await this.mentions.sync(tx, ctx, { type: 'task', id: t!.id, title: input.title, link }, input.body) : [];
      return { id: t!.id, reminderIds, mentioned, link };
    });
    await this.afterWrite(ctx, out.id, input.title, out.link, out.reminderIds, out.mentioned, assigneeId);
    return this.get(ctx, out.id);
  }

  private async afterWrite(ctx: RequestContext, id: string, title: string, link: string, reminders: { id: string; at: Date }[], mentioned: string[], newAssignee: string | null): Promise<void> {
    for (const r of reminders) await this.scheduler?.schedule(ctx.tenantId, r.id, r.at);
    await this.mentions.notifyNew(ctx, { type: 'task', id, title, link }, mentioned);
    if (newAssignee && newAssignee !== ctx.memberId) {
      await this.notifications.notify(ctx.tenantId, { memberIds: [newAssignee], type: 'task.assigned', title: 'A task was assigned to you', body: title, link, data: { taskId: id } });
    }
  }

  async update(ctx: RequestContext, id: string, patch: Partial<Omit<TaskInput, 'targets' | 'reminders' | 'reminderOffsetsMinutes'>>): Promise<Task> {
    await this.guard(ctx, 'update');
    const res = await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<Row>(tx, sql`select * from task where id = ${id} and deleted_at is null`);
      if (!cur) throw new NotFoundException('Task not found');
      const next = {
        title: patch.title ?? cur.title,
        status: patch.status ?? cur.status,
        dueAt: patch.dueAt === undefined ? cur.due_at : patch.dueAt,
        assigneeId: patch.assigneeId === undefined ? cur.assignee_id : patch.assigneeId,
        body: patch.body === undefined ? cur.body : patch.body,
      };
      await tx.execute(sql`update task set title = ${next.title}, status = ${next.status}, due_at = ${next.dueAt}, assignee_id = ${next.assigneeId},
        body = ${next.body ? JSON.stringify(next.body) : null}::jsonb, updated_at = now(), updated_by = ${actorJson(ctx)}::jsonb where id = ${id}`);
      const changed = (['title', 'status', 'dueAt', 'assigneeId'] as const).filter((k) => next[k] !== ({ title: cur.title, status: cur.status, dueAt: cur.due_at, assigneeId: cur.assignee_id })[k]);
      if (changed.length) {
        await this.outbox.emit(tx, ctx, { type: 'record.updated', object: 'task', recordId: id, payload: {
          before: { title: cur.title, status: cur.status, dueAt: cur.due_at, assigneeId: cur.assignee_id },
          after: { title: next.title, status: next.status, dueAt: next.dueAt, assigneeId: next.assigneeId }, changedFields: changed, programmeId: null } });
      }
      // A finished task should not nag.
      let cancelled: string[] = [];
      if (next.status === 'DONE' && cur.status !== 'DONE') {
        cancelled = (await rows<{ id: string }>(tx, sql`delete from task_reminder where task_id = ${id} and fired_at is null returning id`)).map((r) => r.id);
      }
      const first = await row<{ target_object: string; target_id: string }>(tx, sql`select target_object, target_id from task_target where task_id = ${id} limit 1`);
      const link = first ? `/objects/${first.target_object}/${first.target_id}` : '/tasks';
      const mentioned = next.body ? await this.mentions.sync(tx, ctx, { type: 'task', id, title: next.title, link }, next.body) : [];
      return { cancelled, mentioned, link, title: next.title, newAssignee: next.assigneeId !== cur.assignee_id ? next.assigneeId : null };
    });
    for (const c of res.cancelled) await this.scheduler?.cancel(ctx.tenantId, c);
    await this.afterWrite(ctx, id, res.title, res.link, [], res.mentioned, res.newAssignee);
    return this.get(ctx, id);
  }

  async get(ctx: RequestContext, id: string): Promise<Task> {
    const rs = await this.dbs.withTenantTx(ctx, (tx) => rows<Row>(tx, sql`select * from task where id = ${id} and deleted_at is null`));
    if (!rs.length) throw new NotFoundException('Task not found');
    return (await this.hydrate(ctx, rs))[0]!;
  }

  async list(ctx: RequestContext, f: { assigneeId?: string; target?: Target; status?: string; includeDone?: boolean; dueBefore?: string } = {}): Promise<Task[]> {
    const rs = await this.dbs.withTenantTx(ctx, (tx) => rows<Row>(tx, sql`
      select t.* from task t
      where t.deleted_at is null
        and (${f.assigneeId ?? null}::uuid is null or t.assignee_id = ${f.assigneeId ?? null}::uuid)
        and (${f.status ?? null}::text is null or t.status = ${f.status ?? null})
        and (${f.includeDone ?? true} or t.status <> 'DONE')
        and (${f.dueBefore ?? null}::timestamptz is null or t.due_at < ${f.dueBefore ?? null}::timestamptz)
        and (${f.target?.id ?? null}::uuid is null or exists (select 1 from task_target g where g.task_id = t.id and g.deleted_at is null
              and g.target_object = ${f.target?.object ?? null} and g.target_id = ${f.target?.id ?? null}::uuid))
      order by (t.status = 'DONE'), t.due_at nulls last, t.created_at desc limit 500`));
    return this.hydrate(ctx, rs);
  }

  /** The "my tasks" page. */
  myTasks(ctx: RequestContext, opts: { includeDone?: boolean } = {}): Promise<Task[]> {
    return this.list(ctx, { assigneeId: ctx.memberId ?? undefined, includeDone: opts.includeDone ?? false });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.guard(ctx, 'softDelete');
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update task set deleted_at = now() where id = ${id} and deleted_at is null returning id`);
      if (!r) throw new NotFoundException('Task not found');
    });
  }

  /**
   * Worker entry: the BullMQ delayed job calls this when a reminder is due. Idempotent: a reminder fires once,
   * and not at all if the task was completed or deleted in the meantime.
   */
  async fireReminder(tenantId: string, reminderId: string): Promise<boolean> {
    const ctx = systemContext(tenantId);
    const due = await this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<{ task_id: string; member_id: string; title: string; status: string; due_at: string | null }>(tx, sql`
        update task_reminder r set fired_at = now() from task t
        where r.id = ${reminderId} and r.fired_at is null and t.id = r.task_id and t.deleted_at is null and t.status <> 'DONE'
        returning r.task_id, r.member_id, t.title, t.status, t.due_at`);
      if (!r) return null;
      const first = await row<{ target_object: string; target_id: string }>(tx, sql`select target_object, target_id from task_target where task_id = ${r.task_id} limit 1`);
      return { ...r, link: first ? `/objects/${first.target_object}/${first.target_id}` : '/tasks' };
    });
    if (!due) return false;
    await this.notifications.notify(tenantId, {
      memberIds: [due.member_id], type: 'task.reminder', title: 'Task reminder', body: due.title, link: due.link,
      data: { taskId: due.task_id, dueAt: due.due_at },
    });
    return true;
  }
}
