import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AiGateway, isAiConfigured } from '../ai/gateway/gateway.service';
import { findPromise, pickNextAction, windowLeft, type NextAction, type NextActionFacts } from './next-action.rules';

export const DismissInput = z.object({ key: z.string().min(1).max(200) });

@Injectable()
export class NextActionService {
  constructor(private readonly dbs: DbService, private readonly records: RecordsService, private readonly gateway: AiGateway) {}

  private async facts(tx: Tx, personId: string, now: Date): Promise<NextActionFacts> {
    const calls = await rows<{ id: string; at: string; lines: { speaker: string; text: string }[] }>(tx, sql`
      select c.id, coalesce(c.started_at, c.created_at) as at, t.lines from call_record c join call_transcript t on t.call_id = c.id
      where c.person_id = ${personId} and c.deleted_at is null and coalesce(c.started_at, c.created_at) > now() - interval '7 days'
      order by coalesce(c.started_at, c.created_at) desc limit 5`);
    let promise: NextActionFacts['promise'] = null;
    for (const c of calls) {
      const quote = findPromise(Array.isArray(c.lines) ? c.lines : []);
      if (quote) { promise = { callId: c.id, at: toIso(c.at), quote }; break; }
    }
    const conv = await row<{ id: string; channel: string; last_inbound_at: string; preview: string | null }>(tx, sql`
      select c.id, c.channel, c.last_inbound_at, c.last_message_preview as preview from conversation c
      where c.person_id = ${personId} and c.deleted_at is null and c.status <> 'DONE' and c.channel in ('WHATSAPP', 'SMS') and c.last_inbound_at is not null
        and (select m.direction from chat_message m where m.conversation_id = c.id and m.deleted_at is null order by m.created_at desc limit 1) = 'IN'
      order by c.last_inbound_at desc limit 1`);
    const overdue = await row<{ id: string; number: string | null; due: string; minor: string; currency: string }>(tx, sql`
      select id, invoice_number as number, due_date::text as due, (balance_due->>'amountMinor') as minor, currency from invoice
      where contact_id = ${personId} and kind = 'INVOICE' and status in ('ISSUED', 'PARTIALLY_PAID', 'OVERDUE') and deleted_at is null
        and due_date < current_date and coalesce((balance_due->>'amountMinor')::bigint, 0) > 0
      order by due_date limit 1`);
    return {
      promise,
      replyOwed: conv ? { conversationId: conv.id, channel: conv.channel === 'SMS' ? 'SMS' : 'WHATSAPP', lastInboundAt: toIso(conv.last_inbound_at), preview: conv.preview, windowMinutesLeft: conv.channel === 'SMS' ? null : windowLeft(toIso(conv.last_inbound_at), now) } : null,
      overdue: overdue ? { invoiceId: overdue.id, number: overdue.number ?? '', dueDate: overdue.due, amountMinor: overdue.minor, currency: overdue.currency } : null,
    };
  }

  private async current(tx: Tx, ctx: RequestContext, personId: string): Promise<NextAction | null> {
    // Reading the person enforces object, field and programme access.
    await this.records.get(tx, ctx, 'person', personId);
    const gone = await rows<{ key: string }>(tx, sql`select key from next_action_dismissal where member_id = ${ctx.memberId} and person_id = ${personId}`);
    return pickNextAction(await this.facts(tx, personId, new Date()), new Set(gone.map((g) => g.key)));
  }

  async get(ctx: RequestContext, personId: string): Promise<{ suggestion: NextAction | null; ai: boolean }> {
    const suggestion = await this.dbs.withTenantTx(ctx, (tx) => this.current(tx, ctx, personId));
    const ai = suggestion ? isAiConfigured(await this.gateway.getSettings(ctx.tenantId)) : false;
    return { suggestion, ai };
  }

  async dismiss(ctx: RequestContext, personId: string, key: string): Promise<{ dismissed: true }> {
    if (!ctx.memberId) throw badRequest('Only a member can put a suggestion off');
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, 'person', personId);
      await tx.execute(sql`insert into next_action_dismissal (tenant_id, member_id, person_id, key) values (${ctx.tenantId}, ${ctx.memberId}, ${personId}, ${key})
        on conflict (tenant_id, member_id, person_id, key) do nothing`);
    });
    return { dismissed: true };
  }

  /**
   * Words for the message the suggestion calls for. The model only phrases the facts of the rule; without a provider, or on any
   * failure, `text` is null and the page uses its own wording.
   */
  async draft(ctx: RequestContext, personId: string, key: string): Promise<{ text: string | null }> {
    const s = await this.dbs.withTenantTx(ctx, (tx) => this.current(tx, ctx, personId));
    if (!s || s.key !== key) return { text: null };
    if (!isAiConfigured(await this.gateway.getSettings(ctx.tenantId))) return { text: null };
    const person = await this.dbs.withTenantTx(ctx, (tx) => this.records.get(tx, ctx, 'person', personId));
    const name = (person.name as { firstName?: string } | null)?.firstName ?? '';
    try {
      const r = await this.gateway.complete({ ctx, purpose: 'next_action_draft', tier: 'fast', prompt: { template: 'nba.draft', vars: { rule: s.rule, firstName: name, userName: ctx.userName ?? '', facts: JSON.stringify(s.params) } } });
      const text = r.text.trim();
      return { text: text && !/^mock:/i.test(text) ? text.slice(0, 1200) : null };
    } catch {
      return { text: null };
    }
  }
}
