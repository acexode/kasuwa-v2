import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { RedisService } from '../../core/redis/redis.module';
import { systemContext } from '../../core/request-context/request-context';
import type { ExecutionCounter } from './engine/loop-guard';
import { routeEvent, type ActiveWorkflow } from './engine/router';
import type { TriggerEvent } from './engine/registry';
import { textArray } from './sql';
import { RunEngineService } from './run-engine.service';
import { dateRelativeFilter, nextCronRun } from './triggers/builtin';
import { workflowDefinitionSchema, type CausationChain, type Filter } from './shared';

const redisCounter = (redis: RedisService): ExecutionCounter => ({
  async hit(key, windowSeconds) {
    const k = `wf:guard:${key}`;
    const n = await redis.client.incr(k);
    if (n === 1) await redis.client.expire(k, windowSeconds);
    return n;
  },
});

/** Everything that starts or wakes a workflow from the outside: events, cron, date-relative, webhook, forms, manual. */
@Injectable()
export class WorkflowEventsService {
  private readonly log = new Logger(WorkflowEventsService.name);
  private readonly counter: ExecutionCounter;

  constructor(
    private readonly dbs: DbService,
    private readonly engine: RunEngineService,
    private readonly redis: RedisService,
  ) {
    this.counter = redisCounter(redis);
  }

  async activeWorkflows(tenantId: string, triggerTypes?: string[]): Promise<ActiveWorkflow[]> {
    const r = await this.dbs.withTenantTx(systemContext(tenantId), (tx) =>
      rows<{ workflow_id: string; id: string; trigger: unknown; steps: unknown }>(
        tx,
        sql`select v.workflow_id, v.id, v.trigger, v.steps from workflow_version v join workflow w on w.id = v.workflow_id
          where v.status = 'ACTIVE' and w.deleted_at is null ${triggerTypes ? sql`and v.trigger ->> 'type' = any(${textArray(triggerTypes)})` : sql``}`,
      ),
    );
    const out: ActiveWorkflow[] = [];
    for (const v of r) {
      const def = workflowDefinitionSchema.safeParse({ trigger: v.trigger, steps: v.steps });
      if (def.success) out.push({ workflowId: v.workflow_id, versionId: v.id, definition: def.data });
    }
    return out;
  }

  /** Starts every matching active workflow for `event`. */
  async dispatch(tenantId: string, event: TriggerEvent, only?: string): Promise<{ started: number; blocked: number }> {
    let workflows = await this.activeWorkflows(tenantId);
    if (only) workflows = workflows.filter((w) => w.workflowId === only);
    const ctx = systemContext(tenantId);
    const res = await routeEvent({
      event, workflows, triggers: this.engine.triggers, counter: this.counter, now: new Date(),
      queue: {
        enqueue: async (i) => {
          const id = await this.dbs.withTenantTx(ctx, (tx) => this.engine.createRun(tx, ctx, { workflowId: i.workflowId, versionId: i.versionId, triggerType: i.triggerType, recordId: i.recordId ?? null, state: i.state }));
          await this.engine.start(tenantId, id);
          return id;
        },
      },
    });
    for (const b of res.blocked) this.log.warn(`workflow ${b.workflowId} blocked (${b.reason}) for ${event.type}`);
    return { started: res.started.length, blocked: res.blocked.length };
  }

  /** Subscribers run at least once: a Redis NX key per (event, consumer) makes this idempotent. */
  private async once(key: string): Promise<boolean> {
    return (await this.redis.client.set(`wf:seen:${key}`, '1', 'EX', 3600, 'NX')) === 'OK';
  }

  @OnKasuwaEvent('*')
  async onEvent(event: KasuwaEvent): Promise<void> {
    if (!(await this.once(`ev:${event.id}`))) return;
    await this.resumeWaiting(event);
    if ((event.type.startsWith('record.') && event.object) || this.engine.triggers.listensTo(event.type)) {
      await this.dispatch(event.tenantId, {
        type: event.type, object: event.object ?? undefined, recordId: event.recordId ?? undefined,
        payload: event.payload, causation: event.payload.causation as CausationChain | undefined,
      });
    }
  }

