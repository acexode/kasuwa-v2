import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { conflict, forbidden, notFound, parse, unprocessable } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { NIL_UUID, systemContext, type RequestContext } from '../../core/request-context/request-context';
import { ApprovalsService } from '../approvals/approvals.service';
import { pgArray } from '../portal/pg';
import { portalSystemContext, type PortalPrincipal } from '../portal/portal-auth';
import { domainOf, sameCustomer, searchToken } from './conflicts';
import { PartnerNotifier } from './partner-notifier';

export const moneySchema = z.object({ amountMinor: z.string().regex(/^\d{1,15}$/), currencyCode: z.string().regex(/^[A-Z]{3}$/) });
export type Money = z.infer<typeof moneySchema>;
export const PROTECTION_DAYS = 90;

const dealInput = z.object({
  name: z.string().trim().min(2).max(200),
  customerName: z.string().trim().min(2).max(200),
  customerDomain: z.string().trim().max(200).nullish(),
  customerContactName: z.string().trim().max(200).nullish(),
  customerEmail: z.string().trim().email().nullish(),
  amount: moneySchema.nullish(),
  expectedCloseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  notes: z.string().trim().max(4000).nullish(),
});
const createDealSchema = dealInput.extend({ submit: z.boolean().optional() });
const updateDealSchema = dealInput.partial();
const decisionSchema = z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().max(2000).optional(), overrideConflicts: z.boolean().optional() });

export type DealConflict =
  | { type: 'opportunity'; opportunityId: string; name: string; stage: string; companyId: string }
  | { type: 'registration'; registrationId: string; partnerId: string; partnerName: string; status: string };

type DealRow = {
  id: string; name: string; partner_id: string; customer_name: string; customer_domain: string | null; customer_contact_name: string | null; customer_email: string | null;
  company_id: string | null; amount: Money | null; expected_close_date: string | null; status: string; conflicts: DealConflict[]; decision_reason: string | null;
  decided_at: string | null; expires_at: string | null; opportunity_id: string | null; notes: string | null; created_at: string; updated_at: string; approval_request_id: string | null;
};

const base = (r: DealRow) => ({
  id: r.id, name: r.name, customerName: r.customer_name, customerDomain: r.customer_domain, customerContactName: r.customer_contact_name, customerEmail: r.customer_email,
  amount: r.amount, expectedCloseDate: r.expected_close_date, status: r.status, decisionReason: r.decision_reason, decidedAt: r.decided_at ? toIso(r.decided_at) : null,
  protectedUntil: r.expires_at ? toIso(r.expires_at) : null, opportunityId: r.opportunity_id, notes: r.notes, createdAt: toIso(r.created_at), updatedAt: toIso(r.updated_at),
});
/** What a partner sees: that there is a conflict, never whose. */
export const presentDealForPartner = (r: DealRow) => ({ ...base(r), hasConflict: r.conflicts.length > 0, conflictCount: r.conflicts.length, opportunityId: undefined });
export const presentDealForStaff = (r: DealRow) => ({ ...base(r), partnerId: r.partner_id, companyId: r.company_id, conflicts: r.conflicts, approvalRequestId: r.approval_request_id });

const OPEN_STAGES_EXCLUDED = ['WON', 'LOST'];

@Injectable()
export class DealRegistrationService {
  private readonly log = new Logger(DealRegistrationService.name);

  constructor(
    private readonly dbs: DbService,
    private readonly outbox: OutboxService,
    private readonly records: RecordsService,
    private readonly moduleRef: ModuleRef,
    private readonly notifier: PartnerNotifier,
  ) {}

  /* ---------- conflict detection ---------- */

