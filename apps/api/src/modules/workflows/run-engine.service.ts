import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { APP_CONFIG, type AppConfig } from '../../core/config/config';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { RecordsService } from '../../core/records/records.service';
import { RedisService } from '../../core/redis/redis.module';
import { safeFetch } from '../../core/http/ssrf';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { ApprovalsService } from '../approvals/approvals.service';
import { LogicFunctionsService } from '../logic-functions/logic-functions.service';
import { IsolatedVmSandbox } from '../logic-functions/sandbox';
import { registerBuiltinActions } from './actions/builtin';
import { ActionRegistry, TriggerRegistry } from './engine/registry';
import { newRunState, resumeRun, retryRun, runWorkflow, stopRun, type ExecDeps, type ExecResult } from './engine/executor';
import { registerBuiltinTriggers } from './triggers/builtin';
import type { EnginePorts, MailerPort, NotificationPort } from './ports';
import { WorkflowQueues } from './queues';
import { workflowDefinitionSchema, type StepWait, type WorkflowDefinition, type WorkflowRunState, type WorkflowRunStatus } from './shared';

export const MAILER_PORT = 'S5_MAILER_PORT';
export const NOTIFICATION_PORT = 'S5_NOTIFICATION_PORT';
export const AI_PORT = 'S5_AI_PORT';

/** Same per-process limiter, shared by all run jobs of this worker. */
const TENANT_CONCURRENCY = 5;

/** HttpException messages are generic; surface the problem detail and field errors in the step log. */
function describeError(e: unknown): Error {
  const r = (e as { getResponse?: () => unknown })?.getResponse?.() as { detail?: string; message?: string; errors?: { field: string; message: string }[] } | undefined;
  if (!r || typeof r !== 'object') return e instanceof Error ? e : new Error(String(e));
  const fields = (r.errors ?? []).map((x) => `${x.field}: ${x.message}`).join('; ');
  return new Error([r.detail ?? r.message ?? 'Request failed', fields].filter(Boolean).join(' - '));
}

type RunRow = { id: string; workflow_id: string; version_id: string; status: WorkflowRunStatus; state: WorkflowRunState; trigger_type: string; record_id: string | null };

