import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { SegmentRules, type Filter, type SegmentGroup } from '@kasuwa/shared';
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
export const REACH_CHANNELS = ['whatsapp', 'sms', 'email'] as const;
export type ReachChannel = (typeof REACH_CHANNELS)[number];
export type ChannelReach = { reachable: number; reasons: Record<string, number> };
/** Who a segment can be messaged on, per channel, with the consent module's reason for everyone it cannot. Large segments are sampled and scaled. */
export type Reach = { total: number; sampled: boolean; channels: Record<ReachChannel, ChannelReach> };
const REACH_SAMPLE = 200;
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

  /** Ids matching one group: its filter, related-object conditions and engagement conditions, all AND-ed. */
  private async resolveGroup(tx: Tx, ctx: RequestContext, objectType: string, g: { filter: Record<string, unknown>; related: SegmentGroup['related']; activity: SegmentGroup['activity'] }): Promise<string[]> {
    if (g.activity.length && objectType !== 'person') throw badRequest('Engagement conditions only apply to contact segments');
    const and: Filter[] = [];
    if (Object.keys(g.filter).length) and.push(g.filter as Filter);

    for (const rel of g.related) {
      if (rel.direction === 'forward') {
        const relatedIds = await this.pageIds(tx, ctx, rel.object, rel.filter as Filter);
        and.push({ [rel.via]: { [rel.match === 'any' ? 'in' : 'nin']: relatedIds } } as Filter);
      } else {
        const memberIds = [...new Set(await this.pageIds(tx, ctx, rel.object, rel.filter as Filter, rel.via))];
        and.push({ id: { [rel.match === 'any' ? 'in' : 'nin']: memberIds } } as Filter);
      }
    }

    let ids = await this.pageIds(tx, ctx, objectType, and.length ? ({ and } as Filter) : undefined);
    for (const a of g.activity) {
      const since = new Date(Date.now() - a.withinDays * 86_400_000).toISOString();
      const hits = new Set((await rows<{ person_id: string }>(tx, sql`select person_id from marketing_activity where tenant_id = ${ctx.tenantId} and kind = ${a.kind} and occurred_at >= ${since} group by person_id having count(*) >= ${a.min}`)).map((r) => r.person_id));
      ids = ids.filter((id) => (a.mode === 'has' ? hits.has(id) : !hits.has(id)));
    }
    return ids;
  }

  /** Ids of the records matching the rules. With groups, a record matches when any group matches. */
  async resolve(tx: Tx, ctx: RequestContext, objectType: string, rawRules: unknown): Promise<string[]> {
    const rules = parse(SegmentRules, rawRules ?? {});
    if (!rules.groups.length) return this.resolveGroup(tx, ctx, objectType, rules);
    const union = new Set<string>();
    for (const g of rules.groups) for (const id of await this.resolveGroup(tx, ctx, objectType, g)) union.add(id);
    return [...union];
  }

  async preview(ctx: RequestContext, input: { object: string; rules: unknown }): Promise<{ count: number; sample: Record<string, unknown>[]; reach: Reach | null }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const ids = await this.resolve(tx, ctx, input.object, input.rules);
      const sample = ids.length ? (await this.records.list(tx, ctx, input.object, { filter: { id: { in: ids.slice(0, 10) } } as Filter, limit: 10, skipCount: true })).data : [];
      if (input.object !== 'person') return { count: ids.length, sample, reach: null };
      const reach = await this.reachOf(tx, ctx.tenantId, input.object, ids, undefined, 120);
      // Each sample person's own channel flags, for the dots beside their name.
      const shown = sample.slice(0, 6);
      const flags = await Promise.all(REACH_CHANNELS.map((ch) => this.contactable(tx, ctx.tenantId, input.object, shown.map((p) => String(p.id)), ch)));
      return { count: ids.length, reach, sample: sample.map((p, i) => (i < 6 ? { ...p, reach: Object.fromEntries(REACH_CHANNELS.map((ch, k) => [ch, flags[k]!.get(String(p.id)) === null])) } : p)) };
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

  /** Per-channel reachability of `ids`. `exact` reuses flags already computed for one channel; the others are sampled. */
  async reachOf(tx: Tx, tenantId: string, objectType: string, ids: string[], exact?: { channel: ReachChannel; flags: Map<string, string | null> }, sample = REACH_SAMPLE): Promise<Reach> {
    const pick = ids.length <= sample ? ids : Array.from({ length: sample }, (_, i) => ids[Math.floor((i * ids.length) / sample)]!);
    const scale = pick.length ? ids.length / pick.length : 0;
    const channels = {} as Record<ReachChannel, ChannelReach>;
    for (const ch of REACH_CHANNELS) {
      const useExact = exact?.channel === ch;
      const flags = useExact ? exact!.flags : await this.contactable(tx, tenantId, objectType, pick, ch);
      const f = useExact ? 1 : scale;
      const reasons: Record<string, number> = {};
      let ok = 0;
      for (const id of useExact ? ids : pick) {
        const r = flags.get(id);
        if (r === null) ok++;
        else reasons[r ?? 'no_consent'] = (reasons[r ?? 'no_consent'] ?? 0) + 1;
      }
      for (const k of Object.keys(reasons)) reasons[k] = Math.round(reasons[k]! * f);
      channels[ch] = { reachable: Math.round(ok * f), reasons };
    }
    return { total: ids.length, sampled: ids.length > sample, channels };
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
      const reach = seg.object_type === 'person' ? await this.reachOf(tx, tenantId, seg.object_type, ids, { channel: rules.channel, flags }) : {};
      await tx.execute(sql`update segment set member_count = ${ids.length}, contactable_count = ${contactable}, reach = ${JSON.stringify(reach)}::jsonb, last_materialised_at = now() where id = ${segmentId}`);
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
      rows<{ id: string }>(tx, sql`select id from segment where deleted_at is null and (last_materialised_at is null or (mode <> 'static' and (mode = 'live' or last_materialised_at <= now() - make_interval(mins => refresh_minutes))))`),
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

  /** Everything the Segments list shows: counts, reach per channel, where each segment is used and why it may need attention. */
  async overview(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const segs = await rows<{ id: string; name: string; description: string | null; object_type: string; mode: string; rules: unknown; member_count: number; contactable_count: number; reach: Reach | Record<string, never>; last_materialised_at: string | null; updated_at: string; created_by: { name?: string } }>(
        tx, sql`select id, name, description, object_type, mode, rules, member_count, contactable_count, reach, last_materialised_at, updated_at, created_by from segment where deleted_at is null order by updated_at desc`);
      const used = await rows<{ segment_id: string; kind: string; status: string }>(tx, sql`
        select (entry->>'segmentId') as segment_id, 'journey' as kind, status from journey where deleted_at is null and entry->>'segmentId' is not null
        union all select segment_id::text, 'broadcast', status from broadcast where segment_id is not null`);
      const uniq = await row<{ n: number }>(tx, sql`select count(distinct record_id)::int n from segment_member m join segment s on s.id = m.segment_id and s.deleted_at is null`);
      const data = segs.map((x) => {
        const reach = 'channels' in x.reach ? x.reach : null;
        const usedIn = { journeys: 0, broadcasts: 0, broadcastDrafts: 0 };
        for (const u of used.filter((u) => u.segment_id === x.id)) {
          if (u.kind === 'journey') usedIn.journeys++;
          else if (u.status === 'draft') usedIn.broadcastDrafts++;
          else usedIn.broadcasts++;
        }
        const blocked = x.object_type === 'person' && x.member_count > 0 && reach ? REACH_CHANNELS.filter((ch) => reach.channels[ch].reachable === 0) : [];
        return {
          id: x.id, name: x.name, description: x.description, objectType: x.object_type, mode: x.mode, rules: x.rules, members: x.member_count, contactable: x.contactable_count,
          reach: reach ? Object.fromEntries(REACH_CHANNELS.map((ch) => [ch, reach.channels[ch].reachable])) : null,
          lastMaterialisedAt: x.last_materialised_at, updatedAt: x.updated_at, owner: x.created_by?.name ?? null, usedIn, blockedChannels: blocked,
        };
      });
      const people = data.filter((d) => d.objectType === 'person');
      const sum = (ch: ReachChannel) => people.reduce((n, d) => n + (d.reach?.[ch] ?? 0), 0);
      return {
        segments: data,
        totals: { contacts: people.reduce((n, d) => n + d.members, 0), unique: uniq?.n ?? 0, whatsapp: sum('whatsapp'), sms: sum('sms'), email: sum('email'), attention: data.filter((d) => d.blockedChannels.length > 0).length },
      };
    });
  }

  /** Journeys and broadcasts that use the segment, for the builder's "Used in" card. */
  async usedIn(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from segment where id = ${id} and deleted_at is null`))) throw notFound('Segment not found');
      return rows<{ kind: string; id: string; name: string; status: string }>(tx, sql`
        select 'journey' as kind, id, name, status from journey where deleted_at is null and entry->>'segmentId' = ${id}
        union all select 'broadcast', id, name, status from broadcast where segment_id = ${id} order by kind, name`);
    });
  }

  /** One segment's stored reach, for the builder's reachability table. */
  async reach(ctx: RequestContext, id: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const s = await row<{ reach: Reach | Record<string, never>; member_count: number; contactable_count: number; last_materialised_at: string | null }>(tx, sql`select reach, member_count, contactable_count, last_materialised_at from segment where id = ${id} and deleted_at is null`);
      if (!s) throw notFound('Segment not found');
      return { members: s.member_count, lastMaterialisedAt: s.last_materialised_at, reach: 'channels' in s.reach ? s.reach : null };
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
