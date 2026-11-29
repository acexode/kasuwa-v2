import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound, parse } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { renderMergeFields } from '../messaging/merge-fields';
import { CHANNEL_SEND_PORT, CONSENT_PORT, denyConsentFallback, unavailableChannelFallback, type ChannelSendPort, type ConsentPort } from './ports';
import { primaryPhone } from './util';

const BATCH = 100;

export const BroadcastSchedule = z.object({
  mode: z.enum(['now', 'at']).default('now'),
  /** Quiet hours are enforced by the consent layer whatever this says; the flag records what the sender asked for. */
  holdQuietHours: z.boolean().default(true),
  perMinute: z.number().int().min(10).max(1000).default(100),
});

export const BroadcastInput = z.object({
  name: z.string().min(1).max(120),
  channel: z.enum(['whatsapp', 'sms']),
  segmentId: z.string().uuid(),
  schedule: BroadcastSchedule.default({ mode: 'now', holdQuietHours: true, perMinute: 100 }),
  variables: z.record(z.string(), z.string()).default({}),
  scheduledAt: z.string().datetime().nullable().optional(),
  template: z.object({
    /** WhatsApp approved template name (required for WhatsApp). */
    name: z.string().optional(),
    language: z.string().default('en'),
    params: z.array(z.string()).default([]),
    /** SMS body, or the WhatsApp text when sending inside a session. */
    body: z.string().max(1600).optional(),
  }),
}).superRefine((v, ctx) => {
  if (v.channel === 'whatsapp' && !v.template.name) ctx.addIssue({ code: 'custom', path: ['template', 'name'], message: 'Pick an approved WhatsApp template' });
  if (v.channel === 'sms' && !v.template.body) ctx.addIssue({ code: 'custom', path: ['template', 'body'], message: 'Write the SMS text' });
});

/** Approximate list prices in USD per message, by calling code. Tenants override per country in `broadcast_rate`. */
export const DEFAULT_RATES_USD: Record<'whatsapp' | 'sms', Record<string, number>> = {
  whatsapp: { '234': 0.0516, '233': 0.0409, '254': 0.0457, '27': 0.0378, '221': 0.0409, '225': 0.0409, default: 0.06 },
  sms: { '234': 0.03, '233': 0.035, '254': 0.02, '27': 0.025, '221': 0.04, '225': 0.04, default: 0.04 },
};
const CALLING_CODES = ['234', '233', '254', '221', '225', '27', '44', '1'];

/** The calling code a normalised number belongs to (longest known prefix); `default` otherwise. */
export const callingCodeOf = (phone: string): string => CALLING_CODES.find((c) => phone.startsWith(c)) ?? 'default';

/** Non-ASCII characters that are still in the GSM-7 alphabet (everything else forces unicode, which halves the room per part). */
const GSM_EXTRA = new Set(['£', '¥', 'è', 'é', 'ù', 'ì', 'ò', 'Ç', 'Ø', 'ø', 'Å', 'å', 'Δ', 'Φ', 'Γ', 'Λ', 'Ω', 'Π', 'Ψ', 'Σ', 'Θ', 'Ξ', 'Æ', 'æ', 'ß', 'É', '€']);

/** SMS segments: 160 chars (GSM) or 70 (unicode) for one part, 153 / 67 per part when concatenated. */
export function smsSegments(body: string): number {
  const unicode = [...body].some((c) => c.charCodeAt(0) > 127 && !GSM_EXTRA.has(c));
  const [single, multi] = unicode ? [70, 67] : [160, 153];
  return body.length <= single ? 1 : Math.ceil(body.length / multi);
}

type BroadcastRow = { id: string; name: string; channel: 'whatsapp' | 'sms'; segment_id: string | null; template: { name?: string; language?: string; params?: string[]; body?: string }; status: string; scheduled_at: string | null; schedule?: z.infer<typeof BroadcastSchedule>; variables?: Record<string, string> };
type Audience = { personId: string; phone: string }[];

@Injectable()
export class BroadcastsService {
  constructor(
    private readonly db: DbService,
    @Optional() @Inject(CONSENT_PORT) private readonly consentPort?: ConsentPort,
    @Optional() @Inject(CHANNEL_SEND_PORT) private readonly channelPort?: ChannelSendPort,
  ) {}

  private get consent(): ConsentPort { return this.consentPort ?? denyConsentFallback; }
  private get channels(): ChannelSendPort { return this.channelPort ?? unavailableChannelFallback; }

