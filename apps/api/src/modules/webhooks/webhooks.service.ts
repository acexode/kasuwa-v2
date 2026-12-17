import { randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row, rows, toIso } from '../../core/db/db.service';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { OnKasuwaEvent } from '../../core/events/on-event.decorator';
import type { KasuwaEvent } from '../../core/events/events.types';
import { badRequest, notFound } from '../../core/http/problem';
import { parsePublicUrl, safeFetch } from '../../core/http/ssrf';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { WorkflowQueues } from '../workflows/queues';
import { textArray } from '../workflows/sql';
import { attemptDelivery, buildTestPayload, matchesPattern, newDelivery, TEST_EVENT_TYPE, TEST_TIMEOUT_MS, type Delivery, type Sender } from './delivery';

export function assertPublicUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw badRequest('Invalid URL', [{ field: 'url', message: 'Must be a valid URL' }]); }
  try { parsePublicUrl(raw); } catch { throw badRequest('URL not allowed', [{ field: 'url', message: 'Must be a public http(s) address' }]); }
  return u;
}

type HookRow = { id: string; url: string; event_patterns: string[]; secret_enc: string; is_active: boolean; description: string | null };
type DeliveryRow = { id: string; webhook_id: string; event_type: string; payload: unknown; status: Delivery['status']; attempts: number; next_attempt_at: unknown; log: Delivery['log']; created_at: unknown };

const hookDto = (h: HookRow) => ({ id: h.id, url: h.url, eventPatterns: h.event_patterns, isActive: h.is_active, description: h.description });
const deliveryDto = (d: DeliveryRow) => ({ id: d.id, eventType: d.event_type, status: d.status, attempts: d.attempts, nextAttemptAt: d.next_attempt_at ? toIso(d.next_attempt_at) : null, createdAt: toIso(d.created_at), isTest: d.event_type === TEST_EVENT_TYPE, log: d.log });

@Injectable()
export class WebhooksService {
  private readonly log = new Logger(WebhooksService.name);
  constructor(
    private readonly dbs: DbService,
    private readonly crypto: EncryptionService,
    private readonly queues: WorkflowQueues,
  ) {}

  /** Every outbound request goes through the URL safety check first, then a plain fetch without redirects. */
  sender: Sender = async (url, headers, body, timeoutMs) => {
    // DNS is resolved and vetted at send time, so a hostname that later points inward is refused too.
    const res = await safeFetch(url, { method: 'POST', headers, body, timeoutMs }).catch((e: unknown) => {
      if (e instanceof Error && /private|must be http|Invalid URL|credentials/.test(e.message)) throw new Error('URL not allowed: must be a public http(s) address');
      throw e;
    });
    return { status: res.status };
  };

  async list(ctx: RequestContext) {
    return this.dbs.withTenantTx(ctx, async (tx) => (await rows<HookRow>(tx, sql`select * from webhook order by created_at desc`)).map(hookDto));
  }

