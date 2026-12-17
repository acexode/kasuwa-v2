import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { systemContext, type Actor, type RequestContext } from '../../core/request-context/request-context';
import { AccountsService, type AccountRow } from '../connected-accounts/accounts.service';
import { normalizeEmail } from '../mail-common/addresses';
import { emitMailEvent } from '../mail-common/events';
import { json } from '../mail-common/sql';
import { MAILER, type Mailer } from '../messaging/mailer/mailer';
import { ParticipantService } from '../messaging/participants.service';
import { AuthError, ThrottleError } from '../messaging/sync/driver';
import type { FetchFn } from '../messaging/sync/http';
import { backoffMs } from '../messaging/sync/sync.service';
import { buildIcs, CalDavDriver, GoogleCalendarDriver, GraphCalendarDriver, type CalendarDriver, type NewEvent, type RemoteEvent } from './drivers';

export type ContactPolicy = 'as_participant_and_organizer' | 'as_participant' | 'as_organizer' | 'none';

type CalChannel = {
  id: string; connected_account_id: string; handle: string; contact_auto_creation: ContactPolicy; exclude_private: boolean; is_sync_enabled: boolean;
  sync_cursor: string | null; failed_attempts: number; throttle_until: string | null;
};

export type EventView = {
  id: string; title: string; description: string | null; location: string | null; starts_at: string; ends_at: string; is_all_day: boolean; is_canceled: boolean;
  conference_url: string | null; recurrence: string | null; organizer_email: string | null; source: string;
  participants: { email: string; displayName: string | null; response: string; isOrganizer: boolean; personId: string | null }[];
};

@Injectable()
export class CalendarDriverFactory {
  fetchFn?: FetchFn;
  constructor(private readonly accounts: AccountsService) {}

  calendar(ctx: RequestContext, account: AccountRow): CalendarDriver {
    const token = () => this.accounts.accessToken(ctx, account);
    switch (account.provider) {
      case 'google': return new GoogleCalendarDriver(token, this.fetchFn);
      case 'microsoft': return new GraphCalendarDriver(token, this.fetchFn);
      case 'imap_smtp_caldav': {
        const p = this.accounts.imapParams(account);
        if (!p.caldav) throw new Error('This account has no CalDAV settings');
        return new CalDavDriver(p.caldav, this.fetchFn);
      }
      default: throw new Error(`Provider ${account.provider} has no calendar`);
    }
  }
}

@Injectable()
export class CalendarService {
  constructor(
    private readonly db: DbService,
    private readonly accounts: AccountsService,
    private readonly factory: CalendarDriverFactory,
    private readonly participants: ParticipantService,
    @Inject(MAILER) private readonly mailer: Mailer,
  ) {}

