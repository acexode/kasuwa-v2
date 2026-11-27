import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { conflict, notFound, parse } from '../../core/http/problem';
import { RecordsService, type RecordData } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { carryLeadConsentToPerson } from '../consent/carry-over';
import { DedupService } from '../dedup/dedup.service';
import { DefsService } from '../metadata-advanced/defs.service';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import { TimelineActivityService } from '../timeline/timeline.service';
import { convertingTxs } from './lead.hooks';

const Uuid = z.string().uuid();
export const ConvertInput = z.object({
  /** Link an existing contact instead of creating one. */
  personId: Uuid.optional(),
  /** Link an existing account instead of creating one. */
  companyId: Uuid.optional(),
  /** Create an account from the lead's company name (default). B2C leads have none. */
  createCompany: z.boolean().default(true),
  /** Reuse a contact or account that matches exactly (email, phone, name, domain) instead of creating a duplicate. */
  matchExisting: z.boolean().default(true),
  ownerId: Uuid.optional(),
  opportunity: z.object({
    name: z.string().min(1).max(200).optional(),
    amount: z.object({ amountMinor: z.string().regex(/^-?\d+$/), currencyCode: z.string().length(3) }).optional(),
    closeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    pipelineId: Uuid.optional(),
    stage: z.string().optional(),
  }).nullish(),
});
export type ConvertInputT = z.infer<typeof ConvertInput>;

export type ConversionResult = {
  leadId: string; personId: string | null; companyId: string | null; opportunityId: string | null;
  linked: { person: boolean; company: boolean };
  possibleDuplicates: { person: { id: string; score: number }[]; company: { id: string; score: number }[] };
};

type Mapping = { source: string; target: string };
const EXACT = 0.999;
const POSSIBLE = 0.85;

/** What each created record gets from the lead when no admin mapping says otherwise. */
const DEFAULT_MAP: Record<'person' | 'company' | 'opportunity', Mapping[]> = {
  person: [
    { source: 'name', target: 'name' }, { source: 'emails', target: 'emails' }, { source: 'phones', target: 'phones' },
    { source: 'ownerId', target: 'ownerId' }, { source: 'tagIds', target: 'tagIds' },
  ],
  company: [{ source: 'companyName', target: 'name' }, { source: 'ownerId', target: 'ownerId' }, { source: 'tagIds', target: 'tagIds' }],
  opportunity: [{ source: 'ownerId', target: 'ownerId' }, { source: 'tagIds', target: 'tagIds' }],
};

const empty = (v: unknown): boolean =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) ||
  (typeof v === 'object' && !Array.isArray(v) && Object.values(v as object).every((x) => empty(x) || (Array.isArray(x) && !x.length)));

const fullName = (n: unknown): string => {
  const o = (n ?? {}) as { firstName?: string; lastName?: string };
  return `${o.firstName ?? ''} ${o.lastName ?? ''}`.trim();
};

