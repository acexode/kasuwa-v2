import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows } from '../../../core/db/db.service';
import { NIL_UUID, RequestContext, systemContext } from '../../../core/request-context/request-context';
import { OnKasuwaEvent } from '../../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../../core/events/events.types';
import { S7_REDIS, WINDOW_LUA } from '../../usage/redis';
import { UsageService } from '../../usage/usage.service';
import { applyDecision, ChatEvent, loadApproval, MemoryTranscript, pendingApprovalCount, runLoop } from '../chat/loop';
import { AiGateway } from '../gateway/gateway.service';
import type { LlmMessage } from '../llm/types';
import { ToolRegistry } from '../tools/registry';
import { matchesCron } from './cron';

export const AGENT_RUNS_PER_HOUR = 100;
/** Max agent-caused runs per record per minute before the loop guard trips. */
export const LOOP_GUARD_MAX = 5;

export type AgentTrigger =
  | { type: 'record_event'; event: string; object?: string; /** Collect events for this many seconds and run once. */ batchSeconds?: number }
  | { type: 'cron'; cron: string };

export type Agent = {
  id: string;
  name: string;
  prompt: string;
  modelTier: 'fast' | 'smart';
  model: string | null;
  tools: string[];
  responseSchema: Record<string, unknown> | null;
  roleId: string | null;
  triggers: AgentTrigger[];
  isActive: boolean;
};

type AgentRow = {
  id: string;
  name: string;
  prompt: string;
  model_tier: 'fast' | 'smart';
  model: string | null;
  tools: string[];
  response_schema: Record<string, unknown> | null;
  role_id: string | null;
  triggers: AgentTrigger[];
  is_active: boolean;
};

const toAgent = (r: AgentRow): Agent => ({ id: r.id, name: r.name, prompt: r.prompt, modelTier: r.model_tier, model: r.model, tools: r.tools, responseSchema: r.response_schema, roleId: r.role_id, triggers: r.triggers, isActive: r.is_active });

export type AgentInput = Partial<Omit<Agent, 'id'>> & { name: string };

export type RunResult = {
  runId: string;
  status: 'running' | 'completed' | 'failed' | 'paused' | 'throttled' | 'skipped';
  output?: unknown;
  error?: string;
  approvalIds?: string[];
};

type RunTrigger = { kind: 'manual' | 'event' | 'cron' | 'batch'; events?: Array<Pick<KasuwaEvent, 'id' | 'type' | 'object' | 'recordId' | 'payload'>>; at?: string };

@Injectable()
export class AgentService {
  /** Hourly run cap per agent. A field so tests can lower it. */
  runsPerHour = AGENT_RUNS_PER_HOUR;

  constructor(
    private readonly dbs: DbService,
    private readonly gateway: AiGateway,
    private readonly registry: ToolRegistry,
    private readonly usage: UsageService,
    @Inject(S7_REDIS) private readonly redis: Redis,
  ) {}

  // ---- CRUD ----------------------------------------------------------------------------------------------------

