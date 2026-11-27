import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, rows } from '../../core/db/db.service';
import { parse } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { writeTimeline } from '../workflows/timeline';
import { CONSENT_PORT, denyConsentFallback, type ConsentPort } from './ports';
import { normalisePhone } from './util';

/** Built-in opt-out words (English, French, Nigerian Pidgin). Tenants add their own. */
export const DEFAULT_OPTOUT_KEYWORDS = ['stop', 'stopall', 'stop all', 'unsubscribe', 'cancel', 'end', 'quit', 'optout', 'opt out', 'comot', 'comot am', 'no more', 'arret', 'arreter', 'desabonner', 'desabonnement'];

export const InboundMessage = z.object({ channel: z.enum(['whatsapp', 'sms']), from: z.string().min(5).max(40), text: z.string().max(1000) });

/** Lowercase, drop accents and punctuation, collapse spaces. */
export const normaliseKeywordText = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * A reply opts out when it is a keyword on its own or the keyword leads a very short message ("STOP please", "Comot me").
 * Longer sentences that merely contain the word ("please don't stop the offers") are not opt-outs.
 */
export function isOptOut(text: string, keywords: string[]): { matched: boolean; keyword?: string } {
  const n = normaliseKeywordText(text);
  if (!n) return { matched: false };
  const words = n.split(' ');
  // Longest first, so "comot am" is reported as that and not as "comot".
  for (const k of keywords.map(normaliseKeywordText).sort((a, b) => b.length - a.length)) {
    if (n === k) return { matched: true, keyword: k };
    if (words.length <= 3 && (n.startsWith(`${k} `))) return { matched: true, keyword: k };
  }
  return { matched: false };
}

@Injectable()
export class OptOutService {
  constructor(private readonly db: DbService, @Optional() @Inject(CONSENT_PORT) private readonly consentPort?: ConsentPort) {}

  private get consent(): ConsentPort { return this.consentPort ?? denyConsentFallback; }

  async keywords(tenantId: string): Promise<string[]> {
    const extra = await this.db.withTenantTx(systemContext(tenantId), (tx) => rows<{ keyword: string }>(tx, sql`select keyword from optout_keyword where tenant_id = ${tenantId}`));
    return [...DEFAULT_OPTOUT_KEYWORDS, ...extra.map((e) => e.keyword)];
  }

  async customKeywords(ctx: RequestContext): Promise<string[]> {
    return (await this.db.withTenantTx(ctx, (tx) => rows<{ keyword: string }>(tx, sql`select keyword from optout_keyword where tenant_id = ${ctx.tenantId} order by keyword`))).map((r) => r.keyword);
  }

  async addKeyword(ctx: RequestContext, body: unknown): Promise<void> {
    const b = parse(z.object({ keyword: z.string().min(2).max(40) }), body);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into optout_keyword (tenant_id, keyword) values (${ctx.tenantId}, ${normaliseKeywordText(b.keyword)}) on conflict do nothing`));
  }

  async removeKeyword(ctx: RequestContext, keyword: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from optout_keyword where tenant_id = ${ctx.tenantId} and keyword = ${normaliseKeywordText(keyword)}`));
  }

  /**
   * Called by the channel layer for every inbound WhatsApp/SMS. Runs synchronously (no queue), so an opt-out takes effect in the
   * same request: the local suppression row stops further sends immediately, the consent ledger is told when it is bound,
   * and queued broadcast messages and journey enrolments for the number are cancelled.
   */
  async handleInbound(tenantId: string, raw: unknown): Promise<{ optedOut: boolean; keyword?: string; personIds: string[]; cancelledMessages: number }> {
    const m = parse(InboundMessage, raw);
    const phone = normalisePhone(m.from);
    const hit = isOptOut(m.text, await this.keywords(tenantId));
    if (!hit.matched || !phone) return { optedOut: false, personIds: [], cancelledMessages: 0 };
    const ctx = systemContext(tenantId);
    return this.db.withTenantTx(ctx, async (tx) => {
      const people = await rows<{ id: string }>(tx, sql`select id from person where tenant_id = ${tenantId} and deleted_at is null and (
        regexp_replace(coalesce(phones->>'primaryPhoneNumber', ''), '[^0-9]', '', 'g') = ${phone}
        or regexp_replace(coalesce(phones->>'primaryPhoneCallingCode', '') || ltrim(coalesce(phones->>'primaryPhoneNumber', ''), '0'), '[^0-9]', '', 'g') = ${phone})`);
      await tx.execute(sql`insert into marketing_optout (tenant_id, channel, phone, person_id, keyword) values (${tenantId}, ${m.channel}, ${phone}, ${people[0]?.id ?? null}, ${hit.keyword ?? null}) on conflict (tenant_id, channel, phone) do nothing`);
      const cancelled = await tx.execute(sql`update broadcast_delivery set status = 'skipped', reason = 'opted_out' where tenant_id = ${tenantId} and phone = ${phone} and status = 'queued'`);
      for (const p of people) {
        await this.consent.record(tx, tenantId, { personId: p.id, channel: m.channel, purpose: 'marketing', granted: false, source: 'keyword', evidence: { keyword: hit.keyword, at: new Date().toISOString() } });
        await tx.execute(sql`update journey_enrolment set status = 'exited', exit_reason = 'opted_out', finished_at = now(), next_run_at = null, wait_event = null where person_id = ${p.id} and status = 'active'`);
        await writeTimeline(tx, ctx, { name: 'marketing.opted-out', targetObject: 'person', targetId: p.id, properties: { channel: m.channel, keyword: hit.keyword } });
      }
      return { optedOut: true, keyword: hit.keyword, personIds: people.map((p) => p.id), cancelledMessages: cancelled.rowCount ?? 0 };
    });
  }
}
