import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { notFound } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AiGateway, isAiConfigured } from '../ai/gateway/gateway.service';

export type ThreadMessage = { id: string; direction: 'IN' | 'OUT'; speaker: string; body: string; at: string };
export type ConversationThread = { conversationId: string; channel: string; startedAt: string; endedAt: string; counterpart: string | null; messages: ThreadMessage[] };
export type ReceivedPayment = { id: string; amountMinor: string; currency: string; method: string | null; provider: string | null; bank: string | null; reference: string | null; paidAt: string; invoiceNumber: string | null; viaLink: boolean };

/** Messages further apart than this start a new entry in the timeline. */
export const THREAD_GAP_MS = 4 * 3_600_000;

type Msg = { id: string; conversation_id: string; channel: string; direction: 'IN' | 'OUT'; sender_type: string; body: string | null; kind: string; created_at: string; sender_name: string | null };

/** Pure: one conversation's messages (oldest first) cut into threads wherever the gap is longer than `gapMs`. */
export function splitThreads(messages: ThreadMessage[], gapMs = THREAD_GAP_MS): ThreadMessage[][] {
  const out: ThreadMessage[][] = [];
  for (const m of messages) {
    const last = out[out.length - 1];
    if (last && Date.parse(m.at) - Date.parse(last[last.length - 1]!.at) <= gapMs) last.push(m);
    else out.push([m]);
  }
  return out;
}

/** Pure: the first word of a name, how people speak of each other in a thread. */
export const firstName = (name: string | null | undefined): string | null => name?.trim().split(/\s+/)[0] || null;

/** Pure: the text shown for a message that has no body (media, a template, an interactive reply). */
export function bodyOf(m: { body: string | null; kind: string }): string {
  if (m.body && m.body.trim()) return m.body;
  return m.kind && m.kind !== 'TEXT' ? `[${m.kind.toLowerCase()}]` : '';
}

@Injectable()
export class ContactFeedService {
  constructor(private readonly dbs: DbService, private readonly records: RecordsService, private readonly permissions: PermissionService, private readonly gateway: AiGateway) {}

  /** WhatsApp, SMS and web chat conversations of a contact, newest thread first, each with speaker lines and times. */
  async threads(ctx: RequestContext, personId: string, limit = 20): Promise<ConversationThread[]> {
    await this.permissions.assertObject(ctx, 'conversation', 'read');
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const person = await this.records.get(tx, ctx, 'person', personId);
      const customer = (person.name as { firstName?: string } | null)?.firstName?.trim() || null;
      const ms = await rows<Msg>(tx, sql`
        select m.id, m.conversation_id, c.channel, m.direction, m.sender_type, m.body, m.kind, m.created_at,
          (select u.name from tenant_member tm join "user" u on u.id = tm.user_id where tm.id = m.sender_member_id) as sender_name
        from chat_message m join conversation c on c.id = m.conversation_id
        where c.person_id = ${personId} and c.deleted_at is null and m.deleted_at is null and c.channel in ('WHATSAPP', 'SMS', 'WEBCHAT')
        order by m.conversation_id, m.created_at
        limit 2000`);
      const byConv = new Map<string, Msg[]>();
      for (const m of ms) byConv.set(m.conversation_id, [...(byConv.get(m.conversation_id) ?? []), m]);
      const threads: ConversationThread[] = [];
      for (const [conversationId, list] of byConv) {
        const view: ThreadMessage[] = list.map((m) => ({
          id: m.id, direction: m.direction,
          speaker: m.direction === 'IN' ? (customer ?? '') : (firstName(m.sender_name) ?? (m.sender_type === 'BOT' ? 'Bot' : '')),
          body: bodyOf(m), at: toIso(m.created_at),
        }));
        const named = firstName(list.find((m) => m.direction === 'OUT' && m.sender_name)?.sender_name);
        for (const t of splitThreads(view)) {
          threads.push({ conversationId, channel: list[0]!.channel, startedAt: t[0]!.at, endedAt: t[t.length - 1]!.at, counterpart: named, messages: t });
        }
      }
      return threads.sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt)).slice(0, Math.min(Math.max(limit, 1), 100));
    });
  }

  /** Payments that settled one of the contact's invoices, newest first. */
  async payments(ctx: RequestContext, personId: string, limit = 20): Promise<ReceivedPayment[]> {
    await this.permissions.assertObject(ctx, 'payment', 'read');
    return this.dbs.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, 'person', personId);
      const rs = await rows<{ id: string; amount: { amountMinor?: string; currencyCode?: string } | null; method: string | null; provider: string | null; reference: string | null; paid_at: string | null; created_at: string; raw: Record<string, unknown> | null; invoice_number: string | null; payment_link_id: string | null }>(tx, sql`
        select p.id, p.amount, p.method, p.provider, p.reference, p.paid_at, p.created_at, p.raw, i.invoice_number, p.payment_link_id
        from payment p join invoice i on i.id = p.invoice_id
        where i.contact_id = ${personId} and p.status = 'SUCCEEDED' and p.deleted_at is null
        order by coalesce(p.paid_at, p.created_at) desc limit ${Math.min(Math.max(limit, 1), 100)}`);
      return rs.map((p) => {
        const raw = p.raw ?? {};
        const auth = (raw.authorization ?? {}) as Record<string, unknown>;
        const bank = [raw.bank, auth.bank].find((b): b is string => typeof b === 'string' && b.trim() !== '') ?? null;
        return {
          id: p.id, amountMinor: p.amount?.amountMinor ?? '0', currency: p.amount?.currencyCode ?? 'NGN', method: p.method, provider: p.provider, bank, reference: p.reference,
          paidAt: toIso(p.paid_at ?? p.created_at), invoiceNumber: p.invoice_number, viaLink: !!p.payment_link_id,
        };
      });
    });
  }

  /**
   * Three-line summary of a call, from its stored transcript only. `summary` is null when there is no transcript or no AI provider,
   * and the page then leaves the summary out.
   */
  async callSummary(ctx: RequestContext, personId: string, callId: string): Promise<{ summary: string[] | null }> {
    await this.permissions.assertObject(ctx, 'call', 'read');
    const lines = await this.dbs.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, 'person', personId);
      if (!(await row(tx, sql`select 1 from call_record where id = ${callId} and person_id = ${personId} and deleted_at is null`))) throw notFound('Call not found');
      const t = await row<{ lines: { speaker: string; text: string }[] }>(tx, sql`select lines from call_transcript where call_id = ${callId}`);
      return Array.isArray(t?.lines) ? t!.lines : [];
    });
    if (!lines.length) return { summary: null };
    if (!isAiConfigured(await this.gateway.getSettings(ctx.tenantId))) return { summary: null };
    try {
      const transcript = lines.map((l) => `${l.speaker === 'agent' ? 'Agent' : 'Customer'}: ${l.text}`).join('\n').slice(0, 12_000);
      const r = await this.gateway.complete({ ctx, purpose: 'call_summary', tier: 'fast', prompt: { template: 'call.summary', vars: { transcript } } });
      if (/^mock:/i.test(r.text.trim())) return { summary: null };
      const bullets = r.text.split('\n').map((l) => l.replace(/^[\s\-*•·\d.)]+/, '').trim()).filter(Boolean).slice(0, 5);
      return { summary: bullets.length ? bullets : null };
    } catch {
      return { summary: null };
    }
  }
}
