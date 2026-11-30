import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { DPA_TEMPLATES, DPIA_TEMPLATES, dpaTemplate, dpiaRisk, renderDpa } from './dpa.templates';

export const TRANSFER_MECHANISMS = ['ADEQUACY', 'CONTRACT_CLAUSES', 'BINDING_CORPORATE_RULES', 'CONSENT', 'CONTRACT_NECESSITY', 'OTHER'] as const;

type TransferRow = { id: string; destination_country: string; recipient: string; data_categories: string[]; purpose: string; mechanism: string; safeguards: string | null; status: string; created_at: string; updated_at: string };
type SubRow = { id: string; name: string; purpose: string; country: string; data_categories: string[]; dpa_signed: boolean; status: string; created_at: string; updated_at: string };
type DpiaRow = { id: string; title: string; template: string; status: string; answers: Record<string, unknown>; risk_level: string | null; created_at: string; updated_at: string };
type DpaRow = { id: string; template: string; template_version: string; counterparty: string; body: string; body_hash: string; status: string; accepted_name: string | null; accepted_at: string | null; accepted_ip: string | null; created_at: string };

const toTransfer = (r: TransferRow) => ({ id: r.id, destinationCountry: r.destination_country, recipient: r.recipient, dataCategories: r.data_categories, purpose: r.purpose, mechanism: r.mechanism, safeguards: r.safeguards, status: r.status, createdAt: toIso(r.created_at), updatedAt: toIso(r.updated_at) });
const toSub = (r: SubRow) => ({ id: r.id, name: r.name, purpose: r.purpose, country: r.country, dataCategories: r.data_categories, dpaSigned: r.dpa_signed, status: r.status, createdAt: toIso(r.created_at), updatedAt: toIso(r.updated_at) });
const toDpia = (r: DpiaRow) => ({ id: r.id, title: r.title, template: r.template, status: r.status, answers: r.answers, riskLevel: r.risk_level, createdAt: toIso(r.created_at), updatedAt: toIso(r.updated_at) });
const toDpa = (r: DpaRow) => ({ id: r.id, template: r.template, templateVersion: r.template_version, counterparty: r.counterparty, body: r.body, bodyHash: r.body_hash, status: r.status, acceptedName: r.accepted_name, acceptedAt: r.accepted_at ? toIso(r.accepted_at) : null, acceptedIp: r.accepted_ip, createdAt: toIso(r.created_at) });


/** Cross-border transfer register, sub-processor list, DPIAs and DPAs. Plain tenant tables with their own routes. */
@Injectable()
export class RegistersService {
  constructor(
    private readonly dbs: DbService,
    private readonly outbox: OutboxService,
  ) {}

  private audit(tx: Parameters<OutboxService['emit']>[0], ctx: RequestContext, type: string, object: string, id: string, payload: Record<string, unknown> = {}) {
    return this.outbox.emit(tx, ctx, { type, object, recordId: id, payload });
  }

  // ---- transfer register ---------------------------------------------------------