@Injectable()
export class ConversionService {
  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    private readonly dedup: DedupService,
    private readonly defs: DefsService,
    private readonly outbox: OutboxService,
    private readonly timeline: TimelineActivityService,
  ) {
    registerTimelineActivityType({ name: 'lead.converted', label: 'Lead converted', icon: 'user-check' });
    registerTimelineActivityType({ name: 'lead.conversion-source', label: 'Converted from a lead', icon: 'user-plus' });
    registerTimelineActivityType({ name: 'consent.carried-over', label: 'Consent carried over from a lead', icon: 'shield-check' });
  }

  private async mappings(tx: Tx): Promise<Record<'person' | 'company' | 'opportunity', Mapping[]>> {
    const custom = await rows<{ source_field: string; target_object: string; target_field: string }>(tx, sql`select source_field, target_object, target_field from lead_field_mapping where deleted_at is null order by created_at`);
    const out = { person: [...DEFAULT_MAP.person], company: [...DEFAULT_MAP.company], opportunity: [...DEFAULT_MAP.opportunity] };
    for (const c of custom) {
      const list = out[c.target_object as keyof typeof out];
      if (!list) continue;
      const i = list.findIndex((m) => m.target === c.target_field);
      const m = { source: c.source_field, target: c.target_field };
      if (i >= 0) list[i] = m;
      else list.push(m);
    }
    return out;
  }

  private build(lead: RecordData, maps: Mapping[]): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    for (const m of maps) if (!empty(lead[m.source])) values[m.target] = lead[m.source];
    return values;
  }

  /** What a conversion would create or link, without writing anything (the wizard's first step). */
  async preview(ctx: RequestContext, leadId: string) {
    return this.db.withTenantTx(ctx, async (tx) => {
      const lead = await this.records.get(tx, ctx, 'lead', leadId).catch(() => null);
      if (!lead) throw notFound('Lead not found');
      const maps = await this.mappings(tx);
      const person = this.build(lead, maps.person);
      const company = this.build(lead, maps.company);
      const opportunity = { name: `${lead.companyName || fullName(lead.name)} - opportunity`, ...this.build(lead, maps.opportunity) };
      const defs = await this.defs.load(tx);
      const dupPerson = empty(person.emails) && empty(person.phones) && !fullName(person.name) ? [] : await this.dedup.findDuplicates(tx, defs, 'person', person, { limit: 5 });
      const dupCompany = empty(company.name) ? [] : await this.dedup.findDuplicates(tx, defs, 'company', company, { limit: 5 });
      return { lead, isConverted: !!lead.isConverted, mapped: { person, company, opportunity }, candidates: { person: dupPerson, company: dupCompany } };
    });
  }

  /** One transaction: create or link contact and account, optionally an opportunity, mark the lead converted, write lineage. */
  async convert(ctx: RequestContext, leadId: string, raw: unknown): Promise<ConversionResult> {
    const input = parse(ConvertInput, raw ?? {});
    const result = await this.db.withTenantTx(ctx, (tx) => this.convertInTx(tx, ctx, leadId, input));
    return result;
  }

  async convertInTx(tx: Tx, ctx: RequestContext, leadId: string, input: ConvertInputT): Promise<ConversionResult> {
    const locked = await row(tx, sql`select 1 as x from lead where id = ${leadId}::uuid and deleted_at is null for update`);
    if (!locked) throw notFound('Lead not found');
    const lead = await this.records.get(tx, ctx, 'lead', leadId);
    if (lead.isConverted) throw conflict('This lead is already converted');

    const maps = await this.mappings(tx);
    const defs = await this.defs.load(tx);
    const owner = input.ownerId ?? (lead.ownerId as string | null) ?? undefined;
    const possible: ConversionResult['possibleDuplicates'] = { person: [], company: [] };
    const linked = { person: false, company: false };

    // ---- account
    let companyId: string | null = input.companyId ?? null;
    if (companyId) {
      await this.records.get(tx, ctx, 'company', companyId);
      linked.company = true;
    } else if (input.createCompany && !empty(lead.companyName)) {
      const values = { ...this.build(lead, maps.company), ...(owner ? { ownerId: owner } : {}) };
      const found = await this.dedup.findDuplicates(tx, defs, 'company', values, { limit: 5 });
      possible.company = found.filter((f) => f.score >= POSSIBLE).map((f) => ({ id: f.id, score: f.score }));
      const exact = input.matchExisting ? found.find((f) => f.score >= EXACT) : undefined;
      if (exact) {
        companyId = exact.id;
        linked.company = true;
      } else {
        companyId = (await this.records.create(tx, ctx, 'company', { accountType: 'B2B', ...values })).id;
      }
    }

    // ---- contact
    let personId: string | null = input.personId ?? null;
    if (personId) {
      await this.records.get(tx, ctx, 'person', personId);
      linked.person = true;
    } else {
      const values = { ...this.build(lead, maps.person), ...(owner ? { ownerId: owner } : {}) };
      const found = await this.dedup.findDuplicates(tx, defs, 'person', values, { limit: 5 });
      possible.person = found.filter((f) => f.score >= POSSIBLE).map((f) => ({ id: f.id, score: f.score }));
      const exact = input.matchExisting ? found.find((f) => f.score >= EXACT) : undefined;
      if (exact) {
        personId = exact.id;
        linked.person = true;
      } else {
        personId = (await this.records.create(tx, ctx, 'person', { ...values, ...(companyId ? { companyId } : {}) })).id;
      }
    }
    if (linked.person && companyId) {
      const p = await this.records.get(tx, ctx, 'person', personId);
      if (!p.companyId) await this.records.update(tx, ctx, 'person', personId, { companyId });
    }

    // ---- opportunity
    let opportunityId: string | null = null;
    if (input.opportunity) {
      const o = input.opportunity;
      const values: Record<string, unknown> = {
        name: o.name ?? `${lead.companyName || fullName(lead.name)} - opportunity`,
        ...this.build(lead, maps.opportunity), ...(owner ? { ownerId: owner } : {}),
        ...(companyId ? { companyId } : {}), pointOfContactId: personId, sourceLeadId: leadId,
        ...(o.amount ? { amount: o.amount } : {}), ...(o.closeDate ? { closeDate: o.closeDate } : {}),
        ...(o.pipelineId ? { pipelineId: o.pipelineId } : {}), ...(o.stage ? { stage: o.stage } : {}),
      };
      opportunityId = (await this.records.create(tx, ctx, 'opportunity', values)).id;
      await this.records.create(tx, ctx, 'contactRole', { personId, opportunityId, ...(companyId ? { companyId } : {}), role: 'Primary contact', isPrimary: true });
    }

    // ---- mark converted (the only writer allowed to), then lineage
    convertingTxs.add(tx);
    try {
      await this.records.update(tx, ctx, 'lead', leadId, {
        isConverted: true, status: 'CONVERTED', convertedAt: new Date().toISOString(),
        convertedPersonId: personId, convertedCompanyId: companyId, convertedOpportunityId: opportunityId,
      });
    } finally {
      convertingTxs.delete(tx);
    }

    const leadName = fullName(lead.name) || String(lead.companyName ?? 'Lead');
    const programmeId = (lead.programmeId as string | null) ?? null;
    await this.timeline.recordInTx(tx, ctx, {
      name: 'lead.converted', target: { object: 'lead', id: leadId }, programmeId,
      properties: { personId, companyId, opportunityId, linked }, linked: { object: 'person', id: personId, name: fullName((await this.records.get(tx, ctx, 'person', personId)).name) },
    });
    const from = { object: 'lead', id: leadId, name: leadName };
    for (const t of [{ object: 'person', id: personId }, { object: 'company', id: companyId }, { object: 'opportunity', id: opportunityId }]) {
      if (t.id) await this.timeline.recordInTx(tx, ctx, { name: 'lead.conversion-source', target: { object: t.object, id: t.id }, programmeId, linked: from });
    }
    await this.outbox.emit(tx, ctx, { type: 'lead.converted', object: 'lead', recordId: leadId, payload: { leadId, personId, companyId, opportunityId, ownerId: owner ?? null, source: lead.source ?? null } });

    // Consent given on the lead (form tick, notice basis) now stands for the contact too, with its original evidence.
    const carried = await carryLeadConsentToPerson(tx, ctx.tenantId, leadId, personId);
    if (carried.consent || carried.processing) {
      await this.timeline.recordInTx(tx, ctx, { name: 'consent.carried-over', target: { object: 'person', id: personId }, programmeId, properties: { leadId, ...carried }, linked: from });
      await this.outbox.emit(tx, ctx, { type: 'consent.carried_over', object: 'person', recordId: personId, payload: { leadId, personId, ...carried } });
    }

    return { leadId, personId, companyId, opportunityId, linked, possibleDuplicates: possible };
  }
}
