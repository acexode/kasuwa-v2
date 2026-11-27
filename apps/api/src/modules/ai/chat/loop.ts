import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../../core/db/db.service';
import type { RequestContext } from '../../../core/request-context/request-context';
import type { UsageSubject } from '../../usage/usage.types';
import type { AiGateway } from '../gateway/gateway.service';
import type { LlmMessage, LlmToolCall, ModelTier } from '../llm/types';
import { ChatContext, LAZY_THRESHOLD, ToolRegistry } from '../tools/registry';

/** Where a conversation's messages live: an `ai_thread` in chat, memory for an agent run. */
export type Transcript = {
  messages(): Promise<LlmMessage[]>;
  addAssistant(text: string, calls: LlmToolCall[]): Promise<void>;
  addToolResult(call: { id: string; name: string }, content: string, state: 'done' | 'error' | 'rejected'): Promise<void>;
};

export class MemoryTranscript implements Transcript {
  constructor(public list: LlmMessage[] = []) {}
  async messages() {
    return this.list;
  }
  async addAssistant(text: string, calls: LlmToolCall[]) {
    this.list.push({ role: 'assistant', content: text, toolCalls: calls.length ? calls : undefined });
  }
  async addToolResult(call: { id: string; name: string }, content: string) {
    this.list.push({ role: 'tool', toolCallId: call.id, toolName: call.name, content });
  }
}

type Part =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool-call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool-result'; id: string; name: string; content: string; state: 'done' | 'error' | 'rejected' };

export class ThreadTranscript implements Transcript {
  constructor(
    private readonly dbs: DbService,
    private readonly ctx: RequestContext,
    private readonly threadId: string,
  ) {}

  async messages(): Promise<LlmMessage[]> {
    const rs = await this.dbs.withTenantTx(this.ctx, (tx) => rows<{ role: string; parts: Part[] }>(tx, sql`select role, parts from ai_message where thread_id = ${this.threadId} order by created_at, id`));
    const out: LlmMessage[] = [];
    for (const r of rs) {
      if (r.role === 'user' || r.role === 'system') out.push({ role: r.role, content: r.parts.filter((p): p is Extract<Part, { type: 'text' }> => p.type === 'text').map((p) => p.text).join('\n') });
      else if (r.role === 'assistant') {
        const text = r.parts.filter((p): p is Extract<Part, { type: 'text' }> => p.type === 'text').map((p) => p.text).join('');
        const calls = r.parts.filter((p): p is Extract<Part, { type: 'tool-call' }> => p.type === 'tool-call').map((p) => ({ id: p.id, name: p.name, args: p.args }));
        out.push({ role: 'assistant', content: text, toolCalls: calls.length ? calls : undefined });
      } else {
        for (const p of r.parts) if (p.type === 'tool-result') out.push({ role: 'tool', toolCallId: p.id, toolName: p.name, content: p.content });
      }
    }
    return out;
  }

  private insert(role: string, parts: Part[]) {
    return this.dbs.withTenantTx(this.ctx, async (tx) => {
      await tx.execute(sql`insert into ai_message (tenant_id, thread_id, role, parts) values (${this.ctx.tenantId}, ${this.threadId}, ${role}, ${JSON.stringify(parts)}::jsonb)`);
      await tx.execute(sql`update ai_thread set updated_at = now() where id = ${this.threadId}`);
    });
  }

  async addUser(text: string) {
    await this.insert('user', [{ type: 'text', text }]);
  }
  async addAssistant(text: string, calls: LlmToolCall[]) {
    const parts: Part[] = [];
    if (text) parts.push({ type: 'text', text });
    for (const c of calls) parts.push({ type: 'tool-call', id: c.id, name: c.name, args: c.args });
    await this.insert('assistant', parts);
  }
  async addToolResult(call: { id: string; name: string }, content: string, state: 'done' | 'error' | 'rejected') {
    await this.insert('tool', [{ type: 'tool-result', id: call.id, name: call.name, content, state }]);
  }
}