/** Registries are exported through this service so S6/S7/S8 can `inject(RunEngineService).actions.register(...)`. */
@Injectable()
export class RunEngineService {
  private readonly log = new Logger(RunEngineService.name);
  readonly actions = new ActionRegistry();
  readonly triggers = new TriggerRegistry();
  private readonly active = new Map<string, number>();

  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly queues: WorkflowQueues,
    private readonly redis: RedisService,
    private readonly outbox: OutboxService,
    private readonly moduleRef: ModuleRef,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    @Optional() @Inject(MAILER_PORT) private readonly mailer?: MailerPort,
    @Optional() @Inject(NOTIFICATION_PORT) private readonly notifications?: NotificationPort,
    @Optional() @Inject(AI_PORT) private readonly ai?: EnginePorts['ai'],
  ) {
    registerBuiltinActions(this.actions);
    registerBuiltinTriggers(this.triggers);
  }

  /** Context a run acts with: full access, recorded as a workflow actor, carrying the causation chain. */
  runContext(tenantId: string, workflowId: string, causation: WorkflowRunState['causation'], roleIds: string[] = []): RequestContext {
    return { ...systemContext(tenantId, { type: 'workflow', id: workflowId }), roleIds, causation };
  }

  /**
   * Workflow actors are not `system` (so events carry the causation chain), which means object permissions come
   * from roles. Runs act with every role that grants full data access. A per-workflow "run as" role is a follow-up.
   */
  private async fullAccessRoleIds(tenantId: string): Promise<string[]> {
    return this.dbs.withTenantTx(systemContext(tenantId), async (tx) =>
      (await rows<{ id: string }>(tx, sql`select id from role where can_read_all and can_create_all and can_update_all and can_soft_delete_all and can_destroy_all`)).map((r) => r.id),
    );
  }

  portsFor(ctx: RequestContext): EnginePorts {
    const t = <T>(fn: (tx: Tx) => Promise<T>) => this.dbs.withTenantTx(ctx, fn).catch((e: unknown) => { throw describeError(e); });
    const sandbox = new IsolatedVmSandbox();
    const scope = { tenantId: ctx.tenantId, ctx };
    return {
      records: {
        create: (o, d) => t((tx) => this.records.create(tx, ctx, o, d)),
        update: (o, id, d) => t((tx) => this.records.update(tx, ctx, o, id, d)),
        delete: (o, id, hard) => t((tx) => (hard ? this.records.destroy(tx, ctx, o, id) : this.records.softDelete(tx, ctx, o, id))),
        find: (o, filter, limit) => t(async (tx) => (await this.records.list(tx, ctx, o, { filter, limit })).data),
        count: (o, filter) => t(async (tx) => (await this.records.list(tx, ctx, o, { filter, limit: 1 })).totalCount),
      },
      mailer: this.mailer ? { send: (m) => this.mailer!.send(m, scope) } : { send: async (m) => { this.log.log(`[mail:log] to=${m.to.join(',')} subject=${m.subject}`); return { messageId: `log-${uuidv7()}` }; } },
      notifications: this.notifications ? { notify: (n) => this.notifications!.notify(n, scope) } : { notify: async (n) => { this.log.log(`[notify:log] member=${n.memberId} ${n.title}`); } },
      http: {
        request: async (i) => {
          const res = await safeFetch(i.url, { method: i.method, headers: { 'content-type': 'application/json', ...i.headers }, body: i.body === undefined || i.method === 'GET' ? undefined : JSON.stringify(i.body), timeoutMs: i.timeoutMs });
          const text = await res.text();
          let body: unknown = text;
          try { body = JSON.parse(text); } catch { /* keep text */ }
          return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body };
        },
      },
      sandbox,
      logicFunctions: { invoke: (name, input) => this.moduleRef.get(LogicFunctionsService, { strict: false }).invokeByName(ctx, name, input) },
      ai: this.ai ? { runAgent: (i) => this.ai!.runAgent(i, scope), classify: (i) => this.ai!.classify(i, scope) } : {
        runAgent: async () => { throw new Error('AI agent steps are not available yet'); },
        classify: async () => { throw new Error('AI classify steps are not available yet'); },
      },
      approvals: { submit: (i) => this.moduleRef.get(ApprovalsService, { strict: false }).submitFromRun(ctx, i) },
      clock: { now: () => new Date() },
      counters: {
        next: async (key, modulo) => (Number(await this.redis.client.incr(`wf:rr:${ctx.tenantId}:${key}`)) - 1) % modulo,
      },
    };
  }

  /* ---------------- run lifecycle ---------------- */

  /** Inserts the ENQUEUED run and queues the job. */
  async createRun(tx: Tx, ctx: RequestContext, input: { workflowId: string; versionId: string; triggerType: string; recordId?: string | null; state: WorkflowRunState }): Promise<string> {
    const id = uuidv7();
    await tx.execute(sql`insert into workflow_run (id, tenant_id, workflow_id, version_id, status, state, trigger_type, record_id)
      values (${id}, ${ctx.tenantId}, ${input.workflowId}, ${input.versionId}, 'ENQUEUED', ${JSON.stringify(input.state)}::jsonb, ${input.triggerType}, ${input.recordId ?? null})`);
    return id;
  }

  async start(tenantId: string, runId: string): Promise<void> {
    await this.queues.enqueueRun(tenantId, runId);
  }

  private async load(tenantId: string, runId: string): Promise<{ run: RunRow; def: WorkflowDefinition } | null> {
    return this.dbs.withTenantTx(systemContext(tenantId), async (tx) => {
      const run = await row<RunRow>(tx, sql`select id, workflow_id, version_id, status, state, trigger_type, record_id from workflow_run where id = ${runId}`);
      if (!run) return null;
      const v = await row<{ trigger: unknown; steps: unknown }>(tx, sql`select trigger, steps from workflow_version where id = ${run.version_id}`);
      if (!v) return null;
      return { run, def: workflowDefinitionSchema.parse({ trigger: v.trigger, steps: v.steps }) };
    });
  }

  private async deps(tenantId: string, run: RunRow): Promise<ExecDeps> {
    const ctx = this.runContext(tenantId, run.workflow_id, run.state.causation, await this.fullAccessRoleIds(tenantId));
    return {
      registry: this.actions,
      ports: this.portsFor(ctx),
      tenantId,
      workflowId: run.workflow_id,
      runId: run.id,
      persist: (state, status) => this.persist(tenantId, run.id, state, status),
      isStopped: async () => (await this.statusOf(tenantId, run.id)) === 'STOPPED',
    };
  }

  private statusOf(tenantId: string, runId: string): Promise<string | undefined> {
    return this.dbs.withTenantTx(systemContext(tenantId), async (tx) => (await row<{ status: string }>(tx, sql`select status from workflow_run where id = ${runId}`))?.status);
  }

  private waitOf(state: WorkflowRunState): StepWait | undefined {
    return Object.values(state.steps).find((s) => s.status === 'WAITING')?.wait;
  }

  private async persist(tenantId: string, runId: string, state: WorkflowRunState, status: WorkflowRunStatus): Promise<void> {
    const wait = status === 'WAITING' ? this.waitOf(state) : undefined;
    const finished = status === 'COMPLETED' || status === 'FAILED' || status === 'STOPPED';
    await this.dbs.withTenantTx(systemContext(tenantId), async (tx) => {
      // A stop issued meanwhile wins over a worker's later write.
      await tx.execute(sql`update workflow_run set state = ${JSON.stringify(state)}::jsonb, status = ${status}, heartbeat_at = now(),
          wake_at = ${wait?.until ?? null}::timestamptz, wait_event = ${wait?.kind === 'event' ? (wait.event ?? null) : null},
          wait_match = ${wait?.kind === 'event' && wait.match ? JSON.stringify(wait.match) : null}::jsonb,
          error = ${state.error ?? null}, started_at = coalesce(started_at, now()),
          finished_at = ${finished ? sql`now()` : sql`null`}
        where id = ${runId} and status <> 'STOPPED'`);
    });
    if (wait?.until) await this.redis.client.zadd('wf:wake', new Date(wait.until).getTime(), `${tenantId}:${runId}`);
  }

  private async finished(tenantId: string, run: RunRow, res: ExecResult): Promise<void> {
    if (res.yielded) { await this.queues.enqueueRun(tenantId, run.id); return; }
    if (res.status === 'COMPLETED' || res.status === 'FAILED') {
      await this.dbs.withTenantTx(systemContext(tenantId), (tx) =>
        this.outbox.emitFor(tx, tenantId, { type: 'workflow', id: run.workflow_id }, { type: `workflow.run.${res.status.toLowerCase()}`, object: null, recordId: run.record_id, payload: { runId: run.id, workflowId: run.workflow_id, error: res.state.error ?? null } }),
      );
    }
  }

  /** Per-tenant concurrency gate. Returns false when the tenant is at its limit (caller re-queues with a delay). */
  tryAcquire(tenantId: string): boolean {
    const n = this.active.get(tenantId) ?? 0;
    if (n >= TENANT_CONCURRENCY) return false;
    this.active.set(tenantId, n + 1);
    return true;
  }
  release(tenantId: string): void {
    const n = (this.active.get(tenantId) ?? 1) - 1;
    if (n <= 0) this.active.delete(tenantId); else this.active.set(tenantId, n);
  }

  /** Job handler for `workflow-runs`. */
  async process(tenantId: string, runId: string): Promise<void> {
    if (!this.tryAcquire(tenantId)) { await this.queues.enqueueRun(tenantId, runId, 1000); return; }
    try {
      const loaded = await this.load(tenantId, runId);
      if (!loaded || ['COMPLETED', 'FAILED', 'STOPPED'].includes(loaded.run.status)) return;
      const { run, def } = loaded;
      if (run.status === 'WAITING') return; // woken only through resume()
      await this.persist(tenantId, runId, run.state, 'RUNNING');
      const res = await runWorkflow(def, run.state, await this.deps(tenantId, run));
      await this.finished(tenantId, run, res);
    } finally {
      this.release(tenantId);
    }
  }

  /** Completes a waiting step (timer fired, event arrived, form or approval decided). */
  async resume(tenantId: string, runId: string, stepId: string, payload: unknown): Promise<void> {
    const loaded = await this.load(tenantId, runId);
    if (!loaded || loaded.run.status !== 'WAITING') return;
    const { run, def } = loaded;
    if (run.state.steps[stepId]?.status !== 'WAITING') return;
    await this.persist(tenantId, runId, run.state, 'RUNNING');
    const res = await resumeRun(def, run.state, stepId, payload, await this.deps(tenantId, run));
    await this.finished(tenantId, run, res);
  }

  async stop(ctx: RequestContext, runId: string): Promise<void> {
    const loaded = await this.load(ctx.tenantId, runId);
    if (!loaded) return;
    const res = await stopRun(loaded.run.state);
    await this.persist(ctx.tenantId, runId, res.state, 'STOPPED');
    await this.dbs.withTenantTx(systemContext(ctx.tenantId), (tx) => tx.execute(sql`update workflow_run set status = 'STOPPED', finished_at = now() where id = ${runId}`));
  }

  async retry(tenantId: string, runId: string): Promise<void> {
    const loaded = await this.load(tenantId, runId);
    if (!loaded) return;
    const { run, def } = loaded;
    await this.persist(tenantId, runId, run.state, 'RUNNING');
    const res = await retryRun(def, run.state, await this.deps(tenantId, run));
    await this.finished(tenantId, run, res);
  }

  /* ---------------- maintenance (cron jobs) ---------------- */

  /** Wakes runs whose delay/timeout elapsed. The Redis zset is the index; the row is the truth. */
  async wakeDue(): Promise<number> {
    const due = await this.redis.client.zrangebyscore('wf:wake', 0, Date.now(), 'LIMIT', 0, 100);
    let n = 0;
    for (const member of due) {
      const [tenantId, runId] = member.split(':') as [string, string];
      if (!(await this.redis.client.zrem('wf:wake', member))) continue; // another worker took it
      const loaded = await this.load(tenantId, runId);
      const entry = loaded && Object.entries(loaded.run.state.steps).find(([, s]) => s.status === 'WAITING');
      if (!loaded || !entry || loaded.run.status !== 'WAITING') continue;
      const [stepId, st] = entry;
      const until = st.wait?.until ? new Date(st.wait.until).getTime() : 0;
      if (until > Date.now()) { await this.redis.client.zadd('wf:wake', until, member); continue; }
      await this.resume(tenantId, runId, stepId, st.wait?.kind === 'event' ? { timedOut: true } : { resumed: true });
      n++;
    }
    return n;
  }

  /** RUNNING runs with a stale heartbeat belong to a dead worker: queue them again. */
  async recoverStale(tenantId: string, staleMs = 5 * 60_000): Promise<number> {
    const stale = await this.dbs.withTenantTx(systemContext(tenantId), (tx) =>
      rows<{ id: string }>(tx, sql`select id from workflow_run where status = 'RUNNING' and heartbeat_at < now() - ${`${Math.floor(staleMs / 1000)} seconds`}::interval limit 100`),
    );
    for (const r of stale) {
      await this.dbs.withTenantTx(systemContext(tenantId), (tx) => tx.execute(sql`update workflow_run set status = 'ENQUEUED', heartbeat_at = now() where id = ${r.id} and status = 'RUNNING'`));
      await this.queues.enqueueRun(tenantId, r.id);
    }
    return stale.length;
  }

  /** Keeps the newest 1000 runs and 14 days per workflow. */
  async prune(tenantId: string): Promise<void> {
    await this.dbs.withTenantTx(systemContext(tenantId), (tx) =>
      tx.execute(sql`delete from workflow_run r where r.status in ('COMPLETED','FAILED','STOPPED') and (
        coalesce(r.finished_at, r.created_at) < now() - interval '14 days'
        or r.id in (select id from (select id, row_number() over (partition by workflow_id order by created_at desc) rn from workflow_run) x where x.rn > 1000))`),
    );
  }

  newState(def: WorkflowDefinition, trigger: unknown, causation?: WorkflowRunState['causation']): WorkflowRunState {
    return newRunState(def, trigger, causation);
  }
}
