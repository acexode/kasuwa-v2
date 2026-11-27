import { createHmac, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import type { ManifestChange } from '@kasuwa/shared/app-manifest';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import type { KasuwaEvent } from '../../core/events/events.types';
import { eventMatches } from './trigger.service';
import { assertFetchAllowed } from './runtime/function-runtime';
import { AppsError } from './errors';
import { PermissionFlag } from '@kasuwa/shared';

export type HookView = { id: string; targetUrl: string; event: string; object: string | null; source: string; createdAt: string; failureCount: number; lastError: string | null };
type HookRow = { id: string; target_url: string; event: string; object: string | null; source: string; created_at: string; failure_count: number; last_error: string | null; secret: string; tenant_id: string };

const toView = (r: HookRow): HookView => ({ id: r.id, targetUrl: r.target_url, event: r.event, object: r.object, source: r.source, createdAt: r.created_at, failureCount: r.failure_count, lastError: r.last_error });
const EVENT_RE = /^record\.(created|updated|deleted|restored|destroyed|\*)$/;
const MAX_FAILURES = 25;

/** Record-event subscriptions delivered as signed HTTP POSTs. Zapier uses these as REST hooks. */
@Injectable()
export class HooksService {
  private readonly log = new Logger('AppHooks');
  /** Injectable for tests. */
  fetchImpl: typeof fetch = (...a) => fetch(...a);
  /** Tests point hooks at localhost; production never allows private targets. */
  allowPrivateTargets = process.env.APPS_ALLOW_PRIVATE_HOOK_TARGETS === 'true';

  constructor(private readonly db: DbService) {}

  private async assertTarget(url: string): Promise<void> {
    let u: URL;
    try { u = new URL(url); } catch { throw new AppsError('invalid_url', 'targetUrl must be a URL', 422); }
    if (u.protocol !== 'https:' && !this.allowPrivateTargets) throw new AppsError('invalid_url', 'targetUrl must use https', 422);
    if (!this.allowPrivateTargets) {
      try { await assertFetchAllowed(url, [u.hostname]); } catch (e) { throw new AppsError('invalid_url', (e as Error).message, 422); }
    }
  }

  async subscribe(ctx: RequestContext, input: { targetUrl: string; event: string; object?: string; source?: 'api' | 'zapier'; installationId?: string }): Promise<HookView & { secret: string }> {
    if (!ctx.permissionFlags.has(PermissionFlag.API_KEYS_AND_WEBHOOKS) && !ctx.permissionFlags.has(PermissionFlag.APPLICATIONS)) throw new AppsError('forbidden', 'Missing permission to manage webhooks', 403);
    if (!EVENT_RE.test(input.event)) throw new AppsError('invalid_event', `Unsupported event "${input.event}"`, 422);
    await this.assertTarget(input.targetUrl);
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const r = await this.db.withTenantTx(ctx, (tx) => row<HookRow>(tx, sql`insert into app_hook_subscription (tenant_id, installation_id, source, target_url, event, object, secret, created_by)
      values (${ctx.tenantId}, ${input.installationId ?? null}, ${input.source ?? 'api'}, ${input.targetUrl}, ${input.event}, ${input.object ?? null}, ${secret}, ${ctx.userId}) returning *`));
    return { ...toView(r!), secret };
  }

  async unsubscribe(ctx: RequestContext, id: string): Promise<void> {
    const n = await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from app_hook_subscription where id = ${id}`));
    if (!n.rowCount) throw new AppsError('not_found', 'Subscription not found', 404);
  }

  async list(ctx: RequestContext): Promise<HookView[]> {
    return (await this.db.withTenantTx(ctx, (tx) => rows<HookRow>(tx, sql`select * from app_hook_subscription order by created_at desc`))).map(toView);
  }

  /** Delivers one event to every matching subscription in its tenant. Never throws. */
  async deliver(event: KasuwaEvent): Promise<number> {
    if (!event.object) return 0;
    const ctx = systemContext(event.tenantId);
    const subs = await this.db.withTenantTx(ctx, (tx) => rows<HookRow>(tx, sql`select * from app_hook_subscription where failure_count < ${MAX_FAILURES}`));
    let sent = 0;
    for (const s of subs) {
      if (!eventMatches(s.event.replace(/^record\./, 'record.'), event.type) || (s.object && s.object !== event.object)) continue;
      sent++;
      await this.send(ctx, s, event);
    }
    return sent;
  }

  private async send(ctx: RequestContext, s: HookRow, event: KasuwaEvent): Promise<void> {
    const body = JSON.stringify({ id: event.id, type: event.type, object: event.object, recordId: event.recordId, createdAt: event.createdAt, actor: event.actor, data: event.payload });
    const sig = createHmac('sha256', s.secret).update(body).digest('hex');
    let error: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (!this.allowPrivateTargets) await assertFetchAllowed(s.target_url, [new URL(s.target_url).hostname]);
        const res = await this.fetchImpl(s.target_url, {
          method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000),
          headers: { 'content-type': 'application/json', 'x-kasuwa-event': event.type, 'x-kasuwa-delivery': event.id, 'x-kasuwa-signature': `sha256=${sig}` }, body,
        });
        // Zapier answers 410 when a Zap is turned off: drop the subscription.
        if (res.status === 410) { await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from app_hook_subscription where id = ${s.id}`)); return; }
        if (res.ok) { error = null; break; }
        error = `HTTP ${res.status}`;
      } catch (e) {
        error = (e as Error).message;
      }
      await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
    }
    if (error) this.log.warn(`hook ${s.id} delivery failed: ${error}`);
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update app_hook_subscription set last_delivery_at = now(),
      failure_count = ${error ? sql`failure_count + 1` : sql`0`}, last_error = ${error} where id = ${s.id}`)).catch(() => undefined);
  }
}

/** Turns the manifest's `webhooks` collection into hook subscriptions owned by the installation. */
@Injectable()
export class ManifestWebhookHandler {
  readonly collections = ['webhooks'];

  async apply(tx: Tx, scope: { ctx: RequestContext; installationId: string }, change: ManifestChange, item: Record<string, unknown> | null): Promise<{ refId?: string } | void> {
    const universal = change.universalId;
    // One manifest webhook can list several events: one subscription row each, tagged with the manifest id in last_error-free column `object` filter-free.
    await tx.execute(sql`delete from app_hook_subscription where installation_id = ${scope.installationId} and source = 'manifest' and secret like ${`%.${universal}`}`);
    if (change.op === 'delete' || !item) return;
    const secret = `whsec_${randomBytes(24).toString('base64url')}.${universal}`;
    let first: string | undefined;
    for (const event of item.events as string[]) {
      if (!EVENT_RE.test(event)) throw new AppsError('invalid_event', `Webhook event "${event}" is not supported`, 422);
      const r = await row<{ id: string }>(tx, sql`insert into app_hook_subscription (tenant_id, installation_id, source, target_url, event, secret, created_by)
        values (${scope.ctx.tenantId}, ${scope.installationId}, 'manifest', ${String(item.targetUrl)}, ${event}, ${secret}, ${scope.ctx.userId}) returning id`);
      first ??= r!.id;
    }
    return { refId: first };
  }
}