export type ChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; id: string; name: string; state: 'done' | 'error' | 'rejected'; content: string }
  | { type: 'approval_required'; approvalId: string; tool: string; kind: string; summary: string; args: Record<string, unknown> }
  | { type: 'done'; text: string; model: string; credits: number }
  | { type: 'error'; message: string; code?: string };

export type LoopEnd = { status: 'completed'; text: string } | { status: 'paused'; approvalIds: string[] };

export type LoopParams = {
  ctx: RequestContext;
  gateway: AiGateway;
  registry: ToolRegistry;
  dbs: DbService;
  transcript: Transcript;
  system: string;
  allow?: string[] | null;
  tier?: ModelTier;
  model?: string;
  maxSteps?: number;
  threadId?: string;
  runId?: string;
  /** Agents run unattended: write tools in their allowlist execute without a human (pausing tools still pause). */
  skipApproval?: boolean;
  subjects?: UsageSubject[];
  purpose: string;
  responseSchema?: Record<string, unknown>;
  /** View and selection the user is looking at; passed to tools. */
  viewContext?: ChatContext;
};

const truncate = (s: string, n = 20_000) => (s.length > n ? `${s.slice(0, n)}...[truncated]` : s);

/** The shared tool loop. Yields UI events; returns when the model finishes or a human decision is needed. */
export async function* runLoop(p: LoopParams): AsyncGenerator<ChatEvent, LoopEnd> {
  const max = p.maxSteps ?? 8;
  const loaded = new Set<string>();
  let lastText = '';
  let lastModel = '';
  let credits = 0;

  for (let step = 0; step < max; step++) {
    await p.registry.refreshDisabled(p.ctx.tenantId);
    const visible = p.registry.visible(p.ctx, p.allow);
    // Large tool sets are exposed lazily: the core read tools plus whatever the model discovered.
    const lazy = visible.length > LAZY_THRESHOLD;
    const core = new Set(['search_tools', 'search_records', 'get_record', 'list_objects', 'read_view', 'read_records', 'suggest_filter', 'bulk_update_records', 'ask_question', 'list_skills', 'load_skill']);
    const offered = lazy ? visible.filter((t) => core.has(t.name) || loaded.has(t.name)) : visible;

    const messages = await p.transcript.messages();
    let text = '';
    let response;
    for await (const ev of p.gateway.stream({ ctx: p.ctx, purpose: p.purpose, system: p.system, messages, tools: offered.map((t) => p.registry.spec(t)), tier: p.tier, model: p.model, subjects: p.subjects, responseSchema: p.responseSchema })) {
      if (ev.type === 'text') {
        text += ev.delta;
        yield { type: 'text', delta: ev.delta };
      } else if (ev.type === 'meta') {
        response = ev.response;
      }
    }
    if (!response) throw new Error('No response from the model');
    lastText = response.text || text;
    lastModel = response.model;
    credits += response.credits;
    await p.transcript.addAssistant(response.text, response.toolCalls);
    if (!response.toolCalls.length) return { status: 'completed', text: lastText };

    const pending: string[] = [];
    for (const call of response.toolCalls) {
      yield { type: 'tool_call', id: call.id, name: call.name, args: call.args };
      const out = await p.registry.run(call.name, call.args, { ctx: p.ctx, threadId: p.threadId, runId: p.runId, viewContext: p.viewContext }, { skipApproval: p.skipApproval });
      if (out.status === 'approval_required') {
        const id = randomUUID();
        await p.dbs.withTenantTx(p.ctx, (tx) =>
          tx.execute(
            sql`insert into ai_approval (id, tenant_id, thread_id, run_id, requested_by, tool, tool_call_id, summary, kind, args)
                values (${id}, ${p.ctx.tenantId}, ${p.threadId ?? null}, ${p.runId ?? null}, ${p.ctx.memberId ?? null}, ${call.name}, ${call.id}, ${out.summary}, ${out.kind}, ${JSON.stringify(out.args)}::jsonb)`,
          ),
        );
        pending.push(id);
        yield { type: 'approval_required', approvalId: id, tool: call.name, kind: out.kind, summary: out.summary, args: out.args };
        continue;
      }
      const content = out.status === 'ok' ? truncate(JSON.stringify(out.result ?? null)) : JSON.stringify({ error: out.error });
      const state = out.status === 'ok' ? 'done' : 'error';
      await p.transcript.addToolResult(call, content, state);
      if (call.name === 'search_tools' && out.status === 'ok') for (const t of (out.result as Array<{ name: string }>).slice(0, 8)) loaded.add(t.name);
      yield { type: 'tool_result', id: call.id, name: call.name, state, content };
    }
    if (pending.length) return { status: 'paused', approvalIds: pending };
  }
  yield { type: 'error', message: 'Stopped after the maximum number of tool steps' };
  void lastModel;
  void credits;
  return { status: 'completed', text: lastText };
}

