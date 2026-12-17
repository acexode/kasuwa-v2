import { Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { APP_CONFIG, AppConfig } from '../../core/config/config';
import { DbService, row, rows } from '../../core/db/db.service';
import { RedisService } from '../../core/redis/redis.module';
import { RequestContext, systemContext } from '../../core/request-context/request-context';
import { badRequest, forbidden, notFound } from '../security/errors';
import { emitEvent } from '../security/settings.service';
import { LAB_KEYS, LAB_UNAVAILABLE, presentLab, redactConfig, SECRET_NAME } from './lab';

/** Published policy links are shown to customers, so only web addresses (not javascript: or data:) are accepted. */
const webUrl = z.string().url().max(2048).refine((u) => /^https?:\/\//i.test(u), 'Must start with http:// or https://');

export const LegalPatch = z
  .object({
    privacyPolicyUrl: webUrl.nullable(),
    termsUrl: webUrl.nullable(),
    dpaContactEmail: z.string().email().nullable(),
    dataProcessingRegion: z.string().min(2).max(60).nullable(),
    dpoName: z.string().min(1).max(120).nullable(),
    ndpcCategory: z.enum(['MAJOR', 'ORDINARY']).nullable(),
    ndpcRegistrationNumber: z.string().min(1).max(60).nullable(),
  })
  .partial()
  .strict();

const startedAt = Date.now();

/** Days a deleted workspace can still be restored (env WORKSPACE_PURGE_GRACE_DAYS, default 30). */
export const purgeGraceDays = (): number => {
  const v = Number(process.env.WORKSPACE_PURGE_GRACE_DAYS);
  return Number.isInteger(v) && v >= 0 && process.env.WORKSPACE_PURGE_GRACE_DAYS !== '' ? v : 30;
};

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
    if (enabled && LAB_UNAVAILABLE.includes(key)) throw badRequest('This Lab feature is not available yet', [{ field: 'enabled', message: 'not_available_yet' }]);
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
      dpoName: s('dpoName'), ndpcCategory: s('ndpcCategory'), ndpcRegistrationNumber: s('ndpcRegistrationNumber'),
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
    const days = purgeGraceDays();
    await this.db.withGlobalTx((tx) => tx.execute(sql`
      update tenant set status = 'deleted', updated_at = now(), deleted_at = now(), purge_after = now() + make_interval(days => ${days}),
        deleted_by_user_id = ${ctx.userId}, deletion_notice_sent_at = null, deletion_reminder_sent_at = null
      where id = ${ctx.tenantId}`));
    return { purgeAfterDays: days };
  }

  /** Brings a deleted workspace back while its grace period is still running. Only the owner (first member) may. */
  async restoreWorkspace(userId: string, slug: string) {
    const t = await this.db.withGlobalTx((tx) => row<{ id: string; status: string; purge_after: Date | string | null }>(tx, sql`select id, status, purge_after from tenant where slug = ${slug}`));
    const own = t ? await this.db.withTenantTx(systemContext(t.id), (tx) => row<{ user_id: string }>(tx, sql`select user_id from tenant_member where tenant_id = ${t.id} order by created_at asc, id asc limit 1`)) : undefined;
    // Same answer for "no such workspace" and "not yours": do not reveal which addresses exist.
    if (!t || own?.user_id !== userId) throw notFound('Workspace');
    if (t.status !== 'deleted') throw badRequest('This workspace is not deleted');
    if (!t.purge_after || new Date(t.purge_after).getTime() <= Date.now()) throw badRequest('The restore period for this workspace has ended');
    await this.db.withGlobalTx((tx) => tx.execute(sql`
      update tenant set status = 'active', updated_at = now(), deleted_at = null, purge_after = null, deleted_by_user_id = null,
        deletion_notice_sent_at = null, deletion_reminder_sent_at = null where id = ${t.id}`));
    await this.db.withTenantTx(systemContext(t.id), (tx) => emitEvent(tx, systemContext(t.id), 'workspace.restored', {}));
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
        out.push({ name, counts: await q.getJobCounts('active', 'waiting', 'delayed', 'completed', 'failed') });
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

  /** Queue health for the worker panel: counts plus the last completed job and the most recent failures. */
  async workers() {
    const out = [];
    for (const { name, counts } of await this.queues()) {
      const q = new Queue(name, { connection: this.redis.options });
      try {
        const [lastDone] = await q.getJobs(['completed'], 0, 0, false);
        const failed = await q.getJobs(['failed'], 0, 4, false);
        out.push({
          name, counts,
          lastCompletedAt: lastDone?.finishedOn ? new Date(lastDone.finishedOn).toISOString() : null,
          lastFailedAt: failed[0]?.finishedOn ? new Date(failed[0].finishedOn).toISOString() : null,
          recentFailures: failed.map((j) => ({ id: j.id ?? null, name: j.name, reason: j.failedReason ?? null, attemptsMade: j.attemptsMade, at: j.finishedOn ? new Date(j.finishedOn).toISOString() : null })),
          status: (counts.failed ?? 0) > 0 ? 'failing' : (counts.active ?? 0) + (counts.waiting ?? 0) > 0 ? 'busy' : 'idle',
        });
      } finally {
        await q.close();
      }
    }
    return out;
  }

  /**
   * Installed applications across workspaces: how many installs, when they last ran, and error counts.
   * Reads each workspace under its own tenant context (tables are RLS-forced), capped at 500 workspaces.
   */
  async appsHealth() {
    const tenants = await this.db.withGlobalTx((tx) => rows<{ id: string; slug: string }>(tx, sql`select id, slug from tenant where status <> 'deleted' order by created_at desc limit 500`));
    type Inst = { id: string; slug: string; version: string; status: string; error: string | null; last_job_at: string | null; failed_jobs: string; fn_runs: string; fn_errors: string; last_run_at: string | null };
    type Fail = { app: string; kind: string; message: string | null; at: string };
    const apps = new Map<string, { slug: string; installs: number; failed: number; versions: Set<string>; lastRunAt: string | null; lastJobAt: string | null; failedJobs7d: number; functionRuns24h: number; functionErrors24h: number; workspaces: { workspace: string; version: string; status: string; error: string | null }[] }>();
    const failures: (Fail & { workspace: string })[] = [];
    const later = (a: string | null, b: string | null) => (a && b ? (new Date(a) > new Date(b) ? a : b) : a ?? b);
    for (const t of tenants) {
      const ctx = systemContext(t.id);
      const { installs, fails } = await this.db.withTenantTx(ctx, async (tx) => ({
        installs: await rows<Inst>(tx, sql`select i.id, i.slug, i.version, i.status, i.error,
          (select max(j.finished_at) from app_job j where j.installation_id = i.id) as last_job_at,
          (select count(*) from app_job j where j.installation_id = i.id and j.status = 'failed' and j.created_at > now() - interval '7 days')::text as failed_jobs,
          (select count(*) from app_function_log f where f.installation_id = i.id and f.created_at > now() - interval '24 hours')::text as fn_runs,
          (select count(*) from app_function_log f where f.installation_id = i.id and f.status <> 'ok' and f.created_at > now() - interval '24 hours')::text as fn_errors,
          (select max(f.created_at) from app_function_log f where f.installation_id = i.id) as last_run_at
          from app_installation i where i.status <> 'uninstalled'`),
        fails: await rows<Fail>(tx, sql`
          (select i.slug as app, 'job:' || j.kind as kind, j.error as message, coalesce(j.finished_at, j.created_at) as at from app_job j join app_installation i on i.id = j.installation_id where j.status = 'failed' order by 4 desc limit 10)
          union all
          (select i.slug, 'function:' || f.function_name, f.error, f.created_at from app_function_log f join app_installation i on i.id = f.installation_id where f.status <> 'ok' order by 4 desc limit 10)`),
      }));
      for (const i of installs) {
        const a = apps.get(i.slug) ?? { slug: i.slug, installs: 0, failed: 0, versions: new Set<string>(), lastRunAt: null, lastJobAt: null, failedJobs7d: 0, functionRuns24h: 0, functionErrors24h: 0, workspaces: [] };
        a.installs += 1;
        if (i.status === 'failed') a.failed += 1;
        a.versions.add(i.version);
        a.lastRunAt = later(a.lastRunAt, i.last_run_at);
        a.lastJobAt = later(a.lastJobAt, i.last_job_at);
        a.failedJobs7d += Number(i.failed_jobs);
        a.functionRuns24h += Number(i.fn_runs);
        a.functionErrors24h += Number(i.fn_errors);
        a.workspaces.push({ workspace: t.slug, version: i.version, status: i.status, error: i.error });
        apps.set(i.slug, a);
      }
      failures.push(...fails.map((f) => ({ ...f, workspace: t.slug })));
    }
    const list = [...apps.values()].map(({ versions, ...a }) => ({
      ...a, versions: [...versions].sort(),
      status: a.failed > 0 || a.functionErrors24h > 0 || a.failedJobs7d > 0 ? 'attention' : 'healthy',
    })).sort((x, y) => x.slug.localeCompare(y.slug));
    failures.sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());
    return { apps: list, recentFailures: failures.slice(0, 25) };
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