  /**
   * Compares a customer against existing accounts (by name or web domain), their open opportunities, and other partners'
   * live registrations. Runs with full tenant visibility on purpose: a partner must not be able to dodge a conflict
   * because they cannot see the other record.
   */
  async detectConflicts(tx: Tx, partnerId: string, customer: { name: string; domain?: string | null; email?: string | null }, excludeRegistrationId?: string, protectedOnly = false): Promise<{ conflicts: DealConflict[]; companyId: string | null }> {
    const id = { name: customer.name, domain: domainOf(customer.domain) ?? domainOf(customer.email) };
    const token = searchToken(customer.name);
    const like = token ? `${token.replace(/[%_\\]/g, '')}%` : '%';
    const companies = await rows<{ id: string; name: string; domain: string | null }>(tx, sql`
      select id, name, domain_name->>'primaryLinkUrl' as domain from company
      where deleted_at is null and (lower(name) like ${like} ${id.domain ? sql`or lower(coalesce(domain_name->>'primaryLinkUrl', '')) like ${`%${id.domain}%`}` : sql``}) limit 200`);
    const matched = companies.filter((c) => sameCustomer(id, { name: c.name, domain: domainOf(c.domain) }));
    const conflicts: DealConflict[] = [];
    if (matched.length) {
      const opps = await rows<{ id: string; name: string; stage: string; company_id: string }>(tx, sql`
        select id, name, stage, company_id from opportunity where deleted_at is null and company_id = any(${pgArray(matched.map((m) => m.id))}::uuid[]) and stage <> all(${pgArray(OPEN_STAGES_EXCLUDED)}::text[])`);
      for (const o of opps) conflicts.push({ type: 'opportunity', opportunityId: o.id, name: o.name, stage: o.stage, companyId: o.company_id });
    }
    const others = await rows<{ id: string; partner_id: string; partner_name: string; customer_name: string; customer_domain: string | null; status: string }>(tx, sql`
      select d.id, d.partner_id, p.name as partner_name, d.customer_name, d.customer_domain, d.status from deal_registration d join partner p on p.id = d.partner_id
      where d.deleted_at is null and d.partner_id <> ${partnerId} and d.status in (${sql.raw(protectedOnly ? "'APPROVED', 'CONVERTED'" : "'SUBMITTED', 'APPROVED', 'CONVERTED'")}) and (d.expires_at is null or d.expires_at > now())
        and (lower(d.customer_name) like ${like} ${id.domain ? sql`or lower(coalesce(d.customer_domain, '')) = ${id.domain}` : sql``}) ${excludeRegistrationId ? sql`and d.id <> ${excludeRegistrationId}` : sql``} limit 200`);
    for (const o of others) {
      if (sameCustomer(id, { name: o.customer_name, domain: domainOf(o.customer_domain) })) conflicts.push({ type: 'registration', registrationId: o.id, partnerId: o.partner_id, partnerName: o.partner_name, status: o.status });
    }
    return { conflicts, companyId: matched[0]?.id ?? null };
  }

  /* ---------- partner side ---------- */

  private partnerOf(p: PortalPrincipal): string {
    if (p.portalKind !== 'partner' || !p.partnerId) throw forbidden('This portal user does not belong to a partner');
    return p.partnerId;
  }