export type ApprovalRow = {
  id: string;
  thread_id: string | null;
  run_id: string | null;
  tool: string;
  tool_call_id: string | null;
  kind: string;
  args: Record<string, unknown>;
  status: string;
  summary: string | null;
  requested_by: string | null;
};

export async function loadApproval(dbs: DbService, ctx: RequestContext, id: string): Promise<ApprovalRow | undefined> {
  return dbs.withTenantTx(ctx, (tx) => row<ApprovalRow>(tx, sql`select * from ai_approval where id = ${id}`));
}

export async function pendingApprovalCount(dbs: DbService, ctx: RequestContext, where: { threadId?: string; runId?: string }): Promise<number> {
  const r = await dbs.withTenantTx(ctx, (tx) =>
    row<{ n: string }>(tx, where.threadId ? sql`select count(*) n from ai_approval where thread_id = ${where.threadId} and status = 'pending'` : sql`select count(*) n from ai_approval where run_id = ${where.runId} and status = 'pending'`),
  );
  return Number(r?.n ?? 0);
}

/**
 * Applies a human decision to a pending approval: runs the tool (possibly with edited args) or records the
 * rejection, and writes the tool result into the transcript. Returns the stored content.
 */
export async function applyDecision(
  p: Pick<LoopParams, 'ctx' | 'registry' | 'dbs' | 'transcript'>,
  approval: ApprovalRow,
  decision: { decision: 'approve' | 'reject'; editedArgs?: Record<string, unknown>; answer?: unknown },
): Promise<{ state: 'done' | 'error' | 'rejected'; content: string }> {
  const call = { id: approval.tool_call_id ?? approval.id, name: approval.tool };
  // Claim first so a double click cannot run the tool twice.
  const claimed = await p.dbs.withTenantTx(p.ctx, (tx) => row<{ id: string }>(tx, sql`update ai_approval set status = 'approved' where id = ${approval.id} and status = 'pending' returning id`));
  if (!claimed) throw new Error('This approval was already decided');
  let state: 'done' | 'error' | 'rejected';
  let content: string;
  let result: unknown = null;
  let status: string;
  if (decision.decision === 'reject') {
    state = 'rejected';
    content = JSON.stringify({ error: 'The user rejected this action.' });
    status = 'rejected';
  } else {
    const args = decision.editedArgs ?? approval.args;
    const out = await p.registry.run(approval.tool, args, { ctx: p.ctx, threadId: approval.thread_id ?? undefined, runId: approval.run_id ?? undefined, approved: true, answer: decision.answer });
    if (out.status === 'ok') {
      state = 'done';
      result = out.result;
      content = truncate(JSON.stringify(out.result ?? null));
      status = 'executed';
    } else {
      state = 'error';
      content = JSON.stringify({ error: out.status === 'error' ? out.error : 'approval loop' });
      status = 'failed';
    }
  }
  await p.dbs.withTenantTx(p.ctx, (tx) =>
    tx.execute(
      sql`update ai_approval set status = ${status}, edited_args = ${decision.editedArgs ? JSON.stringify(decision.editedArgs) : null}::jsonb,
          result = ${JSON.stringify(result)}::jsonb, decided_by = ${p.ctx.memberId ?? null}, decided_at = now() where id = ${approval.id}`,
    ),
  );
  await p.transcript.addToolResult(call, content, state);
  return { state, content };
}
