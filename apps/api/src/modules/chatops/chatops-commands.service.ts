import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../../core/db/db.service';
import { ProblemException } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { ApprovalsService } from '../approvals/approvals.service';
import { memberContext } from '../common/member-context';
import { DefsService } from '../metadata-advanced/defs.service';
import { SearchService } from '../search/search.service';
import { TasksService } from '../activities/tasks.service';
import { ChatOpsService } from './chatops.service';
import type { ChatMessage, ParsedAction, ParsedCommand, ResolvedInstall } from './types';

const HELP = [
  '`/kasuwa search <text>`: find a record',
  '`/kasuwa task <title>`: create a task for yourself',
  '`/kasuwa approve <id>` or `/kasuwa reject <id> <reason>`: decide an approval',
  '`/kasuwa link`: connect this chat account to your Kasuwa login',
].join('\n');

const errText = (e: unknown): string => (e instanceof ProblemException ? (e.detail ?? e.title) : e instanceof Error ? e.message : 'unknown error');
const webBase = (): string => process.env.WEB_URL ?? 'http://localhost:3100';

/** Handles `/kasuwa ...` and button clicks. Everything runs with the permissions of the linked member, never more. */
@Injectable()
export class ChatOpsCommandService {
  constructor(
    private readonly chat: ChatOpsService,
    private readonly dbs: DbService,
    private readonly permissions: PermissionService,
    private readonly search: SearchService,
    private readonly defs: DefsService,
    private readonly tasks: TasksService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private async actingContext(install: ResolvedInstall, externalUserId: string): Promise<RequestContext | null> {
    const memberId = await this.chat.linkedMember(install, externalUserId);
    return memberId ? memberContext(this.dbs, this.permissions, install.tenantId, memberId) : null;
  }

  private async unlinkedReply(install: ResolvedInstall, externalUserId: string): Promise<string> {
    const code = await this.chat.createLinkCode(install, externalUserId);
    return `I do not know who you are in Kasuwa yet. Sign in to Kasuwa, open Settings > Chat integrations and enter this code within 15 minutes: *${code}*`;
  }

  /** Returns the reply text. */
  async command(install: ResolvedInstall, cmd: ParsedCommand): Promise<string> {
    const [verb = 'help', ...rest] = cmd.text.split(/\s+/).filter(Boolean);
    const arg = rest.join(' ');
    const v = verb.toLowerCase();
    if (v === 'help' || v === '') return HELP;
    if (v === 'link') return this.unlinkedReply(install, cmd.externalUserId);
    const ctx = await this.actingContext(install, cmd.externalUserId);
    if (!ctx) return this.unlinkedReply(install, cmd.externalUserId);
    try {
      if (v === 'search') return await this.doSearch(ctx, arg);
      if (v === 'task') return await this.doTask(ctx, arg);
      if (v === 'approve' || v === 'reject') return await this.doDecision(ctx, v, rest[0], rest.slice(1).join(' '));
    } catch (e) {
      return `That did not work: ${errText(e)}`;
    }
    return HELP;
  }

  private async doSearch(ctx: RequestContext, q: string): Promise<string> {
    if (q.length < 2) return 'Tell me what to search for, for example `/kasuwa search acme`.';
    const [hits, slug] = await Promise.all([
      this.dbs.withTenantTx(ctx, async (tx) => this.search.search(tx, ctx, await this.defs.load(tx), q, { limit: 5 })),
      row<{ slug: string }>(this.dbs.db, sql`select slug from tenant where id = ${ctx.tenantId}`),
    ]);
    if (!hits.length) return `Nothing found for "${q}".`;
    return hits.map((h) => `- ${h.object}: ${h.title} <${webBase()}/${slug?.slug}/objects/${h.object}/${h.id}>`).join('\n');
  }

  private async doTask(ctx: RequestContext, title: string): Promise<string> {
    if (title.length < 2) return 'Give the task a title, for example `/kasuwa task Call Ada tomorrow`.';
    const t = await this.tasks.create(ctx, { title: title.slice(0, 200), status: 'TODO', assigneeId: ctx.memberId, targets: [], reminders: [], reminderOffsetsMinutes: [] });
    return `Created task "${t.title}".`;
  }

  private async doDecision(ctx: RequestContext, decision: 'approve' | 'reject', id: string | undefined, comment: string): Promise<string> {
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return `Usage: \`/kasuwa ${decision} <approval id>\`${decision === 'reject' ? ' <reason>' : ''}`;
    if (decision === 'reject' && !comment) return 'Please give a reason: `/kasuwa reject <id> <reason>`.';
    const approvals = this.moduleRef.get(ApprovalsService, { strict: false });
    const r = await approvals.decide(ctx, id, decision, comment || undefined);
    return `Approval ${r.status.toLowerCase()}.`;
  }

  /** Button click. Returns the text to show, plus whether it changed anything (so the card can be resolved). */
  async action(install: ResolvedInstall, a: ParsedAction): Promise<{ text: string; done: boolean }> {
    const [kind, id] = a.actionId.split(':');
    if ((kind !== 'approve' && kind !== 'reject') || !id) return { text: 'That button is not supported.', done: false };
    const ctx = await this.actingContext(install, a.externalUserId);
    if (!ctx) return { text: await this.unlinkedReply(install, a.externalUserId), done: false };
    try {
      const approvals = this.moduleRef.get(ApprovalsService, { strict: false });
      const r = await approvals.decide(ctx, id, kind, kind === 'reject' ? 'Rejected from chat' : undefined);
      return { text: `You ${kind === 'approve' ? 'approved' : 'rejected'} this request (${r.status.toLowerCase()}).`, done: true };
    } catch (e) {
      return { text: `That did not work: ${errText(e)}`, done: false };
    }
  }

  resolvedCard(base: ChatMessage, text: string): ChatMessage {
    return { title: base.title, text, link: base.link };
  }
}
