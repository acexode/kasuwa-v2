import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import { companyNameFromDomain, emailDomain, isPersonalDomain, normalizeEmail, registrableDomain, splitDisplayName } from '../mail-common/addresses';
import { json, inList } from '../mail-common/sql';
import type { Address } from './parse';

export type AutoCreatePolicy = 'sent_and_received' | 'sent' | 'none';

export type MatchedParticipant = { email: string; personId: string | null; memberId: string | null; companyId: string | null };

/** The `person.emails` composite is `{ primaryEmail, additionalEmails: string[] }`. */
const PERSON_EMAIL_MATCH = (emails: string[]) => sql`(
  lower(p.emails->>'primaryEmail') in ${inList(emails)}
  or exists (select 1 from jsonb_array_elements_text(coalesce(p.emails->'additionalEmails', '[]'::jsonb)) e where lower(e) in ${inList(emails)})
)`;

@Injectable()
export class ParticipantService {
  /** Maps email addresses to people (via primary or additional emails) and members. */
  async match(tx: Tx, tenantId: string, emails: string[]): Promise<Map<string, MatchedParticipant>> {
    const wanted = [...new Set(emails.map(normalizeEmail))];
    const out = new Map<string, MatchedParticipant>(wanted.map((e) => [e, { email: e, personId: null, memberId: null, companyId: null }]));
    if (!wanted.length) return out;
    const people = await rows<{ id: string; company_id: string | null; primary: string | null; additional: string[] }>(
      tx,
      sql`select p.id, p.company_id, lower(p.emails->>'primaryEmail') as "primary",
            coalesce(array(select lower(e) from jsonb_array_elements_text(coalesce(p.emails->'additionalEmails','[]'::jsonb)) e), '{}') as additional
          from person p where p.tenant_id = ${tenantId} and p.deleted_at is null and ${PERSON_EMAIL_MATCH(wanted)}
          order by p.created_at`,
    );
    for (const p of people) {
      for (const e of [p.primary, ...p.additional]) {
        const m = e ? out.get(e) : undefined;
        if (m && !m.personId) {
          m.personId = p.id;
          m.companyId = p.company_id;
        }
      }
    }
    const members = await rows<{ id: string; email: string }>(
      tx,
      sql`select tm.id, lower(u.email) as email from tenant_member tm join "user" u on u.id = tm.user_id
          where tm.tenant_id = ${tenantId} and lower(u.email) in ${inList(wanted)}`,
    );
    for (const m of members) {
      const hit = out.get(m.email);
      if (hit) hit.memberId = m.id;
    }
    return out;
  }

  /** Finds or creates the company for a business domain. Personal-mail domains never create companies. */
  async ensureCompany(tx: Tx, tenantId: string, email: string): Promise<string | null> {
    if (isPersonalDomain(email)) return null;
    const domain = registrableDomain(email);
    if (!domain) return null;
    const existing = await row<{ id: string }>(
      tx,
      sql`select id from company where tenant_id = ${tenantId} and deleted_at is null
          and lower(regexp_replace(coalesce(domain_name->>'primaryLinkUrl', ''), '^(https?://)?(www\\.)?([^/]+).*$', '\\3')) = ${domain} limit 1`,
    );
    if (existing) return existing.id;
    const created = await row<{ id: string }>(
      tx,
      sql`insert into company (tenant_id, name, domain_name, created_by)
          values (${tenantId}, ${companyNameFromDomain(domain)}, ${json({ primaryLinkUrl: `https://${domain}`, primaryLinkLabel: '', secondaryLinks: [] })},
                  ${json({ source: 'EMAIL', name: 'Email sync' })}) returning id`,
    );
    return created!.id;
  }

  /**
   * Creates people (and their companies) for unmatched participants, per the channel policy:
   * `sent_and_received` creates for both directions, `sent` only for recipients of outgoing mail.
   */
  async autoCreate(
    tx: Tx,
    tenantId: string,
    policy: AutoCreatePolicy,
    direction: 'incoming' | 'outgoing',
    candidates: Address[],
    matched: Map<string, MatchedParticipant>,
  ): Promise<string[]> {
    if (policy === 'none' || (policy === 'sent' && direction !== 'outgoing')) return [];
    const created: string[] = [];
    for (const c of candidates) {
      const email = normalizeEmail(c.email);
      const m = matched.get(email);
      if (!m || m.personId || m.memberId || !email.includes('@')) continue;
      const companyId = await this.ensureCompany(tx, tenantId, email);
      const name = splitDisplayName(c.name, email);
      const person = await row<{ id: string }>(
        tx,
        sql`insert into person (tenant_id, name, emails, company_id, created_by)
            values (${tenantId}, ${json(name)}, ${json({ primaryEmail: email, additionalEmails: [] })}, ${companyId}, ${json({ source: 'EMAIL', name: 'Email sync' })})
            returning id`,
      );
      m.personId = person!.id;
      m.companyId = companyId;
      created.push(person!.id);
    }
    return created;
  }

  /** Re-links existing participants when a person's emails change (call from a `person.updated` subscriber). */
  async rematchPerson(tx: Tx, tenantId: string, personId: string): Promise<number> {
    const person = await row<{ emails: { primaryEmail?: string; additionalEmails?: string[] } | null }>(
      tx,
      sql`select emails from person where id = ${personId} and tenant_id = ${tenantId}`,
    );
    const emails = [person?.emails?.primaryEmail, ...(person?.emails?.additionalEmails ?? [])].filter((e): e is string => !!e).map(normalizeEmail);
    await tx.execute(sql`update message_participant set person_id = null where tenant_id = ${tenantId} and person_id = ${personId}`);
    await tx.execute(sql`delete from message_record_link l where l.tenant_id = ${tenantId} and l.object = 'person' and l.record_id = ${personId}`);
    if (!emails.length) return 0;
    const res = await tx.execute(
      sql`update message_participant set person_id = ${personId} where tenant_id = ${tenantId} and lower(email) in ${inList(emails)}`,
    );
    await tx.execute(
      sql`insert into message_record_link (tenant_id, message_id, object, record_id)
          select distinct tenant_id, message_id, 'person', ${personId}::uuid from message_participant where tenant_id = ${tenantId} and person_id = ${personId}
          on conflict do nothing`,
    );
    return res.rowCount ?? 0;
  }
}