  async list(p: PortalPrincipal, opts: { status?: string }) {
    const partnerId = this.partnerOf(p);
    const r = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) =>
      rows<DealRow>(tx, sql`select * from deal_registration where deleted_at is null and partner_id = ${partnerId} ${opts.status ? sql`and status = ${opts.status}` : sql``} order by created_at desc limit 200`));
    return r.map(presentDealForPartner);
  }

  private async own(tx: Tx, p: PortalPrincipal, id: string, forUpdate = false): Promise<DealRow> {
    const partnerId = this.partnerOf(p);
    const r = await row<DealRow>(tx, sql`select * from deal_registration where id = ${id} and partner_id = ${partnerId} and deleted_at is null ${forUpdate ? sql`for update` : sql``}`);
    if (!r) throw notFound('Deal registration not found');
    return r;
  }

  async get(p: PortalPrincipal, id: string) {
    return presentDealForPartner(await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) => this.own(tx, p, id)));
  }

  async create(p: PortalPrincipal, input: unknown) {
    const partnerId = this.partnerOf(p);
    const body = parse(createDealSchema, input);
    const created = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), async (tx) => {
      const partner = await row<{ status: string }>(tx, sql`select status from partner where id = ${partnerId} and deleted_at is null`);
      if (partner?.status !== 'ACTIVE') throw forbidden('Your partner account is not active');
      return row<DealRow>(tx, sql`
        insert into deal_registration (tenant_id, partner_id, submitted_by, name, customer_name, customer_domain, customer_contact_name, customer_email, amount, expected_close_date, notes, created_by, updated_by)
        values (${p.tenantId}, ${partnerId}, ${p.portalUserId}, ${body.name}, ${body.customerName}, ${body.customerDomain ?? null}, ${body.customerContactName ?? null}, ${body.customerEmail ?? null},
          ${body.amount ? JSON.stringify(body.amount) : null}::jsonb, ${body.expectedCloseDate ?? null}, ${body.notes ?? null},
          ${JSON.stringify({ source: 'PORTAL', name: p.name || p.email })}::jsonb, ${JSON.stringify({ source: 'PORTAL', name: p.name || p.email })}::jsonb) returning *`);
    });
    return body.submit ? this.submit(p, created!.id) : presentDealForPartner(created!);
  }

  async update(p: PortalPrincipal, id: string, input: unknown) {
    const body = parse(updateDealSchema, input);
    return presentDealForPartner(await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), async (tx) => {
      const cur = await this.own(tx, p, id, true);
      if (!['DRAFT', 'REJECTED'].includes(cur.status)) throw conflict('Only drafts and rejected registrations can be edited');
      const m = { ...body };
      const r = await row<DealRow>(tx, sql`
        update deal_registration set name = ${m.name ?? cur.name}, customer_name = ${m.customerName ?? cur.customer_name}, customer_domain = ${m.customerDomain === undefined ? cur.customer_domain : m.customerDomain},
          customer_contact_name = ${m.customerContactName === undefined ? cur.customer_contact_name : m.customerContactName}, customer_email = ${m.customerEmail === undefined ? cur.customer_email : m.customerEmail},
          amount = ${(m.amount === undefined ? cur.amount ? JSON.stringify(cur.amount) : null : m.amount ? JSON.stringify(m.amount) : null)}::jsonb,
          expected_close_date = ${m.expectedCloseDate === undefined ? cur.expected_close_date : m.expectedCloseDate}, notes = ${m.notes === undefined ? cur.notes : m.notes},
          updated_at = now() where id = ${id} returning *`);
      return r!;
    }));
  }

  async withdraw(p: PortalPrincipal, id: string) {
    return presentDealForPartner(await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), async (tx) => {
      const cur = await this.own(tx, p, id, true);
      if (!['DRAFT', 'REJECTED', 'SUBMITTED'].includes(cur.status)) throw conflict('This registration can no longer be withdrawn');
      if (await row(tx, sql`select 1 from approval_request where object = 'dealRegistration' and record_id = ${id} and status = 'PENDING'`)) throw conflict('This registration is in an approval; ask your partner manager to recall it');
      return (await row<DealRow>(tx, sql`update deal_registration set status = 'WITHDRAWN', updated_at = now() where id = ${id} returning *`))!;
    }));
  }

  async submit(p: PortalPrincipal, id: string) {
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    const updated = await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await this.own(tx, p, id, true);
      if (!['DRAFT', 'REJECTED'].includes(cur.status)) throw conflict('This registration was already submitted');
      const { conflicts, companyId } = await this.detectConflicts(tx, cur.partner_id, { name: cur.customer_name, domain: cur.customer_domain, email: cur.customer_email }, id);
      const r = await row<DealRow>(tx, sql`update deal_registration set status = 'SUBMITTED', conflicts = ${JSON.stringify(conflicts)}::jsonb, company_id = ${companyId}, decision_reason = null, decided_at = null, updated_at = now() where id = ${id} returning *`);
      await this.outbox.emit(tx, ctx, { type: 'deal_registration.submitted', object: 'dealRegistration', recordId: id, payload: { partnerId: cur.partner_id, conflictCount: conflicts.length } });
      return r!;
    });
    await this.startApproval(ctx, 'dealRegistration', id);
    await this.notifier.notifyStaff(p.tenantId, updated.partner_id, 'partner.deal_submitted', `Deal registration: ${updated.name}`, updated.conflicts.length ? `${updated.conflicts.length} possible conflict(s) found.` : 'No conflicts found.');
    return presentDealForPartner(updated);
  }

  /** Hands the record to S5 approvals when the tenant configured a process for the object; otherwise staff decide directly. */
  async startApproval(requested: RequestContext, object: 'dealRegistration' | 'mdfRequest', recordId: string): Promise<string | null> {
    // The approvals engine reads the record as the system actor; portal actors deliberately have no object access.
    const ctx = systemContext(requested.tenantId);
    const proc = await this.dbs.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`select id from approval_process where object = ${object} and is_active order by created_at limit 1`));
    if (!proc) return null;
    try {
      const approvals = this.moduleRef.get(ApprovalsService, { strict: false });
      const { requestId } = await approvals.submit(ctx, { object, recordId, processId: proc.id });
      const table = object === 'dealRegistration' ? 'deal_registration' : 'mdf_request';
      await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update ${sql.raw(table)} set approval_request_id = ${requestId} where id = ${recordId}`));
      return requestId;
    } catch (e) {
      // e.g. the process' entry criteria do not match this record: staff decide directly instead
      this.log.warn(`approval not started for ${object} ${recordId}: ${(e as Error).message}`);
      return null;
    }
  }

  /* ---------- staff side ---------- */

  async listAll(ctx: RequestContext, opts: { status?: string; partnerId?: string }) {
    const r = await this.dbs.withTenantTx(ctx, (tx) =>
      rows<DealRow>(tx, sql`select * from deal_registration where deleted_at is null ${opts.status ? sql`and status = ${opts.status}` : sql``} ${opts.partnerId ? sql`and partner_id = ${opts.partnerId}` : sql``} order by created_at desc limit 200`));
    return r.map(presentDealForStaff);
  }

  async getForStaff(ctx: RequestContext, id: string) {
    const r = await this.dbs.withTenantTx(ctx, (tx) => row<DealRow>(tx, sql`select * from deal_registration where id = ${id} and deleted_at is null`));
    if (!r) throw notFound('Deal registration not found');
    return presentDealForStaff(r);
  }

  async decide(ctx: RequestContext, id: string, input: unknown) {
    const body = parse(decisionSchema, input);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<DealRow>(tx, sql`select * from deal_registration where id = ${id} and deleted_at is null for update`);
      if (!cur) throw notFound('Deal registration not found');
      if (await row(tx, sql`select 1 from approval_request where object = 'dealRegistration' and record_id = ${id} and status = 'PENDING'`)) throw conflict('This registration is pending in an approval; decide it there');
      return presentDealForStaff(await this.applyDecision(tx, ctx, cur, body.decision, body.reason, body.overrideConflicts === true));
    });
  }

  private async applyDecision(tx: Tx, ctx: RequestContext, cur: DealRow, decision: 'approve' | 'reject', reason: string | undefined, override: boolean): Promise<DealRow> {
    if (cur.status !== 'SUBMITTED') throw conflict('Only submitted registrations can be decided');
    if (decision === 'reject') {
      if (!reason) throw unprocessable('Say why the registration is rejected', [{ field: 'reason', message: 'Required' }]);
      const r = await row<DealRow>(tx, sql`update deal_registration set status = 'REJECTED', decision_reason = ${reason}, decided_at = now(), updated_at = now() where id = ${cur.id} returning *`);
      await this.outbox.emit(tx, ctx, { type: 'deal_registration.rejected', object: 'dealRegistration', recordId: cur.id, payload: { partnerId: cur.partner_id } });
      return r!;
    }
    const fresh = await this.detectConflicts(tx, cur.partner_id, { name: cur.customer_name, domain: cur.customer_domain, email: cur.customer_email }, cur.id, true);
    if (fresh.conflicts.length && !override) throw conflict('This registration conflicts with existing deals; approve with overrideConflicts and a reason to proceed', fresh.conflicts.map(() => ({ field: 'conflicts', message: 'Conflict' })));
    if (fresh.conflicts.length && !reason) throw unprocessable('Explain why the conflict is overridden', [{ field: 'reason', message: 'Required' }]);
    const r = await row<DealRow>(tx, sql`update deal_registration set status = 'APPROVED', conflicts = ${JSON.stringify(fresh.conflicts)}::jsonb, company_id = ${fresh.companyId}, decision_reason = ${reason ?? null},
      decided_at = now(), expires_at = now() + make_interval(days => ${PROTECTION_DAYS}), updated_at = now() where id = ${cur.id} returning *`);
    await this.outbox.emit(tx, ctx, { type: 'deal_registration.approved', object: 'dealRegistration', recordId: cur.id, payload: { partnerId: cur.partner_id, overridden: fresh.conflicts.length > 0 } });
    return r!;
  }

  /** Approval outcomes from S5 land here. Conflicts still need an explicit staff override, so such approvals stay submitted. */
  @OnKasuwaEvent(['approval.approved', 'approval.rejected'], { object: 'dealRegistration' })
  async onApproval(event: KasuwaEvent): Promise<void> {
    if (!event.recordId) return;
    const ctx = systemContext(event.tenantId, { type: 'system', id: NIL_UUID });
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<DealRow>(tx, sql`select * from deal_registration where id = ${event.recordId} for update`);
      if (!cur || cur.status !== 'SUBMITTED') return;
      const decision = event.type === 'approval.approved' ? 'approve' : 'reject';
      try {
        await this.applyDecision(tx, ctx, cur, decision, 'Decided through approval workflow', decision === 'approve');
      } catch (e) {
        this.log.warn(`approval outcome not applied to deal ${cur.id}: ${(e as Error).message}`);
      }
    });
  }

  async convert(ctx: RequestContext, id: string) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<DealRow>(tx, sql`select * from deal_registration where id = ${id} and deleted_at is null for update`);
      if (!cur) throw notFound('Deal registration not found');
      if (cur.status !== 'APPROVED') throw conflict('Only approved registrations can be converted');
      let companyId = cur.company_id;
      if (!companyId) {
        const co = await this.records.create(tx, ctx, 'company', { name: cur.customer_name, ...(cur.customer_domain ? { domainName: { primaryLinkUrl: cur.customer_domain } } : {}) });
        companyId = String(co.id);
      }
      const opp = await this.records.create(tx, ctx, 'opportunity', {
        name: cur.name, companyId, stage: 'QUALIFICATION', ...(cur.amount ? { amount: cur.amount } : {}), ...(cur.expected_close_date ? { closeDate: cur.expected_close_date } : {}),
      });
      const r = await row<DealRow>(tx, sql`update deal_registration set status = 'CONVERTED', opportunity_id = ${String(opp.id)}, company_id = ${companyId}, updated_at = now() where id = ${id} returning *`);
      await this.outbox.emit(tx, ctx, { type: 'deal_registration.converted', object: 'dealRegistration', recordId: id, payload: { opportunityId: String(opp.id) } });
      return presentDealForStaff(r!);
    });
  }

  /** Protection windows lapse: approved registrations past their end date become EXPIRED. */
  async expireDue(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await rows<{ id: string; partner_id: string }>(tx, sql`update deal_registration set status = 'EXPIRED', updated_at = now() where status = 'APPROVED' and expires_at < now() returning id, partner_id`);
      for (const d of r) await this.outbox.emit(tx, ctx, { type: 'deal_registration.expired', object: 'dealRegistration', recordId: d.id, payload: { partnerId: d.partner_id } });
      return r.length;
    });
  }
}

