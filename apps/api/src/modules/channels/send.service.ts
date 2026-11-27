import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { RedisService } from '../../core/redis/redis.module';
import type { RequestContext } from '../../core/request-context/request-context';
import { ConversationsService, type ConvRow, type MsgRow } from '../inbox/conversations.service';
import { ChannelAccountsService } from './accounts.service';
import { smsSegments } from './costs';
import {
  CONSENT_PORT, consentFallback, type ChannelEstimate, type ChannelEstimateRequest, type ChannelSendPort, type ChannelSendRequest, type ChannelSendResult, type ChannelTemplateInfo, type ConsentPort,
} from './ports';
import { countryOf, normalizePhone } from './phone';
import { ChannelSendError, type ChannelDriver, type ChannelKind, type DriverAccount, type Money, type OutboundMessage } from './spi';

type AccRow = { id: string; kind: ChannelKind; provider: string; identifier: string | null; credentials_enc: string | null; config: Record<string, unknown>; programme_id: string | null; priority: number; status: string };

type Target = { conv: ConvRow | null; address: string; personId: string | null };

export type SentObserver = (e: { ctx: RequestContext; conv: ConvRow; message: MsgRow; channel: ChannelKind }) => Promise<void>;

/** Renders `{{1}}`-style template parameters into the template body for display in the thread. */
export function renderTemplateBody(components: unknown, variables: string[]): string {
  const body = Array.isArray(components) ? (components as { type?: string; text?: string }[]).find((c) => String(c.type).toUpperCase() === 'BODY') : undefined;
  return (body?.text ?? '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => variables[Number(n) - 1] ?? '');
}

const kindFor = (r: ChannelSendRequest): string => (r.template ? 'TEMPLATE' : r.interactive ? 'INTERACTIVE' : r.media?.length ? 'MEDIA' : 'TEXT');

@Injectable()
export class ChannelSendService implements ChannelSendPort {
  private readonly log = new Logger(ChannelSendService.name);
  private readonly observers: SentObserver[] = [];
  /** `CHANNEL_SEND_PORT` is bound to this class; consent is looked up lazily so wave 5 can bind it after module init. */
  constructor(
    private readonly db: DbService,
    private readonly accounts: ChannelAccountsService,
    private readonly convs: ConversationsService,
    private readonly outbox: OutboxService,
    private readonly redis: RedisService,
    @Optional() @Inject(CONSENT_PORT) private readonly consent?: ConsentPort,
  ) {}

  onSent(cb: SentObserver): void {
    this.observers.push(cb);
  }

  private blocked(reason: Extract<ChannelSendResult, { status: 'BLOCKED' }>['reason'], detail: string): ChannelSendResult {
    return { status: 'BLOCKED', reason, detail };
  }

  // ---- target and account resolution -------------------------------------------------------------------------------

  private async resolveTarget(tx: Tx, req: ChannelSendRequest): Promise<Target | ChannelSendResult> {
    let conv: ConvRow | null = null;
    if (req.conversationId) conv = await this.convs.rowOf(tx, req.conversationId);
    let personId = req.personId ?? conv?.person_id ?? null;
    let address = req.to ?? conv?.contact_address ?? null;
    if (!address && personId) {
      const p = await row<{ phone: string | null; email: string | null }>(tx, sql`select phones->>'primaryPhoneNumber' as phone, emails->>'primaryEmail' as email from person where id = ${personId} and deleted_at is null`);
      if (p && (req.channel === 'SMS' || req.channel === 'WHATSAPP') && p.phone) {
        const calling = await row<{ c: string | null }>(tx, sql`select phones->>'primaryPhoneCallingCode' as c from person where id = ${personId}`);
        address = normalizePhone(`${calling?.c && !p.phone.startsWith('+') && !p.phone.startsWith('0') ? calling.c : ''}${p.phone}`);
      }
    }
    if (!address) return this.blocked('NO_RECIPIENT', 'No phone number or handle to send to');
    if (req.channel === 'SMS' || req.channel === 'WHATSAPP') {
      const e164 = normalizePhone(address);
      if (!e164) return this.blocked('INVALID', `"${address}" is not a valid phone number`);
      address = e164;
    }
    if (!conv) {
      const key = address;
      conv = (await row<ConvRow>(tx, sql`select * from conversation where external_key = ${key} and channel = ${req.channel} and status <> 'DONE' and deleted_at is null order by last_message_at desc nulls last limit 1`)) ?? null;
      if (conv && !personId) personId = conv.person_id;
    }
    if (!personId) personId = await this.convs.matchPerson(tx, address);
    return { conv, address, personId };
  }

  private async pickAccounts(tx: Tx, req: ChannelSendRequest, conv: ConvRow | null, address: string): Promise<{ acct: AccRow; driver: ChannelDriver }[]> {
    const pinned = req.channelAccountId ?? conv?.channel_account_id ?? null;
    const route = req.purpose === 'marketing' ? 'PROMOTIONAL' : 'TRANSACTIONAL';
    const all = await rows<AccRow>(tx, sql`select id, kind, provider, identifier, credentials_enc, config, programme_id, priority, status from channel_account
      where kind = ${req.channel} and status = 'ACTIVE' and deleted_at is null ${pinned ? sql`and id = ${pinned}` : sql``} order by priority, created_at`);
    const usable = all.filter((a) => {
      const routes = a.config.routes as string[] | undefined;
      return pinned || !routes || routes.includes(route);
    });
    const withDrivers = usable.flatMap((acct) => {
      const driver = this.accounts.drivers.get(acct.kind, acct.provider);
      return driver ? [{ acct, driver }] : [];
    });
    if (req.channel !== 'SMS' || withDrivers.length < 2 || pinned) return withDrivers;
    // Least-cost routing: cheapest estimate for the destination country first; priority breaks ties (the sort is stable).
    const country = countryOf(address);
    const segments = req.text ? smsSegments(req.text) : 1;
    return [...withDrivers].sort((a, b) => a.driver.estimateCost(country, { segments }).micros - b.driver.estimateCost(country, { segments }).micros);
  }

  // ---- send ---------------------------------------------------------------------------------------------------------

  async send(ctx: RequestContext, req: ChannelSendRequest): Promise<ChannelSendResult> {
    const idemKey = req.idempotencyKey ? `kasuwa:chsend:${ctx.tenantId}:${req.idempotencyKey}` : null;
    if (idemKey) {
      const prior = await this.redis.client.get(idemKey);
      if (prior === 'pending') return this.blocked('INVALID', 'Duplicate request in progress');
      if (prior) return JSON.parse(prior) as ChannelSendResult;
      if (!(await this.redis.client.set(idemKey, 'pending', 'EX', 300, 'NX'))) return this.blocked('INVALID', 'Duplicate request in progress');
    }
    let result: ChannelSendResult;
    try {
      result = await this.sendInner(ctx, req);
    } catch (e) {
      if (idemKey) await this.redis.client.del(idemKey);
      throw e;
    }
    if (idemKey) {
      if (result.status === 'SENT') await this.redis.client.set(idemKey, JSON.stringify(result), 'EX', 86_400);
      else await this.redis.client.del(idemKey);
    }
    return result;
  }

  private async sendInner(ctx: RequestContext, req: ChannelSendRequest): Promise<ChannelSendResult> {
    if (!req.text && !req.template && !req.media?.length && !req.interactive) return this.blocked('INVALID', 'Nothing to send');

    // Phase 1: decide and persist the queued message.
    const plan = await this.db.withTenantTx(ctx, async (tx) => {
      const target = await this.resolveTarget(tx, req);
      if ('status' in target) return target;
      const decision = await (this.consent ?? consentFallback).canContact(ctx, { personId: target.personId, channel: req.channel.toLowerCase(), purpose: req.purpose, address: target.address });
      if (!decision.allowed) return this.blocked('NO_CONSENT', decision.reason ?? 'The contact has not consented to this channel');
      const candidates = await this.pickAccounts(tx, req, target.conv, target.address);
      if (!candidates.length) return this.blocked('NO_CHANNEL', `No active ${req.channel} channel is configured for this send`);
      const caps = candidates[0]!.driver.capabilities;
      if (req.text && req.text.length > caps.maxTextLength) return this.blocked('INVALID', `Text exceeds ${caps.maxTextLength} characters for ${req.channel}`);
      if (req.template && !caps.templates) return this.blocked('INVALID', `${req.channel} does not support templates`);
      if (req.interactive && !caps.interactive) return this.blocked('INVALID', `${req.channel} does not support interactive messages`);

      let templateBody: string | null = null;
      let template: { name: string; language: string; variables: string[] } | undefined;
      if (req.template) {
        const lang = req.template.language;
        const t = await row<{ name: string; language: string; status: string; components: unknown; channel_account_id: string }>(tx, sql`
          select * from channel_template where channel_account_id = ${candidates[0]!.acct.id} and name = ${req.template.name} ${lang ? sql`and language = ${lang}` : sql``}
          order by (status = 'APPROVED') desc, language limit 1`);
        if (!t || t.status !== 'APPROVED') return this.blocked('TEMPLATE_NOT_APPROVED', `Template "${req.template.name}" is not approved for this number`);
        template = { name: t.name, language: t.language, variables: req.template.variables ?? [] };
        templateBody = renderTemplateBody(t.components, template.variables);
      } else if (caps.sessionWindowHours !== null) {
        const open = target.conv ? this.convs.windowOpen(target.conv) : false;
        if (!open) return this.blocked('OUTSIDE_WINDOW', `The ${caps.sessionWindowHours}-hour reply window is closed: send an approved template instead`);
      }

      const sender = req.sender ?? (ctx.memberId ? { type: 'AGENT' as const, memberId: ctx.memberId } : { type: 'SYSTEM' as const });
      const { conv } = target.conv
        ? { conv: target.conv }
        : await this.convs.findOrCreate(tx, ctx, {
            channel: req.channel, accountId: candidates[0]!.acct.id, programmeId: candidates[0]!.acct.programme_id, address: target.address, key: target.address,
            personId: target.personId, assigneeId: sender.type === 'AGENT' ? (sender.memberId ?? null) : null,
          });
      const body = req.text ?? templateBody ?? req.interactive?.body ?? req.media?.[0]?.caption ?? '';
      const msg = await this.convs.insertMessage(tx, ctx, conv, {
        direction: 'OUT', senderType: sender.type, kind: kindFor(req), body, status: 'QUEUED', templateName: template?.name ?? null, senderMemberId: sender.memberId ?? null,
        media: req.media ?? null, interactive: req.interactive ?? null,
      });
      return { conv, msg, candidates, target, template };
    });
    if ('status' in plan) return plan;

    // Phase 2: call the provider outside any transaction (a slow carrier must not hold a connection).
    const { conv, msg, candidates, target, template } = plan;
    const clientRef = msg.id;
    const route: 'TRANSACTIONAL' | 'PROMOTIONAL' = req.purpose === 'marketing' ? 'PROMOTIONAL' : 'TRANSACTIONAL';
    const out: OutboundMessage = { to: target.address, text: req.text, template, media: req.media, interactive: req.interactive, route, clientRef };
    let used: { acct: AccRow; driver: ChannelDriver } | null = null;
    let externalId: string | null = null;
    let lastError = 'unknown error';
    for (const c of candidates) {
      try {
        const r = await c.driver.send(this.accounts.toDriverAccount(c.acct), out);
        used = c;
        externalId = r.externalId;
        break;
      } catch (e) {
        lastError = (e as Error).message;
        if (!(e instanceof ChannelSendError)) this.log.error(`driver ${c.acct.provider} threw: ${lastError}`);
      }
    }

    // Phase 3: record the outcome.
    const country = countryOf(target.address);
    const cost: Money | null = used ? used.driver.estimateCost(country, { template, category: req.purpose === 'marketing' ? 'MARKETING' : 'UTILITY', segments: req.text ? smsSegments(req.text) : 1 }) : null;
    const done = await this.db.withTenantTx(ctx, async (tx) => {
      const now = new Date();
      if (!used) {
        await tx.execute(sql`update chat_message set status = 'FAILED', error = ${lastError}, updated_at = now() where id = ${msg.id}`);
      } else {
        await tx.execute(sql`update chat_message set status = 'SENT', external_id = ${externalId}, channel_account_id = ${used.acct.id}, cost = ${JSON.stringify(cost)}::jsonb, sent_at = ${now.toISOString()}, updated_at = now() where id = ${msg.id}`);
      }
      const fresh = (await row<MsgRow>(tx, sql`select * from chat_message where id = ${msg.id}`))!;
      const agent = (req.sender?.type ?? (ctx.memberId ? 'AGENT' : 'SYSTEM')) === 'AGENT';
      await tx.execute(sql`update conversation set last_message_at = ${now.toISOString()}, last_message_preview = ${(fresh.body ?? '').slice(0, 140)}, updated_at = now(),
          status = case when status = 'SNOOZED' then 'OPEN' else status end, snoozed_until = null,
          first_responded_at = case when ${agent && !!used} and first_responded_at is null then ${now.toISOString()}::timestamptz else first_responded_at end,
          next_response_due_at = case when ${agent && !!used} then null else next_response_due_at end,
          sla_breached = case when ${agent && !!used} then false else sla_breached end,
          unread_count = case when ${agent} then 0 else unread_count end
        where id = ${conv.id}`);
      const c2 = (await row<ConvRow>(tx, sql`select * from conversation where id = ${conv.id}`))!;
      if (used) {
        await this.convs.timelineMessage(tx, ctx, c2, 'message.sent', fresh);
        await this.outbox.emit(tx, ctx, { type: 'message.sent', object: 'chatMessage', recordId: fresh.id, payload: { conversationId: c2.id, channel: req.channel, personId: c2.person_id, tag: req.tag ?? null, purpose: req.purpose, programmeId: c2.programme_id } });
      }
      return { fresh, c2 };
    });
    await this.convs.publish(ctx, done.c2, 'message', { messageId: done.fresh.id, direction: 'OUT', status: done.fresh.status });
    if (!used) return { status: 'FAILED', messageId: msg.id, conversationId: conv.id, reason: 'PROVIDER_ERROR', detail: lastError };
    for (const o of this.observers) await o({ ctx, conv: done.c2, message: done.fresh, channel: req.channel }).catch((e: Error) => this.log.warn(`send observer failed: ${e.message}`));
    return { status: 'SENT', messageId: done.fresh.id, conversationId: conv.id, externalId, provider: used.acct.provider, cost };
  }

  // ---- estimate and templates ---------------------------------------------------------------------------------------

  async estimate(ctx: RequestContext, req: ChannelEstimateRequest): Promise<ChannelEstimate> {
    const byCountry: Record<string, number> = { ...(req.countries ?? {}) };
    for (const r of req.recipients ?? []) {
      const e = normalizePhone(r) ?? r;
      byCountry[countryOf(e)] = (byCountry[countryOf(e)] ?? 0) + 1;
    }
    const { driver, category } = await this.db.withTenantTx(ctx, async (tx) => {
      const acc = await row<AccRow>(tx, sql`select id, kind, provider, identifier, credentials_enc, config, programme_id, priority, status from channel_account where kind = ${req.channel} and status = 'ACTIVE' and deleted_at is null order by priority limit 1`);
      const tpl = req.template ? await row<{ category: string }>(tx, sql`select category from channel_template where name = ${req.template.name} order by (status = 'APPROVED') desc limit 1`) : undefined;
      return { driver: acc ? this.accounts.drivers.get(acc.kind, acc.provider) : undefined, category: req.category ?? tpl?.category ?? (req.template ? 'UTILITY' : 'MARKETING') };
    });
    if (!driver) throw new ChannelSendError(`No active ${req.channel} channel is configured`);
    const segments = req.text ? smsSegments(req.text) : 1;
    let total = 0;
    let messages = 0;
    const out: ChannelEstimate['byCountry'] = {};
    for (const [country, n] of Object.entries(byCountry)) {
      const unit = driver.estimateCost(country, { category, segments, template: req.template ? { name: req.template.name, language: req.template.language ?? 'en', variables: [] } : undefined });
      out[country] = { messages: n, cost: { currency: unit.currency, micros: unit.micros * n } };
      total += unit.micros * n;
      messages += n;
    }
    return { total: { currency: 'USD', micros: total }, messages, byCountry: out };
  }

  async listTemplates(ctx: RequestContext, q: { channel: ChannelKind; status?: string; channelAccountId?: string }): Promise<ChannelTemplateInfo[]> {
    return this.accounts.listTemplates(ctx, { channel: q.channel, status: q.status, accountId: q.channelAccountId });
  }
}