  /** wait_for_event steps: resume runs waiting for this event type whose match filter is a subset of the payload. */
  private async resumeWaiting(event: KasuwaEvent): Promise<void> {
    const waiting = await this.dbs.withTenantTx(systemContext(event.tenantId), (tx) =>
      rows<{ id: string; wait_match: Record<string, unknown> | null; state: { steps: Record<string, { status: string }> } }>(
        tx, sql`select id, wait_match, state from workflow_run where status = 'WAITING' and wait_event = ${event.type}`,
      ),
    );
    const flat: Record<string, unknown> = { recordId: event.recordId, object: event.object, ...event.payload };
    for (const w of waiting) {
      const match = w.wait_match ?? {};
      const ok = Object.entries(match).every(([k, v]) => JSON.stringify(flat[k]) === JSON.stringify(v));
      const stepId = Object.entries(w.state.steps).find(([, s]) => s.status === 'WAITING')?.[0];
      if (ok && stepId) await this.engine.resume(event.tenantId, w.id, stepId, { event: event.type, payload: event.payload });
    }
  }

  /** Inbound webhook trigger: the workflow must have a published `webhook` trigger. */
  async fireWebhook(tenantId: string, workflowId: string, body: unknown, headers: Record<string, string>): Promise<number> {
    const wfs = (await this.activeWorkflows(tenantId, ['webhook'])).filter((w) => w.workflowId === workflowId);
    if (!wfs.length) return 0;
    const r = await this.dispatch(tenantId, { type: 'webhook', payload: { body, headers } }, workflowId);
    return r.started;
  }

  async submitForm(tenantId: string, formId: string, values: unknown): Promise<number> {
    return (await this.dispatch(tenantId, { type: 'form_submitted', payload: { formId, values } })).started;
  }

  /** Minute tick (per tenant): cron triggers and the daily date-relative sweep. Redis NX keys prevent double firing. */
  async tick(tenantId: string, timeZone: string, now = new Date()): Promise<void> {
    for (const w of await this.activeWorkflows(tenantId, ['cron', 'date_relative'])) {
      const t = w.definition.trigger;
      try {
        if (t.type === 'cron') {
          const expr = String(t.settings.expression ?? '');
          const tz = (t.settings.timeZone as string | undefined) ?? timeZone;
          const due = nextCronRun(expr, tz, new Date(now.getTime() - 60_000));
          if (due.getTime() > now.getTime()) continue;
          if (!(await this.once(`cron:${w.workflowId}:${due.toISOString()}`))) continue;
          await this.dispatch(tenantId, { type: 'cron', payload: { firedAt: due.toISOString() } }, w.workflowId);
        } else {
          const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
          if (!(await this.once(`dr:${w.workflowId}:${day}`))) continue;
          const s = t.settings as { object: string; field: string; offsetDays: number; filter?: Filter };
          const filter = dateRelativeFilter(s, now, timeZone);
          const ctx = systemContext(tenantId);
          const recs = await this.engine.portsFor(ctx).records.find(s.object, filter, 200);
          for (const rec of recs) await this.dispatch(tenantId, { type: 'date_relative', object: s.object, recordId: String(rec.id), payload: { record: rec } }, w.workflowId);
        }
      } catch (e) {
        this.log.error(`tick failed for workflow ${w.workflowId}: ${(e as Error).message}`);
      }
    }
  }

  async tenants(): Promise<{ id: string; tz: string }[]> {
    return this.dbs.withGlobalTx(async (tx) =>
      (await rows<{ id: string; default_time_zone: string }>(tx, sql`select id, default_time_zone from tenant where status = 'active'`)).map((t) => ({ id: t.id, tz: t.default_time_zone })),
    );
  }

  async runStatus(tenantId: string, runId: string): Promise<string | undefined> {
    return this.dbs.withTenantTx(systemContext(tenantId), async (tx) => (await row<{ status: string }>(tx, sql`select status from workflow_run where id = ${runId}`))?.status);
  }
}