  /** The signing secret is returned once, on creation. */
  async create(ctx: RequestContext, input: { url: string; eventPatterns: string[]; isActive?: boolean; description?: string }) {
    assertPublicUrl(input.url);
    if (!input.eventPatterns.length) throw badRequest('At least one event pattern is required', [{ field: 'eventPatterns', message: 'Required' }]);
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const id = uuidv7();
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`insert into webhook (id, tenant_id, url, event_patterns, secret_enc, is_active, description)
      values (${id}, ${ctx.tenantId}, ${input.url}, ${textArray(input.eventPatterns)}, ${this.crypto.encrypt(secret)}, ${input.isActive ?? true}, ${input.description ?? null})`));
    return { id, url: input.url, eventPatterns: input.eventPatterns, isActive: input.isActive ?? true, secret };
  }

  async update(ctx: RequestContext, id: string, input: { url?: string; eventPatterns?: string[]; isActive?: boolean; description?: string }) {
    if (input.url) assertPublicUrl(input.url);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const r = await row<HookRow>(tx, sql`update webhook set url = coalesce(${input.url ?? null}, url), event_patterns = coalesce(${input.eventPatterns ? textArray(input.eventPatterns) : null}, event_patterns),
        is_active = coalesce(${input.isActive ?? null}, is_active), description = coalesce(${input.description ?? null}, description), updated_at = now() where id = ${id} returning *`);
      if (!r) throw notFound('Webhook not found');
      return hookDto(r);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`delete from webhook where id = ${id}`));
  }

  async deliveries(ctx: RequestContext, webhookId: string) {
    return this.dbs.withTenantTx(ctx, async (tx) => (await rows<DeliveryRow>(tx, sql`select * from webhook_delivery where webhook_id = ${webhookId} order by created_at desc limit 100`)).map(deliveryDto));
  }

  /** New delivery with the same payload; the original log stays untouched. */
  async replay(ctx: RequestContext, deliveryId: string) {
    const created = await this.dbs.withTenantTx(ctx, async (tx) => {
      const d = await row<DeliveryRow>(tx, sql`select * from webhook_delivery where id = ${deliveryId}`);
      if (!d) throw notFound('Delivery not found');
      const id = uuidv7();
      await tx.execute(sql`insert into webhook_delivery (id, tenant_id, webhook_id, event_type, payload, status, replay_of) values (${id}, ${ctx.tenantId}, ${d.webhook_id}, ${d.event_type}, ${JSON.stringify(d.payload)}::jsonb, 'PENDING', ${d.id})`);
      return id;
    });
    await this.queues.enqueueDelivery(ctx.tenantId, created);
    return { id: created, status: 'PENDING' };
  }

  /**
   * Sends one clearly marked sample event through the same signing and sender as real deliveries and waits for the result.
   * Logged like any delivery (event type `webhook.test`) but never retried.
   */
  async sendTest(ctx: RequestContext, webhookId: string) {
    const h = await this.dbs.withTenantTx(ctx, (tx) => row<HookRow>(tx, sql`select * from webhook where id = ${webhookId}`));
    if (!h) throw notFound('Webhook not found');
    const now = new Date();
    const delivery = newDelivery(h.id, TEST_EVENT_TYPE, buildTestPayload(now));
    await attemptDelivery(delivery, { url: h.url, secret: this.crypto.decrypt(h.secret_enc) }, this.sender, now, { timeoutMs: TEST_TIMEOUT_MS, retry: false });
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`insert into webhook_delivery (id, tenant_id, webhook_id, event_type, payload, status, attempts, log)
      values (${delivery.id}, ${ctx.tenantId}, ${h.id}, ${TEST_EVENT_TYPE}, ${JSON.stringify(delivery.payload)}::jsonb, ${delivery.status}, ${delivery.attempts}, ${JSON.stringify(delivery.log)}::jsonb)`));
    const last = delivery.log[delivery.log.length - 1]!;
    return { deliveryId: delivery.id, ok: delivery.status === 'DELIVERED', status: last.status ?? null, durationMs: last.durationMs, error: last.error ?? null };
  }

  /** Fans every event out to matching active webhooks. Idempotent per (webhook, event) through the delivery id. */
  @OnKasuwaEvent('*')
  async onEvent(event: KasuwaEvent): Promise<void> {
    if (event.type.startsWith('webhook.')) return;
    const ctx = systemContext(event.tenantId);
    const ids = await this.dbs.withTenantTx(ctx, async (tx) => {
      const hooks = await rows<HookRow>(tx, sql`select * from webhook where is_active`);
      const out: string[] = [];
      for (const h of hooks.filter((x) => x.event_patterns.some((p) => matchesPattern(p, event.type)))) {
        const id = uuidv7();
        const r = await tx.execute(sql`insert into webhook_delivery (id, tenant_id, webhook_id, event_type, payload, status)
          select ${id}, ${event.tenantId}, ${h.id}, ${event.type}, ${JSON.stringify({ event: { id: event.id, object: event.object, recordId: event.recordId }, data: event.payload })}::jsonb, 'PENDING'
          where not exists (select 1 from webhook_delivery where webhook_id = ${h.id} and payload #>> '{event,id}' = ${event.id} and replay_of is null)`);
        if ((r as { rowCount?: number }).rowCount) out.push(id);
      }
      return out;
    });
    for (const id of ids) await this.queues.enqueueDelivery(event.tenantId, id);
  }

  /** Job handler: one attempt, then reschedule with backoff or dead-letter. */
  async deliver(tenantId: string, deliveryId: string): Promise<void> {
    const ctx = systemContext(tenantId);
    const loaded = await this.dbs.withTenantTx(ctx, async (tx) => {
      const d = await row<DeliveryRow>(tx, sql`select * from webhook_delivery where id = ${deliveryId}`);
      const h = d && (await row<HookRow>(tx, sql`select * from webhook where id = ${d.webhook_id}`));
      return d && h ? { d, h } : null;
    });
    if (!loaded || loaded.d.status === 'DELIVERED' || loaded.d.status === 'DEAD') return;
    const { d, h } = loaded;
    const delivery: Delivery = { id: d.id, webhookId: d.webhook_id, eventType: d.event_type, payload: d.payload, status: d.status, attempts: d.attempts, log: d.log };
    await attemptDelivery(
      delivery,
      { url: h.url, secret: this.crypto.decrypt(h.secret_enc) },
      this.sender,
      new Date(),
    );
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update webhook_delivery set status = ${delivery.status}, attempts = ${delivery.attempts}, next_attempt_at = ${delivery.nextAttemptAt ?? null}::timestamptz,
      log = ${JSON.stringify(delivery.log)}::jsonb, updated_at = now() where id = ${d.id}`));
    if (delivery.status === 'RETRYING' && delivery.nextAttemptAt) {
      await this.queues.enqueueDelivery(tenantId, d.id, Math.max(0, new Date(delivery.nextAttemptAt).getTime() - Date.now()));
    } else if (delivery.status === 'DEAD') {
      this.log.warn(`webhook delivery ${d.id} dead-lettered after ${delivery.attempts} attempts`);
    }
  }
}
