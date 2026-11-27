import { pgArray } from './pg';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { notFound, parse, unprocessable } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { addTo, isMoney, mergeTotals } from './money';
import {
  CONSENT_PORT, SALES_TICKETS_PORT, SCORING_PORT, TELEPHONY_PORT,
  type ConsentPort, type SalesTicketsPort, type ScoringPort, type TelephonyPort,
} from './ports';

const MAX_DEPTH = 12;

export type Totals = Record<string, string>;
export type HierarchyNode = {
  id: string; name: string; accountType: string; parentAccountId: string | null; depth: number;
  own: { contacts: number; openDeals: number; openAmount: Totals; wonAmount: Totals };
  rollup: { accounts: number; contacts: number; openDeals: number; openAmount: Totals; wonAmount: Totals };
  children: HierarchyNode[];
};

/** Last-contact signals on the timeline: the first matching activity name wins by recency. */
const CONTACT_ACTIVITY = ['email.received', 'email.sent', 'call.completed', 'call.missed', 'meeting.held', 'calendar.booked', 'whatsapp.received', 'whatsapp.sent', 'linked-note.created'];

export const TagApply = z.object({
  object: z.enum(['person', 'company', 'lead', 'opportunity']),
  ids: z.array(z.string().uuid()).min(1).max(200),
  add: z.array(z.string().uuid()).max(50).default([]),
  remove: z.array(z.string().uuid()).max(50).default([]),
});

export const SplitsInput = z.object({
  splits: z.array(z.object({ memberId: z.string().uuid(), percent: z.number().gt(0).max(100), splitType: z.string().max(40).optional() })).min(1).max(30),
});