  async list(ctx: RequestContext): Promise<Agent[]> {
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<AgentRow>(tx, sql`select * from ai_agent order by name`))).map(toAgent);
  }

  async get(ctx: RequestContext, id: string): Promise<Agent> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<AgentRow>(tx, sql`select * from ai_agent where id = ${id}`));
    if (!r) throw new NotFoundException('Agent not found');
    return toAgent(r);
  }

  async create(ctx: RequestContext, input: AgentInput): Promise<Agent> {
    const id = randomUUID();
    const r = await this.dbs.withTenantTx(ctx, async (tx) => {
      const created = await row<AgentRow>(
        tx,
        sql`insert into ai_agent (id, tenant_id, name, prompt, model_tier, model, tools, response_schema, role_id, triggers, is_active)
            values (${id}, ${ctx.tenantId}, ${input.name}, ${input.prompt ?? ''}, ${input.modelTier ?? 'smart'}, ${input.model ?? null}, ${pgTextArray(input.tools ?? [])}::text[],
                    ${input.responseSchema ? JSON.stringify(input.responseSchema) : null}::jsonb, ${input.roleId ?? null}, ${JSON.stringify(input.triggers ?? [])}::jsonb, ${input.isActive ?? true}) returning *`,
      );
      // Agents are role targets (ARCHITECTURE section 9): their permissions are exactly their role's.
      if (input.roleId) await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${ctx.tenantId}, ${input.roleId}, 'agent', ${id}) on conflict do nothing`);
      return created!;
    });
    return toAgent(r);
  }

  async update(ctx: RequestContext, id: string, patch: Partial<AgentInput>): Promise<Agent> {
    const cur = await this.get(ctx, id);
    const m = { ...cur, ...patch };
    const r = await this.dbs.withTenantTx(ctx, async (tx) => {
      const updated = await row<AgentRow>(
        tx,
        sql`update ai_agent set name = ${m.name}, prompt = ${m.prompt}, model_tier = ${m.modelTier}, model = ${m.model}, tools = ${pgTextArray(m.tools)}::text[],
            response_schema = ${m.responseSchema ? JSON.stringify(m.responseSchema) : null}::jsonb, role_id = ${m.roleId}, triggers = ${JSON.stringify(m.triggers)}::jsonb, is_active = ${m.isActive}, updated_at = now()
            where id = ${id} returning *`,
      );
      await tx.execute(sql`delete from role_assignment where target_type = 'agent' and target_id = ${id}`);
      if (m.roleId) await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${ctx.tenantId}, ${m.roleId}, 'agent', ${id})`);
      return updated!;
    });
    return toAgent(r);
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from role_assignment where target_type = 'agent' and target_id = ${id}`);
      await tx.execute(sql`delete from ai_agent where id = ${id}`);
    });
  }

  async runs(ctx: RequestContext, agentId: string, limit = 50) {
    return this.dbs.withTenantTx(ctx, (tx) => rows(tx, sql`select id, status, trigger, input, output, error, steps, created_at, finished_at from ai_agent_run where agent_id = ${agentId} order by created_at desc limit ${limit}`));
  }

  // ---- identity ------------------------------------------------------------------------------------------------

  /** The agent's own RequestContext: its role's flags only (plus AI, which every agent needs to use tools). */
  async contextFor(tenantId: string, agent: Agent): Promise<RequestContext> {
    const base = systemContext(tenantId, { type: 'agent', id: agent.id });
    const flags = new Set<string>([PermissionFlag.AI]);
    if (agent.roleId) {
      const r = await this.dbs.withTenantTx(base, (tx) => rows<{ flag: string }>(tx, sql`select flag from role_permission_flag where role_id = ${agent.roleId}`));
      for (const f of r) flags.add(f.flag);
    }
    return { ...base, userId: NIL_UUID, memberId: null, roleIds: agent.roleId ? [agent.roleId] : [], permissionFlags: flags, userName: agent.name };
  }

  // ---- running -------------------------------------------------------------------------------------------------

  private async hourlyAllowed(tenantId: string, agentId: string): Promise<boolean> {
    const bucket = Math.floor(Date.now() / 3_600_000);
    const res = (await this.redis.eval(WINDOW_LUA, 1, `s7:agentrun:${tenantId}:${agentId}:${bucket}`, '1', String(this.runsPerHour), '3700000', '1')) as [number, string, number];
    return res[0] === 1;
  }

  private async newRun(ctx: RequestContext, agent: Agent, trigger: RunTrigger, input: unknown, status: RunResult['status'], error?: string): Promise<string> {
    const id = randomUUID();
    await this.dbs.withTenantTx(ctx, (tx) =>
      tx.execute(
        sql`insert into ai_agent_run (id, tenant_id, agent_id, trigger, status, input, error, finished_at)
            values (${id}, ${ctx.tenantId}, ${agent.id}, ${JSON.stringify(trigger)}::jsonb, ${status}, ${JSON.stringify(input ?? null)}::jsonb, ${error ?? null}, ${status === 'running' ? null : sql`now()`})`,
      ),
    );
    return id;
  }

  /** Runs an agent now. Throttled to 100 runs per agent per hour (and to any configured `agent_run` limit). */
  async run(tenantId: string, agentId: string, input: unknown, trigger: RunTrigger = { kind: 'manual' }): Promise<RunResult> {
    const sys = systemContext(tenantId);
    const agent = await this.get(sys, agentId);
    const ctx = await this.contextFor(tenantId, agent);
    if (!agent.isActive) return { runId: await this.newRun(ctx, agent, trigger, input, 'skipped', 'agent is inactive'), status: 'skipped' };

    const limit = await this.usage.check({ tenantId, metric: 'agent_run', subjects: [{ type: 'agent', id: agent.id }] });
    if (!limit.allowed || !(await this.hourlyAllowed(tenantId, agent.id))) {
      return { runId: await this.newRun(ctx, agent, trigger, input, 'throttled', 'run limit reached'), status: 'throttled' };
    }
    const runId = await this.newRun(ctx, agent, trigger, input, 'running');
    const transcript = new MemoryTranscript([{ role: 'user', content: `Trigger: ${JSON.stringify(trigger)}\nInput: ${typeof input === 'string' ? input : JSON.stringify(input ?? null)}` }]);
    return this.drive(ctx, agent, runId, transcript, undefined);
  }

  /** The agent's own prompt plus the workspace-editable `agent.system` preamble. */
  private async system(ctx: RequestContext, agent: Agent): Promise<string> {
    const base = await this.gateway.renderTemplate(ctx, 'agent.system', { agentName: agent.name });
    return `${agent.prompt}

