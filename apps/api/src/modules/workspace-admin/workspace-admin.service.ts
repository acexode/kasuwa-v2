import { Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { APP_CONFIG, AppConfig } from '../../core/config/config';
import { DbService, row, rows } from '../../core/db/db.service';
import { RedisService } from '../../core/redis/redis.module';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest, forbidden, notFound } from '../security/errors';
import { emitEvent } from '../security/settings.service';
import { LAB_KEYS, presentLab, redactConfig, SECRET_NAME } from './lab';

export const LegalPatch = z
  .object({
    privacyPolicyUrl: z.string().url().nullable(),
    termsUrl: z.string().url().nullable(),
    dpaContactEmail: z.string().email().nullable(),
    dataProcessingRegion: z.string().min(2).max(60).nullable(),
  })
  .partial()
  .strict();

const startedAt = Date.now();

@Injectable()
export class WorkspaceAdminService {
  constructor(
    private readonly db: DbService,
    private readonly redis: RedisService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async settings(tenantId: string): Promise<Record<string, unknown>> {
    const t = await this.db.withGlobalTx((tx) => row<{ settings: Record<string, unknown> }>(tx, sql`select settings from tenant where id = ${tenantId}`));
    if (!t) throw notFound('Workspace');
    return t.settings;
  }

  private mergeSetting(tenantId: string, key: string, patch: object) {
    return this.db.withGlobalTx((tx) =>
      tx.execute(sql`update tenant set settings = jsonb_set(settings, array[${key}]::text[], coalesce(settings->${key}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb, true), updated_at = now() where id = ${tenantId}`),
    );
  }

  // --- lab ------------------------------------------------------------------------------
  async lab(ctx: RequestContext) {
    return presentLab(await this.settings(ctx.tenantId));
  }

  async setLab(ctx: RequestContext, key: string, enabled: boolean) {
    if (!LAB_KEYS.includes(key)) throw notFound('Lab feature');
    await this.mergeSetting(ctx.tenantId, 'lab', { [key]: enabled });
    await this.db.withTenantTx(ctx, (tx) => emitEvent(tx, ctx, 'workspace.lab_changed', { key, enabled }));
    return this.lab(ctx);
  }

  // --- legal ----------------------------------------------------------------------------
  async legal(ctx: RequestContext) {
    const l = ((await this.settings(ctx.tenantId)).legal as Record<string, unknown> | undefined) ?? {};
    const s = (k: string) => (l[k] as string | undefined) ?? null;
    return {
      privacyPolicyUrl: s('privacyPolicyUrl'), termsUrl: s('termsUrl'), dpaContactEmail: s('dpaContactEmail'),
      dataProcessingRegion: s('dataProcessingRegion'), dpaAcceptedAt: s('dpaAcceptedAt'), dpaAcceptedBy: s('dpaAcceptedBy'),
    };
  }

  async updateLegal(ctx: RequestContext, input: unknown) {
    const p = LegalPatch.safeParse(input);
    if (!p.success) throw badRequest('Invalid legal settings', p.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    await this.mergeSetting(ctx.tenantId, 'legal', p.data);
    return this.legal(ctx);
  }

  async acceptDpa(ctx: RequestContext) {
    await this.mergeSetting(ctx.tenantId, 'legal', { dpaAcceptedAt: new Date().toISOString(), dpaAcceptedBy: ctx.userName ?? ctx.userId });
    await this.db.withTenantTx(ctx, (tx) => emitEvent(tx, ctx, 'workspace.dpa_accepted', {}));
    return this.legal(ctx);
  }

  // --- delete workspace -----------------------------------------------------------------
  /** The owner is the member who joined first. */
  async ownerMemberId(ctx: RequestContext): Promise<string | null> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`select id from tenant_member where tenant_id = ${ctx.tenantId} order by created_at asc, id asc limit 1`));
    return r?.id ?? null;
  }

  async deleteWorkspace(ctx: RequestContext, confirmSlug: string) {
    if (!ctx.memberId || (await this.ownerMemberId(ctx)) !== ctx.memberId) throw forbidden('Only the workspace owner can delete it');
    const t = await this.db.withGlobalTx((tx) => row<{ slug: string }>(tx, sql`select slug from tenant where id = ${ctx.tenantId}`));
    if (!t) throw notFound('Workspace');
    if (confirmSlug !== t.slug) throw badRequest('Type the workspace address to confirm', [{ field: 'confirm', message: 'Does not match' }]);
    await this.db.withTenantTx(ctx, (tx) => emitEvent(tx, ctx, 'workspace.deleted', {}));
    await this.db.withGlobalTx((tx) => tx.execute(sql`update tenant set status = 'deleted', updated_at = now() where id = ${ctx.tenantId}`));
  }

  // --- instance admin -------------------------------------------------------------------
  async isInstanceAdmin(userId: string): Promise<boolean> {
    const u = await this.db.withGlobalTx((tx) => row<{ email: string; is_instance_admin: boolean }>(tx, sql`select email, is_instance_admin from "user" where id = ${userId}`));
    if (!u) return false;
    if (u.is_instance_admin) return true;
    const env = (process.env.INSTANCE_ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
    return env.includes(u.email.toLowerCase());
  }

  async health() {
    const t0 = Date.now();
    const db = await this.db.db.execute(sql`select 1`).then(() => 'ok', () => 'down');
    const dbMs = Date.now() - t0;
    const t1 = Date.now();
    const redis = await this.redis.client.ping().then(() => 'ok', () => 'down');
    const redisMs = Date.now() - t1;
    const counts = await this.db.withGlobalTx((tx) =>
      row<{ tenants: string; users: string }>(tx, sql`select (select count(*) from tenant where status <> 'deleted')::text as tenants, (select count(*) from "user")::text as users`),
    );
    return {
      status: db === 'ok' && redis === 'ok' ? 'ok' : 'degraded',
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      nodeVersion: process.version,
      environment: this.config.NODE_ENV,
      tenants: Number(counts?.tenants ?? 0),
      users: Number(counts?.users ?? 0),
      indicators: [
        { id: 'database', label: 'Database', status: db, latencyMs: dbMs },
        { id: 'redis', label: 'Redis', status: redis, latencyMs: redisMs },
      ],
    };
  }

  async queues() {
    const names = new Set<string>();
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.client.scan(cursor, 'MATCH', 'bull:*:meta', 'COUNT', 200);
      cursor = next;
      for (const k of keys) names.add(k.split(':')[1]!);
    } while (cursor !== '0');
    const out = [];
    for (const name of [...names].sort()) {
      const q = new Queue(name, { connection: this.redis.options });
      try {
        out.push({ name, counts: await q.getJobCounts('active', 'waiting', 'delayed', 'completed', 'failed', 'paused') });
      } finally {
        await q.close();
      }
    }
    return out;
  }

  async queueJobs(name: string, state: 'failed' | 'waiting' | 'active' | 'delayed' | 'completed') {
    if (!(await this.queues()).some((q) => q.name === name)) throw notFound('Queue');
    const q = new Queue(name, { connection: this.redis.options });
    try {
      const jobs = await q.getJobs([state], 0, 49);
      return jobs.map((j) => ({ id: j.id ?? null, name: j.name, attemptsMade: j.attemptsMade, failedReason: j.failedReason ?? null, timestamp: j.timestamp }));
    } finally {
      await q.close();
    }
  }

  configVariables() {
    return Object.entries(this.config as Record<string, unknown>)
      .map(([name, value]) => ({ name, value: redactConfig(name, value), masked: SECRET_NAME.test(name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async workspaces() {
    const list = await this.db.withGlobalTx((tx) =>
      rows<{ id: string; slug: string; name: string; status: string; created_at: string; settings: Record<string, unknown>; members: string }>(
        tx,
        sql`select t.id, t.slug, t.name, t.status, t.created_at, t.settings, (select count(*) from tenant_member m where m.tenant_id = t.id)::text as members from tenant t order by t.created_at desc limit 200`,
      ),
    );
    return list.map((t) => ({ id: t.id, slug: t.slug, name: t.name, status: t.status, createdAt: t.created_at, members: Number(t.members), lab: presentLab(t.settings) }));
  }

  async setWorkspaceFlag(tenantId: string, key: string, enabled: boolean) {
    if (!LAB_KEYS.includes(key)) throw notFound('Feature flag');
    if (!(await this.db.withGlobalTx((tx) => row(tx, sql`select 1 as x from tenant where id = ${tenantId}`)))) throw notFound('Workspace');
    await this.mergeSetting(tenantId, 'lab', { [key]: enabled });
  }
}