@Injectable()
export class AccountsService {
  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    @Optional() @Inject(SALES_TICKETS_PORT) private readonly tickets?: SalesTicketsPort,
    @Optional() @Inject(CONSENT_PORT) private readonly consent?: ConsentPort,
    @Optional() @Inject(SCORING_PORT) private readonly scoring?: ScoringPort,
    @Optional() @Inject(TELEPHONY_PORT) private readonly telephony?: TelephonyPort,
  ) {}

  // ---- hierarchy ------------------------------------------------------------

  /** Ancestors (root first) and the whole subtree below an account, with rollups up the tree. */
  async hierarchy(ctx: RequestContext, accountId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, 'company', accountId);
      const ancestors = await rows<{ id: string; name: string; depth: number }>(tx, sql`
        with recursive up(id, name, parent, depth) as (
          select c.id, c.name, c.parent_account_id, 0 from company c where c.id = ${accountId}::uuid and c.deleted_at is null
          union all select c.id, c.name, c.parent_account_id, up.depth + 1 from company c join up on c.id = up.parent
            where c.deleted_at is null and up.depth < ${MAX_DEPTH})
        select id, name, depth from up where depth > 0 order by depth desc`);
      const rootId = ancestors[0]?.id ?? accountId;
      const tree = await this.subtree(tx, rootId);
      const find = (n: HierarchyNode): HierarchyNode | null => (n.id === accountId ? n : n.children.map(find).find(Boolean) ?? null);
      return { rootId, ancestors: ancestors.map((a) => ({ id: a.id, name: a.name })), tree, node: find(tree) };
    });
  }

  private async subtree(tx: Tx, rootId: string): Promise<HierarchyNode> {
    const nodes = await rows<{ id: string; name: string; account_type: string; parent_account_id: string | null; depth: number }>(tx, sql`
      with recursive down(id, depth) as (
        select ${rootId}::uuid, 0
        union all select c.id, down.depth + 1 from company c join down on c.parent_account_id = down.id where c.deleted_at is null and down.depth < ${MAX_DEPTH})
      select c.id, c.name, c.account_type, c.parent_account_id, d.depth from down d join company c on c.id = d.id`);
    const ids = nodes.map((n) => n.id);
    const contacts = await rows<{ company_id: string; n: string }>(tx, sql`select company_id, count(*) n from person where deleted_at is null and company_id = any(${pgArray(ids)}::uuid[]) group by company_id`);
    const opps = await rows<{ company_id: string; stage: string; amount: unknown; stage_type: string | null }>(tx, sql`
      select o.company_id, o.stage, o.amount,
        (select ps.stage_type from pipeline_stage ps where ps.stage_key = o.stage and ps.deleted_at is null
           and ps.pipeline_id = coalesce(o.pipeline_id, (select id from pipeline where is_default and deleted_at is null limit 1)) limit 1) as stage_type
      from opportunity o where o.deleted_at is null and o.company_id = any(${pgArray(ids)}::uuid[])`);
    const byId = new Map<string, HierarchyNode>();
    for (const n of nodes) {
      const mine = opps.filter((o) => o.company_id === n.id);
      const type = (o: { stage: string; stage_type: string | null }) => o.stage_type ?? (o.stage === 'WON' ? 'WON' : o.stage === 'LOST' ? 'LOST' : 'OPEN');
      const own = { contacts: Number(contacts.find((c) => c.company_id === n.id)?.n ?? 0), openDeals: 0, openAmount: {} as Totals, wonAmount: {} as Totals };
      for (const o of mine) {
        if (type(o) === 'OPEN') { own.openDeals += 1; addTo(own.openAmount, isMoney(o.amount) ? o.amount : null); }
        else if (type(o) === 'WON') addTo(own.wonAmount, isMoney(o.amount) ? o.amount : null);
      }
      byId.set(n.id, {
        id: n.id, name: n.name, accountType: n.account_type, parentAccountId: n.parent_account_id, depth: n.depth, own,
        rollup: { accounts: 1, contacts: own.contacts, openDeals: own.openDeals, openAmount: { ...own.openAmount }, wonAmount: { ...own.wonAmount } }, children: [],
      });
    }
    // Deepest first so every child is folded into its parent before the parent is folded upward.
    for (const n of [...nodes].sort((a, b) => b.depth - a.depth)) {
      const node = byId.get(n.id)!;
      const parent = n.id === rootId ? undefined : byId.get(n.parent_account_id ?? '');
      if (!parent) continue;
      parent.children.push(node);
      parent.rollup.accounts += node.rollup.accounts;
      parent.rollup.contacts += node.rollup.contacts;
      parent.rollup.openDeals += node.rollup.openDeals;
      mergeTotals(parent.rollup.openAmount, node.rollup.openAmount);
      mergeTotals(parent.rollup.wonAmount, node.rollup.wonAmount);
    }
    for (const n of byId.values()) n.children.sort((a, b) => a.name.localeCompare(b.name));
    return byId.get(rootId)!;
  }

  // ---- relationship map -------------------------------------------------------

  /** Nodes (contacts with role and influence) and reporting edges for an account or an opportunity (org chart). */
  async relationshipMap(ctx: RequestContext, target: { object: 'company' | 'opportunity'; id: string }) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, target.object, target.id);
      const roles = await rows<{ id: string; person_id: string; role: string | null; influence: string | null; is_primary: boolean; reports_to: string | null; company_id: string | null; opportunity_id: string | null }>(tx, sql`
        select id, person_id, role, influence, is_primary, reports_to_person_id as reports_to, company_id, opportunity_id from contact_role
        where deleted_at is null and ${target.object === 'company' ? sql`company_id = ${target.id}::uuid` : sql`opportunity_id = ${target.id}::uuid`}`);
      const personIds = new Set(roles.map((r) => r.person_id));
      let companyId = target.object === 'company' ? target.id : null;
      if (target.object === 'opportunity') companyId = (await row<{ company_id: string | null }>(tx, sql`select company_id from opportunity where id = ${target.id}::uuid`))?.company_id ?? null;
      if (companyId) {
        const staff = await rows<{ id: string }>(tx, sql`select id from person where company_id = ${companyId}::uuid and deleted_at is null limit 200`);
        for (const s of staff) personIds.add(s.id);
      }
      for (const r of roles) if (r.reports_to) personIds.add(r.reports_to);
      const people = personIds.size
        ? await rows<{ id: string; name: { firstName?: string; lastName?: string } | null; job_title: string | null }>(tx, sql`select id, name, job_title from person where id = any(${pgArray([...personIds])}::uuid[]) and deleted_at is null`)
        : [];
      const nodes = people.map((p) => {
        const mine = roles.filter((r) => r.person_id === p.id);
        return {
          personId: p.id, name: `${p.name?.firstName ?? ''} ${p.name?.lastName ?? ''}`.trim(), jobTitle: p.job_title,
          roles: mine.map((r) => ({ id: r.id, role: r.role, influence: r.influence, isPrimary: r.is_primary })),
          influence: mine.map((r) => r.influence).find(Boolean) ?? null, isPrimary: mine.some((r) => r.is_primary),
        };
      });
      const known = new Set(nodes.map((n) => n.personId));
      const edges = roles.filter((r) => r.reports_to && known.has(r.reports_to)).map((r) => ({ from: r.person_id, to: r.reports_to!, type: 'reportsTo' as const }));
      return { target, nodes, edges };
    });
  }

  // ---- households -------------------------------------------------------------

  async householdMembers(ctx: RequestContext, householdId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const h = await this.records.get(tx, ctx, 'household', householdId);
      const members = await rows<{ id: string; name: unknown; emails: unknown; phones: unknown }>(tx, sql`select id, name, emails, phones from person where household_id = ${householdId}::uuid and deleted_at is null order by created_at`);
      return { household: { id: h.id, name: h.name, primaryContactId: h.primaryContactId ?? null }, members };
    });
  }

  // ---- tags ----------------------------------------------------------------------

  /** Adds and removes tags on many records through the records service (so events, hooks and permissions apply). */
  async applyTags(ctx: RequestContext, raw: unknown) {
    const input = parse(TagApply, raw);
    return this.db.withTenantTx(ctx, async (tx) => {
      let updated = 0;
      for (const id of input.ids) {
        const rec = await this.records.get(tx, ctx, input.object, id);
        const cur = Array.isArray(rec.tagIds) ? (rec.tagIds as string[]) : [];
        const next = [...new Set([...cur.filter((t) => !input.remove.includes(t)), ...input.add])];
        if (next.length === cur.length && next.every((t) => cur.includes(t))) continue;
        await this.records.update(tx, ctx, input.object, id, { tagIds: next });
        updated += 1;
      }
      return { updated };
    });
  }

  // ---- opportunity splits and team ------------------------------------------------

  /** Replaces an opportunity's splits. They must total exactly 100 percent. */
  async replaceSplits(ctx: RequestContext, opportunityId: string, raw: unknown) {
    const { splits } = parse(SplitsInput, raw);
    const cents = splits.reduce((a, s) => a + Math.round(s.percent * 100), 0);
    if (cents !== 10000) throw unprocessable('Splits must total 100 percent', [{ field: 'splits', message: `Total is ${(cents / 100).toString()}` }]);
    if (new Set(splits.map((s) => s.memberId)).size !== splits.length) throw unprocessable('A member can only appear once', [{ field: 'splits', message: 'Duplicate member' }]);
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, 'opportunity', opportunityId);
      const old = await rows<{ id: string }>(tx, sql`select id from opportunity_split where opportunity_id = ${opportunityId}::uuid and deleted_at is null`);
      for (const o of old) await this.records.destroy(tx, ctx, 'opportunitySplit', o.id);
      const created = [];
      for (const s of splits) created.push(await this.records.create(tx, ctx, 'opportunitySplit', { opportunityId, memberId: s.memberId, percent: s.percent, splitType: s.splitType ?? 'REVENUE' }));
      return created;
    });
  }

  async splits(ctx: RequestContext, opportunityId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, 'opportunity', opportunityId);
      const list = await rows<{ id: string; member_id: string; percent: string; split_type: string }>(tx, sql`select id, member_id, percent, split_type from opportunity_split where opportunity_id = ${opportunityId}::uuid and deleted_at is null order by created_at`);
      const total = list.reduce((a, s) => a + Math.round(Number(s.percent) * 100), 0) / 100;
      return { splits: list.map((s) => ({ id: s.id, memberId: s.member_id, percent: Number(s.percent), splitType: s.split_type })), total, valid: list.length === 0 || total === 100 };
    });
  }

  // ---- guided selling --------------------------------------------------------------

  async guidance(ctx: RequestContext, opportunityId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const opp = await this.records.get(tx, ctx, 'opportunity', opportunityId);
      const pid = (opp.pipelineId as string | null) ?? (await row<{ id: string }>(tx, sql`select id from pipeline where is_default and deleted_at is null and object_api_name = 'opportunity' limit 1`))?.id;
      if (!pid) return { stage: opp.stage, checklist: [], tips: null, progress: { done: 0, total: 0 } };
      const st = await row<{ name: string; checklist: { id: string; label: string }[] | null; tips: string | null; stage_type: string }>(tx, sql`select name, checklist, tips, stage_type from pipeline_stage where pipeline_id = ${pid}::uuid and stage_key = ${String(opp.stage)} and deleted_at is null`);
      const items = st?.checklist ?? [];
      const done = await rows<{ item_id: string; done_at: string; done_by: string | null }>(tx, sql`select item_id, done_at, done_by from opportunity_stage_progress where opportunity_id = ${opportunityId}::uuid and stage_key = ${String(opp.stage)}`);
      const checklist = items.map((i) => ({ ...i, done: done.some((d) => d.item_id === i.id), doneAt: done.find((d) => d.item_id === i.id)?.done_at ?? null }));
      return { stage: opp.stage, stageName: st?.name ?? String(opp.stage), stageType: st?.stage_type ?? 'OPEN', checklist, tips: st?.tips ?? null, progress: { done: checklist.filter((c) => c.done).length, total: checklist.length } };
    });
  }

  async tickChecklist(ctx: RequestContext, opportunityId: string, itemId: string, done: boolean) {
    const g = await this.guidance(ctx, opportunityId);
    if (!g.checklist.some((c) => c.id === itemId)) throw notFound('Checklist item not found for the current stage');
    await this.db.withTenantTx(ctx, async (tx) => {
      if (done) {
        await tx.execute(sql`insert into opportunity_stage_progress (tenant_id, opportunity_id, stage_key, item_id, done_by) values (${ctx.tenantId}, ${opportunityId}, ${String(g.stage)}, ${itemId}, ${ctx.memberId})
          on conflict (opportunity_id, stage_key, item_id) do nothing`);
      } else {
        await tx.execute(sql`delete from opportunity_stage_progress where opportunity_id = ${opportunityId}::uuid and stage_key = ${String(g.stage)} and item_id = ${itemId}`);
      }
    });
    return this.guidance(ctx, opportunityId);
  }

  // ---- 360 summary -------------------------------------------------------------------

  /** Open deals, last contact, open tickets and consent (the last two through ports, with safe fallbacks). */
  async summary(ctx: RequestContext, target: { object: 'company' | 'person'; id: string }) {
    const base = await this.db.withTenantTx(ctx, async (tx) => {
      await this.records.get(tx, ctx, target.object, target.id);
      const filter = target.object === 'company' ? sql`o.company_id = ${target.id}::uuid` : sql`(o.point_of_contact_id = ${target.id}::uuid or o.id in (select opportunity_id from contact_role where person_id = ${target.id}::uuid and opportunity_id is not null and deleted_at is null))`;
      const deals = await rows<{ id: string; name: string; stage: string; amount: unknown; close_date: string | null; is_rotting: boolean; stage_type: string | null }>(tx, sql`
        select o.id, o.name, o.stage, o.amount, o.close_date, o.is_rotting,
          (select ps.stage_type from pipeline_stage ps where ps.stage_key = o.stage and ps.deleted_at is null
             and ps.pipeline_id = coalesce(o.pipeline_id, (select id from pipeline where is_default and deleted_at is null limit 1)) limit 1) as stage_type
        from opportunity o where o.deleted_at is null and ${filter} order by o.close_date nulls last limit 200`);
      const open = deals.filter((d) => (d.stage_type ?? (d.stage === 'WON' || d.stage === 'LOST' ? 'CLOSED' : 'OPEN')) === 'OPEN');
      const openAmount: Totals = {};
      for (const d of open) addTo(openAmount, isMoney(d.amount) ? d.amount : null);
      const targetIds = target.object === 'company'
        ? sql`(target_id = ${target.id}::uuid or target_id in (select id from person where company_id = ${target.id}::uuid))`
        : sql`target_id = ${target.id}::uuid`;
      const last = await row<{ name: string; happened_at: string }>(tx, sql`select name, happened_at from timeline_activity
        where deleted_at is null and name = any(${pgArray(CONTACT_ACTIVITY)}::text[]) and ${targetIds} order by happened_at desc limit 1`);
      const contactCount = target.object === 'company' ? Number((await row<{ n: string }>(tx, sql`select count(*) n from person where company_id = ${target.id}::uuid and deleted_at is null`))?.n ?? 0) : undefined;
      return {
        openDeals: { count: open.length, amount: openAmount, items: open.slice(0, 10).map((d) => ({ id: d.id, name: d.name, stage: d.stage, amount: d.amount, closeDate: d.close_date, isRotting: d.is_rotting })) },
        lastContact: last ? { at: last.happened_at, kind: last.name } : null,
        contactCount,
      };
    });

    const tickets = this.tickets
      ? await this.tickets.openTickets(ctx, target).then((t) => ({ configured: true as const, ...t })).catch(() => ({ configured: false as const }))
      : { configured: false as const };
    const consent = target.object === 'person' ? await this.consentStatus(ctx, target.id) : { configured: false as const };
    const score = this.scoring ? await this.scoring.scoreOf(ctx, target).catch(() => null) : null;
    const calls = this.telephony ? await this.telephony.callHistory(ctx, target, 3).catch(() => []) : [];
    return { ...base, openTickets: tickets, consent, score, recentCalls: calls };
  }

  private async consentStatus(ctx: RequestContext, personId: string) {
    if (!this.consent) return { configured: false as const };
    const channels: Record<string, boolean> = {};
    try {
      for (const ch of ['email', 'sms', 'whatsapp', 'call']) channels[ch] = await this.consent.canContact(personId, ch, 'marketing', ctx);
    } catch {
      return { configured: false as const };
    }
    return { configured: true as const, channels };
  }
}
