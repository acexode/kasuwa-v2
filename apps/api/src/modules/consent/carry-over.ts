import { sql } from 'drizzle-orm';
import { rows, type Tx } from '../../core/db/db.service';

/**
 * Lead conversion: copies the lead's consent entries and processing basis onto the contact. The copies keep the original
 * evidence and the original timestamps (so the ledger order, and a later withdrawal, still read correctly) and point back
 * at the source row. `carried_from` is unique per contact, so running this twice copies nothing the second time.
 * Plain SQL on purpose: the leads module must not depend on the consent service.
 */
export async function carryLeadConsentToPerson(tx: Tx, tenantId: string, leadId: string, personId: string): Promise<{ consent: number; processing: number }> {
  const consent = await rows<{ id: string }>(
    tx,
    sql`insert into consent_record (tenant_id, subject_type, person_id, contact_point, purpose, channel, lawful_basis, status, source, ip_address, text_version, evidence,
          granted_at, expires_at, withdrawn_at, carried_from, created_by, updated_by, created_at, updated_at, programme_id)
        select s.tenant_id, 'person', ${personId}::uuid, null, s.purpose, s.channel, s.lawful_basis, s.status, s.source, s.ip_address, s.text_version,
          coalesce(s.evidence, '{}'::jsonb) || jsonb_build_object('carriedFromLead', ${leadId}::text),
          s.granted_at, s.expires_at, s.withdrawn_at, s.id, s.created_by, s.updated_by, s.created_at, s.created_at, s.programme_id
        from consent_record s
        where s.tenant_id = ${tenantId}::uuid and s.subject_type = 'lead' and s.subject_id = ${leadId}::uuid and s.deleted_at is null
          -- already on the contact (a lead-and-contact form writes both): same source and the same moment of consent
          and not exists (select 1 from consent_record p where p.person_id = ${personId}::uuid and p.deleted_at is null and p.purpose = s.purpose and p.channel = s.channel
            and p.status = s.status and p.source is not distinct from s.source and p.evidence->>'at' is not distinct from s.evidence->>'at' and s.evidence->>'at' is not null)
        on conflict (tenant_id, carried_from, person_id) where carried_from is not null do nothing
        returning id`,
  );
  const processing = await rows<{ id: string }>(
    tx,
    sql`insert into processing_basis (tenant_id, person_id, purpose, lawful_basis, notice_version, notice_text, source, evidence, carried_from, recorded_at, created_at)
        select s.tenant_id, ${personId}::uuid, s.purpose, s.lawful_basis, s.notice_version, s.notice_text, s.source,
          coalesce(s.evidence, '{}'::jsonb) || jsonb_build_object('carriedFromLead', ${leadId}::text), s.id, s.recorded_at, s.created_at
        from processing_basis s where s.tenant_id = ${tenantId}::uuid and s.lead_id = ${leadId}::uuid
        on conflict (tenant_id, carried_from, person_id) where carried_from is not null do nothing
        returning id`,
  );
  return { consent: consent.length, processing: processing.length };
}
