import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { isValidEmail, normalizeEmail, splitDisplayName } from '../mail-common/addresses';
import { emitMailEvent } from '../mail-common/events';
import { withTenantOwnerTx } from '../mail-common/owner-tx';
import { json } from '../mail-common/sql';
import { MAILER, type Mailer } from '../messaging/mailer/mailer';
import { ParticipantService } from '../messaging/participants.service';
import { computeSlots, validateRules, type AvailabilityRule, type Slot, type SlotConfig } from './availability';
import { buildIcs } from './drivers';
import { BOOKING_MESSENGER, type BookingMessenger } from './booking-messenger';

export type BookingPageInput = {
  slug: string; title: string; description?: string; durationMinutes?: number; bufferBeforeMinutes?: number; bufferAfterMinutes?: number;
  minNoticeMinutes?: number; maxDaysAhead?: number; timeZone?: string; availability: AvailabilityRule[]; hostEmail: string; ownerMemberId?: string | null; isActive?: boolean;
  questions?: BookingQuestion[];
  whatsappEnabled?: boolean;
};

/** An extra question on the public booking form. `id` is stable so answers stay attached when labels change. */
export type BookingQuestion = { id: string; label: string; required: boolean };

type PageRow = {
  id: string; tenant_id: string; owner_member_id: string | null; slug: string; title: string; description: string | null; duration_minutes: number; buffer_before_minutes: number; buffer_after_minutes: number;
  min_notice_minutes: number; max_days_ahead: number; time_zone: string; availability: AvailabilityRule[]; host_email: string; is_active: boolean; questions: BookingQuestion[]; whatsapp_enabled: boolean;
};

const cfgOf = (p: PageRow): SlotConfig => ({
  timeZone: p.time_zone, rules: p.availability, durationMinutes: p.duration_minutes, bufferBeforeMinutes: p.buffer_before_minutes, bufferAfterMinutes: p.buffer_after_minutes,
  minNoticeMinutes: p.min_notice_minutes, maxDaysAhead: p.max_days_ahead,
});

export class SlotUnavailableError extends Error {}

/** International format only: a bare local number cannot be routed. Returns the digits with a leading plus, or null. */
export function normaliseGuestPhone(raw: string): string | null {
  const v = raw.replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(v) ? v : null;
}

export const REMINDER_LEAD_MINUTES = 60;

@Injectable()
export class BookingService {
  constructor(
    private readonly db: DbService,
    private readonly participants: ParticipantService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Optional() @Inject(BOOKING_MESSENGER) private readonly messenger?: BookingMessenger,
  ) {}

