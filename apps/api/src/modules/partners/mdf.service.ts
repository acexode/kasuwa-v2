import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { OutboxService } from '../../core/events/outbox.service';
import { conflict, forbidden, notFound, parse, ProblemException, unprocessable } from '../../core/http/problem';
import { NIL_UUID, systemContext, type RequestContext } from '../../core/request-context/request-context';
import { FilesService } from '../files/files.service';
import { MAX_PORTAL_UPLOAD_BYTES } from '../portal/portal-customer.service';
import { pgArray } from '../portal/pg';
import { portalSystemContext, type PortalPrincipal } from '../portal/portal-auth';
import { DealRegistrationService, moneySchema, type Money } from './deal-registrations.service';
import { PartnerNotifier } from './partner-notifier';

/** Proof of execution is a photo, a scan or an office document: nothing that plays, runs or unpacks. */
export const MDF_PROOF_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);
const MDF_PROOF_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'pdf', 'csv', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx']);
/** Uploads one partner user may make per hour; a claim rarely needs more than a handful of files. */
export const MDF_UPLOADS_PER_HOUR = 30;

const requestInput = z.object({
  title: z.string().trim().min(2).max(200),
  activityType: z.string().trim().max(80).nullish(),
  description: z.string().trim().max(4000).nullish(),
  budget: moneySchema,
  plannedStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  plannedEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});
const createSchema = requestInput.extend({ submit: z.boolean().optional() });
const claimSchema = z.object({ claimAmount: moneySchema, claimNotes: z.string().trim().max(4000).optional(), evidenceFileIds: z.array(z.string().uuid()).min(1, 'Attach at least one proof of execution').max(20) });
const decisionSchema = z.object({ decision: z.enum(['approve', 'reject']), reason: z.string().trim().max(2000).optional(), approvedAmount: moneySchema.optional() });

type MdfRow = {
  id: string; title: string; partner_id: string; activity_type: string | null; description: string | null; budget: Money | null; planned_start: string | null; planned_end: string | null;
  status: string; approved_amount: Money | null; claim_amount: Money | null; claim_notes: string | null; claim_evidence: string[]; claim_submitted_at: string | null;
  decision_reason: string | null; claim_decision_reason: string | null; created_at: string; updated_at: string; approval_request_id: string | null;
};
const present = (r: MdfRow, staff = false) => ({
  id: r.id, title: r.title, activityType: r.activity_type, description: r.description, budget: r.budget, plannedStart: r.planned_start, plannedEnd: r.planned_end, status: r.status,
  approvedAmount: r.approved_amount, claimAmount: r.claim_amount, claimNotes: r.claim_notes, claimEvidence: r.claim_evidence, claimSubmittedAt: r.claim_submitted_at ? toIso(r.claim_submitted_at) : null,
  decisionReason: r.decision_reason, claimDecisionReason: r.claim_decision_reason, createdAt: toIso(r.created_at), updatedAt: toIso(r.updated_at),
  ...(staff ? { partnerId: r.partner_id, approvalRequestId: r.approval_request_id } : {}),
});
const amount = (m: Money): bigint => BigInt(m.amountMinor);

/** Market development funds: request -> approval -> claim with proof -> approval -> paid. */
@Injectable()
export class MdfService {
  private readonly log = new Logger(MdfService.name);

  constructor(private readonly dbs: DbService, private readonly outbox: OutboxService, private readonly deals: DealRegistrationService, private readonly notifier: PartnerNotifier, private readonly files: FilesService) {}

