import { ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../../core/db/db.service';
import type { RequestContext } from '../../../core/request-context/request-context';
import { AiGateway } from '../gateway/gateway.service';
import { maskSensitiveFields } from '../gateway/redact';
import { PERMISSION_PORT, PermissionPort, RECORD_GATEWAY, RecordGateway } from '../ports';
import { SkillService } from '../skills/skill.service';
import { ChatContext, ToolRegistry } from '../tools/registry';
import { applyDecision, ChatEvent, loadApproval, pendingApprovalCount, runLoop, ThreadTranscript } from './loop';

export type Thread = { id: string; title: string | null; ownerMemberId: string; recordRef: unknown; createdAt: string; updatedAt: string; shared?: boolean };
export type Mention = { object: string; id: string };

type ThreadRow = { id: string; title: string | null; owner_member_id: string; record_ref: unknown; created_at: Date; updated_at: Date };
const toThread = (r: ThreadRow, memberId?: string): Thread => ({
  id: r.id,
  title: r.title,
  ownerMemberId: r.owner_member_id,
  recordRef: r.record_ref,
  createdAt: new Date(r.created_at).toISOString(),
  updatedAt: new Date(r.updated_at).toISOString(),
  shared: memberId ? r.owner_member_id !== memberId : undefined,
});

/** The owner id used for threads: the member, or the actor id for api keys and agents. */
export const ownerOf = (ctx: RequestContext): string => ctx.memberId ?? ctx.actor.id;

@Injectable()
export class ChatService {
  constructor(
    private readonly dbs: DbService,
    private readonly gateway: AiGateway,
    private readonly registry: ToolRegistry,
    private readonly skills: SkillService,
    @Inject(RECORD_GATEWAY) private readonly records: RecordGateway,
    @Optional() @Inject(PERMISSION_PORT) private readonly permissions?: PermissionPort,
  ) {}

  // ---- threads -------------------------------------------------------------------------------------------------

  async createThread(ctx: RequestContext, input: { title?: string; recordRef?: Mention } = {}): Promise<Thread> {
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      row<ThreadRow>(tx, sql`insert into ai_thread (tenant_id, owner_member_id, title, record_ref) values (${ctx.tenantId}, ${ownerOf(ctx)}, ${input.title ?? null}, ${input.recordRef ? JSON.stringify(input.recordRef) : null}::jsonb) returning *`),
    );
    return toThread(r!);
  }

  /** Own threads plus threads shared with the caller. */
  async listThreads(ctx: RequestContext): Promise<Thread[]> {
    const me = ownerOf(ctx);
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      rows<ThreadRow>(tx, sql`select t.* from ai_thread t where t.owner_member_id = ${me} or exists (select 1 from ai_thread_share s where s.thread_id = t.id and s.member_id = ${me}) order by t.updated_at desc limit 200`),
    );
    return r.map((x) => toThread(x, me));
  }

  /** Throws unless the caller owns the thread or it was shared with them. */
  async getThread(ctx: RequestContext, id: string, opts: { ownerOnly?: boolean } = {}): Promise<Thread> {
    const me = ownerOf(ctx);
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      row<ThreadRow & { shared: boolean }>(tx, sql`select t.*, exists (select 1 from ai_thread_share s where s.thread_id = t.id and s.member_id = ${me}) as shared from ai_thread t where t.id = ${id}`),
    );
    if (!r) throw new NotFoundException('Thread not found');
    if (r.owner_member_id !== me && (opts.ownerOnly || !r.shared)) throw new NotFoundException('Thread not found');
    return toThread(r, me);
  }

  async messages(ctx: RequestContext, threadId: string) {
    await this.getThread(ctx, threadId);
    return this.dbs.withTenantTx(ctx, (tx) => rows(tx, sql`select id, role, parts, created_at from ai_message where thread_id = ${threadId} order by created_at, id`));
  }

  async share(ctx: RequestContext, threadId: string, memberIds: string[]): Promise<void> {
    await this.getThread(ctx, threadId, { ownerOnly: true });
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from ai_thread_share where thread_id = ${threadId}`);
      for (const m of memberIds) {
        // Only members of this tenant can be added (RLS scopes tenant_member).
        const ok = await row(tx, sql`select 1 from tenant_member where id = ${m}`);
        if (!ok) throw new ForbiddenException('Unknown member');
        await tx.execute(sql`insert into ai_thread_share (tenant_id, thread_id, member_id) values (${ctx.tenantId}, ${threadId}, ${m})`);
      }
    });
  }

  async rename(ctx: RequestContext, threadId: string, title: string): Promise<void> {
    await this.getThread(ctx, threadId, { ownerOnly: true });
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update ai_thread set title = ${title} where id = ${threadId}`));
  }

  async deleteThread(ctx: RequestContext, threadId: string): Promise<void> {
    await this.getThread(ctx, threadId, { ownerOnly: true });
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from ai_thread where id = ${threadId}`));
  }

  // ---- conversation --------------------------------------------------------------------------------------------

  private async systemPrompt(ctx: RequestContext, skillNames: string[], mentions: Mention[], context: ChatContext = {}): Promise<string> {
    const base = await this.gateway.renderTemplate(ctx, 'chat.system', { userName: ctx.userName ?? '' });
    const parts = [base.text];
    for (const name of skillNames) {
      const s = await this.skills.getByName(ctx, name);
      if (s) parts.push(`Skill "${s.name}" (follow these steps):\n${s.body}`);
    }
    if (mentions.length) {
      const settings = await this.gateway.getSettings(ctx.tenantId);
      const objects = await this.records.listObjects(ctx);
      const ctxLines: string[] = [];
      for (const m of mentions) {
        try {
          await this.permissions?.assertObject(ctx, m.object, 'read');
          const rec = await this.records.get(ctx, m.object, m.id);
          if (rec) ctxLines.push(`${m.object} ${m.id}: ${JSON.stringify(maskSensitiveFields(rec, [...settings.sensitiveFields, ...(objects.find((o) => o.apiName === m.object)?.fields.filter((f) => f.sensitive).map((f) => f.apiName) ?? [])]))}`);
        } catch {
          ctxLines.push(`${m.object} ${m.id}: (not accessible)`);
        }
      }
      parts.push(`The user mentioned these records:\n${ctxLines.join('\n')}`);
    }
    const where = await this.contextPrompt(ctx, context);
    if (where) parts.push(where);
    return parts.join('\n\n');
  }

  /** Tells the model what the user is looking at. Objects the user cannot read are left out. */
  private async contextPrompt(ctx: RequestContext, c: ChatContext): Promise<string | null> {
    const lines: string[] = [];
    const readable = async (object: string) => {
      try {
        await this.permissions?.assertObject(ctx, object, 'read');
        return true;
      } catch {
        return false;
      }
    };
    if (c.view && (await readable(c.view.object))) {
      const v = c.view;
      lines.push(`The user is looking at the ${v.object} view "${v.name ?? 'unnamed'}"${v.count != null ? ` showing ${v.count} records` : ''}. View filter: ${JSON.stringify(v.filter ?? {})}. Sort: ${JSON.stringify(v.sort ?? [])}.${v.search ? ` Search box: "${v.search}".` : ''} Use read_view to list its records, and suggest_filter to propose a new filter for it.`);
    }
    if (c.selection?.ids.length && (await readable(c.selection.object))) {
      lines.push(`The user selected ${c.selection.ids.length} ${c.selection.object} records. Ids: ${c.selection.ids.join(',')}. Read them with search_records (filter {"id":{"in":[...]}}) and change them with bulk_update_records to change them (the user approves first).`);
    }
    return lines.length ? lines.join('\n') : null;
  }

  /** Sends a user message and streams the assistant turn, tool calls included. */
  async *send(ctx: RequestContext, threadId: string, input: { text: string; mentions?: Mention[]; skills?: string[]; context?: ChatContext }): AsyncGenerator<ChatEvent> {
    await this.getThread(ctx, threadId, { ownerOnly: true });
    const transcript = new ThreadTranscript(this.dbs, ctx, threadId);
    const first = (await transcript.messages()).length === 0;
    await transcript.addUser(input.text);
    try {
      const system = await this.systemPrompt(ctx, input.skills ?? [], input.mentions ?? [], input.context);
      const end = yield* runLoop({ ctx, gateway: this.gateway, registry: this.registry, dbs: this.dbs, transcript, system, threadId, purpose: 'chat', viewContext: input.context });
      if (end.status === 'completed') yield { type: 'done', text: end.text, model: '', credits: 0 };
    } catch (e) {
      yield { type: 'error', message: e instanceof Error ? e.message : String(e), code: (e as { code?: string }).code };
    }
    if (first) await this.generateTitle(ctx, threadId, input.text);
  }

  /** Approve (optionally with edited args), reject, or answer a pausing tool. Continues the run once nothing is pending. */
  async *decide(ctx: RequestContext, approvalId: string, input: { decision: 'approve' | 'reject'; editedArgs?: Record<string, unknown>; answer?: unknown }): AsyncGenerator<ChatEvent> {
    const approval = await loadApproval(this.dbs, ctx, approvalId);
    if (!approval || !approval.thread_id) throw new NotFoundException('Approval not found');
    const thread = await this.getThread(ctx, approval.thread_id, { ownerOnly: true });
    if (approval.status !== 'pending') throw new ForbiddenException('This approval was already decided');
    const transcript = new ThreadTranscript(this.dbs, ctx, thread.id);
    const res = await applyDecision({ ctx, registry: this.registry, dbs: this.dbs, transcript }, approval, input);
    yield { type: 'tool_result', id: approval.tool_call_id ?? approval.id, name: approval.tool, state: res.state, content: res.content };
    if ((await pendingApprovalCount(this.dbs, ctx, { threadId: thread.id })) > 0) return;
    try {
      const system = await this.systemPrompt(ctx, [], []);
      const end = yield* runLoop({ ctx, gateway: this.gateway, registry: this.registry, dbs: this.dbs, transcript, system, threadId: thread.id, purpose: 'chat' });
      if (end.status === 'completed') yield { type: 'done', text: end.text, model: '', credits: 0 };
    } catch (e) {
      yield { type: 'error', message: e instanceof Error ? e.message : String(e), code: (e as { code?: string }).code };
    }
  }

  async pendingApprovals(ctx: RequestContext, threadId: string) {
    await this.getThread(ctx, threadId);
    return this.dbs.withTenantTx(ctx, (tx) => rows(tx, sql`select id, tool, kind, summary, args, status, created_at from ai_approval where thread_id = ${threadId} and status = 'pending' order by created_at`));
  }

  private async generateTitle(ctx: RequestContext, threadId: string, text: string): Promise<void> {
    try {
      const r = await this.gateway.complete({ ctx, purpose: 'thread_title', tier: 'fast', system: 'Return only a short conversation title of at most six words. [[title]]', prompt: { template: 'thread.title', vars: { text: text.slice(0, 300) } } });
      const title = r.text.replace(/["\n]/g, '').trim().slice(0, 80);
      if (title) await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update ai_thread set title = ${title} where id = ${threadId} and title is null`));
    } catch {
      // A failed title (limit, policy) must never break the chat.
    }
  }
}