  // Admin ---------------------------------------------------------------------
  async createPage(ctx: RequestContext, i: BookingPageInput): Promise<{ id: string }> {
    if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(i.slug)) throw new Error('Slug must be lowercase letters, numbers and dashes');
    if (!isValidEmail(i.hostEmail)) throw new Error('Invalid host email');
    const rules = validateRules(i.availability);
    return this.db.withTenantTx(ctx, async (tx) =>
      (await row<{ id: string }>(
        tx,
        sql`insert into booking_page (tenant_id, owner_member_id, slug, title, description, duration_minutes, buffer_before_minutes, buffer_after_minutes, min_notice_minutes, max_days_ahead, time_zone, availability, host_email, questions, whatsapp_enabled)
            values (${ctx.tenantId}, ${i.ownerMemberId === undefined ? ctx.memberId : i.ownerMemberId}, ${i.slug}, ${i.title}, ${i.description ?? null}, ${i.durationMinutes ?? 30}, ${i.bufferBeforeMinutes ?? 0}, ${i.bufferAfterMinutes ?? 0},
                    ${i.minNoticeMinutes ?? 60}, ${i.maxDaysAhead ?? 60}, ${i.timeZone ?? 'UTC'}, ${json(rules)}, ${normalizeEmail(i.hostEmail)}, ${json(i.questions ?? [])}, ${i.whatsappEnabled ?? false}) returning id`,
      ))!,
    );
  }

  async updatePage(ctx: RequestContext, id: string, i: Partial<BookingPageInput>): Promise<void> {
    const rules = i.availability ? validateRules(i.availability) : null;
    await this.db.withTenantTx(ctx, (tx) =>
      tx.execute(sql`update booking_page set title = coalesce(${i.title ?? null}, title), description = coalesce(${i.description ?? null}, description), duration_minutes = coalesce(${i.durationMinutes ?? null}, duration_minutes),
        buffer_before_minutes = coalesce(${i.bufferBeforeMinutes ?? null}, buffer_before_minutes), buffer_after_minutes = coalesce(${i.bufferAfterMinutes ?? null}, buffer_after_minutes),
        min_notice_minutes = coalesce(${i.minNoticeMinutes ?? null}, min_notice_minutes), max_days_ahead = coalesce(${i.maxDaysAhead ?? null}, max_days_ahead), time_zone = coalesce(${i.timeZone ?? null}, time_zone),
        availability = coalesce(${rules ? json(rules) : null}::jsonb, availability), is_active = coalesce(${i.isActive ?? null}, is_active), questions = coalesce(${i.questions ? json(i.questions) : null}::jsonb, questions), whatsapp_enabled = coalesce(${i.whatsappEnabled ?? null}, whatsapp_enabled) where id = ${id} and tenant_id = ${ctx.tenantId}`),
    );
  }

  listPages(ctx: RequestContext): Promise<PageRow[]> {
    return this.db.withTenantTx(ctx, (tx) => rows<PageRow & { bookings_this_month: number }>(tx, sql`select p.*, (select count(*)::int from booking b where b.page_id = p.id and b.status = 'confirmed' and b.starts_at >= date_trunc('month', now())) as bookings_this_month from booking_page p where p.tenant_id = ${ctx.tenantId} order by p.created_at`));
  }

  async deletePage(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from booking_page where id = ${id} and tenant_id = ${ctx.tenantId}`));
  }

  listBookings(ctx: RequestContext, pageId: string) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, guest_name, guest_email, starts_at, ends_at, status from booking where page_id = ${pageId} and tenant_id = ${ctx.tenantId} order by starts_at desc`));
  }

  // Public --------------------------------------------------------------------
  /** Resolves `tenant slug + page slug` to a page without a session. Inactive pages are invisible. */
  private async resolve(tenantSlug: string, slug: string): Promise<PageRow | undefined> {
    const t = await row<{ id: string }>(this.db.ownerDb, sql`select id from tenant where slug = ${tenantSlug} and status = 'active'`);
    if (!t) return undefined;
    return withTenantOwnerTx(this.db, t.id, (tx) => row<PageRow>(tx, sql`select * from booking_page where tenant_id = ${t.id} and slug = ${slug} and is_active`));
  }

  async publicPage(tenantSlug: string, slug: string): Promise<{ title: string; description: string | null; durationMinutes: number; timeZone: string; questions: BookingQuestion[]; askPhone: boolean } | undefined> {
    const p = await this.resolve(tenantSlug, slug);
    return p && { title: p.title, description: p.description, durationMinutes: p.duration_minutes, timeZone: p.time_zone, questions: p.questions, askPhone: p.whatsapp_enabled };
  }

  private async busy(tx: Tx, p: PageRow, from: Date, to: Date): Promise<{ start: Date; end: Date }[]> {
    const b = await rows<{ s: string; e: string }>(
      tx,
      sql`select starts_at as s, ends_at as e from calendar_event ev
          where ev.tenant_id = ${p.tenant_id} and not ev.is_canceled and ev.starts_at < ${to.toISOString()} and ev.ends_at > ${from.toISOString()}
            and exists (select 1 from calendar_event_participant cp where cp.event_id = ev.id and cp.email = ${p.host_email} and cp.response <> 'declined')
          union all
          select starts_at - (${p.buffer_before_minutes} * interval '1 minute'), ends_at + (${p.buffer_after_minutes} * interval '1 minute') from booking
          where page_id = ${p.id} and status = 'confirmed' and starts_at < ${to.toISOString()} and ends_at > ${from.toISOString()}`,
    );
    return b.map((x) => ({ start: new Date(x.s), end: new Date(x.e) }));
  }

  async slots(tenantSlug: string, slug: string, from: Date, to: Date): Promise<Slot[] | undefined> {
    const p = await this.resolve(tenantSlug, slug);
    if (!p) return undefined;
    if (to.getTime() - from.getTime() > 62 * 86400000) throw new Error('Range too large (max 62 days)');
    const busy = await withTenantOwnerTx(this.db, p.tenant_id, (tx) => this.busy(tx, p, new Date(from.getTime() - 86400000), new Date(to.getTime() + 86400000)));
    return computeSlots(cfgOf(p), busy, from, to);
  }

  /** Books a slot atomically: re-checks availability under a per-page advisory lock so two guests cannot take one slot. */
  async book(tenantSlug: string, slug: string, input: { name: string; email: string; phone?: string; startsAt: Date; notes?: string; answers?: { questionId: string; answer: string }[] }): Promise<{ bookingId: string; eventId: string; startsAt: string; endsAt: string }> {
    const p = await this.resolve(tenantSlug, slug);
    if (!p) throw new Error('Booking page not found');
    if (!isValidEmail(input.email) || !input.name.trim()) throw new Error('Name and a valid email are required');
    const guest = normalizeEmail(input.email);
    const phone = input.phone?.trim() ? normaliseGuestPhone(input.phone) : null;
    if (input.phone?.trim() && !phone) throw new Error('Enter your WhatsApp number with the country code, for example +234 801 234 5678');
    const ends = new Date(input.startsAt.getTime() + p.duration_minutes * 60000);
    // Only questions the page asks are kept; a missing required answer is refused.
    const answers = p.questions.map((q) => ({ questionId: q.id, label: q.label, answer: (input.answers?.find((a) => a.questionId === q.id)?.answer ?? '').trim().slice(0, 1000) }));
    const missing = p.questions.find((q) => q.required && !answers.find((a) => a.questionId === q.id)?.answer);
    if (missing) throw new Error(`Please answer: ${missing.label}`);
    const notes = [input.notes, ...answers.filter((a) => a.answer).map((a) => `${a.label}: ${a.answer}`)].filter(Boolean).join('\n') || null;
    const sys = systemContext(p.tenant_id);

    const out = await withTenantOwnerTx(this.db, p.tenant_id, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${p.id}, 0))`);
      const busy = await this.busy(tx, p, new Date(input.startsAt.getTime() - 86400000), new Date(ends.getTime() + 86400000));
      const open = computeSlots(cfgOf(p), busy, input.startsAt, ends);
      if (!open.some((s) => s.start === input.startsAt.toISOString())) throw new SlotUnavailableError('That time is no longer available');

      const ev = await row<{ id: string }>(
        tx,
        sql`insert into calendar_event (tenant_id, title, description, starts_at, ends_at, organizer_email, source, created_by_member_id, ical_uid)
            values (${p.tenant_id}, ${`${p.title}: ${input.name}`}, ${notes}, ${input.startsAt.toISOString()}, ${ends.toISOString()}, ${p.host_email}, 'booking', ${p.owner_member_id}, ${`booking-${p.id}-${input.startsAt.getTime()}@kasuwa`}) returning id`,
      );
      const matched = await this.participants.match(tx, p.tenant_id, [guest, p.host_email]);
      const created = await this.participants.autoCreate(tx, p.tenant_id, 'sent_and_received', 'incoming', [{ email: guest, name: input.name }], matched);
      const g = matched.get(guest)!;
      const host = matched.get(p.host_email)!;
      await tx.execute(sql`insert into calendar_event_participant (tenant_id, event_id, email, display_name, is_organizer, response, member_id) values (${p.tenant_id}, ${ev!.id}, ${p.host_email}, null, true, 'accepted', ${host.memberId})`);
      await tx.execute(sql`insert into calendar_event_participant (tenant_id, event_id, email, display_name, response, person_id) values (${p.tenant_id}, ${ev!.id}, ${guest}, ${input.name}, 'accepted', ${g.personId})`);
      for (const [object, id] of [['person', g.personId], ['company', g.companyId]] as const) {
        if (!id) continue;
        await tx.execute(sql`insert into calendar_event_record_link (tenant_id, event_id, object, record_id) values (${p.tenant_id}, ${ev!.id}, ${object}, ${id}) on conflict do nothing`);
        await tx.execute(sql`insert into timeline_activity (tenant_id, name, properties, happened_at, target_object, target_id, linked_object, linked_id, linked_cached_name)
          values (${p.tenant_id}, 'calendar_event.linked', ${json({ booking: true })}, ${input.startsAt.toISOString()}, ${object}, ${id}, 'calendar_event', ${ev!.id}, ${p.title})`);
      }
      const b = await row<{ id: string }>(tx, sql`insert into booking (tenant_id, page_id, event_id, guest_name, guest_email, guest_phone, starts_at, ends_at, answers, reminder_sent_at)
        values (${p.tenant_id}, ${p.id}, ${ev!.id}, ${input.name.trim()}, ${guest}, ${p.whatsapp_enabled ? phone : null}, ${input.startsAt.toISOString()}, ${ends.toISOString()}, ${json(answers)},
          ${input.startsAt.getTime() - Date.now() <= REMINDER_LEAD_MINUTES * 60000 ? new Date().toISOString() : null}) returning id`);
      for (const id of created) await emitMailEvent(tx, p.tenant_id, sys.actor, 'record.created', 'person', id, { record: { id, source: 'booking' }, programmeId: null });
      // onBooked: workflows subscribe to this outbox event.
      await emitMailEvent(tx, p.tenant_id, sys.actor, 'calendar.booked', 'booking', b!.id, {
        pageId: p.id, pageSlug: p.slug, eventId: ev!.id, guest: { name: input.name.trim(), email: guest, personId: g.personId }, host: { email: p.host_email, memberId: host.memberId },
        startsAt: input.startsAt.toISOString(), endsAt: ends.toISOString(),
      });
      return { bookingId: b!.id, eventId: ev!.id };
    });

    // Confirmation email with an invite attachment. A mail failure must not undo a confirmed booking.
    try {
      const ics = buildIcs({ title: `${p.title}: ${input.name}`, startsAt: input.startsAt, endsAt: ends, attendees: [{ email: guest, name: input.name }], organizerEmail: p.host_email, uid: `booking-${p.id}-${input.startsAt.getTime()}@kasuwa` });
      const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone: p.time_zone }).format(input.startsAt);
      await this.mailer.send({
        from: p.host_email, to: { email: guest, name: input.name }, cc: p.host_email, subject: `Confirmed: ${p.title} on ${when}`,
        text: `Hi ${splitDisplayName(input.name, guest).firstName},\n\nYour booking "${p.title}" is confirmed for ${when} (${p.time_zone}).\n`,
        html: `<p>Hi ${splitDisplayName(input.name, guest).firstName.replace(/[<>&]/g, '')},</p><p>Your booking <b>${p.title.replace(/[<>&]/g, '')}</b> is confirmed for <b>${when}</b> (${p.time_zone}).</p>`,
        attachments: [{ filename: 'invite.ics', content: ics, contentType: 'text/calendar; method=REQUEST; charset=utf-8' }],
      });
    } catch {
      // surfaced via mail logs; the booking stands
    }
    if (p.whatsapp_enabled && phone) await this.sendWhatsapp(p.tenant_id, out.bookingId, { phone, name: input.name, title: p.title, startsAt: input.startsAt, timeZone: p.time_zone, kind: 'confirmation' });
    return { ...out, startsAt: input.startsAt.toISOString(), endsAt: ends.toISOString() };
  }

  private readonly log = new Logger(BookingService.name);

  /** One WhatsApp message to a guest. The outcome is kept on the booking; a failure never undoes the booking. */
  private async sendWhatsapp(tenantId: string, bookingId: string, m: { phone: string; name: string; title: string; startsAt: Date; timeZone: string; kind: 'confirmation' | 'reminder' }): Promise<void> {
    let status = 'not_configured';
    if (this.messenger) {
      try {
        const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: m.timeZone }).format(m.startsAt);
        const r = await this.messenger.whatsapp(tenantId, { to: m.phone, kind: m.kind, language: 'en', variables: [splitDisplayName(m.name, '').firstName || m.name, m.title, `${when} (${m.timeZone})`] });
        status = r.ok ? `${m.kind}_sent` : `${m.kind}_failed: ${r.error}`.slice(0, 200);
        if (!r.ok) this.log.warn(`booking ${bookingId} WhatsApp ${m.kind} failed: ${r.error}`);
      } catch (e) {
        status = `${m.kind}_failed: ${(e as Error).message}`.slice(0, 200);
      }
    }
    await withTenantOwnerTx(this.db, tenantId, (tx) => tx.execute(sql`update booking set whatsapp_status = ${status} where id = ${bookingId}`)).catch(() => undefined);
  }

  /** Sends the 1-hour reminders that are due. Each booking is claimed with one UPDATE, so two workers never send twice. Returns how many were claimed. */
  async sendDueReminders(now: Date = new Date()): Promise<number> {
    const tenants = await rows<{ id: string }>(this.db.ownerDb, sql`select id from tenant where status = 'active'`);
    let total = 0;
    for (const t of tenants) {
      const due = await withTenantOwnerTx(this.db, t.id, (tx) =>
        rows<{ id: string; tenant_id: string; guest_name: string; guest_phone: string; starts_at: string; title: string; time_zone: string }>(
          tx,
          sql`update booking b set reminder_sent_at = ${now.toISOString()}
              from booking_page p
              where p.id = b.page_id and p.whatsapp_enabled and b.status = 'confirmed' and b.reminder_sent_at is null and b.guest_phone is not null
                and b.starts_at > ${now.toISOString()} and b.starts_at <= ${new Date(now.getTime() + REMINDER_LEAD_MINUTES * 60000).toISOString()}
              returning b.id, b.tenant_id, b.guest_name, b.guest_phone, b.starts_at, p.title, p.time_zone`,
        ),
      ).catch(() => []);
      for (const x of due) await this.sendWhatsapp(x.tenant_id, x.id, { phone: x.guest_phone, name: x.guest_name, title: x.title, startsAt: new Date(x.starts_at), timeZone: x.time_zone, kind: 'reminder' });
      total += due.length;
    }
    return total;
  }
}