  /** Proof-of-execution upload for a partner user; the file is recorded against the uploader so `claim` can verify ownership. */
  async uploadEvidence(p: PortalPrincipal, input: { name: string; mimeType: string; data: Buffer }) {
    this.partnerOf(p);
    if (!input.data.length) throw unprocessable('Empty file');
    if (input.data.length > MAX_PORTAL_UPLOAD_BYTES) throw new ProblemException(413, 'Payload Too Large', 'Files can be up to 10 MB', undefined, 'too-large');
    const ext = input.name.split('.').pop()?.toLowerCase() ?? '';
    if (!MDF_PROOF_TYPES.has(input.mimeType.toLowerCase()) || !MDF_PROOF_EXTENSIONS.has(ext)) {
      throw unprocessable('Attach a photo, PDF, spreadsheet, document or presentation as proof');
    }
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    const recent = await this.dbs.withTenantTx(ctx, (tx) => row<{ n: string }>(tx, sql`select count(*)::text as n from portal_file where portal_user_id = ${p.portalUserId} and created_at > now() - interval '1 hour'`));
    if (Number(recent?.n ?? 0) >= MDF_UPLOADS_PER_HOUR) throw new ProblemException(429, 'Too Many Requests', 'Too many uploads this hour. Try again later.', undefined, 'rate-limited');
    const f = await this.files.upload(ctx, { name: input.name, mimeType: input.mimeType, data: input.data });
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into portal_file (tenant_id, portal_user_id, file_id, name) values (${p.tenantId}, ${p.portalUserId}, ${f.id}, ${f.name})`);
      await this.outbox.emit(tx, ctx, { type: 'mdf.evidence_uploaded', object: 'mdfRequest', recordId: f.id, payload: { partnerId: p.partnerId, name: f.name } });
    });
    return { fileId: f.id, name: f.name, size: f.size };
  }

  private partnerOf(p: PortalPrincipal): string {
    if (p.portalKind !== 'partner' || !p.partnerId) throw forbidden('This portal user does not belong to a partner');
    return p.partnerId;
  }

  private async own(tx: Tx, p: PortalPrincipal, id: string, forUpdate = false): Promise<MdfRow> {
    const r = await row<MdfRow>(tx, sql`select * from mdf_request where id = ${id} and partner_id = ${this.partnerOf(p)} and deleted_at is null ${forUpdate ? sql`for update` : sql``}`);
    if (!r) throw notFound('MDF request not found');
    return r;
  }

  async list(p: PortalPrincipal) {
    const partnerId = this.partnerOf(p);
    return (await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) => rows<MdfRow>(tx, sql`select * from mdf_request where partner_id = ${partnerId} and deleted_at is null order by created_at desc limit 200`))).map((r) => present(r));
  }

  async get(p: PortalPrincipal, id: string) {
    return present(await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), (tx) => this.own(tx, p, id)));
  }

  async create(p: PortalPrincipal, input: unknown) {
    const partnerId = this.partnerOf(p);
    const body = parse(createSchema, input);
    const created = await this.dbs.withTenantTx(portalSystemContext(p.tenantId, p.portalUserId), async (tx) => {
      const partner = await row<{ status: string }>(tx, sql`select status from partner where id = ${partnerId} and deleted_at is null`);
      if (partner?.status !== 'ACTIVE') throw forbidden('Your partner account is not active');
      const actor = JSON.stringify({ source: 'PORTAL', name: p.name || p.email });
      return row<MdfRow>(tx, sql`insert into mdf_request (tenant_id, partner_id, submitted_by, title, activity_type, description, budget, planned_start, planned_end, created_by, updated_by)
        values (${p.tenantId}, ${partnerId}, ${p.portalUserId}, ${body.title}, ${body.activityType ?? null}, ${body.description ?? null}, ${JSON.stringify(body.budget)}::jsonb,
          ${body.plannedStart ?? null}, ${body.plannedEnd ?? null}, ${actor}::jsonb, ${actor}::jsonb) returning *`);
    });
    return body.submit ? this.submit(p, created!.id) : present(created!);
  }

  async submit(p: PortalPrincipal, id: string) {
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    const updated = await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await this.own(tx, p, id, true);
      if (!['DRAFT', 'REJECTED'].includes(cur.status)) throw conflict('This request was already submitted');
      const r = await row<MdfRow>(tx, sql`update mdf_request set status = 'SUBMITTED', decision_reason = null, updated_at = now() where id = ${id} returning *`);
      await this.outbox.emit(tx, ctx, { type: 'mdf.submitted', object: 'mdfRequest', recordId: id, payload: { partnerId: cur.partner_id } });
      return r!;
    });
    await this.deals.startApproval(ctx, 'mdfRequest', id);
    await this.notifier.notifyStaff(p.tenantId, updated.partner_id, 'partner.mdf_submitted', `MDF request: ${updated.title}`, 'A partner submitted an MDF request.');
    return present(updated);
  }

  async claim(p: PortalPrincipal, id: string, input: unknown) {
    const body = parse(claimSchema, input);
    const ctx = portalSystemContext(p.tenantId, p.portalUserId);
    const updated = await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await this.own(tx, p, id, true);
      if (!['APPROVED', 'CLAIM_REJECTED'].includes(cur.status)) throw conflict('Only approved requests can be claimed');
      if (!cur.approved_amount) throw unprocessable('This request has no approved amount');
      if (body.claimAmount.currencyCode !== cur.approved_amount.currencyCode) throw unprocessable('Claim currency must match the approved currency', [{ field: 'claimAmount', message: 'Currency mismatch' }]);
      if (amount(body.claimAmount) > amount(cur.approved_amount)) throw unprocessable('A claim cannot exceed the approved amount', [{ field: 'claimAmount', message: 'Above approved amount' }]);
      const own = await rows<{ file_id: string }>(tx, sql`select file_id from portal_file where portal_user_id in (select id from portal_user where partner_id = ${cur.partner_id}) and file_id = any(${pgArray(body.evidenceFileIds)}::uuid[])`);
      if (own.length !== new Set(body.evidenceFileIds).size) throw unprocessable('Evidence must be files uploaded by your team', [{ field: 'evidenceFileIds', message: 'Unknown file' }]);
      const r = await row<MdfRow>(tx, sql`update mdf_request set status = 'CLAIM_SUBMITTED', claim_amount = ${JSON.stringify(body.claimAmount)}::jsonb, claim_notes = ${body.claimNotes ?? null},
        claim_evidence = ${JSON.stringify(body.evidenceFileIds)}::jsonb, claim_submitted_at = now(), claim_decision_reason = null, updated_at = now() where id = ${id} returning *`);
      await this.outbox.emit(tx, ctx, { type: 'mdf.claim_submitted', object: 'mdfRequest', recordId: id, payload: { partnerId: cur.partner_id } });
      return r!;
    });
    await this.deals.startApproval(ctx, 'mdfRequest', id);
    await this.notifier.notifyStaff(p.tenantId, updated.partner_id, 'partner.mdf_claim', `MDF claim: ${updated.title}`, 'A partner submitted an MDF claim with proof of execution.');
    return present(updated);
  }

  /* ---------- staff ---------- */

  async listAll(ctx: RequestContext, opts: { status?: string; partnerId?: string }) {
    return (await this.dbs.withTenantTx(ctx, (tx) =>
      rows<MdfRow>(tx, sql`select * from mdf_request where deleted_at is null ${opts.status ? sql`and status = ${opts.status}` : sql``} ${opts.partnerId ? sql`and partner_id = ${opts.partnerId}` : sql``} order by created_at desc limit 200`))).map((r) => present(r, true));
  }

  async decide(ctx: RequestContext, id: string, input: unknown) {
    const body = parse(decisionSchema, input);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<MdfRow>(tx, sql`select * from mdf_request where id = ${id} and deleted_at is null for update`);
      if (!cur) throw notFound('MDF request not found');
      if (await row(tx, sql`select 1 from approval_request where object = 'mdfRequest' and record_id = ${id} and status = 'PENDING'`)) throw conflict('This request is pending in an approval; decide it there');
      return present(await this.apply(tx, ctx, cur, body.decision, body.reason, body.approvedAmount), true);
    });
  }

  /** Stage-aware: a SUBMITTED request is approved or rejected; a CLAIM_SUBMITTED one has its claim approved or rejected. */
  private async apply(tx: Tx, ctx: RequestContext, cur: MdfRow, decision: 'approve' | 'reject', reason?: string, approvedAmount?: Money): Promise<MdfRow> {
    if (cur.status === 'SUBMITTED') {
      if (decision === 'reject') {
        if (!reason) throw unprocessable('Say why the request is rejected', [{ field: 'reason', message: 'Required' }]);
        const r = await row<MdfRow>(tx, sql`update mdf_request set status = 'REJECTED', decision_reason = ${reason}, updated_at = now() where id = ${cur.id} returning *`);
        await this.outbox.emit(tx, ctx, { type: 'mdf.rejected', object: 'mdfRequest', recordId: cur.id, payload: { partnerId: cur.partner_id } });
        return r!;
      }
      const approved = approvedAmount ?? cur.budget;
      if (!approved) throw unprocessable('Set an approved amount', [{ field: 'approvedAmount', message: 'Required' }]);
      if (cur.budget && approved.currencyCode !== cur.budget.currencyCode) throw unprocessable('Approved currency must match the budget', [{ field: 'approvedAmount', message: 'Currency mismatch' }]);
      if (cur.budget && amount(approved) > amount(cur.budget)) throw unprocessable('The approved amount cannot exceed the requested budget', [{ field: 'approvedAmount', message: 'Above budget' }]);
      const r = await row<MdfRow>(tx, sql`update mdf_request set status = 'APPROVED', approved_amount = ${JSON.stringify(approved)}::jsonb, decision_reason = ${reason ?? null}, updated_at = now() where id = ${cur.id} returning *`);
      await this.outbox.emit(tx, ctx, { type: 'mdf.approved', object: 'mdfRequest', recordId: cur.id, payload: { partnerId: cur.partner_id } });
      return r!;
    }
    if (cur.status === 'CLAIM_SUBMITTED') {
      if (decision === 'reject') {
        if (!reason) throw unprocessable('Say why the claim is rejected', [{ field: 'reason', message: 'Required' }]);
        const r = await row<MdfRow>(tx, sql`update mdf_request set status = 'CLAIM_REJECTED', claim_decision_reason = ${reason}, updated_at = now() where id = ${cur.id} returning *`);
        await this.outbox.emit(tx, ctx, { type: 'mdf.claim_rejected', object: 'mdfRequest', recordId: cur.id, payload: { partnerId: cur.partner_id } });
        return r!;
      }
      const r = await row<MdfRow>(tx, sql`update mdf_request set status = 'CLAIM_APPROVED', claim_decision_reason = ${reason ?? null}, updated_at = now() where id = ${cur.id} returning *`);
      await this.outbox.emit(tx, ctx, { type: 'mdf.claim_approved', object: 'mdfRequest', recordId: cur.id, payload: { partnerId: cur.partner_id } });
      return r!;
    }
    throw conflict('This request has nothing waiting for a decision');
  }

  async markPaid(ctx: RequestContext, id: string) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<MdfRow>(tx, sql`select * from mdf_request where id = ${id} and deleted_at is null for update`);
      if (!cur) throw notFound('MDF request not found');
      if (cur.status !== 'CLAIM_APPROVED') throw conflict('Only approved claims can be marked as paid');
      const r = await row<MdfRow>(tx, sql`update mdf_request set status = 'PAID', updated_at = now() where id = ${id} returning *`);
      await this.outbox.emit(tx, ctx, { type: 'mdf.paid', object: 'mdfRequest', recordId: id, payload: { partnerId: cur.partner_id } });
      return present(r!, true);
    });
  }

  @OnKasuwaEvent(['approval.approved', 'approval.rejected'], { object: 'mdfRequest' })
  async onApproval(event: KasuwaEvent): Promise<void> {
    if (!event.recordId) return;
    const ctx = systemContext(event.tenantId, { type: 'system', id: NIL_UUID });
    await this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<MdfRow>(tx, sql`select * from mdf_request where id = ${event.recordId} for update`);
      if (!cur || !['SUBMITTED', 'CLAIM_SUBMITTED'].includes(cur.status)) return;
      try {
        await this.apply(tx, ctx, cur, event.type === 'approval.approved' ? 'approve' : 'reject', 'Decided through approval workflow');
      } catch (e) {
        this.log.warn(`approval outcome not applied to MDF ${cur.id}: ${(e as Error).message}`);
      }
    });
  }
}
