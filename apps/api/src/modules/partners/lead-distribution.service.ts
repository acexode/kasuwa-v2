import { Injectable } from '@nestjs/common';
import { evaluateFilter, FilterSchema, type Filter } from '@kasuwa/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { conflict, forbidden, notFound, parse, unprocessable } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { pgArray } from '../portal/pg';
import { portalSystemContext, type PortalPrincipal } from '../portal/portal-auth';
import { PartnerNotifier } from './partner-notifier';
import { tierRank } from './standard-objects';

export const leadSchema = z.object({
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
  companyName: z.string().trim().max(200).optional(),
  email: z.string().trim().email().optional(),
  phone: z.string().trim().max(40).optional(),
  message: z.string().trim().max(4000).optional(),
  region: z.string().trim().max(80).optional(),
  industry: z.string().trim().max(80).optional(),
  source: z.string().trim().max(80).optional(),
}).refine((l) => l.email || l.phone || l.companyName, 'Give at least a company, email or phone');
export type DistributableLead = z.infer<typeof leadSchema>;

const ruleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  position: z.number().int().min(0).max(1000).optional(),
  isActive: z.boolean().optional(),
  criteria: FilterSchema.nullish(),
  method: z.enum(['round_robin', 'tier_weighted', 'first_available']),
  partnerIds: z.array(z.string().uuid()).max(500).default([]),
  minTier: z.enum(['REGISTERED', 'SILVER', 'GOLD', 'PLATINUM']).nullish(),
  acceptHours: z.number().int().min(1).max(720).default(24),
  maxAttempts: z.number().int().min(1).max(10).default(3),
});
const rejectSchema = z.object({ reason: z.string().trim().min(2).max(500) });

type RuleRow = { id: string; name: string; position: number; is_active: boolean; criteria: Filter | null; method: string; partner_ids: string[]; min_tier: string | null; accept_hours: number; max_attempts: number; cursor: number };
type AssignRow = { id: string; rule_id: string | null; partner_id: string | null; lead_id: string | null; lead: DistributableLead; status: string; attempt: number; tried_partner_ids: string[]; offered_at: string; due_at: string | null; responded_at: string | null; reject_reason: string | null };
type PartnerRow = { id: string; tier: string; lead_capacity: number | null; open_count: number };

const presentRule = (r: RuleRow) => ({ id: r.id, name: r.name, position: r.position, isActive: r.is_active, criteria: r.criteria, method: r.method, partnerIds: r.partner_ids, minTier: r.min_tier, acceptHours: r.accept_hours, maxAttempts: r.max_attempts });
const TIER_WEIGHT: Record<string, number> = { REGISTERED: 1, SILVER: 2, GOLD: 3, PLATINUM: 4 };

/** What a partner may see before accepting: enough to decide, not enough to contact the lead. */
const teaser = (l: DistributableLead) => ({ companyName: l.companyName ?? null, region: l.region ?? null, industry: l.industry ?? null, summary: l.message ? l.message.slice(0, 200) : null });

/** Picks the next partner by weighted rotation: each partner appears `weight` times in a stable ring, the cursor walks the ring. */
export function pickPartner(partners: { id: string; tier: string; openCount: number }[], method: string, cursor: number): { id: string; nextCursor: number } | null {
  if (!partners.length) return null;
  const sorted = [...partners].sort((a, b) => a.id.localeCompare(b.id));
  if (method === 'first_available') {
    const best = [...sorted].sort((a, b) => a.openCount - b.openCount || a.id.localeCompare(b.id))[0]!;
    return { id: best.id, nextCursor: cursor };
  }
  const ring = sorted.flatMap((p) => Array<string>(method === 'tier_weighted' ? (TIER_WEIGHT[p.tier] ?? 1) : 1).fill(p.id));
  return { id: ring[cursor % ring.length]!, nextCursor: (cursor + 1) % ring.length };
}

@Injectable()
export class LeadDistributionService {
  constructor(private readonly dbs: DbService, private readonly outbox: OutboxService, private readonly notifier: PartnerNotifier) {}

  /* ---------- rules (staff) ---------- */

  async rules(ctx: RequestContext) {
    return (await this.dbs.withTenantTx(ctx, (tx) => rows<RuleRow>(tx, sql`select * from partner_lead_rule order by position, created_at`))).map(presentRule);
  }

