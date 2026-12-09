import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { systemContext } from '../../core/request-context/request-context';
import { CampaignsService } from '../campaigns/campaigns.service';
import { renderMergeFields } from '../messaging/merge-fields';
import { CHANNEL_SEND_PORT, CONSENT_PORT, denyConsentFallback, unavailableChannelFallback, type ChannelSendPort, type ConsentPort } from './ports';
import { SendGateService } from './send-gate';
import { defaultSender, primaryEmail, primaryPhone } from './util';

type Reminder = {
  id: string; event_id: string; title: string; channel: 'whatsapp' | 'sms' | 'email'; audience: 'registered' | 'confirmed' | 'checked_in'; trigger: 'on_registration' | 'scheduled';
  subject: string | null; body: string | null; template_name: string | null; template_language: string; send_at: string | null;
};
type Pending = { registration_id: string; person_id: string | null; reg_email: string; full_name: string; phones: Record<string, unknown> | null; emails: Record<string, unknown> | null };

const audienceSql = (a: Reminder['audience']) => ({
  registered: sql`r.status not in ('cancelled', 'declined', 'waitlist')`,
  confirmed: sql`r.status in ('confirmed', 'attended')`,
  // "Thanks, slides and recording" must reach only the people who showed up.
  checked_in: sql`(r.status = 'attended' or r.checked_in_at is not null)`,
})[a];

/**
 * Sends the reminders created on the Event page. A scheduled reminder goes out once its time has passed; an "on registration" one goes to each
 * person after they register. Every message passes the shared gate (consent, DND, quiet hours, frequency cap) and is recorded per registration,
 * so a retry never double-sends.
 */
@Injectable()
export class EventRemindersService {
  private readonly gate = new SendGateService();

  constructor(
    private readonly db: DbService,
    @Optional() @Inject(CONSENT_PORT) private readonly consentPort?: ConsentPort,
    @Optional() @Inject(CHANNEL_SEND_PORT) private readonly channelPort?: ChannelSendPort,
    @Optional() private readonly campaigns?: CampaignsService,
  ) {}

  private get consent(): ConsentPort { return this.consentPort ?? denyConsentFallback; }
  private get channels(): ChannelSendPort { return this.channelPort ?? unavailableChannelFallback; }

  /** Cron (every minute, with the broadcast job). Returns what went out. */
  async tick(tenantId: string): Promise<{ sent: number; skipped: number; failed: number; deferred: number }> {
    const ctx = systemContext(tenantId);
    const out = { sent: 0, skipped: 0, failed: 0, deferred: 0 };
    const due = await this.db.withTenantTx(ctx, (tx) => rows<Reminder>(tx, sql`select er.id, er.event_id, er.title, er.channel, er.audience, er.trigger, er.subject, er.body, er.template_name, er.template_language, er.send_at
      from event_reminder er join marketing_event e on e.id = er.event_id and e.deleted_at is null and e.status <> 'cancelled'
      where er.tenant_id = ${tenantId} and er.status = 'scheduled' and (er.trigger = 'on_registration' or er.send_at <= now())`));
    for (const rem of due) {
      if (rem.channel !== 'email' && !this.channels.configured) continue;
      const ev = (await this.db.withTenantTx(ctx, (tx) => row<{ name: string; starts_at: string | null; ends_at: string | null; location: string | null; join_url: string | null; kind: string }>(tx, sql`select name, starts_at, ends_at, location, join_url, kind from marketing_event where id = ${rem.event_id}`)))!;
      const pending = await this.db.withTenantTx(ctx, (tx) => rows<Pending>(tx, sql`select r.id as registration_id, r.person_id, r.email as reg_email, r.full_name, p.phones, p.emails
        from event_registration r left join person p on p.id = r.person_id and p.deleted_at is null
        where r.event_id = ${rem.event_id} and r.tenant_id = ${tenantId} and r.deleted_at is null and ${audienceSql(rem.audience)}
          and not exists (select 1 from event_reminder_delivery d where d.reminder_id = ${rem.id} and d.registration_id = r.id) order by r.created_at limit 500`));
      let deferred = 0;
      for (const p of pending) {
        const r = await this.sendOne(tenantId, rem, ev, p);
        out[r] += 1;
        if (r === 'deferred') deferred += 1;
      }
      await this.db.withTenantTx(ctx, async (tx) => {
        const c = await row<{ sent: number; skipped: number; read: number }>(tx, sql`select count(*) filter (where d.status = 'sent')::int sent, count(*) filter (where d.status <> 'sent')::int skipped,
          count(*) filter (where d.status = 'sent' and (exists (select 1 from chat_message m where m.external_id = d.provider_message_id and m.tenant_id = d.tenant_id and m.read_at is not null)
            or exists (select 1 from campaign_delivery cd where cd.id::text = d.provider_message_id and cd.opened_at is not null)))::int "read"
          from event_reminder_delivery d where d.reminder_id = ${rem.id}`);
        // A scheduled reminder is finished once nobody is left waiting; an on-registration one stays open until the event is over.
        const over = ev.ends_at ?? ev.starts_at ? new Date((ev.ends_at ?? ev.starts_at)!).getTime() + 86_400_000 < Date.now() : false;
        const finished = rem.trigger === 'scheduled' ? deferred === 0 && pending.length < 500 : over;
        await tx.execute(sql`update event_reminder set sent_count = ${c!.sent}, skipped_count = ${c!.skipped}, read_count = ${c!.read}, status = ${finished ? 'sent' : 'scheduled'}, sent_at = ${finished ? sql`coalesce(sent_at, now())` : sql`sent_at`} where id = ${rem.id}`);
      });
    }
    return out;
  }

