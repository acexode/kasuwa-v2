import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { normaliseE164, phonesOf } from '../consent/phone';
import { ConsentService } from '../consent/consent.service';

export type ContactProfile = {
  /** A tag named "VIP" is on the contact. */
  vip: boolean;
  /** ISO date of the first won deal or paid invoice, null when there is neither. */
  customerSince: string | null;
  /** The contact's primary number is on a do-not-disturb list. */
  dnd: boolean;
  /** Language of the contact's latest conversation that has one (BCP 47 code), null when unknown. */
  language: string | null;
};

/** Pure: does any tag name mean "VIP"? Case and spacing do not matter. */
export const isVipTag = (names: string[]): boolean => names.some((n) => n.trim().toLowerCase() === 'vip');

/** Pure: the earlier of two ISO dates, ignoring empties. */
export function earliest(...dates: (string | null | undefined)[]): string | null {
  const ok = dates.filter((d): d is string => !!d && !Number.isNaN(Date.parse(d)));
  return ok.length ? ok.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : null;
}

@Injectable()
export class ContactProfileService {
  constructor(private readonly dbs: DbService, private readonly records: RecordsService, private readonly consent: ConsentService) {}

  async profile(ctx: RequestContext, personId: string): Promise<ContactProfile> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      // Reading the record enforces object access, field access and programme scope.
      const person = await this.records.get(tx, ctx, 'person', personId);
      const tagIds = Array.isArray(person.tagIds) ? (person.tagIds as unknown[]).filter((t): t is string => typeof t === 'string') : [];
      const tags = tagIds.length ? await rows<{ name: string }>(tx, sql`select name from tag where deleted_at is null and id in (${sql.join(tagIds.map((t) => sql`${t}::uuid`), sql`, `)})`) : [];
      const since = await row<{ d: string | null }>(tx, sql`
        select least(
          (select min(close_date)::text from opportunity where point_of_contact_id = ${personId} and stage = 'WON' and deleted_at is null),
          (select min(issue_date)::text from invoice where contact_id = ${personId} and kind = 'INVOICE' and status in ('PAID', 'PARTIALLY_PAID') and deleted_at is null)
        ) as d`);
      const lang = await row<{ language: string }>(tx, sql`
        select language from conversation where person_id = ${personId} and language is not null and deleted_at is null
        order by coalesce(last_message_at, created_at) desc limit 1`);
      const phone = phonesOf(person.phones)[0];
      const dnd = phone && normaliseE164(phone) ? await this.consent.isDnd(phone, { ctx, tx }) : false;
      return { vip: isVipTag(tags.map((t) => t.name)), customerSince: since?.d ?? null, dnd, language: lang?.language ?? null };
    });
  }
}
