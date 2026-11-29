import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { normaliseE164, phonesOf } from '../consent/phone';
import { ConsentService } from '../consent/consent.service';
import { carrierOf } from '../telephony/carrier';

export type ContactProfile = {
  /** The contact's VIP field is on. */
  vip: boolean;
  /** ISO date of the first won deal or paid invoice, null when there is neither. */
  customerSince: string | null;
  /** The contact's primary number is on a do-not-disturb list. */
  dnd: boolean;
  /** Preferred language (BCP 47 primary subtag): the contact's field, else the latest conversation's language, else null. */
  language: string | null;
  /** Where `language` came from. */
  languageSource: 'field' | 'conversation' | null;
  /** Mobile network of the primary number, null when it cannot be told from the number. */
  carrier: string | null;
  /** The channel the contact has written to us on most, with the hour (workspace time zone) they usually write at once there are enough messages. */
  preferredChannel: { channel: string; hour: number | null } | null;
  /** Paid invoice totals per currency, in minor units. Empty when nothing was paid. */
  lifetimeValue: { currency: string; amountMinor: string }[];
  /** Payment terms (days) of the contact's latest invoice, null when there is none. */
  paymentTermsDays: number | null;
};

/** Pure: the earlier of two ISO dates, ignoring empties. */
export function earliest(...dates: (string | null | undefined)[]): string | null {
  const ok = dates.filter((d): d is string => !!d && !Number.isNaN(Date.parse(d)));
  return ok.length ? ok.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : null;
}

/** Pure: the contact's language. The field wins; a conversation's language is only a fallback. */
export function chooseLanguage(field: unknown, conversation: string | null | undefined): { language: string | null; source: 'field' | 'conversation' | null } {
  if (typeof field === 'string' && field.trim()) return { language: field.trim(), source: 'field' };
  if (conversation) return { language: conversation, source: 'conversation' };
  return { language: null, source: null };
}

/** Pure: the most used channel, and the most common hour on it when there are at least `min` messages. Ties go to the earlier hour. */
export function preferredChannelOf(messages: { channel: string; hour: number }[], min = 3): { channel: string; hour: number | null } | null {
  if (!messages.length) return null;
  const byChannel = new Map<string, number[]>();
  for (const m of messages) byChannel.set(m.channel, [...(byChannel.get(m.channel) ?? []), m.hour]);
  const [channel, hours] = [...byChannel.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0]!;
  if (hours.length < min) return { channel, hour: null };
  const counts = new Map<number, number>();
  for (const h of hours) counts.set(h, (counts.get(h) ?? 0) + 1);
  return { channel, hour: [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0] };
}

@Injectable()
export class ContactProfileService {
  constructor(private readonly dbs: DbService, private readonly records: RecordsService, private readonly consent: ConsentService) {}

  /** The workspace time zone: the tenant default, Lagos when unreadable. */
  async tenantZone(tx: Tx, tenantId: string): Promise<string> {
    const r = await row<{ tz: string | null }>(tx, sql`select default_time_zone as tz from tenant where id = ${tenantId}`).catch(() => undefined);
    return r?.tz && /^[A-Za-z_]+(\/[A-Za-z_+\-0-9]+)*$/.test(r.tz) ? r.tz : 'Africa/Lagos';
  }

  async profile(ctx: RequestContext, personId: string): Promise<ContactProfile> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      // Reading the record enforces object access, field access and programme scope.
      const person = await this.records.get(tx, ctx, 'person', personId);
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
      const zone = await this.tenantZone(tx, ctx.tenantId);
      const inbound = await rows<{ channel: string; hour: number }>(tx, sql`
        select c.channel, extract(hour from m.created_at at time zone ${zone})::int as hour
        from chat_message m join conversation c on c.id = m.conversation_id
        where c.person_id = ${personId} and m.direction = 'IN' and m.deleted_at is null and c.deleted_at is null`);
      const paid = await rows<{ currency: string; total: string }>(tx, sql`
        select currency, sum(coalesce((amount_paid->>'amountMinor')::bigint, 0))::text as total from invoice
        where contact_id = ${personId} and kind = 'INVOICE' and status in ('PAID', 'PARTIALLY_PAID') and deleted_at is null group by currency`);
      const terms = await row<{ d: number | null }>(tx, sql`
        select payment_terms_days as d from invoice where contact_id = ${personId} and kind = 'INVOICE' and payment_terms_days is not null and deleted_at is null
        order by created_at desc limit 1`);
      const l = chooseLanguage(person.preferredLanguage, lang?.language);
      return {
        vip: person.vip === true,
        customerSince: since?.d ?? null,
        dnd,
        language: l.language,
        languageSource: l.source,
        carrier: carrierOf(phone ?? null),
        preferredChannel: preferredChannelOf(inbound),
        lifetimeValue: paid.filter((p) => BigInt(p.total) > 0n).map((p) => ({ currency: p.currency, amountMinor: p.total })),
        paymentTermsDays: terms?.d ?? null,
      };
    });
  }
}