  private async sendOne(tenantId: string, rem: Reminder, ev: { name: string; starts_at: string | null; location: string | null; join_url: string | null; kind: string }, p: Pending): Promise<'sent' | 'skipped' | 'failed' | 'deferred'> {
    const ctx = systemContext(tenantId);
    const record = (status: 'sent' | 'skipped' | 'failed', reason: string | null, messageId?: string) => this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into event_reminder_delivery (tenant_id, reminder_id, registration_id, person_id, status, reason, provider_message_id)
      values (${tenantId}, ${rem.id}, ${p.registration_id}, ${p.person_id}, ${status}, ${reason}, ${messageId ?? null}) on conflict (reminder_id, registration_id) do nothing`));
    try {
      if (!p.person_id) { await record('skipped', 'no_person'); return 'skipped'; }
      const to = rem.channel === 'email' ? (primaryEmail(p.emails) ?? (p.reg_email.includes('@') ? p.reg_email.trim().toLowerCase() : null)) : primaryPhone(p.phones);
      if (!to) { await record('skipped', rem.channel === 'email' ? 'no_email' : 'no_phone'); return 'skipped'; }
      const blocked = await this.db.withTenantTx(ctx, (tx) => rem.channel === 'email'
        ? row(tx, sql`select 1 from email_suppression where tenant_id = ${tenantId} and email = ${to}`)
        : row(tx, sql`select 1 from marketing_optout where tenant_id = ${tenantId} and channel = ${rem.channel} and phone = ${to}`));
      if (blocked) { await record('skipped', rem.channel === 'email' ? 'suppressed' : 'opted_out'); return 'skipped'; }
      const decision = await this.db.withTenantTx(ctx, (tx) => this.gate.check(tx, tenantId, this.consent, { personId: p.person_id!, channel: rem.channel, purpose: 'marketing' }));
      // Quiet hours and a full frequency cap both wait for the next free slot; the registration stays pending until then.
      if (!decision.allowed && (decision.reason === 'quiet_hours' || decision.reason === 'frequency_cap' || decision.reason === 'blocked_day')) return 'deferred';
      if (!decision.allowed) { await record('skipped', decision.reason ?? 'no_consent'); return 'skipped'; }

      const person = await this.db.withTenantTx(ctx, (tx) => row<{ name: unknown; job_title: string | null; city: string | null }>(tx, sql`select name, job_title, city from person where id = ${p.person_id}`));
      const when = ev.starts_at ? new Date(ev.starts_at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '';
      const mergeCtx = { person: { name: person?.name, jobTitle: person?.job_title, city: person?.city }, event: { name: ev.name, when, place: ev.kind === 'online' ? ev.join_url : ev.location } };
      const place = ev.kind === 'online' ? ev.join_url : ev.location;
      const raw = rem.body?.trim() || `${rem.title}\n${ev.name}${when ? ` · ${when}` : ''}${place ? ` · ${place}` : ''}`;
      const text = renderMergeFields(raw, mergeCtx);
      let messageId: string;
      if (rem.channel === 'email') {
        if (!this.campaigns) throw new Error('email_not_configured');
        const from = (await this.db.withTenantTx(ctx, (tx) => defaultSender(tx, tenantId))).email || process.env.MARKETING_FROM_EMAIL;
        if (!from) throw new Error('no_from_address');
        // The campaign body is shared by every recipient, so only the event fields are filled in here; the campaign mailer fills in the person.
        const eventOnly = (t: string) => t.replace(/\{\{\s*event\.(\w+)\s*\}\}/g, (_m, k: string) => String((mergeCtx.event as Record<string, unknown>)[k] ?? ''));
        const cid = await this.hiddenCampaign(tenantId, rem, from, eventOnly(rem.subject?.trim() || rem.title), eventOnly(raw));
        const r = await this.campaigns.sendForBroadcast(ctx, cid, { email: to, personId: p.person_id });
        if (r.status === 'suppressed') { await record('skipped', 'suppressed', r.deliveryId); return 'skipped'; }
        if (!r.ok) { await record('failed', (r.error ?? 'send failed').slice(0, 200), r.deliveryId); return 'failed'; }
        messageId = r.deliveryId;
      } else {
        const res = await this.channels.send(tenantId, {
          channel: rem.channel, to, personId: p.person_id,
          ...(rem.channel === 'whatsapp' && rem.template_name ? { template: { name: rem.template_name, language: rem.template_language, params: [renderMergeFields('{{person.name.firstName|there}}', mergeCtx), ev.name, when].filter(Boolean) } } : { text }),
        });
        messageId = res.messageId;
      }
      await record('sent', null, messageId);
      await this.db.withTenantTx(ctx, (tx) => this.gate.record(tx, tenantId, { personId: p.person_id!, channel: rem.channel, source: 'event_reminder', sourceId: rem.id }));
      return 'sent';
    } catch (e) {
      await record('failed', (e as Error).message.slice(0, 200));
      return 'failed';
    }
  }

  /** One hidden campaign per email reminder, so deliveries carry the campaign tracking and unsubscribe handling. */
  private async hiddenCampaign(tenantId: string, rem: Reminder, from: string, subject: string, text: string): Promise<string> {
    const ctx = systemContext(tenantId);
    const html = `<div>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</div>`;
    return this.db.withTenantTx(ctx, async (tx) => {
      const have = await row<{ id: string }>(tx, sql`select id from message_campaign where event_reminder_id = ${rem.id}`);
      if (have) return have.id;
      return (await row<{ id: string }>(tx, sql`insert into message_campaign (tenant_id, name, subject, body_html, from_email, event_reminder_id) values (${tenantId}, ${rem.title}, ${subject}, ${html}, ${from.trim().toLowerCase()}, ${rem.id}) returning id`))!.id;
    });
  }
}
