import { pgArray } from '../sales/pg';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { evaluateFilter, type Filter } from '@kasuwa/shared';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { notFound, parse } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { TERRITORY_PORT, type TerritoryPort } from '../sales/ports';

export type RuleMethod = 'ROUND_ROBIN' | 'LOAD_BALANCED' | 'TERRITORY' | 'SKILL';
type RuleRow = { id: string; name: string; criteria: Filter | null; method: RuleMethod; config: RuleConfig | null; last_index: number; programme_id: string | null };
type RuleConfig = { memberIds?: string[]; skill?: string };

export const RerunInput = z.object({
  leadIds: z.array(z.string().uuid()).max(500).optional(),
  /** Default true: re-running must not steal leads people are already working. */
  onlyUnassigned: z.boolean().default(true),
});

/** Leads that count against a member's load: still being worked. */
const OPEN = sql`deleted_at is null and not is_converted and status not in ('UNQUALIFIED', 'CONVERTED')`;

@Injectable()
export class AssignmentService {
  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    @Optional() @Inject(TERRITORY_PORT) private readonly territory?: TerritoryPort,
  ) {}

  /**
   * First matching active rule wins (rules are ordered by position, then age). Returns null when nothing matches or the
   * matching rule has no eligible member, in which case later rules are still tried.
   */
  async pickOwner(tx: Tx, ctx: RequestContext, lead: Record<string, unknown>, dry = false): Promise<{ ownerId: string; ruleId: string; ruleName: string; position: number } | null> {
    const rules = await rows<RuleRow>(tx, sql`select id, name, criteria, method, config, last_index, programme_id from lead_assignment_rule
      where deleted_at is null and is_active order by position, created_at, id`);
    for (const [i, r] of rules.entries()) {
      if (r.criteria && Object.keys(r.criteria).length && !evaluateFilter(r.criteria, lead)) continue;
      const owner = await this.apply(tx, ctx, r, lead, dry);
      if (owner) return { ownerId: owner, ruleId: r.id, ruleName: r.name, position: i + 1 };
    }
    return null;
  }

  private async activeMembers(tx: Tx, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const ok = await rows<{ id: string }>(tx, sql`select id from tenant_member where id = any(${pgArray(ids)}::uuid[]) and status = 'active'`);
    const set = new Set(ok.map((o) => o.id));
    return ids.filter((i) => set.has(i));
  }

  private async leastLoaded(tx: Tx, candidates: string[]): Promise<string | null> {
    if (!candidates.length) return null;
    const load = await rows<{ owner_id: string; n: string }>(tx, sql`select owner_id, count(*) n from lead where ${OPEN} and owner_id = any(${pgArray(candidates)}::uuid[]) group by owner_id`);
    const counts = new Map(load.map((l) => [l.owner_id, Number(l.n)]));
    return [...candidates].sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0))[0] ?? null;
  }

  private async apply(tx: Tx, ctx: RequestContext, rule: RuleRow, lead: Record<string, unknown>, dry = false): Promise<string | null> {
    const cfg = rule.config ?? {};
    switch (rule.method) {
      case 'ROUND_ROBIN': {
        // Lock the rule so concurrent captures take turns instead of picking the same member.
        const locked = await row<{ last_index: number }>(tx, dry ? sql`select last_index from lead_assignment_rule where id = ${rule.id}::uuid` : sql`select last_index from lead_assignment_rule where id = ${rule.id}::uuid for update`);
        const pool = await this.activeMembers(tx, cfg.memberIds ?? []);
        if (!pool.length) return null;
        const idx = (locked?.last_index ?? 0) % pool.length;
        if (!dry) await tx.execute(sql`update lead_assignment_rule set last_index = ${(locked?.last_index ?? 0) + 1} where id = ${rule.id}::uuid`);
        return pool[idx]!;
      }
      case 'LOAD_BALANCED':
        return this.leastLoaded(tx, await this.activeMembers(tx, cfg.memberIds ?? []));
      case 'SKILL': {
        if (!cfg.skill) return null;
        const prog = typeof lead.programmeId === 'string' ? lead.programmeId : null;
        const holders = await rows<{ id: string }>(tx, sql`select distinct tm.id from programme_member pm
          join tenant_member tm on tm.user_id = pm.user_id and tm.tenant_id = pm.tenant_id
          where tm.status = 'active' and ${cfg.skill} = any(pm.skills) ${prog ? sql`and pm.programme_id = ${prog}::uuid` : sql``}`);
        let pool = holders.map((h) => h.id);
        if (cfg.memberIds?.length) pool = pool.filter((p) => cfg.memberIds!.includes(p));
        return this.leastLoaded(tx, pool.sort());
      }
      case 'TERRITORY': {
        if (!this.territory || typeof lead.id !== 'string') return null; // not configured: skip the rule, never guess
        const hit = await this.territory.resolve(ctx, { object: 'lead', id: lead.id }).catch(() => null);
        if (!hit?.memberIds.length) return null;
        let pool = await this.activeMembers(tx, hit.memberIds);
        if (cfg.memberIds?.length) pool = pool.filter((p) => cfg.memberIds!.includes(p));
        return this.leastLoaded(tx, pool);
      }
      default:
        return null;
    }
  }

  /** Assigns one lead by the rules and writes the owner through the records service. Returns the new owner id or null. */
  async assignLead(ctx: RequestContext, leadId: string, opts: { onlyUnassigned?: boolean } = {}): Promise<{ ownerId: string | null; ruleName?: string; changed: boolean }> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const lead = await this.records.get(tx, ctx, 'lead', leadId).catch(() => null);
      if (!lead) throw notFound('Lead not found');
      if (lead.isConverted) return { ownerId: (lead.ownerId as string | null) ?? null, changed: false };
      if (opts.onlyUnassigned && lead.ownerId) return { ownerId: lead.ownerId as string, changed: false };
      const pick = await this.pickOwner(tx, ctx, lead);
      if (!pick || pick.ownerId === lead.ownerId) return { ownerId: (lead.ownerId as string | null) ?? null, changed: false };
      await this.records.update(tx, ctx, 'lead', leadId, { ownerId: pick.ownerId });
      return { ownerId: pick.ownerId, ruleName: pick.ruleName, changed: true };
    });
  }

  /** Re-runs the rules over the given leads (or every open lead). Used by the admin "re-run" button and the workflow action. */
  async rerun(ctx: RequestContext, raw: unknown) {
    const input = parse(RerunInput, raw ?? {});
    const ids = input.leadIds ?? (await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select id from lead where ${OPEN} ${input.onlyUnassigned ? sql`and owner_id is null` : sql``} order by created_at limit 500`))).map((r) => r.id);
    let assigned = 0;
    let unchanged = 0;
    for (const id of ids) {
      const r = await this.assignLead(ctx, id, { onlyUnassigned: input.onlyUnassigned });
      if (r.changed) assigned += 1;
      else unchanged += 1;
    }
    return { considered: ids.length, assigned, unchanged };
  }

  /** What the admin page shows beside the rules: open leads nobody owns, and how many open leads each member holds. */
  async summary(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const un = await row<{ n: string; since: string | null }>(tx, sql`select count(*) n, min(created_at) since from lead where ${OPEN} and owner_id is null`);
      const owners = await rows<{ owner_id: string; n: string }>(tx, sql`select owner_id, count(*) n from lead where ${OPEN} and owner_id is not null group by owner_id`);
      return { unassigned: Number(un?.n ?? 0), unassignedSince: un?.since ? new Date(un.since).toISOString() : null, owners: owners.map((o) => ({ memberId: o.owner_id, open: Number(o.n) })) };
    });
  }

  /** Dry run: which rule a lead with these values would hit and who it would go to. Writes nothing. */
  async preview(ctx: RequestContext, raw: unknown) {
    const { values } = parse(z.object({ values: z.record(z.string(), z.unknown()) }), raw);
    return this.db.withTenantTx(ctx, async (tx) => {
      const pick = await this.pickOwner(tx, ctx, values, true);
      return pick ? { matched: true as const, ruleId: pick.ruleId, ruleName: pick.ruleName, position: pick.position, ownerId: pick.ownerId } : { matched: false as const };
    });
  }
}