  async listTransfers(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => (await rows<TransferRow>(tx, sql`select * from transfer_register_entry order by created_at desc`)).map(toTransfer));
  }

  async saveTransfer(ctx: RequestContext, input: { id?: string; destinationCountry: string; recipient: string; dataCategories?: string[]; purpose?: string; mechanism?: string; safeguards?: string | null; status?: string }) {
    if (input.mechanism && !(TRANSFER_MECHANISMS as readonly string[]).includes(input.mechanism)) throw badRequest(`Unknown mechanism "${input.mechanism}"`);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cats = `{${(input.dataCategories ?? []).map((c) => `"${c.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`;
      const r = input.id
        ? await row<TransferRow>(tx, sql`update transfer_register_entry set destination_country = ${input.destinationCountry}, recipient = ${input.recipient}, data_categories = ${cats}::text[],
            purpose = ${input.purpose ?? ''}, mechanism = ${input.mechanism ?? 'CONTRACT_CLAUSES'}, safeguards = ${input.safeguards ?? null}, status = ${input.status ?? 'ACTIVE'}, updated_at = now() where id = ${input.id} returning *`)
        : await row<TransferRow>(tx, sql`insert into transfer_register_entry (tenant_id, destination_country, recipient, data_categories, purpose, mechanism, safeguards, status)
            values (${ctx.tenantId}, ${input.destinationCountry}, ${input.recipient}, ${cats}::text[], ${input.purpose ?? ''}, ${input.mechanism ?? 'CONTRACT_CLAUSES'}, ${input.safeguards ?? null}, ${input.status ?? 'ACTIVE'}) returning *`);
      if (!r) throw notFound('Entry not found');
      await this.audit(tx, ctx, 'config.transfer_register_saved', 'transferRegisterEntry', r.id, { destination: r.destination_country });
      return toTransfer(r);
    });
  }

  async deleteTransfer(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from transfer_register_entry where id = ${id}`);
      await this.audit(tx, ctx, 'config.transfer_register_deleted', 'transferRegisterEntry', id);
    });
  }

  // ---- sub-processors ------------------------------------------------------------

  async listSubProcessors(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => (await rows<SubRow>(tx, sql`select * from sub_processor order by name`)).map(toSub));
  }

  async saveSubProcessor(ctx: RequestContext, input: { id?: string; name: string; purpose?: string; country?: string; dataCategories?: string[]; dpaSigned?: boolean; status?: string }) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cats = `{${(input.dataCategories ?? []).map((c) => `"${c.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`;
      const r = input.id
        ? await row<SubRow>(tx, sql`update sub_processor set name = ${input.name}, purpose = ${input.purpose ?? ''}, country = ${input.country ?? ''}, data_categories = ${cats}::text[], dpa_signed = ${input.dpaSigned ?? false}, status = ${input.status ?? 'ACTIVE'}, updated_at = now() where id = ${input.id} returning *`)
        : await row<SubRow>(tx, sql`insert into sub_processor (tenant_id, name, purpose, country, data_categories, dpa_signed, status) values (${ctx.tenantId}, ${input.name}, ${input.purpose ?? ''}, ${input.country ?? ''}, ${cats}::text[], ${input.dpaSigned ?? false}, ${input.status ?? 'ACTIVE'}) returning *`);
      if (!r) throw notFound('Sub-processor not found');
      await this.audit(tx, ctx, 'config.sub_processor_saved', 'subProcessor', r.id, { name: r.name });
      return toSub(r);
    });
  }

  async deleteSubProcessor(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`delete from sub_processor where id = ${id}`);
      await this.audit(tx, ctx, 'config.sub_processor_deleted', 'subProcessor', id);
    });
  }

  // ---- DPIA ----------------------------------------------------------------------

  dpiaTemplates() {
    return DPIA_TEMPLATES;
  }

  async listDpias(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => (await rows<DpiaRow>(tx, sql`select * from dpia order by created_at desc`)).map(toDpia));
  }

  async saveDpia(ctx: RequestContext, input: { id?: string; title: string; template?: string; status?: string; answers?: Record<string, unknown> }) {
    const tpl = DPIA_TEMPLATES.find((t) => t.id === (input.template ?? 'GENERAL'));
    if (!tpl) throw badRequest(`Unknown DPIA template "${input.template}"`);
    const risk = dpiaRisk(tpl, input.answers ?? {});
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = input.id
        ? await row<DpiaRow>(tx, sql`update dpia set title = ${input.title}, template = ${tpl.id}, status = ${input.status ?? 'DRAFT'}, answers = ${JSON.stringify(input.answers ?? {})}::jsonb, risk_level = ${risk}, updated_at = now() where id = ${input.id} returning *`)
        : await row<DpiaRow>(tx, sql`insert into dpia (tenant_id, title, template, status, answers, risk_level, created_by) values (${ctx.tenantId}, ${input.title}, ${tpl.id}, ${input.status ?? 'DRAFT'}, ${JSON.stringify(input.answers ?? {})}::jsonb, ${risk}, ${ctx.memberId ?? null}) returning *`);
      if (!r) throw notFound('DPIA not found');
      await this.audit(tx, ctx, 'config.dpia_saved', 'dpia', r.id, { riskLevel: risk });
      return toDpia(r);
    });
  }

  // ---- DPA generator -------------------------------------------------------------

  dpaTemplates() {
    return DPA_TEMPLATES.map(({ id, version, title, law }) => ({ id, version, title, law }));
  }

  async generateDpa(ctx: RequestContext, input: { template: string; controller: string; processor: string }) {
    const t = dpaTemplate(input.template);
    if (!t) throw badRequest(`Unknown DPA template "${input.template}"`);
    const body = renderDpa(t, input);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<DpaRow>(tx, sql`insert into dpa_document (tenant_id, template, template_version, counterparty, body, body_hash)
        values (${ctx.tenantId}, ${t.id}, ${t.version}, ${input.processor}, ${body}, ${createHash('sha256').update(body).digest('hex')}) returning *`);
      await this.audit(tx, ctx, 'config.dpa_generated', 'dpaDocument', r!.id, { template: t.id, version: t.version });
      return toDpa(r!);
    });
  }

  async listDpas(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => (await rows<DpaRow>(tx, sql`select * from dpa_document order by created_at desc`)).map(toDpa));
  }

  /** Click-through acceptance: records who accepted the exact text (by hash) and from where. */
  async acceptDpa(ctx: RequestContext, id: string, input: { name: string; bodyHash: string; ip?: string }) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<DpaRow>(tx, sql`select * from dpa_document where id = ${id} for update`);
      if (!cur) throw notFound('DPA not found');
      if (cur.status === 'ACCEPTED') throw conflict('The DPA was already accepted');
      if (cur.body_hash !== input.bodyHash) throw conflict('The agreement text changed; reload and review it again');
      const r = await row<DpaRow>(tx, sql`update dpa_document set status = 'ACCEPTED', accepted_by = ${ctx.memberId ?? null}, accepted_name = ${input.name}, accepted_at = now(), accepted_ip = ${input.ip ?? null} where id = ${id} returning *`);
      await this.audit(tx, ctx, 'config.dpa_accepted', 'dpaDocument', id, { template: cur.template, version: cur.template_version, bodyHash: cur.body_hash });
      return toDpa(r!);
    });
  }
}