${base.text}`;
  }

  private async drive(ctx: RequestContext, agent: Agent, runId: string, transcript: MemoryTranscript, _unused: undefined): Promise<RunResult> {
    const steps: ChatEvent[] = [];
    try {
      const gen = runLoop({
        ctx, gateway: this.gateway, registry: this.registry, dbs: this.dbs, transcript, system: await this.system(ctx, agent), allow: agent.tools,
        tier: agent.modelTier, model: agent.model ?? undefined, runId, skipApproval: true, purpose: 'agent', subjects: [{ type: 'agent', id: agent.id }],
      });
      let end;
      for (;;) {
        const n = await gen.next();
        if (n.done) {
          end = n.value;
          break;
        }
        if (n.value.type !== 'text') steps.push(n.value);
      }
      if (end.status === 'paused') {
        await this.save(ctx, runId, 'paused', { steps, pending: { approvalIds: end.approvalIds, messages: transcript.list } });
        return { runId, status: 'paused', approvalIds: end.approvalIds };
      }
      let output: unknown = end.text;
      if (agent.responseSchema) {
        const r = await this.gateway.complete({
          ctx, purpose: 'agent_structure', tier: 'fast', subjects: [{ type: 'agent', id: agent.id }], responseSchema: agent.responseSchema,
          messages: [{ role: 'user', content: `Return the result below as JSON matching the schema.\n\n${end.text}` }],
        });
        try {
          output = JSON.parse(r.text);
        } catch {
          output = { text: end.text };
        }
      }
      await this.save(ctx, runId, 'completed', { steps, output });
      return { runId, status: 'completed', output };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      await this.save(ctx, runId, 'failed', { steps, error });
      return { runId, status: 'failed', error };
    }
  }

  private async save(ctx: RequestContext, runId: string, status: string, d: { steps?: unknown; output?: unknown; error?: string; pending?: unknown }) {
    await this.dbs.withTenantTx(ctx, (tx) =>
      tx.execute(
        sql`update ai_agent_run set status = ${status}, steps = ${JSON.stringify(d.steps ?? [])}::jsonb, output = ${d.output === undefined ? null : JSON.stringify(d.output)}::jsonb,
            error = ${d.error ?? null}, pending = ${d.pending === undefined ? null : JSON.stringify(d.pending)}::jsonb, finished_at = ${status === 'paused' ? null : sql`now()`} where id = ${runId}`,
      ),
    );
  }

  /** Answers a paused run's pending question/approval and continues it once nothing is pending. */
  async resume(ctx: RequestContext, runId: string, approvalId: string, input: { decision: 'approve' | 'reject'; editedArgs?: Record<string, unknown>; answer?: unknown }): Promise<RunResult> {
    const run = await this.dbs.withTenantTx(ctx, (tx) => row<{ agent_id: string; status: string; pending: { messages: LlmMessage[] } | null }>(tx, sql`select agent_id, status, pending from ai_agent_run where id = ${runId}`));
    if (!run || run.status !== 'paused' || !run.pending) throw new NotFoundException('Run is not waiting for input');
    const agent = await this.get(ctx, run.agent_id);
    const agentCtx = await this.contextFor(ctx.tenantId, agent);
    const approval = await loadApproval(this.dbs, ctx, approvalId);
    if (!approval || approval.run_id !== runId) throw new NotFoundException('Approval not found');
    const transcript = new MemoryTranscript(run.pending.messages);
    // The decision is made by the human in `ctx`, but approved tools execute as the agent (its role bounds them).
    await applyDecision({ ctx: agentCtx, registry: this.registry, dbs: this.dbs, transcript }, approval, input);
    if ((await pendingApprovalCount(this.dbs, ctx, { runId })) > 0) {
      await this.save(agentCtx, runId, 'paused', { pending: { messages: transcript.list } });
      return { runId, status: 'paused' };
    }
    return this.drive(agentCtx, agent, runId, transcript, undefined);
  }

  // ---- triggers ------------------------------------------------------------------------------------------------

  /** Per-record circuit breaker so agents that change each other's records cannot loop forever. */
  private async loopGuardTripped(tenantId: string, event: KasuwaEvent): Promise<boolean> {
    if (event.actor.type !== 'agent' || !event.recordId) return false;
    const key = `s7:agentloop:${tenantId}:${event.object}:${event.recordId}`;
    const n = await this.redis.incr(key);
    if (n === 1) await this.redis.expire(key, 60);
    return n > LOOP_GUARD_MAX;
  }

  /** Called for every outbox event (worker process). */
  @OnKasuwaEvent('record.*')
  async onRecordEvent(event: KasuwaEvent): Promise<void> {
    const sys = systemContext(event.tenantId);
    const agents = (await this.list(sys)).filter((a) => a.isActive);
    for (const agent of agents) {
      for (const trig of agent.triggers) {
        if (trig.type !== 'record_event' || trig.event !== event.type || (trig.object && trig.object !== event.object)) continue;
        // An agent never reacts to its own writes.
        if (event.actor.type === 'agent' && event.actor.id === agent.id) {
          const ctx = await this.contextFor(event.tenantId, agent);
          await this.newRun(ctx, agent, { kind: 'event', events: [slim(event)] }, null, 'skipped', 'self-caused event');
          continue;
        }
        if (await this.loopGuardTripped(event.tenantId, event)) {
          const ctx = await this.contextFor(event.tenantId, agent);
          await this.newRun(ctx, agent, { kind: 'event', events: [slim(event)] }, null, 'skipped', 'loop guard: too many agent-caused changes on this record');
          continue;
        }
        if (trig.batchSeconds && trig.batchSeconds > 0) {
          const key = `s7:agentbatch:${event.tenantId}:${agent.id}`;
          await this.redis.rpush(key, JSON.stringify(slim(event)));
          await this.redis.zadd('s7:agentbatches', 'NX', Date.now() + trig.batchSeconds * 1000, `${event.tenantId}:${agent.id}`);
        } else {
          await this.run(event.tenantId, agent.id, { events: [slim(event)] }, { kind: 'event', events: [slim(event)] });
        }
      }
    }
  }

  /** Runs every batch whose window has closed: one run per agent with all collected events. */
  async flushBatches(now: number = Date.now()): Promise<number> {
    const due = await this.redis.zrangebyscore('s7:agentbatches', 0, now);
    let n = 0;
    for (const member of due) {
      const removed = await this.redis.zrem('s7:agentbatches', member);
      if (!removed) continue; // another worker took it
      const [tenantId, agentId] = member.split(':') as [string, string];
      const key = `s7:agentbatch:${tenantId}:${agentId}`;
      const items = (await this.redis.lrange(key, 0, -1)).map((s) => JSON.parse(s) as RunTrigger['events'] extends (infer E)[] | undefined ? E : never);
      await this.redis.del(key);
      if (!items.length) continue;
      await this.run(tenantId, agentId, { events: items }, { kind: 'batch', events: items });
      n++;
    }
    return n;
  }

  /** Fires cron triggers due at `date` for one tenant. De-duplicated per agent per minute. */
  async tickCron(tenantId: string, date: Date = new Date()): Promise<number> {
    const agents = (await this.list(systemContext(tenantId))).filter((a) => a.isActive);
    const minute = Math.floor(date.getTime() / 60_000);
    let n = 0;
    for (const a of agents) {
      for (const t of a.triggers) {
        if (t.type !== 'cron' || !matchesCron(t.cron, date)) continue;
        const first = await this.redis.set(`s7:agentcron:${a.id}:${minute}`, '1', 'EX', 120, 'NX');
        if (!first) continue;
        await this.run(tenantId, a.id, { cron: t.cron, at: date.toISOString() }, { kind: 'cron', at: date.toISOString() });
        n++;
      }
    }
    return n;
  }

  /** Cron entry point for the worker: ticks every active tenant, then flushes closed batches. */
  async tickAll(date: Date = new Date()): Promise<number> {
    const tenants = await rows<{ id: string }>(this.dbs.db, sql`select id from tenant where status = 'active'`);
    let n = 0;
    for (const t of tenants) n += await this.tickCron(t.id, date);
    return n + (await this.flushBatches(date.getTime()));
  }
}

function slim(e: KasuwaEvent) {
  return { id: e.id, type: e.type, object: e.object, recordId: e.recordId, payload: e.payload };
}

function pgTextArray(a: string[]): string {
  return `{${a.map((x) => `"${x.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`;
}
