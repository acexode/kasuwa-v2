import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../../core/db/db.service';
import { RecordsService } from '../../core/records/records.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import type { LeadInput, LeadPort, LeadResult } from './ports';
import { normalisePhone } from './util';

/**
 * Used until W4-1 binds LEAD_PORT: de-duplicates on primary email, otherwise creates a contact (`person`).
 * It never grants consent and never assigns an owner; that is the real port's job.
 */
@Injectable()
export class FallbackLeadPort implements LeadPort {
  constructor(private readonly db: DbService, private readonly records: RecordsService) {}

  async captureLead(ctx: RequestContext, input: LeadInput, source?: Parameters<LeadPort['captureLead']>[2]): Promise<LeadResult> {
    const sys = systemContext(ctx.tenantId);
    return this.db.withTenantTx(sys, async (tx) => {
      const email = input.email?.trim().toLowerCase() || null;
      if (email) {
        const hit = await row<{ id: string }>(tx, sql`select id from person where tenant_id = ${ctx.tenantId} and deleted_at is null and lower(emails->>'primaryEmail') = ${email} limit 1`);
        if (hit) return { personId: hit.id, created: false };
      }
      const phoneKey = input.phone ? normalisePhone(input.phone) : null;
      if (source?.matchPhone && phoneKey && phoneKey.length >= 10) {
        const hit = await row<{ id: string }>(tx, sql`select id from person where tenant_id = ${ctx.tenantId} and deleted_at is null and right(regexp_replace(coalesce(phones->>'primaryPhoneNumber', ''), '[^0-9]', '', 'g'), 10) = ${phoneKey.slice(-10)} limit 1`);
        if (hit) return { personId: hit.id, created: false };
      }
      let companyId: string | null = null;
      if (input.company?.trim()) {
        const c = await row<{ id: string }>(tx, sql`select id from company where tenant_id = ${ctx.tenantId} and deleted_at is null and lower(name) = ${input.company.trim().toLowerCase()} limit 1`);
        companyId = c?.id ?? ((await this.records.create(tx, sys, 'company', { name: input.company.trim() })).id as string);
      }
      const phone = input.phone ? normalisePhone(input.phone) : null;
      const p = await this.records.create(tx, sys, 'person', {
        name: { firstName: input.firstName ?? '', lastName: input.lastName ?? '' },
        ...(email ? { emails: { primaryEmail: email, additionalEmails: [] } } : {}),
        ...(phone ? { phones: { primaryPhoneNumber: `+${phone}`, additionalPhones: [] } } : {}),
        ...(companyId ? { companyId } : {}),
        ...(input.jobTitle ? { jobTitle: input.jobTitle } : {}),
        ...(input.city ? { city: input.city } : {}),
      });
      return { personId: p.id as string, created: true };
    });
  }
}
