import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { SegmentRules, type Filter } from '@kasuwa/shared';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, notFound, parse } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { CONSENT_PORT, denyConsentFallback, type ConsentPort } from '../marketing/ports';
import { primaryEmail } from '../marketing/util';
import { JourneysService } from '../marketing/journeys.service';

const MAX_MEMBERS = 50_000;
const PAGE = 200;

export type SegmentRow = { id: string; name: string; object_type: string; rules: unknown; mode: string; refresh_minutes: number; last_materialised_at: string | null };
export type MaterialiseResult = { total: number; contactable: number; joined: string[]; left: string[] };

@Injectable()
export class SegmentsService {
  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    private readonly journeys: JourneysService,
    @Optional() @Inject(CONSENT_PORT) private readonly consentPort?: ConsentPort,
  ) {}

  get consent(): ConsentPort {
    return this.consentPort ?? denyConsentFallback;
  }

  /** Whether consent checks are real; the UI states "consent is not configured" when false. */
  consentStatus(): { configured: boolean } {
    return { configured: this.consent.configured };
  }

  // ---- rule evaluation --------------------------------------------------------------------------------------
  private async pageIds(tx: Tx, ctx: RequestContext, object: string, filter: Filter | undefined, field = 'id'): Promise<string[]> {
    const out: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.records.list(tx, ctx, object, { filter, limit: PAGE, cursor, skipCount: true, sort: 'id:asc' });
      for (const r of page.data) {
        const v = r[field];
        if (typeof v === 'string') out.push(v);
      }
      if (!page.pageInfo.hasNextPage || out.length >= MAX_MEMBERS) break;
      cursor = page.pageInfo.endCursor ?? undefined;
    }
    return out;
  }

  /** Ids of the records matching the rules: main filter, related-object conditions and engagement conditions, all AND-ed. */
  async resolve(tx: Tx, ctx: RequestContext, objectType: string, rawRules: unknown): Promise<string[]> {
    const rules = parse(SegmentRules, rawRules ?? {});
    if (rules.activity.length && objectType !== 'person') throw badRequest('Engagement conditions only apply to contact segments');
    const and: Filter[] = [];
    if (Object.keys(rules.filter).length) and.push(rules.filter as Filter);

    for (const rel of rules.related) {
      if (rel.direction === 'forward') {
        const relatedIds = await this.pageIds(tx, ctx, rel.object, rel.filter as Filter);
        and.push({ [rel.via]: { [rel.match === 'any' ? 'in' : 'nin']: relatedIds } } as Filter);
      } else {
        const memberIds = [...new Set(await this.pageIds(tx, ctx, rel.object, rel.filter as Filter, rel.via))];
        and.push({ id: { [rel.match === 'any' ? 'in' : 'nin']: memberIds } } as Filter);
      }
    }

    let ids = await this.pageIds(tx, ctx, objectType, and.length ? ({ and } as Filter) : undefined);
    for (const a of rules.activity) {
      const since = new Date(Date.now() - a.withinDays * 86_400_000).toISOString();
      const hits = new Set((await rows<{ person_id: string }>(tx, sql`select person_id from marketing_activity where tenant_id = ${ctx.tenantId} and kind = ${a.kind} and occurred_at >= ${since} group by person_id having count(*) >= ${a.min}`)).map((r) => r.person_id));
      ids = ids.filter((id) => (a.mode === 'has' ? hits.has(id) : !hits.has(id)));
    }
    return ids;
  }

  async preview(ctx: RequestContext, input: { object: string; rules: unknown }): Promise<{ count: number; sample: Record<string, unknown>[] }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const ids = await this.resolve(tx, ctx, input.object, input.rules);
      const sample = ids.length ? (await this.records.list(tx, ctx, input.object, { filter: { id: { in: ids.slice(0, 10) } } as Filter, limit: 10, skipCount: true })).data : [];
      return { count: ids.length, sample };
    });
  }

  // ---- materialisation ---------------------------------------------------------------------------------------
  private async contactable(tx: Tx, tenantId: string, objectType: string, ids: string[], channel: 'email' | 'whatsapp' | 'sms'): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>(); // id -> exclusion reason (null = contactable)
    if (!ids.length) return out;
    const personOf = new Map<string, string | null>();
    if (objectType === 'person') ids.forEach((id) => personOf.set(id, id));
    else {
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        const page = await this.records.list(tx, systemContext(tenantId), objectType, { filter: { id: { in: chunk } } as Filter, limit: 500, skipCount: true });
        for (const r of page.data) personOf.set(String(r.id), (r.personId ?? r.contactId ?? null) as string | null);
      }
    }
    for (const id of ids) {
      const pid = personOf.get(id);
      if (!pid) { out.set(id, 'no_contact'); continue; }
      const d = await this.consent.canContact(tx, tenantId, { personId: pid, channel, purpose: 'marketing' });
      out.set(id, d.allowed ? null : (d.reason ?? 'no_consent'));
    }
    return out;
  }

  /** Recomputes membership, records joins/leaves, flags members that cannot be contacted, then offers joiners to journeys. */
  async materialise(tenantId: string, segmentId: string): Promise<MaterialiseResult> {
    const ctx = systemContext(tenantId);
    const result = await this.db.withTenantTx(ctx, async (tx) => {
      const seg = await row<SegmentRow>(tx, sql`select id, name, object_type, rules, mode, refresh_minutes, last_materialised_at from segment where id = ${segmentId} and deleted_at is null for update`);
      if (!seg) throw notFound('Segment not found');
      const rules = parse(SegmentRules, seg.rules ?? {});
      const ids = await this.resolve(tx, ctx, seg.object_type, seg.rules);
      const flags = await this.contactable(tx, tenantId, seg.object_type, ids, rules.channel);
      const existing = new Map((await rows<{ record_id: string }>(tx, sql`select record_id from segment_member where segment_id = ${segmentId}`)).map((r) => [r.record_id, true]));
      const now = new Set(ids);
      const joined = ids.filter((id) => !existing.has(id));
      const left = [...existing.keys()].filter((id) => !now.has(id));

      if (left.length) {
        await tx.execute(sql`delete from segment_member where segment_id = ${segmentId} and record_id in (select jsonb_array_elements_text(${JSON.stringify(left)}::jsonb)::uuid)`);
        await tx.execute(sql`insert into segment_membership_event (tenant_id, segment_id, record_id, kind, reason) select ${tenantId}, ${segmentId}, x::uuid, 'leave', 'rules' from jsonb_array_elements_text(${JSON.stringify(left)}::jsonb) x`);
      }
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500).map((id) => ({ id, reason: flags.get(id) ?? null }));
        await tx.execute(sql`insert into segment_member (tenant_id, segment_id, record_id, contactable, exclusion_reason)
          select ${tenantId}, ${segmentId}, (x->>'id')::uuid, (x->>'reason') is null, x->>'reason' from jsonb_array_elements(${JSON.stringify(chunk)}::jsonb) x
          on conflict (segment_id, record_id) do update set contactable = excluded.contactable, exclusion_reason = excluded.exclusion_reason`);
      }
      if (joined.length) {
        await tx.execute(sql`insert into segment_membership_event (tenant_id, segment_id, record_id, kind, reason) select ${tenantId}, ${segmentId}, x::uuid, 'join', 'rules' from jsonb_array_elements_text(${JSON.stringify(joined)}::jsonb) x`);
      }
      const contactable = ids.filter((id) => flags.get(id) === null).length;
      await tx.execute(sql`update segment set member_count = ${ids.length}, contactable_count = ${contactable}, last_materialised_at = now() where id = ${segmentId}`);
      return { total: ids.length, contactable, joined, left, objectType: seg.object_type, flags };
    });
    // Journey entry happens after commit, for people who can be contacted only.
    if (result.objectType === 'person') {
      const enrol = result.joined.filter((id) => result.flags.get(id) === null);
      if (enrol.length) await this.journeys.onSegmentJoin(tenantId, segmentId, enrol);
    }
    return { total: result.total, contactable: result.contactable, joined: result.joined, left: result.left };
  }

  /** Cron: refreshes live segments every run and scheduled ones when their interval has elapsed. */
  async refreshDue(tenantId: string): Promise<number> {
    const due = await this.db.withTenantTx(systemContext(tenantId), (tx) =>
      rows<{ id: string }>(tx, sql`select id from segment where deleted_at is null and (mode = 'live' or last_materialised_at is null or last_materialised_at <= now() - make_interval(mins => refresh_minutes))`),
    );
    let n = 0;
    for (const s of due) {
      try { await this.materialise(tenantId, s.id); n++; } catch { /* a broken rule must not block the others; the UI shows the stale timestamp */ }
    }
    return n;
  }

  /** The caller must be able to see the segment (programme RLS) before system-level work runs on it. */
  async assertVisible(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from segment where id = ${id} and deleted_at is null`))) throw notFound('Segment not found');
    });
  }

  // ---- reads -----------------------------------------------------------------------------------------------
  async members(ctx: RequestContext, segmentId: string, opts: { contactableOnly?: boolean; limit?: number } = {}) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const seg = await row<{ id: string; object_type: string }>(tx, sql`select id, object_type from segment where id = ${segmentId} and deleted_at is null`);
      if (!seg) throw notFound('Segment not found');
      const m = await rows<{ record_id: string; contactable: boolean; exclusion_reason: string | null; added_at: string }>(
        tx, sql`select record_id, contactable, exclusion_reason, added_at from segment_member where segment_id = ${segmentId} ${opts.contactableOnly ? sql`and contactable` : sql``} order by added_at desc limit ${Math.min(opts.limit ?? 100, 500)}`,
      );
      return m.map((x) => ({ recordId: x.record_id, objectType: seg.object_type, contactable: x.contactable, exclusionReason: x.exclusion_reason, addedAt: x.added_at }));
    });
  }

  async history(ctx: RequestContext, segmentId: string, limit = 100) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from segment where id = ${segmentId} and deleted_at is null`))) throw notFound('Segment not found');
      return (await rows<{ record_id: string; kind: string; reason: string | null; occurred_at: string }>(tx, sql`select record_id, kind, reason, occurred_at from segment_membership_event where segment_id = ${segmentId} order by occurred_at desc limit ${Math.min(limit, 500)}`))
        .map((e) => ({ recordId: e.record_id, kind: e.kind, reason: e.reason, occurredAt: e.occurred_at }));
    });
  }

  /** Contactable email addresses of a person segment: the audience handed to email campaigns and broadcasts. */
  async contactableEmails(tx: Tx, tenantId: string, segmentId: string): Promise<{ personId: string; email: string }[]> {
    const r = await rows<{ id: string; emails: Record<string, unknown> | null }>(tx, sql`select p.id, p.emails from segment_member m join person p on p.id = m.record_id where m.segment_id = ${segmentId} and m.tenant_id = ${tenantId} and m.contactable and p.deleted_at is null`);
    return r.flatMap((p) => { const email = primaryEmail(p.emails); return email ? [{ personId: p.id, email }] : []; });
  }
}
