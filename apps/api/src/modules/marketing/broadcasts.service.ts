import { Inject, Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { badRequest, conflict, notFound, parse } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { renderMergeFields } from '../messaging/merge-fields';
import { CHANNEL_SEND_PORT, CONSENT_PORT, denyConsentFallback, unavailableChannelFallback, type ChannelSendPort, type ConsentPort } from './ports';
import { bestHour, budgetLine, nextAtHour, SendGateService, type BudgetChannel, type BudgetLine } from './send-gate';
import { defaultSender, normalisePhone, primaryEmail, primaryPhone } from './util';

const BATCH = 100;

export const BroadcastSchedule = z.object({
  mode: z.enum(['now', 'at']).default('now'),
  /** Quiet hours are enforced by the consent layer whatever this says; the flag records what the sender asked for. */
  holdQuietHours: z.boolean().default(true),
  perMinute: z.number().int().min(10).max(1000).default(100),
});

export const EventAudience = z.object({ eventId: z.string().uuid(), status: z.enum(['registered', 'confirmed', 'checked_in', 'no_show']) });
export type EventAudience = z.infer<typeof EventAudience>;

export const BroadcastInput = z.object({
  name: z.string().min(1).max(120),
  channel: z.enum(['whatsapp', 'sms', 'email']),
  segmentId: z.string().uuid().nullable().optional(),
  /** Message the people of an event instead of a segment ("Message attendees"). */
  eventAudience: EventAudience.nullable().optional(),
  /** Send each person at their own best hour within 24 h of the start. */
  bestTime: z.boolean().default(false),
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
    /** Email: subject, HTML body and sender (the sender falls back to MARKETING_FROM_EMAIL). */
    subject: z.string().max(300).optional(),
    html: z.string().max(200_000).optional(),
    fromEmail: z.string().email().optional(),
    fromName: z.string().max(120).optional(),
  }),
}).superRefine((v, ctx) => {
  if (!v.segmentId && !v.eventAudience) ctx.addIssue({ code: 'custom', path: ['segmentId'], message: 'Pick a contact segment' });
  if (v.channel === 'whatsapp' && !v.template.name) ctx.addIssue({ code: 'custom', path: ['template', 'name'], message: 'Pick an approved WhatsApp template' });
  if (v.channel === 'sms' && !v.template.body) ctx.addIssue({ code: 'custom', path: ['template', 'body'], message: 'Write the SMS text' });
  if (v.channel === 'email' && !v.template.subject?.trim()) ctx.addIssue({ code: 'custom', path: ['template', 'subject'], message: 'Write the email subject' });
  if (v.channel === 'email' && !v.template.html?.trim()) ctx.addIssue({ code: 'custom', path: ['template', 'html'], message: 'Write the email' });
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

type BroadcastTemplate = { name?: string; language?: string; params?: string[]; body?: string; subject?: string; html?: string; fromEmail?: string; fromName?: string };
type BroadcastRow = { id: string; name: string; channel: 'whatsapp' | 'sms' | 'email'; segment_id: string | null; best_time?: boolean; event_audience?: EventAudience | null; template: BroadcastTemplate; status: string; scheduled_at: string | null; schedule?: z.infer<typeof BroadcastSchedule>; variables?: Record<string, string> };
/** `phone` holds the address a message goes to: a normalised phone number, or the email address on an email broadcast. */
type Audience = { personId: string; phone: string }[];
type Unit = Record<'whatsapp' | 'sms' | 'email', number>;
export type BroadcastEstimate = Record<string, unknown> & { totalMinor: string; currencyCode: string; budget: (BudgetLine & { channel: BudgetChannel; currencyCode: string }) | null };

export const TestSendInput = z.object({
  channel: z.enum(['whatsapp', 'sms']),
  text: z.string().max(1600).optional(),
  template: z.object({ name: z.string(), language: z.string().default('en'), params: z.array(z.string()).default([]) }).optional(),
  /** Contact whose details fill the merge fields (a sample from the audience in the UI). */
  personId: z.string().uuid().optional(),
  /** Extra merge data, e.g. the journey name. */
  extra: z.record(z.string(), z.unknown()).optional(),
}).refine((v) => !!v.text?.trim() || !!v.template, { message: 'Nothing to send', path: ['text'] });

@Injectable()
export class BroadcastsService implements OnModuleInit {
  private readonly gate = new SendGateService();

  constructor(
    private readonly db: DbService,
    @Optional() @Inject(CONSENT_PORT) private readonly consentPort?: ConsentPort,
    @Optional() @Inject(CHANNEL_SEND_PORT) private readonly channelPort?: ChannelSendPort,
    @Optional() private readonly campaigns?: CampaignsService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** Email campaigns that target a segment or an event get the same consent, suppression and frequency-cap rules as a broadcast. */
  onModuleInit(): void {
    this.campaigns?.registerAudienceResolver(async (tx, tenantId, a) => {
      const { audience } = await this.audience(tx, tenantId, { segment_id: a.segmentId, event_audience: a.eventAudience, channel: 'email' } as BroadcastRow);
      return audience.map((x) => ({ email: x.phone, personId: x.personId }));
    });
  }

  private get consent(): ConsentPort { return this.consentPort ?? denyConsentFallback; }
  private get channels(): ChannelSendPort { return this.channelPort ?? unavailableChannelFallback; }

  integrationStatus(): { consentConfigured: boolean; channelsConfigured: boolean } {
    return { consentConfigured: this.consent.configured, channelsConfigured: this.channels.configured };
  }

  private async checkAudienceSource(tx: Tx, b: z.infer<typeof BroadcastInput>): Promise<void> {
    if (b.segmentId && !(await row(tx, sql`select 1 from segment where id = ${b.segmentId} and deleted_at is null and object_type = 'person'`))) throw badRequest('Pick a contact segment', [{ field: 'segmentId', message: 'Unknown segment' }]);
    if (b.eventAudience && !(await row(tx, sql`select 1 from marketing_event where id = ${b.eventAudience.eventId} and deleted_at is null`))) throw badRequest('Pick an event', [{ field: 'eventAudience', message: 'Unknown event' }]);
  }

  async create(ctx: RequestContext, body: unknown) {
    const b = parse(BroadcastInput, body);
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.checkAudienceSource(tx, b);
      return (await row<{ id: string }>(tx, sql`insert into broadcast (tenant_id, name, channel, segment_id, event_audience, best_time, template, schedule, variables, scheduled_at, created_by) values (${ctx.tenantId}, ${b.name}, ${b.channel}, ${b.segmentId ?? null}, ${b.eventAudience ? JSON.stringify(b.eventAudience) : null}::jsonb, ${b.bestTime}, ${JSON.stringify(b.template)}::jsonb, ${JSON.stringify(b.schedule)}::jsonb, ${JSON.stringify(b.variables)}::jsonb, ${b.scheduledAt ?? null}, ${ctx.memberId}) returning id`))!;
    });
  }

  /** Edits a draft in place (the composer's "Save draft"). */
  async update(ctx: RequestContext, id: string, body: unknown) {
    const b = parse(BroadcastInput, body);
    return this.db.withTenantTx(ctx, async (tx) => {
      await this.checkAudienceSource(tx, b);
      const r = await tx.execute(sql`update broadcast set name = ${b.name}, channel = ${b.channel}, segment_id = ${b.segmentId ?? null}, event_audience = ${b.eventAudience ? JSON.stringify(b.eventAudience) : null}::jsonb, best_time = ${b.bestTime},
        template = ${JSON.stringify(b.template)}::jsonb, schedule = ${JSON.stringify(b.schedule)}::jsonb,
        variables = ${JSON.stringify(b.variables)}::jsonb, scheduled_at = ${b.scheduledAt ?? null}, updated_at = now() where id = ${id} and tenant_id = ${ctx.tenantId} and status = 'draft'`);
      if (!r.rowCount) throw conflict('Only a draft can be edited');
      return { id };
    });
  }

  /** One broadcast with its audience's name and size, for the composer. */
  async detail(ctx: RequestContext, id: string) {
    const b = await this.db.withTenantTx(ctx, (tx) => row<Record<string, unknown>>(tx, sql`select b.id, b.name, b.channel, b.status, b.template, b.schedule, b.variables, b.best_time as "bestTime", b.event_audience as "eventAudience", b.scheduled_at as "scheduledAt", b.updated_at as "updatedAt", b.segment_id as "segmentId", s.name as "segmentName", s.member_count as "segmentMembers",
      (select e.name from marketing_event e where e.id::text = b.event_audience->>'eventId') as "eventName"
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

  /** The people of an event with the given attendance status, as the audience query's member rows. */
  private async eventMembers(tx: Tx, tenantId: string, a: EventAudience) {
    const status = {
      registered: sql`r.status not in ('cancelled', 'declined', 'waitlist')`,
      confirmed: sql`r.status in ('confirmed', 'attended')`,
      checked_in: sql`(r.status = 'attended' or r.checked_in_at is not null)`,
      no_show: sql`(r.status in ('registered', 'confirmed') and r.checked_in_at is null and e.starts_at is not null and e.starts_at <= now())`,
    }[a.status];
    return rows<Member>(tx, sql`select distinct on (p.id) p.id, p.phones, p.emails, true as contactable, null::text as exclusion_reason
      from event_registration r join marketing_event e on e.id = r.event_id join person p on p.id = r.person_id
      where r.event_id = ${a.eventId} and r.tenant_id = ${tenantId} and r.deleted_at is null and p.deleted_at is null and ${status}`);
  }

  /** Who would receive it: contactable members with a usable address that have not opted out of this channel, minus people already at the frequency cap. */
  private async audience(tx: Tx, tenantId: string, b: BroadcastRow): Promise<{ audience: Audience; excluded: Record<string, number> }> {
    const excluded: Record<string, number> = {};
    const bump = (k: string) => { excluded[k] = (excluded[k] ?? 0) + 1; };
    let members: Member[];
    let recheck: boolean;
    if (b.event_audience) {
      members = await this.eventMembers(tx, tenantId, b.event_audience);
      recheck = true;
    } else {
      members = await rows<Member>(tx, sql`select p.id, p.phones, p.emails, m.contactable, m.exclusion_reason from segment_member m join person p on p.id = m.record_id
        where m.segment_id = ${b.segment_id} and m.tenant_id = ${tenantId} and p.deleted_at is null`);
      // The stored flag was computed for the segment's own channel; this send is on another, so ask the consent layer again.
      const segChannel = (await row<{ channel: string | null }>(tx, sql`select rules->>'channel' as channel from segment where id = ${b.segment_id}`))?.channel ?? 'email';
      recheck = segChannel !== b.channel;
    }
    if (recheck) {
      for (const m of members) {
        const d = await this.consent.canContact(tx, tenantId, { personId: m.id, channel: b.channel, purpose: 'marketing' });
        m.contactable = d.allowed;
        m.exclusion_reason = d.allowed ? null : (d.reason ?? 'no_consent');
      }
    }
    const addressOf = (m: Member) => (b.channel === 'email' ? primaryEmail(m.emails) : primaryPhone(m.phones));
    const addresses = members.map(addressOf).filter((a): a is string => !!a);
    const blocked = b.channel === 'email'
      ? new Set((await rows<{ email: string }>(tx, sql`select email from email_suppression where tenant_id = ${tenantId} and email in (select x from jsonb_array_elements_text(${JSON.stringify(addresses)}::jsonb) x)`)).map((o) => o.email))
      : new Set((await rows<{ phone: string }>(tx, sql`select phone from marketing_optout where tenant_id = ${tenantId} and channel = ${b.channel}`)).map((o) => o.phone));
    const audience: Audience = [];
    const seen = new Set<string>();
    for (const m of members) {
      if (!m.contactable) { bump(m.exclusion_reason ?? 'not_contactable'); continue; }
      const address = addressOf(m);
      if (!address) { bump(b.channel === 'email' ? 'no_email' : 'no_phone'); continue; }
      if (blocked.has(address)) { bump(b.channel === 'email' ? 'suppressed' : 'opted_out'); continue; }
      if (seen.has(address)) { bump(b.channel === 'email' ? 'duplicate_email' : 'duplicate_phone'); continue; }
      seen.add(address);
      audience.push({ personId: m.id, phone: address });
    }
    const { capped } = await this.gate.cappedPeople(tx, tenantId, audience.map((a) => a.personId));
    if (!capped.size) return { audience, excluded };
    const kept = audience.filter((a) => !capped.has(a.personId));
    excluded.frequency_cap = audience.length - kept.length;
    return { audience: kept, excluded };
  }

  /** Who a send on `channel` to this segment would reach, and who is left out and why (consent, DND, opt-outs, no phone). Shared with A/B tests. */
  audienceFor(tx: Tx, tenantId: string, segmentId: string, channel: 'whatsapp' | 'sms') {
    return this.audience(tx, tenantId, { segment_id: segmentId, channel } as BroadcastRow);
  }

  /** Price of one message per channel in the tenant currency; email has no per-message price. A price in another currency counts as 0. */
  private async unitPrices(ctx: RequestContext, currency: string): Promise<Unit> {
    const out: Unit = { whatsapp: 0, sms: 0, email: 0 };
    for (const ch of ['whatsapp', 'sms'] as const) {
      const r = await this.unitRate(ctx, ch);
      if (r.currencyCode === currency) out[ch] = r.unitMinor;
    }
    return out;
  }

  private async tenantCurrency(ctx: RequestContext): Promise<string> {
    return this.db.withTenantTx(ctx, async (tx) => (await row<{ default_currency: string }>(tx, sql`select default_currency from tenant where id = ${ctx.tenantId}`))!.default_currency);
  }

  /** This month's spend by budget channel, in the workspace currency (for Settings and the composer). */
  async monthlySpend(ctx: RequestContext): Promise<{ currencyCode: string; spent: Record<BudgetChannel, number> }> {
    const currencyCode = await this.tenantCurrency(ctx);
    const unit = await this.unitPrices(ctx, currencyCode);
    return this.db.withTenantTx(ctx, async (tx) => ({ currencyCode, spent: await this.gate.spend(tx, ctx.tenantId, unit, currencyCode) }));
  }

  /** Pre-send cost estimate in the tenant's currency (falls back to USD when no FX rate is stored), with the frequency cap and budget lines. */
  async estimate(ctx: RequestContext, id: string) {
    const b = await this.get(ctx, id);
    const unit = await this.unitPrices(ctx, await this.tenantCurrency(ctx));
    return this.db.withTenantTx(ctx, async (tx) => {
      const { audience, excluded } = await this.audience(tx, ctx.tenantId, b);
      const est = await this.estimateFor(tx, ctx, b, audience, excluded, unit);
      await tx.execute(sql`update broadcast set estimate = ${JSON.stringify(est)}::jsonb where id = ${id}`);
      return est;
    });
  }

  private async estimateFor(tx: Tx, ctx: RequestContext, b: BroadcastRow, audience: Audience, excluded: Record<string, number>, unit: Unit): Promise<BroadcastEstimate> {
    const currency = (await row<{ default_currency: string }>(tx, sql`select default_currency from tenant where id = ${ctx.tenantId}`))!.default_currency;
    const settings = await this.gate.settings(tx, ctx.tenantId);
    const overrides = b.channel === 'email' ? [] : await rows<{ calling_code: string; amount_minor: string; currency: string }>(tx, sql`select calling_code, amount_minor::text, currency from broadcast_rate where tenant_id = ${ctx.tenantId} and channel = ${b.channel}`);
    const fxRow = await row<{ rate: string | null }>(tx, sql`select kasuwa_fx_rate('USD', ${currency}, current_date)::text as rate`).catch(() => null);
    const fx = fxRow?.rate ? Number(fxRow.rate) : currency === 'USD' ? 1 : null;
    const parts = b.channel === 'sms' ? smsSegments(String(b.template.body ?? '')) : 1;
    const byCode = new Map<string, number>();
    if (b.channel !== 'email') for (const a of audience) byCode.set(callingCodeOf(a.phone), (byCode.get(callingCodeOf(a.phone)) ?? 0) + 1);
    let totalMinor = 0;
    const rate = b.channel === 'email' ? null : DEFAULT_RATES_USD[b.channel];
    const breakdown = [...byCode.entries()].map(([code, count]) => {
      const o = overrides.find((x) => x.calling_code === code);
      // Overrides are stored in a currency; assume the tenant currency unless FX data says otherwise.
      const usd = rate![code in rate! ? code : 'default']!;
      const unitMinor = o ? Number(o.amount_minor) : fx === null ? usd * 100 : usd * fx * 100;
      const sub = Math.round(unitMinor * count * parts);
      totalMinor += sub;
      return { callingCode: code, recipients: count, unitMinor: Math.round(unitMinor * 10000) / 10000, subtotalMinor: String(sub) };
    });
    const inSegment = b.event_audience
      ? (await this.eventMembers(tx, ctx.tenantId, b.event_audience)).length
      : (await row<{ n: number }>(tx, sql`select count(*)::int n from segment_member where segment_id = ${b.segment_id} and tenant_id = ${ctx.tenantId}`))?.n ?? 0;
    const currencyCode = fx === null && !overrides.length && b.channel !== 'email' ? 'USD' : currency;
    // The budget is in the workspace currency, so a USD fallback estimate cannot be compared with it.
    const budgetMinor = settings.budgets[b.channel];
    let budget: BroadcastEstimate['budget'] = null;
    if (budgetMinor && currencyCode === currency) {
      const spent = await this.gate.spend(tx, ctx.tenantId, unit, currency);
      budget = { channel: b.channel, currencyCode, ...budgetLine(Number(budgetMinor), spent[b.channel], totalMinor) };
    }
    return {
      recipients: audience.length, inSegment, excluded, messageParts: parts, currencyCode, totalMinor: String(totalMinor), breakdown,
      approximate: b.channel !== 'email', fxMissing: fx === null && currency !== 'USD' && b.channel !== 'email', frequencyCap: { enabled: settings.frequencyCapEnabled, max: settings.frequencyCapMax }, budget, ...this.integrationStatus(),
    };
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

  /**
   * Gives each queued delivery its own start time: the person's best read hour (from at least 3 reads of their own), else the audience's
   * best hour, within 24 h of `from`. Quiet hours still apply when the message goes out. People with no read history anywhere go at `from`.
   */
  private async scheduleBestTimes(tx: Tx, tenantId: string, broadcastId: string, audience: Audience, from: Date): Promise<{ personal: number; segment: number; none: number }> {
    const tz = (await row<{ tz: string | null }>(tx, sql`select default_timezone as tz from compliance_settings where tenant_id = ${tenantId}`).catch(() => null))?.tz ?? 'Africa/Lagos';
    const reads = await rows<{ person_id: string; h: number }>(tx, sql`select c.person_id, extract(hour from m.read_at at time zone ${tz})::int h from chat_message m join conversation c on c.id = m.conversation_id
      where m.tenant_id = ${tenantId} and m.direction = 'OUT' and m.read_at is not null and c.person_id in (select x::uuid from jsonb_array_elements_text(${JSON.stringify(audience.map((a) => a.personId))}::jsonb) x)`);
    const by = new Map<string, number[]>();
    for (const r of reads) by.set(r.person_id, [...(by.get(r.person_id) ?? []), r.h]);
    const segmentHour = bestHour(reads.map((r) => r.h), 1, null);
    const groups = new Map<string, string[]>();
    const out = { personal: 0, segment: 0, none: 0 };
    for (const a of audience) {
      const mine = by.get(a.personId) ?? [];
      const hour = bestHour(mine, 3, segmentHour);
      if (hour === null) { out.none++; continue; }
      if (mine.length >= 3) out.personal++; else out.segment++;
      const at = nextAtHour(hour, from, tz).toISOString();
      groups.set(at, [...(groups.get(at) ?? []), a.personId]);
    }
    for (const [at, ids] of groups) {
      await tx.execute(sql`update broadcast_delivery set not_before = ${at} where broadcast_id = ${broadcastId} and status = 'queued' and person_id in (select x::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) x)`);
    }
    return out;
  }

  /** Freezes the audience into delivery rows and starts (or schedules) sending. Needs the channel layer (email goes through the campaign mailer). */
  async start(ctx: RequestContext, id: string, at?: Date, opts: { overBudgetConfirmed?: boolean } = {}) {
    const pre = await this.get(ctx, id);
    if (pre.channel !== 'email' && !this.channels.configured) throw conflict('The messaging channel layer is not configured yet, so broadcasts cannot be sent');
    const unit = await this.unitPrices(ctx, await this.tenantCurrency(ctx));
    const result = await this.db.withTenantTx(ctx, async (tx) => {
      const b = await row<BroadcastRow>(tx, sql`select * from broadcast where id = ${id} and tenant_id = ${ctx.tenantId} for update`);
      if (!b) throw notFound('Broadcast not found');
      if (b.status !== 'draft') throw conflict(`The broadcast is already ${b.status}`);
      const { audience, excluded } = await this.audience(tx, ctx.tenantId, b);
      if (!audience.length) throw badRequest('Nobody in this audience can be messaged on this channel', Object.entries(excluded).map(([field, n]) => ({ field, message: `${n} excluded` })));
      if (b.channel === 'email') {
        // The composer's value wins, then the workspace's default sender, then the deployment's address.
        const sender = await defaultSender(tx, ctx.tenantId);
        const from = b.template.fromEmail?.trim() || sender.email || process.env.MARKETING_FROM_EMAIL?.trim();
        if (!from) throw badRequest('Set a default sender in Settings → Marketing', [{ field: 'template.fromEmail', message: 'no_sender' }]);
        const fromName = b.template.fromEmail?.trim() ? b.template.fromName : b.template.fromName || sender.name || undefined;
        await tx.execute(sql`insert into message_campaign (tenant_id, name, subject, body_html, from_email, from_name, broadcast_id) values (${ctx.tenantId}, ${b.name}, ${b.template.subject ?? ''}, ${b.template.html ?? ''}, ${from.trim().toLowerCase()}, ${fromName ?? null}, ${id})`);
      }
      const est = await this.estimateFor(tx, ctx, b, audience, excluded, unit);
      for (let i = 0; i < audience.length; i += 500) {
        await tx.execute(sql`insert into broadcast_delivery (tenant_id, broadcast_id, person_id, phone) select ${ctx.tenantId}, ${id}, (x->>'personId')::uuid, x->>'phone' from jsonb_array_elements(${JSON.stringify(audience.slice(i, i + 500))}::jsonb) x on conflict do nothing`);
      }
      const now = !at || at.getTime() <= Date.now();
      const best = b.best_time ? await this.scheduleBestTimes(tx, ctx.tenantId, id, audience, now ? new Date() : at!) : null;
      await tx.execute(sql`update broadcast set status = ${now ? 'sending' : 'scheduled'}, scheduled_at = ${(at ?? new Date()).toISOString()}, estimate = ${JSON.stringify(est)}::jsonb where id = ${id}`);
      return { status: now ? 'sending' : 'scheduled', recipients: audience.length, excluded, bestTime: best, over: est.budget?.over ? est.budget : null };
    });
    // Going over a monthly budget never blocks a send, but the decision is on the record.
    if (result.over) await this.audit?.log(ctx, 'marketing.budget_exceeded', { object: 'broadcast', recordId: id, payload: { channel: result.over.channel, budgetMinor: result.over.budgetMinor, spentMinor: result.over.spentMinor, thisSendMinor: result.over.thisSendMinor, confirmed: !!opts.overBudgetConfirmed } });
    const { over: _over, ...rest } = result;
    return { ...rest, overBudget: !!result.over };
  }

  async cancel(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`update broadcast set status = 'cancelled' where id = ${id} and tenant_id = ${ctx.tenantId} and status in ('scheduled', 'sending')`);
      if (!r.rowCount) throw conflict('Only scheduled or sending broadcasts can be cancelled');
      await tx.execute(sql`update broadcast_delivery set status = 'skipped', reason = 'cancelled' where broadcast_id = ${id} and status = 'queued'`);
    });
  }

  /** Cron (every minute). Re-checks opt-out, consent and the frequency cap per message, so a STOP that arrives mid-send is honoured immediately. */
  async sendTick(tenantId: string): Promise<{ sent: number; skipped: number; failed: number; deferred: number }> {
    const ctx = systemContext(tenantId);
    const out = { sent: 0, skipped: 0, failed: 0, deferred: 0 };
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update broadcast set status = 'sending' where tenant_id = ${tenantId} and status = 'scheduled' and scheduled_at <= now()`));
    const live = await this.db.withTenantTx(ctx, (tx) => rows<BroadcastRow>(tx, sql`select * from broadcast where tenant_id = ${tenantId} and status = 'sending'`));
    for (const b of live) {
      const campaignId = b.channel === 'email' ? (await this.db.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`select id from message_campaign where broadcast_id = ${b.id}`)))?.id ?? null : null;
      const batch = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; person_id: string; phone: string }>(tx, sql`select id, person_id, phone from broadcast_delivery
        where broadcast_id = ${b.id} and status = 'queued' and (not_before is null or not_before <= now()) order by id limit ${Math.max(10, b.schedule?.perMinute ?? BATCH)} for update skip locked`));
      for (const d of batch) {
        const set = (status: string, reason: string | null, extra: { messageId?: string; notBefore?: Date } = {}) => this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update broadcast_delivery set status = ${status}, reason = ${reason}, provider_message_id = ${extra.messageId ?? null}, not_before = ${extra.notBefore?.toISOString() ?? null}, sent_at = ${status === 'sent' ? sql`now()` : sql`null`} where id = ${d.id} and status = 'queued'`));
        try {
          const blocked = await this.db.withTenantTx(ctx, (tx) => b.channel === 'email'
            ? row(tx, sql`select 1 from email_suppression where tenant_id = ${tenantId} and email = ${d.phone}`)
            : row(tx, sql`select 1 from marketing_optout where tenant_id = ${tenantId} and channel = ${b.channel} and phone = ${d.phone}`));
          if (blocked) { await set('skipped', b.channel === 'email' ? 'suppressed' : 'opted_out'); out.skipped++; continue; }
          const decision = await this.db.withTenantTx(ctx, (tx) => this.gate.check(tx, tenantId, this.consent, { personId: d.person_id, channel: b.channel, purpose: 'marketing' }));
          if (!decision.allowed) {
            if ((decision.reason === 'quiet_hours' || decision.reason === 'blocked_day') && decision.retryAt) {
              await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update broadcast_delivery set not_before = ${decision.retryAt!.toISOString()}, reason = ${decision.reason!} where id = ${d.id}`));
              out.deferred++;
              continue;
            }
            // A broadcast is a one-off: someone at the frequency cap is left out rather than held for days.
            await set('skipped', decision.reason ?? 'no_consent');
            out.skipped++;
            continue;
          }
          let messageId: string;
          if (b.channel === 'email') {
            if (!this.campaigns || !campaignId) throw new Error('email_not_configured');
            const r = await this.campaigns.sendForBroadcast(ctx, campaignId, { email: d.phone, personId: d.person_id });
            if (r.status === 'suppressed') { await set('skipped', 'suppressed', { messageId: r.deliveryId }); out.skipped++; continue; }
            if (!r.ok) { await set('failed', (r.error ?? 'send failed').slice(0, 200), { messageId: r.deliveryId }); out.failed++; continue; }
            messageId = r.deliveryId;
          } else {
            const mergeCtx = await this.mergeContext(ctx, d.person_id);
            const t = b.template;
            const res = await this.channels.send(tenantId, {
              channel: b.channel, to: d.phone, personId: d.person_id,
              ...(b.channel === 'whatsapp' && t.name ? { template: { name: t.name, language: t.language ?? 'en', params: (t.params ?? []).map((p) => renderMergeFields(p, mergeCtx)) } } : { text: renderMergeFields(t.body ?? '', mergeCtx) }),
            });
            messageId = res.messageId;
          }
          await set('sent', null, { messageId });
          if (d.person_id) await this.db.withTenantTx(ctx, (tx) => this.gate.record(tx, tenantId, { personId: d.person_id, channel: b.channel, source: 'broadcast', sourceId: b.id }));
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

  /**
   * "Send a test to my WhatsApp": the message, merge fields filled from a sample contact, to the signed-in member's own profile phone.
   * It goes straight to the channel, so it is never counted in results, the frequency cap or the budget.
   */
  async testSend(ctx: RequestContext, body: unknown): Promise<{ sent: true; to: string }> {
    const b = parse(TestSendInput, body);
    const user = await this.db.withGlobalTx((tx) => row<{ phone: string | null }>(tx, sql`select phone from "user" where id = ${ctx.userId}`));
    const to = user?.phone ? normalisePhone(user.phone) : null;
    if (!to) throw badRequest('Add your phone number', [{ field: 'phone', message: 'no_phone' }]);
    if (!this.channels.configured) throw conflict('The messaging channel layer is not configured yet, so tests cannot be sent');
    const sample = b.personId ? await this.mergeContext(ctx, b.personId) : {};
    const mergeCtx = Object.keys(sample).length ? { ...sample, ...(b.extra ?? {}) } : { person: { name: { firstName: 'Ngozi', lastName: 'Okonkwo' }, jobTitle: 'Owner', city: 'Lagos' }, ...(b.extra ?? {}) };
    await this.channels.send(ctx.tenantId, {
      channel: b.channel, to,
      ...(b.template ? { template: { name: b.template.name, language: b.template.language, params: b.template.params.map((p) => renderMergeFields(p, mergeCtx)) } } : { text: renderMergeFields(b.text ?? '', mergeCtx) }),
    });
    return { sent: true, to: `+${to.slice(0, 3)}…${to.slice(-2)}` };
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

type Member = { id: string; phones: Record<string, unknown> | null; emails: Record<string, unknown> | null; contactable: boolean; exclusion_reason: string | null };