  async saveRule(ctx: RequestContext, input: unknown, id?: string) {
    const b = parse(ruleSchema, input);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      if (b.partnerIds.length) {
        const found = await rows(tx, sql`select id from partner where id = any(${pgArray(b.partnerIds)}::uuid[]) and deleted_at is null`);
        if (found.length !== new Set(b.partnerIds).size) throw unprocessable('Unknown partner in the pool', [{ field: 'partnerIds', message: 'Unknown partner' }]);
      }
      const vals = sql`${b.name}, ${b.position ?? 0}, ${b.isActive ?? true}, ${b.criteria ? JSON.stringify(b.criteria) : null}::jsonb, ${b.method}, ${JSON.stringify(b.partnerIds)}::jsonb, ${b.minTier ?? null}, ${b.acceptHours}, ${b.maxAttempts}`;
      if (!id) {
        const r = await row<RuleRow>(tx, sql`insert into partner_lead_rule (tenant_id, name, position, is_active, criteria, method, partner_ids, min_tier, accept_hours, max_attempts) values (${ctx.tenantId}, ${vals}) returning *`);
        return presentRule(r!);
      }
      const r = await row<RuleRow>(tx, sql`update partner_lead_rule set name = ${b.name}, position = ${b.position ?? 0}, is_active = ${b.isActive ?? true}, criteria = ${b.criteria ? JSON.stringify(b.criteria) : null}::jsonb,
        method = ${b.method}, partner_ids = ${JSON.stringify(b.partnerIds)}::jsonb, min_tier = ${b.minTier ?? null}, accept_hours = ${b.acceptHours}, max_attempts = ${b.maxAttempts}, updated_at = now() where id = ${id} returning *`);
      if (!r) throw notFound('Rule not found');
      return presentRule(r);
    });
  }

  async deleteRule(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from partner_lead_rule where id = ${id}`);
      if (!r.rowCount) throw notFound('Rule not found');
    });
  }

  /* ---------- distribution ---------- */

  private eligiblePartners(tx: Tx, rule: RuleRow, tried: string[]): Promise<PartnerRow[]> {
    return rows<PartnerRow>(tx, sql`
      select p.id, p.tier, p.lead_capacity,
        (select count(*)::int from partner_lead_assignment a where a.partner_id = p.id and a.status in ('OFFERED', 'ACCEPTED')) as open_count
      from partner p where p.deleted_at is null and p.status = 'ACTIVE'
        ${rule.partner_ids.length ? sql`and p.id = any(${pgArray(rule.partner_ids)}::uuid[])` : sql``}
        ${tried.length ? sql`and p.id <> all(${pgArray(tried)}::uuid[])` : sql``}`);
  }

  /** Offers a lead to the first matching rule's next partner. Returns the assignment, or an UNASSIGNED record when no rule or partner fits. */
  async distribute(tenantId: string, lead: DistributableLead, opts: { leadId?: string | null } = {}) {
    const ctx = systemContext(tenantId);
    const out = await this.dbs.withTenantTx(ctx, (tx) => this.offer(tx, ctx, lead, opts.leadId ?? null, [], 1, null));
    if (out.partner_id && out.status === 'OFFERED') await this.announce(tenantId, out);
    return this.presentStaff(out);
  }

  private async offer(tx: Tx, ctx: RequestContext, lead: DistributableLead, leadId: string | null, tried: string[], attempt: number, startRuleId: string | null): Promise<AssignRow> {
    const rulesList = await rows<RuleRow>(tx, sql`select * from partner_lead_rule where is_active order by position, created_at for update`);
    for (const rule of rulesList) {
      if (startRuleId && rule.id !== startRuleId) continue; // redistribution stays inside the rule that made the first offer
      if (rule.criteria && !evaluateFilter(rule.criteria, lead)) continue;
      if (attempt > rule.max_attempts) break;
      const candidates = (await this.eligiblePartners(tx, rule, tried)).filter((p) => (!rule.min_tier || tierRank(p.tier) >= tierRank(rule.min_tier)) && (p.lead_capacity == null || p.open_count < p.lead_capacity));
      const pick = pickPartner(candidates.map((c) => ({ id: c.id, tier: c.tier, openCount: c.open_count })), rule.method, rule.cursor);
      if (!pick) continue;
      await tx.execute(sql`update partner_lead_rule set cursor = ${pick.nextCursor} where id = ${rule.id}`);
      const a = await row<AssignRow>(tx, sql`insert into partner_lead_assignment (tenant_id, rule_id, partner_id, lead_id, lead, status, attempt, tried_partner_ids, due_at)
        values (${ctx.tenantId}, ${rule.id}, ${pick.id}, ${leadId}, ${JSON.stringify(lead)}::jsonb, 'OFFERED', ${attempt}, ${JSON.stringify([...tried, pick.id])}::jsonb, now() + make_interval(hours => ${rule.accept_hours})) returning *`);
      await this.outbox.emit(tx, ctx, { type: 'partner_lead.offered', recordId: a!.id, payload: { partnerId: pick.id, attempt } });
      return a!;
    }
    const u = await row<AssignRow>(tx, sql`insert into partner_lead_assignment (tenant_id, rule_id, partner_id, lead_id, lead, status, attempt, tried_partner_ids)
      values (${ctx.tenantId}, ${startRuleId}, null, ${leadId}, ${JSON.stringify(lead)}::jsonb, 'UNASSIGNED', ${attempt}, ${JSON.stringify(tried)}::jsonb) returning *`);
    await this.outbox.emit(tx, ctx, { type: 'partner_lead.unassigned', recordId: u!.id, payload: { attempt } });
    return u!;
  }

  private async announce(tenantId: string, a: AssignRow): Promise<void> {
    if (!a.partner_id) return;
    await this.notifier.notifyPartnerUsers(tenantId, a.partner_id, 'A new lead is waiting for you', `A lead was offered to you. Open the partner portal and accept or reject it before ${a.due_at ? toIso(a.due_at) : 'the deadline'}.`);
  }

  /** Re-offers after a rejection or lapse, to a partner that has not seen the lead yet. */
  private async redistribute(tx: Tx, ctx: RequestContext, prev: AssignRow): Promise<AssignRow> {
    return this.offer(tx, ctx, prev.lead, prev.lead_id, prev.tried_partner_ids, prev.attempt + 1, prev.rule_id);
  }

  /* ---------- partner side ---------- */

  private partnerOf(p: PortalPrincipal): string {
    if (p.portalKind !== 'partner' || !p.partnerId) throw forbidden('This portal user does not belong to a partner');
    return p.partnerId;
  }

  private presentPartner(a: AssignRow) {
    const accepted = a.status === 'ACCEPTED';
    return { id: a.id, status: a.status, offeredAt: toIso(a.offered_at), dueAt: a.due_at ? toIso(a.due_at) : null, respondedAt: a.responded_at ? toIso(a.responded_at) : null, lead: accepted ? a.lead : teaser(a.lead) };
  }

  private presentStaff(a: AssignRow) {
    return { id: a.id, ruleId: a.rule_id, partnerId: a.partner_id, leadId: a.lead_id, lead: a.lead, status: a.status, attempt: a.attempt, offeredAt: toIso(a.offered_at), dueAt: a.due_at ? toIso(a.due_at) : null, rejectReason: a.reject_reason };
  }

  async listForPartner(p: PortalPrincipal) {
    const partnerId = this.partnerOf(p);
    const r = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) => rows<AssignRow>(tx, sql`select * from partner_lead_assignment where partner_id = ${partnerId} order by offered_at desc limit 200`));
    return r.map((a) => this.presentPartner(a));
  }

  async respond(p: PortalPrincipal, id: string, decision: 'accept' | 'reject', input?: unknown) {
    const partnerId = this.partnerOf(p);
    const reason = decision === 'reject' ? parse(rejectSchema, input).reason : null;
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    const result = await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<AssignRow>(tx, sql`select * from partner_lead_assignment where id = ${id} and partner_id = ${partnerId} for update`);
      if (!cur) throw notFound('Lead not found');
      if (cur.status !== 'OFFERED') throw conflict('This lead is no longer waiting for your answer');
      if (cur.due_at && new Date(cur.due_at) < new Date()) throw conflict('The time to answer this lead has passed');
      const next = await row<AssignRow>(tx, sql`update partner_lead_assignment set status = ${decision === 'accept' ? 'ACCEPTED' : 'REJECTED'}, responded_at = now(), responded_by = ${p.portalUserId}, reject_reason = ${reason} where id = ${id} returning *`);
      await this.outbox.emit(tx, ctx, { type: decision === 'accept' ? 'partner_lead.accepted' : 'partner_lead.rejected', recordId: id, payload: { partnerId } });
      const re = decision === 'reject' ? await this.redistribute(tx, ctx, next!) : null;
      return { mine: next!, re };
    });
    if (result.re?.status === 'OFFERED') await this.announce(p.tenantId, result.re);
    return this.presentPartner(result.mine);
  }

  /** Offers that lapsed unanswered go to the next partner. */
  async expireDue(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId);
    const announce: AssignRow[] = [];
    const n = await this.dbs.withTenantTx(ctx, async (tx) => {
      const due = await rows<AssignRow>(tx, sql`update partner_lead_assignment set status = 'EXPIRED', responded_at = now() where status = 'OFFERED' and due_at < now() returning *`);
      for (const a of due) {
        await this.outbox.emit(tx, ctx, { type: 'partner_lead.expired', recordId: a.id, payload: { partnerId: a.partner_id } });
        const re = await this.redistribute(tx, ctx, a);
        if (re.status === 'OFFERED') announce.push(re);
      }
      return due.length;
    });
    for (const a of announce) await this.announce(tenantId, a);
    return n;
  }

  async listAll(ctx: RequestContext, opts: { status?: string }) {
    return (await this.dbs.withTenantTx(ctx, (tx) =>
      rows<AssignRow>(tx, sql`select * from partner_lead_assignment ${opts.status ? sql`where status = ${opts.status}` : sql``} order by offered_at desc limit 200`))).map((a) => this.presentStaff(a));
  }
}