  integrationStatus(): { consentConfigured: boolean; channelsConfigured: boolean } {
    return { consentConfigured: this.consent.configured, channelsConfigured: this.channels.configured };
  }

  async create(ctx: RequestContext, body: unknown) {
    const b = parse(BroadcastInput, body);
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from segment where id = ${b.segmentId} and deleted_at is null and object_type = 'person'`))) throw badRequest('Pick a contact segment', [{ field: 'segmentId', message: 'Unknown segment' }]);
      return (await row<{ id: string }>(tx, sql`insert into broadcast (tenant_id, name, channel, segment_id, template, schedule, variables, scheduled_at, created_by) values (${ctx.tenantId}, ${b.name}, ${b.channel}, ${b.segmentId}, ${JSON.stringify(b.template)}::jsonb, ${JSON.stringify(b.schedule)}::jsonb, ${JSON.stringify(b.variables)}::jsonb, ${b.scheduledAt ?? null}, ${ctx.memberId}) returning id`))!;
    });
  }

  /** Edits a draft in place (the composer's "Save draft"). */
  async update(ctx: RequestContext, id: string, body: unknown) {
    const b = parse(BroadcastInput, body);
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from segment where id = ${b.segmentId} and deleted_at is null and object_type = 'person'`))) throw badRequest('Pick a contact segment', [{ field: 'segmentId', message: 'Unknown segment' }]);
      const r = await tx.execute(sql`update broadcast set name = ${b.name}, channel = ${b.channel}, segment_id = ${b.segmentId}, template = ${JSON.stringify(b.template)}::jsonb, schedule = ${JSON.stringify(b.schedule)}::jsonb,
        variables = ${JSON.stringify(b.variables)}::jsonb, scheduled_at = ${b.scheduledAt ?? null}, updated_at = now() where id = ${id} and tenant_id = ${ctx.tenantId} and status = 'draft'`);
      if (!r.rowCount) throw conflict('Only a draft can be edited');
      return { id };
    });
  }

  /** One broadcast with its audience's name and size, for the composer. */
  async detail(ctx: RequestContext, id: string) {
    const b = await this.db.withTenantTx(ctx, (tx) => row<Record<string, unknown>>(tx, sql`select b.id, b.name, b.channel, b.status, b.template, b.schedule, b.variables, b.scheduled_at as "scheduledAt", b.updated_at as "updatedAt", b.segment_id as "segmentId", s.name as "segmentName", s.member_count as "segmentMembers"
      from broadcast b left join segment s on s.id = b.segment_id where b.id = ${id} and b.tenant_id = ${ctx.tenantId}`));
    if (!b) throw notFound('Broadcast not found');
    return b;
  }

  list(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select b.id, b.name, b.channel, b.status, b.segment_id as "segmentId", b.scheduled_at as "scheduledAt", b.created_at as "createdAt", b.completed_at as "completedAt", b.estimate,
      (select count(*)::int from broadcast_delivery d where d.broadcast_id = b.id) as recipients,
      (select count(*)::int from broadcast_delivery d where d.broadcast_id = b.id and d.status = 'sent') as sent,
      (select count(*)::int from broadcast_delivery d where d.broadcast_id = b.id and d.status = 'skipped') as skipped,
      (select count(*)::int from broadcast_delivery d where d.broadcast_id = b.id and d.status = 'failed') as failed
      from broadcast b where b.tenant_id = ${ctx.tenantId} order by b.created_at desc`));
  }

  async get(ctx: RequestContext, id: string) {
    const b = await this.db.withTenantTx(ctx, (tx) => row<BroadcastRow>(tx, sql`select * from broadcast where id = ${id} and tenant_id = ${ctx.tenantId}`));
    if (!b) throw notFound('Broadcast not found');
    return b;
  }

  /** Who would receive it: contactable segment members with a usable phone that have not opted out of this channel. */
  private async audience(tx: Tx, tenantId: string, b: BroadcastRow): Promise<{ audience: Audience; excluded: Record<string, number> }> {
    const excluded: Record<string, number> = {};
    const bump = (k: string) => { excluded[k] = (excluded[k] ?? 0) + 1; };
    const members = await rows<{ id: string; phones: Record<string, unknown> | null; contactable: boolean; exclusion_reason: string | null }>(tx, sql`select p.id, p.phones, m.contactable, m.exclusion_reason from segment_member m join person p on p.id = m.record_id
      where m.segment_id = ${b.segment_id} and m.tenant_id = ${tenantId} and p.deleted_at is null`);
    // The stored flag was computed for the segment's own channel; this send is on another, so ask the consent layer again.
    const segChannel = (await row<{ channel: string | null }>(tx, sql`select rules->>'channel' as channel from segment where id = ${b.segment_id}`))?.channel ?? 'email';
    if (segChannel !== b.channel) {
      for (const m of members) {
        const d = await this.consent.canContact(tx, tenantId, { personId: m.id, channel: b.channel, purpose: 'marketing' });
        m.contactable = d.allowed;
        m.exclusion_reason = d.allowed ? null : (d.reason ?? 'no_consent');
      }
    }
    const optedOut = new Set((await rows<{ phone: string }>(tx, sql`select phone from marketing_optout where tenant_id = ${tenantId} and channel = ${b.channel}`)).map((o) => o.phone));
    const audience: Audience = [];
    const seen = new Set<string>();
    for (const m of members) {
      if (!m.contactable) { bump(m.exclusion_reason ?? 'not_contactable'); continue; }
      const phone = primaryPhone(m.phones);
      if (!phone) { bump('no_phone'); continue; }
      if (optedOut.has(phone)) { bump('opted_out'); continue; }
      if (seen.has(phone)) { bump('duplicate_phone'); continue; }
      seen.add(phone);
      audience.push({ personId: m.id, phone });
    }
    return { audience, excluded };
  }

  /** Who a send on `channel` to this segment would reach, and who is left out and why (consent, DND, opt-outs, no phone). Shared with A/B tests. */
  audienceFor(tx: Tx, tenantId: string, segmentId: string, channel: 'whatsapp' | 'sms') {
    return this.audience(tx, tenantId, { segment_id: segmentId, channel } as BroadcastRow);
  }

  /** Pre-send cost estimate in the tenant's currency (falls back to USD when no FX rate is stored). */
  async estimate(ctx: RequestContext, id: string) {
    const b = await this.get(ctx, id);
    return this.db.withTenantTx(ctx, async (tx) => {
      const { audience, excluded } = await this.audience(tx, ctx.tenantId, b);
      const t = await row<{ default_currency: string }>(tx, sql`select default_currency from tenant where id = ${ctx.tenantId}`);
      const currency = t!.default_currency;
      const overrides = await rows<{ calling_code: string; amount_minor: string; currency: string }>(tx, sql`select calling_code, amount_minor::text, currency from broadcast_rate where tenant_id = ${ctx.tenantId} and channel = ${b.channel}`);
      const fxRow = await row<{ rate: string | null }>(tx, sql`select kasuwa_fx_rate('USD', ${currency}, current_date)::text as rate`).catch(() => null);
      const fx = fxRow?.rate ? Number(fxRow.rate) : currency === 'USD' ? 1 : null;
      const parts = b.channel === 'sms' ? smsSegments(String(b.template.body ?? '')) : 1;
      const byCode = new Map<string, number>();
      for (const a of audience) byCode.set(callingCodeOf(a.phone), (byCode.get(callingCodeOf(a.phone)) ?? 0) + 1);
      let totalMinor = 0;
      const breakdown = [...byCode.entries()].map(([code, count]) => {
        const o = overrides.find((x) => x.calling_code === code);
        // Overrides are stored in a currency; assume the tenant currency unless FX data says otherwise.
        const unitMinor = o ? Number(o.amount_minor) : fx === null ? DEFAULT_RATES_USD[b.channel][code in DEFAULT_RATES_USD[b.channel] ? code : 'default']! * 100 : DEFAULT_RATES_USD[b.channel][code in DEFAULT_RATES_USD[b.channel] ? code : 'default']! * fx * 100;
        const sub = Math.round(unitMinor * count * parts);
        totalMinor += sub;
        return { callingCode: code, recipients: count, unitMinor: Math.round(unitMinor * 10000) / 10000, subtotalMinor: String(sub) };
      });
      const inSegment = (await row<{ n: number }>(tx, sql`select count(*)::int n from segment_member where segment_id = ${b.segment_id} and tenant_id = ${ctx.tenantId}`))?.n ?? 0;
      const est = {
        recipients: audience.length, inSegment, excluded, messageParts: parts, currencyCode: fx === null && !overrides.length ? 'USD' : currency, totalMinor: String(totalMinor), breakdown,
        approximate: true, fxMissing: fx === null && currency !== 'USD', ...this.integrationStatus(),
      };
      await tx.execute(sql`update broadcast set estimate = ${JSON.stringify(est)}::jsonb where id = ${id}`);
      return est;
    });
  }

  /** Price of one message on a channel for Nigerian numbers, in the tenant's currency (tenant override first, then the list price). */
  async unitRate(ctx: RequestContext, channel: 'whatsapp' | 'sms', callingCode = '234') {
    return this.db.withTenantTx(ctx, async (tx) => {
      const t = await row<{ default_currency: string }>(tx, sql`select default_currency from tenant where id = ${ctx.tenantId}`);
      const currency = t!.default_currency;
      const o = await row<{ amount_minor: string; currency: string }>(tx, sql`select amount_minor::text, currency from broadcast_rate where tenant_id = ${ctx.tenantId} and channel = ${channel} and calling_code = ${callingCode}`);
      if (o) return { unitMinor: Number(o.amount_minor), currencyCode: o.currency };
      const fxRow = await row<{ rate: string | null }>(tx, sql`select kasuwa_fx_rate('USD', ${currency}, current_date)::text as rate`).catch(() => null);
      const fx = fxRow?.rate ? Number(fxRow.rate) : currency === 'USD' ? 1 : null;
      const usd = DEFAULT_RATES_USD[channel][callingCode in DEFAULT_RATES_USD[channel] ? callingCode : 'default']!;
      return fx === null ? { unitMinor: usd * 100, currencyCode: 'USD' } : { unitMinor: Math.round(usd * fx * 100 * 100) / 100, currencyCode: currency };
    });
  }

  async setRate(ctx: RequestContext, body: unknown) {
    const b = parse(z.object({ channel: z.enum(['whatsapp', 'sms']), callingCode: z.string().regex(/^(\d{1,4}|default)$/), amountMinor: z.string().regex(/^\d+$/), currency: z.string().length(3) }), body);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into broadcast_rate (tenant_id, channel, calling_code, amount_minor, currency) values (${ctx.tenantId}, ${b.channel}, ${b.callingCode}, ${b.amountMinor}, ${b.currency.toUpperCase()})
      on conflict (tenant_id, channel, calling_code) do update set amount_minor = excluded.amount_minor, currency = excluded.currency`));
  }

  /** Freezes the audience into delivery rows and starts (or schedules) sending. Needs the channel layer. */
  async start(ctx: RequestContext, id: string, at?: Date) {
    if (!this.channels.configured) throw conflict('The messaging channel layer is not configured yet, so broadcasts cannot be sent');
    return this.db.withTenantTx(ctx, async (tx) => {
      const b = await row<BroadcastRow>(tx, sql`select * from broadcast where id = ${id} and tenant_id = ${ctx.tenantId} for update`);
      if (!b) throw notFound('Broadcast not found');
      if (b.status !== 'draft') throw conflict(`The broadcast is already ${b.status}`);
      const { audience, excluded } = await this.audience(tx, ctx.tenantId, b);
      if (!audience.length) throw badRequest('Nobody in this segment can be messaged on this channel', Object.entries(excluded).map(([field, n]) => ({ field, message: `${n} excluded` })));
      for (let i = 0; i < audience.length; i += 500) {
        await tx.execute(sql`insert into broadcast_delivery (tenant_id, broadcast_id, person_id, phone) select ${ctx.tenantId}, ${id}, (x->>'personId')::uuid, x->>'phone' from jsonb_array_elements(${JSON.stringify(audience.slice(i, i + 500))}::jsonb) x on conflict do nothing`);
      }
      const now = !at || at.getTime() <= Date.now();
      await tx.execute(sql`update broadcast set status = ${now ? 'sending' : 'scheduled'}, scheduled_at = ${(at ?? new Date()).toISOString()} where id = ${id}`);
      return { status: now ? 'sending' : 'scheduled', recipients: audience.length, excluded };
    });
  }

  async cancel(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`update broadcast set status = 'cancelled' where id = ${id} and tenant_id = ${ctx.tenantId} and status in ('scheduled', 'sending')`);
      if (!r.rowCount) throw conflict('Only scheduled or sending broadcasts can be cancelled');
      await tx.execute(sql`update broadcast_delivery set status = 'skipped', reason = 'cancelled' where broadcast_id = ${id} and status = 'queued'`);
    });
  }

  /** Cron (every minute). Re-checks opt-out and consent per message, so a STOP that arrives mid-send is honoured immediately. */
  async sendTick(tenantId: string): Promise<{ sent: number; skipped: number; failed: number; deferred: number }> {
    const ctx = systemContext(tenantId);
    const out = { sent: 0, skipped: 0, failed: 0, deferred: 0 };
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update broadcast set status = 'sending' where tenant_id = ${tenantId} and status = 'scheduled' and scheduled_at <= now()`));
    const live = await this.db.withTenantTx(ctx, (tx) => rows<BroadcastRow>(tx, sql`select * from broadcast where tenant_id = ${tenantId} and status = 'sending'`));
    for (const b of live) {
      const batch = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; person_id: string; phone: string }>(tx, sql`select id, person_id, phone from broadcast_delivery
        where broadcast_id = ${b.id} and status = 'queued' and (not_before is null or not_before <= now()) order by id limit ${Math.max(10, b.schedule?.perMinute ?? BATCH)} for update skip locked`));
      for (const d of batch) {
        const set = (status: string, reason: string | null, extra: { messageId?: string; notBefore?: Date } = {}) => this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update broadcast_delivery set status = ${status}, reason = ${reason}, provider_message_id = ${extra.messageId ?? null}, not_before = ${extra.notBefore?.toISOString() ?? null}, sent_at = ${status === 'sent' ? sql`now()` : sql`null`} where id = ${d.id} and status = 'queued'`));
        try {
          const optedOut = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`select 1 from marketing_optout where tenant_id = ${tenantId} and channel = ${b.channel} and phone = ${d.phone}`));
          if (optedOut) { await set('skipped', 'opted_out'); out.skipped++; continue; }
          const decision = await this.db.withTenantTx(ctx, (tx) => this.consent.canContact(tx, tenantId, { personId: d.person_id, channel: b.channel, purpose: 'marketing' }));
          if (!decision.allowed) {
            if (decision.reason === 'quiet_hours' && decision.retryAt) {
              await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update broadcast_delivery set not_before = ${decision.retryAt!.toISOString()}, reason = 'quiet_hours' where id = ${d.id}`));
              out.deferred++;
              continue;
            }
            await set('skipped', decision.reason ?? 'no_consent');
            out.skipped++;
            continue;
          }
          const mergeCtx = await this.mergeContext(ctx, d.person_id);
          const t = b.template;
          const res = await this.channels.send(tenantId, {
            channel: b.channel, to: d.phone, personId: d.person_id,
            ...(b.channel === 'whatsapp' && t.name ? { template: { name: t.name, language: t.language ?? 'en', params: (t.params ?? []).map((p) => renderMergeFields(p, mergeCtx)) } } : { text: renderMergeFields(t.body ?? '', mergeCtx) }),
          });
          await set('sent', null, { messageId: res.messageId });
          out.sent++;
        } catch (e) {
          await set('failed', (e as Error).message.slice(0, 200));
          out.failed++;
        }
      }
      const left = await this.db.withTenantTx(ctx, async (tx) => (await row<{ n: number }>(tx, sql`select count(*)::int n from broadcast_delivery where broadcast_id = ${b.id} and status = 'queued'`))!.n);
      if (left === 0) await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update broadcast set status = 'sent', completed_at = now() where id = ${b.id} and status = 'sending'`));
    }
    return out;
  }

  async mergeContext(ctx: RequestContext, personId: string): Promise<Record<string, unknown>> {
    const p = await this.db.withTenantTx(ctx, (tx) => row<{ name: unknown; job_title: string | null; city: string | null }>(tx, sql`select name, job_title, city from person where id = ${personId}`));
    return p ? { person: { name: p.name, jobTitle: p.job_title, city: p.city } } : {};
  }

  async stats(ctx: RequestContext, id: string) {
    await this.get(ctx, id);
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<Record<string, number>>(tx, sql`select count(*)::int recipients, count(*) filter (where status = 'queued')::int queued, count(*) filter (where status = 'sent')::int sent,
        count(*) filter (where status = 'failed')::int failed, count(*) filter (where status = 'skipped')::int skipped, count(*) filter (where reason = 'opted_out')::int "optedOut" from broadcast_delivery where broadcast_id = ${id}`);
      return r!;
    });
  }
}