  // Sync ---------------------------------------------------------------------
  async syncChannel(ctx: RequestContext, channelId: string): Promise<{ status: 'synced' | 'throttled' | 'disabled' | 'failed' | 'retry'; upserted: number; skippedPrivate: number; error?: string }> {
    const loaded = await this.db.withTenantTx(ctx, async (tx) => {
      const ch = await row<CalChannel>(tx, sql`select * from calendar_channel where id = ${channelId} and tenant_id = ${ctx.tenantId}`);
      const account = ch ? await row<AccountRow>(tx, sql`select * from connected_account where id = ${ch.connected_account_id}`) : undefined;
      return ch && account ? { ch, account } : undefined;
    });
    if (!loaded) throw new Error('Calendar channel not found');
    const { ch, account } = loaded;
    const zero = { upserted: 0, skippedPrivate: 0 };
    if (!ch.is_sync_enabled || account.auth_failed_at) return { status: 'disabled', ...zero };
    if (ch.throttle_until && new Date(ch.throttle_until).getTime() > Date.now()) return { status: 'throttled', ...zero };
    try {
      const driver = this.factory.calendar(ctx, account);
      let res = await driver.list(ch.sync_cursor, 250);
      if (res.resetRequired) res = await driver.list(null, 250);
      const counts = await this.db.withTenantTx(ctx, async (tx) => {
        const c = { upserted: 0, skippedPrivate: 0 };
        for (const e of res.events) {
          if (e.isPrivate && ch.exclude_private) {
            c.skippedPrivate++;
            // A previously public event that became private is removed.
            await tx.execute(sql`delete from calendar_event where channel_id = ${ch.id} and external_id = ${e.externalId}`);
            continue;
          }
          await this.upsertRemote(tx, ctx.tenantId, ctx.actor, ch, e);
          c.upserted++;
        }
        await tx.execute(sql`update calendar_channel set sync_cursor = ${res.cursor}, sync_stage = 'idle', failed_attempts = 0, throttle_until = null, last_synced_at = now() where id = ${ch.id}`);
        return c;
      });
      return { status: 'synced', ...counts };
    } catch (e) {
      const msg = (e as Error).message;
      if (e instanceof AuthError || (e as { status?: number }).status === 401) {
        await this.accounts.markAuthFailed(ctx, account.id);
        return { status: 'failed', ...zero, error: msg };
      }
      if (e instanceof ThrottleError) {
        await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update calendar_channel set throttle_until = ${new Date(Date.now() + e.retryAfterMs).toISOString()} where id = ${ch.id}`));
        return { status: 'throttled', ...zero, error: msg };
      }
      const attempts = ch.failed_attempts + 1;
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update calendar_channel set failed_attempts = ${attempts}, sync_stage = ${attempts >= 5 ? 'failed' : 'pending'}, throttle_until = ${new Date(Date.now() + backoffMs(attempts)).toISOString()} where id = ${ch.id}`));
      return { status: attempts >= 5 ? 'failed' : 'retry', ...zero, error: msg };
    }
  }

  async tick(tenantId: string): Promise<number> {
    const ctx = systemContext(tenantId);
    const due = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string }>(tx, sql`select c.id from calendar_channel c join connected_account a on a.id = c.connected_account_id where c.tenant_id = ${tenantId} and c.is_sync_enabled and a.auth_failed_at is null and c.sync_stage <> 'failed' and (c.throttle_until is null or c.throttle_until <= now())`));
    for (const d of due) await this.syncChannel(ctx, d.id);
    return due.length;
  }

  private async upsertRemote(tx: Tx, tenantId: string, actor: Actor, ch: CalChannel, e: RemoteEvent): Promise<string> {
    const r = await row<{ id: string }>(
      tx,
      sql`insert into calendar_event (tenant_id, channel_id, external_id, ical_uid, title, description, location, starts_at, ends_at, is_all_day, is_private, is_canceled, recurrence, conference_url, organizer_email)
          values (${tenantId}, ${ch.id}, ${e.externalId}, ${e.icalUid}, ${e.title}, ${e.description}, ${e.location}, ${e.startsAt.toISOString()}, ${e.endsAt.toISOString()}, ${e.isAllDay}, ${e.isPrivate}, ${e.isCanceled}, ${e.recurrence}, ${e.conferenceUrl}, ${e.organizerEmail})
          on conflict (channel_id, external_id) where channel_id is not null and external_id is not null do update set
            title = excluded.title, description = excluded.description, location = excluded.location, starts_at = excluded.starts_at, ends_at = excluded.ends_at, is_all_day = excluded.is_all_day,
            is_private = excluded.is_private, is_canceled = excluded.is_canceled, recurrence = excluded.recurrence, conference_url = excluded.conference_url, organizer_email = excluded.organizer_email, updated_at = now()
          returning id`,
    );
    await this.writeParticipants(tx, tenantId, actor, r!.id, e.participants, ch.contact_auto_creation, ch.handle);
    return r!.id;
  }

  private async writeParticipants(tx: Tx, tenantId: string, actor: Actor, eventId: string, parts: RemoteEvent['participants'], policy: ContactPolicy, ownerHandle: string): Promise<void> {
    const matched = await this.participants.match(tx, tenantId, parts.map((p) => p.email));
    const candidates = parts.filter((p) => normalizeEmail(p.email) !== normalizeEmail(ownerHandle) && (policy === 'as_participant_and_organizer' || (policy === 'as_organizer' && p.isOrganizer) || (policy === 'as_participant' && !p.isOrganizer)));
    if (policy !== 'none') {
      const created = await this.participants.autoCreate(tx, tenantId, 'sent_and_received', 'incoming', candidates.map((c) => ({ email: c.email, name: c.name })), matched);
      for (const id of created) await emitMailEvent(tx, tenantId, actor, 'record.created', 'person', id, { record: { id, source: 'calendar_sync' }, programmeId: null });
    }
    for (const p of parts) {
      const m = matched.get(normalizeEmail(p.email))!;
      await tx.execute(
        sql`insert into calendar_event_participant (tenant_id, event_id, email, display_name, is_organizer, response, person_id, member_id)
            values (${tenantId}, ${eventId}, ${m.email}, ${p.name}, ${p.isOrganizer}, ${p.response}, ${m.personId}, ${m.memberId})
            on conflict (event_id, email) do update set response = excluded.response, display_name = coalesce(excluded.display_name, calendar_event_participant.display_name),
              person_id = coalesce(excluded.person_id, calendar_event_participant.person_id), member_id = coalesce(excluded.member_id, calendar_event_participant.member_id)`,
      );
      for (const [object, id] of [['person', m.personId], ['company', m.companyId]] as const) {
        if (!id) continue;
        const ins = await tx.execute(sql`insert into calendar_event_record_link (tenant_id, event_id, object, record_id) values (${tenantId}, ${eventId}, ${object}, ${id}) on conflict do nothing`);
        if ((ins.rowCount ?? 0) > 0) {
          const ev = await row<{ title: string; starts_at: string }>(tx, sql`select title, starts_at from calendar_event where id = ${eventId}`);
          await tx.execute(sql`insert into timeline_activity (tenant_id, name, properties, happened_at, target_object, target_id, linked_object, linked_id, linked_cached_name)
            values (${tenantId}, 'calendar_event.linked', ${json({ title: ev?.title })}, ${ev?.starts_at ?? new Date().toISOString()}, ${object}, ${id}, 'calendar_event', ${eventId}, ${ev?.title ?? ''})`);
        }
      }
    }
  }

  // Reads --------------------------------------------------------------------
  private async hydrate(tx: Tx, evs: Omit<EventView, 'participants'>[]): Promise<EventView[]> {
    if (!evs.length) return [];
    const ps = await rows<{ event_id: string; email: string; display_name: string | null; response: string; is_organizer: boolean; person_id: string | null }>(
      tx, sql`select event_id, email, display_name, response, is_organizer, person_id from calendar_event_participant where event_id in (select jsonb_array_elements_text(${JSON.stringify(evs.map((e) => e.id))}::jsonb)::uuid)`);
    return evs.map((e) => ({ ...e, participants: ps.filter((p) => p.event_id === e.id).map((p) => ({ email: p.email, displayName: p.display_name, response: p.response, isOrganizer: p.is_organizer, personId: p.person_id })) }));
  }

  private static COLS = sql`e.id, e.title, e.description, e.location, e.starts_at, e.ends_at, e.is_all_day, e.is_canceled, e.conference_url, e.recurrence, e.organizer_email, e.source`;

  /** "My calendar": events where the member is a participant (or organiser/creator), in a time window. */
  async mine(ctx: RequestContext, from: Date, to: Date): Promise<EventView[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const evs = await rows<Omit<EventView, 'participants'>>(
        tx,
        sql`select ${CalendarService.COLS} from calendar_event e
            where e.tenant_id = ${ctx.tenantId} and e.starts_at < ${to.toISOString()} and e.ends_at > ${from.toISOString()} and not e.is_canceled
              and (e.created_by_member_id = ${ctx.memberId} or exists (select 1 from calendar_event_participant p where p.event_id = e.id and p.member_id = ${ctx.memberId})
                   or exists (select 1 from calendar_channel c join connected_account a on a.id = c.connected_account_id where c.id = e.channel_id and a.owner_member_id = ${ctx.memberId}))
            order by e.starts_at`,
      );
      return this.hydrate(tx, evs);
    });
  }

  /** Calendar widget on a record page. */
  async forRecord(ctx: RequestContext, object: string, recordId: string, limit = 50): Promise<EventView[]> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const evs = await rows<Omit<EventView, 'participants'>>(
        tx,
        sql`select ${CalendarService.COLS} from calendar_event e join calendar_event_record_link l on l.event_id = e.id
            where e.tenant_id = ${ctx.tenantId} and l.object = ${object} and l.record_id = ${recordId} order by e.starts_at desc limit ${limit}`,
      );
      return this.hydrate(tx, evs);
    });
  }

  // Create from the CRM ------------------------------------------------------
  async createEvent(ctx: RequestContext, input: Omit<NewEvent, 'organizerEmail'> & { calendarChannelId?: string; organizerEmail?: string; links?: { object: string; recordId: string }[] }): Promise<{ id: string; conferenceUrl: string | null; invitations: 'provider' | 'sent' | 'none' }> {
    if (input.endsAt <= input.startsAt) throw new Error('Event must end after it starts');
    let driver: CalendarDriver | undefined;
    let ch: CalChannel | undefined;
    let account: AccountRow | undefined;
    if (input.calendarChannelId) {
      const l = await this.db.withTenantTx(ctx, async (tx) => {
        const c = await row<CalChannel>(tx, sql`select * from calendar_channel where id = ${input.calendarChannelId} and tenant_id = ${ctx.tenantId}`);
        const a = c ? await row<AccountRow>(tx, sql`select * from connected_account where id = ${c.connected_account_id} and (owner_member_id is null or owner_member_id = ${ctx.memberId})`) : undefined;
        return c && a ? { c, a } : undefined;
      });
      if (!l) throw new Error('Calendar not found');
      ch = l.c;
      account = l.a;
      driver = this.factory.calendar(ctx, account);
    }
    // The organiser is the person creating the event; only without a login email fall back to the first attendee.
    const own = input.organizerEmail || ch?.handle ? undefined : await this.db.withTenantTx(ctx, (tx) => row<{ email: string }>(tx, sql`select u.email from tenant_member tm join "user" u on u.id = tm.user_id where tm.id = ${ctx.memberId}`));
    const organizer = normalizeEmail(input.organizerEmail ?? ch?.handle ?? own?.email ?? input.attendees[0]?.email ?? 'noreply@kasuwa.local');
    const evt: NewEvent = { ...input, organizerEmail: organizer };
    const created = driver ? await driver.create(evt) : { externalId: null as string | null, icalUid: null as string | null, conferenceUrl: null as string | null };
    const uid = created.icalUid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}@kasuwa`;

    const id = await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string }>(
        tx,
        sql`insert into calendar_event (tenant_id, channel_id, external_id, ical_uid, title, description, location, starts_at, ends_at, recurrence, conference_url, organizer_email, source, created_by_member_id)
            values (${ctx.tenantId}, ${ch?.id ?? null}, ${created.externalId}, ${uid}, ${input.title}, ${input.description ?? null}, ${input.location ?? null}, ${input.startsAt.toISOString()}, ${input.endsAt.toISOString()},
                    ${input.recurrence ?? null}, ${created.conferenceUrl}, ${organizer}, 'crm', ${ctx.memberId}) returning id`,
      );
      const parts = [{ email: organizer, name: null, response: 'accepted' as const, isOrganizer: true }, ...input.attendees.map((a) => ({ email: normalizeEmail(a.email), name: a.name ?? null, response: 'needs_action' as const, isOrganizer: false }))];
      await this.writeParticipants(tx, ctx.tenantId, ctx.actor, r!.id, parts, ch?.contact_auto_creation ?? 'none', organizer);
      for (const l of input.links ?? []) await tx.execute(sql`insert into calendar_event_record_link (tenant_id, event_id, object, record_id) values (${ctx.tenantId}, ${r!.id}, ${l.object}, ${l.recordId}) on conflict do nothing`);
      await emitMailEvent(tx, ctx.tenantId, ctx.actor, 'calendar.event_created', 'calendar_event', r!.id, { title: input.title, attendees: input.attendees.map((a) => a.email) });
      return r!.id;
    });

    // Providers email their own invitations; for everything else we send an iTIP REQUEST.
    let invitations: 'provider' | 'sent' | 'none' = 'none';
    if (driver?.sendsInvitations) invitations = 'provider';
    else if (input.attendees.length) {
      await this.sendInvitation(evt, uid, created.conferenceUrl);
      invitations = 'sent';
    }
    return { id, conferenceUrl: created.conferenceUrl, invitations };
  }

  async sendInvitation(e: NewEvent, uid: string, conferenceUrl: string | null, method: 'REQUEST' | 'CANCEL' = 'REQUEST'): Promise<void> {
    const ics = buildIcs({ ...e, uid, method, conferenceUrl });
    await this.mailer.send({
      from: e.organizerEmail, to: e.attendees.map((a) => ({ email: a.email, name: a.name })),
      subject: `${method === 'CANCEL' ? 'Cancelled: ' : 'Invitation: '}${e.title}`,
      text: `${e.title}\n${e.startsAt.toUTCString()} - ${e.endsAt.toUTCString()}${conferenceUrl ? `\nJoin: ${conferenceUrl}` : ''}`,
      attachments: [{ filename: 'invite.ics', content: ics, contentType: `text/calendar; method=${method}; charset=utf-8` }],
    });
  }

  async cancelEvent(ctx: RequestContext, id: string): Promise<void> {
    const ev = await this.db.withTenantTx(ctx, (tx) => row<{ channel_id: string | null; external_id: string | null; title: string; starts_at: string; ends_at: string; ical_uid: string | null; organizer_email: string | null }>(tx, sql`select channel_id, external_id, title, starts_at, ends_at, ical_uid, organizer_email from calendar_event where id = ${id} and tenant_id = ${ctx.tenantId} and created_by_member_id = ${ctx.memberId}`));
    if (!ev) throw new Error('Event not found or not yours to cancel');
    let providerSends = false;
    if (ev.channel_id && ev.external_id) {
      const a = await this.db.withTenantTx(ctx, (tx) => row<AccountRow>(tx, sql`select a.* from connected_account a join calendar_channel c on c.connected_account_id = a.id where c.id = ${ev.channel_id}`));
      const driver = this.factory.calendar(ctx, a!);
      await driver.cancel(ev.external_id);
      providerSends = driver.sendsInvitations;
    }
    const attendees = await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update calendar_event set is_canceled = true, updated_at = now() where id = ${id}`);
      // A booking made on a public page lives on as a row of its own; cancelling its event must free the slot again.
      await tx.execute(sql`update booking set status = 'cancelled' where event_id = ${id} and status = 'confirmed'`);
      return rows<{ email: string; display_name: string | null }>(tx, sql`select email, display_name from calendar_event_participant where event_id = ${id} and not is_organizer`);
    });
    if (!providerSends && attendees.length) {
      await this.sendInvitation({ title: ev.title, startsAt: new Date(ev.starts_at), endsAt: new Date(ev.ends_at), attendees: attendees.map((a) => ({ email: a.email, name: a.display_name ?? undefined })), organizerEmail: ev.organizer_email ?? 'noreply@kasuwa.local' }, ev.ical_uid ?? id, null, 'CANCEL');
    }
  }
}
