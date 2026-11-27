import { Injectable, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row } from '../../core/db/db.service';
import { badRequest } from '../../core/http/problem';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { DedupService } from '../dedup/dedup.service';
import { normalizeEmail, normalizePhone } from '../dedup/normalise';
import { DefsService } from '../metadata-advanced/defs.service';
import type { ObjectDefs } from '../metadata-advanced/object-def';
import { registerTimelineActivityType } from '../timeline/timeline.registry';
import { TimelineActivityService } from '../timeline/timeline.service';
import type { LeadCaptureInput, LeadCaptureResult, LeadPort } from './lead.port';

const EXACT = 0.999;
/** Leads match on an exact email or phone only; names are too weak to merge two enquiries. */
const LEAD_CRITERIA = [['emails.primaryEmail'], ['phones.primaryPhoneNumber']];

export const CaptureBody = z.object({
  name: z.union([z.string().max(200), z.object({ firstName: z.string().max(100).optional(), lastName: z.string().max(100).optional() })]).optional(),
  email: z.string().max(320).optional(),
  phone: z.string().max(32).optional(),
  companyName: z.string().max(200).optional(),
  notes: z.string().max(4000).optional(),
  rating: z.enum(['HOT', 'WARM', 'COLD']).optional(),
  source: z.string().max(40).optional(),
  programmeId: z.string().uuid().nullish(),
  utm: z.object({ source: z.string().optional(), medium: z.string().optional(), campaign: z.string().optional(), term: z.string().optional(), content: z.string().optional() }).optional(),
  tagIds: z.array(z.string().uuid()).max(20).optional(),
});

const splitName = (n: LeadCaptureInput['name']): { firstName: string; lastName: string } => {
  if (!n) return { firstName: '', lastName: '' };
  if (typeof n !== 'string') return { firstName: n.firstName?.trim() ?? '', lastName: n.lastName?.trim() ?? '' };
  const parts = n.trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') };
};

/** Maps free-form source strings from forms and webhooks onto the lead source picklist. */
export function normaliseSource(s: string): string {
  const key = s.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return ['WEB', 'FORM', 'PHONE', 'MISSED_CALL', 'EMAIL', 'WHATSAPP', 'REFERRAL', 'EVENT', 'IMPORT', 'OTHER'].includes(key) ? key : 'OTHER';
}

@Injectable()
export class LeadCaptureService implements LeadPort, OnModuleInit {
  constructor(
    private readonly db: DbService,
    private readonly records: RecordsService,
    private readonly dedup: DedupService,
    private readonly defs: DefsService,
    private readonly timeline: TimelineActivityService,
  ) {}

  onModuleInit(): void {
    registerTimelineActivityType({ name: 'lead.recaptured', label: 'Contacted us again', icon: 'repeat' });
    registerTimelineActivityType({ name: 'lead.assigned', label: 'Lead assigned', icon: 'user-check' });
  }

  private withLeadCriteria(defs: ObjectDefs): ObjectDefs {
    const lead = defs.byApiName.get('lead');
    if (!lead || lead.duplicateCriteria.length) return defs;
    const patched = { ...lead, duplicateCriteria: LEAD_CRITERIA };
    return { byApiName: new Map(defs.byApiName).set('lead', patched), byId: new Map(defs.byId).set(patched.id, patched) };
  }

  /** LEAD_PORT: dedup against open leads, then create (the lead hook runs assignment rules). */
  async captureLead(input: LeadCaptureInput, source: string): Promise<LeadCaptureResult> {
    const ctx = { ...systemContext(input.tenantId), userName: 'Lead capture' };
    return this.capture(ctx, input, source);
  }

  async capture(ctx: RequestContext, input: LeadCaptureInput, source: string): Promise<LeadCaptureResult> {
    const name = splitName(input.name);
    const email = normalizeEmail(input.email);
    const phone = normalizePhone(input.phone);
    if (!email && !phone && !name.firstName && !name.lastName && !input.companyName) {
      throw badRequest('Provide at least a name, email, phone or company', [{ field: 'email', message: 'Nothing to identify the lead' }]);
    }
    const emails = email ? { primaryEmail: email, additionalEmails: [] } : undefined;
    const phones = phone ? { primaryPhoneNumber: phone, additionalPhones: [] } : undefined;
    const programmeId = input.programmeId ?? undefined;

    return this.db.withTenantTx(ctx, async (tx) => {
      const defs = this.withLeadCriteria(await this.defs.load(tx));
      const candidate = { emails, phones };
      const matches = emails || phones ? await this.dedup.findDuplicates(tx, defs, 'lead', candidate, { limit: 10 }) : [];
      let existing: { id: string; matchedOn: string[] } | undefined;
      for (const m of matches.filter((x) => x.score >= EXACT)) {
        const r = await row<{ is_converted: boolean }>(tx, sql`select is_converted from lead where id = ${m.id}::uuid and deleted_at is null`);
        if (r && !r.is_converted) { existing = { id: m.id, matchedOn: m.matchedOn }; break; }
      }

      if (existing) {
        const cur = await this.records.get(tx, ctx, 'lead', existing.id);
        const fill: Record<string, unknown> = {};
        const u = input.utm ?? {};
        for (const [k, v] of Object.entries({ utmSource: u.source, utmMedium: u.medium, utmCampaign: u.campaign, utmTerm: u.term, utmContent: u.content })) if (v && !cur[k]) fill[k] = v;
        if (emails && !(cur.emails as { primaryEmail?: string } | null)?.primaryEmail) fill.emails = emails;
        if (phones && !(cur.phones as { primaryPhoneNumber?: string } | null)?.primaryPhoneNumber) fill.phones = phones;
        if (Object.keys(fill).length) await this.records.update(tx, ctx, 'lead', existing.id, fill);
        await this.timeline.recordInTx(tx, ctx, {
          name: 'lead.recaptured', target: { object: 'lead', id: existing.id }, programmeId: (cur.programmeId as string | null) ?? null,
          properties: { source, notes: input.notes ?? null, utm: input.utm ?? null },
        });
        return { outcome: 'duplicate' as const, leadId: existing.id, ownerId: (cur.ownerId as string | null) ?? null, matchedOn: existing.matchedOn };
      }

      const u = input.utm ?? {};
      const created = await this.records.create(tx, ctx, 'lead', {
        name, ...(emails ? { emails } : {}), ...(phones ? { phones } : {}),
        ...(input.companyName ? { companyName: input.companyName } : {}), ...(input.notes ? { notes: input.notes } : {}),
        ...(input.rating ? { rating: input.rating } : {}), ...(input.tagIds?.length ? { tagIds: input.tagIds } : {}),
        source: normaliseSource(source), status: 'NEW',
        ...(u.source ? { utmSource: u.source } : {}), ...(u.medium ? { utmMedium: u.medium } : {}), ...(u.campaign ? { utmCampaign: u.campaign } : {}),
        ...(u.term ? { utmTerm: u.term } : {}), ...(u.content ? { utmContent: u.content } : {}),
        ...(programmeId ? { programmeId } : {}),
      });

      let existingContactId: string | null = null;
      if (emails || phones) {
        const people = await this.dedup.findDuplicates(tx, defs, 'person', candidate, { limit: 3 });
        existingContactId = people.find((p) => p.score >= EXACT)?.id ?? null;
      }
      return { outcome: 'created' as const, leadId: created.id, ownerId: (created.ownerId as string | null) ?? null, existingContactId };
    });
  }
}
