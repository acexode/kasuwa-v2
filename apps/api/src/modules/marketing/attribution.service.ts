import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { notFound, parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';

export type Touch = { source?: string | null; medium?: string | null; campaign?: string | null; term?: string | null; content?: string | null; channel?: string; refType?: string; refId?: string; visitorId?: string | null; at?: Date };

export const InfluenceQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  model: z.enum(['first', 'last', 'linear', 'u_shaped']).default('linear'),
});

const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null);

/** UTM keys (utm_source...) or plain names from a request into a Touch; null when there is no campaign signal at all. */
export function touchFromParams(p: Record<string, unknown> | undefined | null, extra: Pick<Touch, 'channel' | 'refType' | 'refId' | 'visitorId'> = {}): Touch | null {
  if (!p) return null;
  const t: Touch = { source: clean(p.utm_source ?? p.source), medium: clean(p.utm_medium ?? p.medium), campaign: clean(p.utm_campaign ?? p.campaign), term: clean(p.utm_term ?? p.term), content: clean(p.utm_content ?? p.content), ...extra };
  return t.source || t.medium || t.campaign ? t : null;
}

export type AttributionModel = 'first' | 'last' | 'linear' | 'u_shaped';
export const ATTRIBUTION_MODELS: AttributionModel[] = ['first', 'last', 'linear', 'u_shaped'];

/** Credit per touch for one won deal; touches must be in time order. U-shaped: 40% first, 40% last, 20% shared by the middle (50/50 with two touches). */
export function creditFor(model: AttributionModel, n: number): number[] {
  if (n === 0) return [];
  if (model === 'first') return Array.from({ length: n }, (_, i) => (i === 0 ? 1 : 0));
  if (model === 'last') return Array.from({ length: n }, (_, i) => (i === n - 1 ? 1 : 0));
  if (model === 'u_shaped') {
    if (n === 1) return [1];
    if (n === 2) return [0.5, 0.5];
    return Array.from({ length: n }, (_, i) => (i === 0 || i === n - 1 ? 0.4 : 0.2 / (n - 2)));
  }
  return Array.from({ length: n }, () => 1 / n);
}

@Injectable()
export class AttributionService {
  constructor(private readonly db: DbService) {}

  async recordTouch(tx: Tx, tenantId: string, personId: string, t: Touch): Promise<void> {
    await tx.execute(sql`insert into marketing_touch (tenant_id, person_id, visitor_id, source, medium, campaign, term, content, channel, ref_type, ref_id, touched_at)
      values (${tenantId}, ${personId}, ${t.visitorId ?? null}, ${t.source ?? null}, ${t.medium ?? null}, ${t.campaign ?? null}, ${t.term ?? null}, ${t.content ?? null}, ${t.channel ?? 'web'}, ${t.refType ?? null}, ${t.refId ?? null}, ${(t.at ?? new Date()).toISOString()})`);
  }

  async touches(ctx: RequestContext, personId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from person where id = ${personId} and deleted_at is null`))) throw notFound('Contact not found');
      return rows(tx, sql`select id, source, medium, campaign, term, content, channel, ref_type as "refType", ref_id as "refId", touched_at as "touchedAt" from marketing_touch where tenant_id = ${ctx.tenantId} and person_id = ${personId} order by touched_at`);
    });
  }

  /** First and last touch of a contact, or of the contact behind an opportunity. */
  async summary(ctx: RequestContext, object: 'person' | 'opportunity', id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      let personId: string | null = id;
      if (object === 'person' && !(await row(tx, sql`select 1 from person where id = ${id} and deleted_at is null`))) throw notFound('Contact not found');
      if (object === 'opportunity') {
        const o = await row<{ p: string | null }>(tx, sql`select point_of_contact_id as p from opportunity where id = ${id} and deleted_at is null`);
        if (!o) throw notFound('Deal not found');
        personId = o.p;
      }
      if (!personId) return { first: null, last: null, count: 0 };
      const all = await rows<{ source: string | null; medium: string | null; campaign: string | null; touched_at: string }>(tx, sql`select source, medium, campaign, touched_at from marketing_touch where tenant_id = ${ctx.tenantId} and person_id = ${personId} order by touched_at`);
      const f = (r?: (typeof all)[number]) => (r ? { source: r.source, medium: r.medium, campaign: r.campaign, touchedAt: r.touched_at } : null);
      return { first: f(all[0]), last: f(all[all.length - 1]), count: all.length };
    });
  }

  /**
   * Campaign influence: for each won opportunity in the window, the touches of its point of contact up to the close date share
   * the deal amount by the chosen model. Amounts are minor units grouped per currency (never summed across currencies).
   */
  async influence(ctx: RequestContext, q: unknown) {
    const b = parse(InfluenceQuery, q);
    return this.db.withTenantTx(ctx, async (tx) => {
      const deals = await rows<{ id: string; poc: string; minor: string; currency: string; close: string }>(tx, sql`
        select id, point_of_contact_id as poc, coalesce(amount->>'amountMinor', '0') as minor, coalesce(amount->>'currencyCode', 'NGN') as currency,
               coalesce(close_date::timestamptz, updated_at)::text as close
        from opportunity where tenant_id = ${ctx.tenantId} and deleted_at is null and stage = 'WON' and point_of_contact_id is not null
          ${b.from ? sql`and coalesce(close_date::timestamptz, updated_at) >= ${b.from}` : sql``} ${b.to ? sql`and coalesce(close_date::timestamptz, updated_at) <= ${b.to}` : sql``}`);
      const agg = new Map<string, { campaign: string; currency: string; revenueMinor: bigint; deals: Set<string>; touches: number }>();
      let unattributed = 0;
      for (const d of deals) {
        const ts = await rows<{ campaign: string | null; source: string | null }>(tx, sql`select campaign, source from marketing_touch where tenant_id = ${ctx.tenantId} and person_id = ${d.poc} and touched_at <= ${d.close} and (campaign is not null or source is not null) order by touched_at`);
        if (!ts.length) { unattributed++; continue; }
        const credits = creditFor(b.model, ts.length);
        const total = BigInt(d.minor);
        ts.forEach((t, i) => {
          if (credits[i] === 0) return;
          const label = t.campaign ?? `(${t.source})`;
          const key = `${label}|${d.currency}`;
          const cur = agg.get(key) ?? { campaign: label, currency: d.currency, revenueMinor: 0n, deals: new Set<string>(), touches: 0 };
          cur.revenueMinor += BigInt(Math.round(Number(total) * credits[i]!));
          cur.deals.add(d.id);
          cur.touches++;
          agg.set(key, cur);
        });
      }
      const contacts = await rows<{ campaign: string; contacts: number }>(tx, sql`select coalesce(campaign, '(' || source || ')') as campaign, count(distinct person_id)::int as contacts from marketing_touch where tenant_id = ${ctx.tenantId} and (campaign is not null or source is not null) group by 1`);
      return {
        model: b.model,
        unattributedDeals: unattributed,
        rows: [...agg.values()]
          .map((r) => ({ campaign: r.campaign, currencyCode: r.currency, revenueMinor: r.revenueMinor.toString(), influencedDeals: r.deals.size, touches: r.touches, contacts: contacts.find((c) => c.campaign === r.campaign)?.contacts ?? 0 }))
          .sort((a, c) => (BigInt(c.revenueMinor) > BigInt(a.revenueMinor) ? 1 : -1)),
      };
    });
  }
}
