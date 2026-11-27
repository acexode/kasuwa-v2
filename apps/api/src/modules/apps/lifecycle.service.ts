import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { summarizeRequestedPermissions, type AppManifest, type ManifestDiff } from '@kasuwa/shared/app-manifest';
import { DbService, row, rows } from '../../core/db/db.service';
import { MetadataService } from '../../core/metadata/metadata.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { RegistryService } from './registry.service';
import { ManifestSyncService, DestructiveChangeError } from './sync/manifest-sync.service';
import { VariablesService } from './variables.service';
import { FunctionService, type InstallationRow } from './function.service';
import { APPS_BILLING_PORT, type AppBillingPort } from './ports';
import { AppsError } from './errors';

export type JobKind = 'install' | 'upgrade' | 'uninstall' | 'apply';
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed';

export type JobView = {
  id: string; installationId: string; kind: JobKind; status: JobStatus; fromVersion: string | null; toVersion: string | null;
  diff: ManifestDiff | null; error: string | null; createdAt: string; finishedAt: string | null;
};

type JobRow = { id: string; installation_id: string; kind: JobKind; status: JobStatus; from_version: string | null; to_version: string | null; params: JobParams; diff: ManifestDiff | null; error: string | null; created_at: string; finished_at: string | null };
type JobParams = { variables?: Record<string, string>; allowDestructive?: boolean; manifest?: AppManifest; requestedBy?: string };

/** Where lifecycle jobs run. The default runs them in-process; the worker process can swap in a BullMQ queue. */
export type AppJobQueue = {
  enqueue(tenantId: string, jobId: string): void;
  onJob(handler: (tenantId: string, jobId: string) => Promise<void>): void;
  idle(): Promise<void>;
};
export const APPS_JOB_QUEUE = Symbol('APPS_JOB_QUEUE');

@Injectable()
export class InlineAppJobQueue implements AppJobQueue {
  private handler: ((t: string, j: string) => Promise<void>) | null = null;
  private running = new Set<Promise<void>>();

  onJob(h: (t: string, j: string) => Promise<void>): void { this.handler = h; }

  enqueue(tenantId: string, jobId: string): void {
    const p = Promise.resolve().then(() => this.handler?.(tenantId, jobId)).catch(() => undefined).finally(() => this.running.delete(p));
    this.running.add(p);
  }

  async idle(): Promise<void> { while (this.running.size) await Promise.allSettled([...this.running]); }
}

const toJob = (r: JobRow): JobView => ({
  id: r.id, installationId: r.installation_id, kind: r.kind, status: r.status, fromVersion: r.from_version, toVersion: r.to_version,
  diff: r.diff, error: r.error, createdAt: r.created_at, finishedAt: r.finished_at,
});

/** Install, upgrade and uninstall as async jobs with status. The manifest is applied atomically in one transaction. */
@Injectable()
export class LifecycleService implements OnModuleInit {
  private readonly log = new Logger('AppsLifecycle');

  constructor(
    private readonly db: DbService,
    private readonly metadata: MetadataService,
    private readonly registry: RegistryService,
    private readonly sync: ManifestSyncService,
    private readonly variables: VariablesService,
    private readonly functions: FunctionService,
    @Inject(APPS_JOB_QUEUE) private readonly queue: AppJobQueue,
    @Inject(APPS_BILLING_PORT) private readonly billing: AppBillingPort,
  ) {}

  onModuleInit(): void {
    this.queue.onJob((tenantId, jobId) => this.execute(tenantId, jobId));
  }

  private assertCanManage(ctx: RequestContext): void {
    if (!ctx.permissionFlags.has(PermissionFlag.APPLICATIONS)) throw new AppsError('forbidden', 'The APPLICATIONS permission is required', 403);
  }

  /** What the install screen shows before the admin accepts. */
  async preview(ctx: RequestContext, slug: string, version?: string) {
    const reg = await this.requireRegistration(ctx, slug);
    const { manifest, version: v } = await this.registry.getManifest(reg.id, version);
    const current = await this.db.withTenantTx(ctx, (tx) => row<{ id: string; version: string; manifest: AppManifest | null; status: string }>(tx, sql`select id, version, manifest, status from app_installation where registration_id = ${reg.id}`));
    const installed = current && current.status !== 'uninstalled' ? current : null;
    return {
      app: { slug: reg.slug, name: manifest.name, description: manifest.description, version: v, billing: manifest.billing },
      permissions: summarizeRequestedPermissions(manifest),
      variables: manifest.variables.map((x) => ({ key: x.key, description: x.description, type: x.type, scope: x.scope, isSecret: x.isSecret, isRequired: x.isRequired })),
      diff: this.sync.plan(installed?.manifest ?? null, manifest),
      installedVersion: installed?.version ?? null,
    };
  }

  private async requireRegistration(ctx: RequestContext, slug: string) {
    const reg = await this.registry.getBySlug(slug);
    if (!reg || !this.registry.canUse(reg, ctx.tenantId)) throw new AppsError('app_not_found', `App "${slug}" not found`, 404);
    return reg;
  }

  async requestInstall(ctx: RequestContext, input: { slug: string; version?: string; variables?: Record<string, string>; acceptPermissions: boolean; acceptBilling?: boolean }): Promise<JobView> {
    this.assertCanManage(ctx);
    if (!input.acceptPermissions) throw new AppsError('permissions_not_accepted', 'Review and accept the requested permissions to install', 422);
    const reg = await this.requireRegistration(ctx, input.slug);
    const { manifest, version } = await this.registry.getManifest(reg.id, input.version);
    if (manifest.billing.model === 'recurring' && !input.acceptBilling) throw new AppsError('billing_not_accepted', 'This app has a recurring price; accept billing to install', 422);
    const provided = input.variables ?? {};
    this.variables.assertRequired(manifest, provided);

    const jobId = await this.db.withTenantTx(ctx, async (tx) => {
      const existing = await row<{ id: string; status: string }>(tx, sql`select id, status from app_installation where registration_id = ${reg.id} for update`);
      if (existing && !['uninstalled', 'failed'].includes(existing.status)) throw new AppsError('already_installed', 'App is already installed; upgrade it instead', 409);
      const installationId = existing?.id ?? (await row<{ id: string }>(tx, sql`insert into app_installation (tenant_id, registration_id, app_universal_id, slug, version, status, installed_by)
        values (${ctx.tenantId}, ${reg.id}, ${reg.universalId}, ${reg.slug}, ${version}, 'pending', ${ctx.userId}) returning id`))!.id;
      if (existing) await tx.execute(sql`update app_installation set status = 'pending', version = ${version}, error = null, manifest = null, installed_by = ${ctx.userId}, updated_at = now() where id = ${installationId}`);
      const params: JobParams = { variables: provided, allowDestructive: true, requestedBy: ctx.userId };
      return (await row<{ id: string }>(tx, sql`insert into app_job (tenant_id, installation_id, kind, to_version, params, requested_by) values (${ctx.tenantId}, ${installationId}, 'install', ${version}, ${JSON.stringify(params)}::jsonb, ${ctx.userId}) returning id`))!.id;
    });
    this.queue.enqueue(ctx.tenantId, jobId);
    return (await this.getJob(ctx, jobId))!;
  }

  async requestUpgrade(ctx: RequestContext, installationId: string, input: { version?: string; allowDestructive?: boolean; variables?: Record<string, string> } = {}): Promise<JobView> {
    this.assertCanManage(ctx);
    const inst = await this.functions.getInstallation(ctx, installationId);
    if (inst.status !== 'installed') throw new AppsError('invalid_state', `Cannot upgrade an app that is ${inst.status}`, 409);
    const { manifest, version } = await this.registry.getManifest(inst.registration_id, input.version);
    const preview = this.sync.plan(inst.manifest, manifest);
    if (preview.hasDestructive && !input.allowDestructive) throw new DestructiveChangeError(preview);
    const jobId = await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update app_installation set status = 'upgrading', updated_at = now() where id = ${installationId}`);
      const params: JobParams = { variables: input.variables, allowDestructive: input.allowDestructive === true, requestedBy: ctx.userId };
      return (await row<{ id: string }>(tx, sql`insert into app_job (tenant_id, installation_id, kind, from_version, to_version, params, requested_by) values (${ctx.tenantId}, ${installationId}, 'upgrade', ${inst.version}, ${version}, ${JSON.stringify(params)}::jsonb, ${ctx.userId}) returning id`))!.id;
    });
    this.queue.enqueue(ctx.tenantId, jobId);
    return (await this.getJob(ctx, jobId))!;
  }

  /** Applies a developer's local manifest (with code) to their own tenant's install: the `kasuwa app apply` path. */
  async requestApply(ctx: RequestContext, installationId: string, manifest: AppManifest, allowDestructive: boolean): Promise<JobView> {
    this.assertCanManage(ctx);
    const inst = await this.functions.getInstallation(ctx, installationId);
    if (inst.status !== 'installed') throw new AppsError('invalid_state', `Cannot apply to an app that is ${inst.status}`, 409);
    const preview = this.sync.plan(inst.manifest, manifest);
    if (preview.hasDestructive && !allowDestructive) throw new DestructiveChangeError(preview);
    const jobId = await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update app_installation set status = 'upgrading', updated_at = now() where id = ${installationId}`);
      const params: JobParams = { manifest, allowDestructive, requestedBy: ctx.userId };
      return (await row<{ id: string }>(tx, sql`insert into app_job (tenant_id, installation_id, kind, from_version, to_version, params, requested_by) values (${ctx.tenantId}, ${installationId}, 'apply', ${inst.version}, ${manifest.version}, ${JSON.stringify(params)}::jsonb, ${ctx.userId}) returning id`))!.id;
    });
    this.queue.enqueue(ctx.tenantId, jobId);
    return (await this.getJob(ctx, jobId))!;
  }

  async requestUninstall(ctx: RequestContext, installationId: string, input: { confirm: boolean }): Promise<JobView> {
    this.assertCanManage(ctx);
    if (!input.confirm) throw new AppsError('confirmation_required', 'Uninstalling removes the app\'s objects, fields and data definitions; confirm to continue', 422);
    const inst = await this.functions.getInstallation(ctx, installationId);
    if (!['installed', 'failed'].includes(inst.status)) throw new AppsError('invalid_state', `Cannot uninstall an app that is ${inst.status}`, 409);
    const jobId = await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update app_installation set status = 'uninstalling', updated_at = now() where id = ${installationId}`);
      return (await row<{ id: string }>(tx, sql`insert into app_job (tenant_id, installation_id, kind, from_version, params, requested_by) values (${ctx.tenantId}, ${installationId}, 'uninstall', ${inst.version}, ${JSON.stringify({ allowDestructive: true, requestedBy: ctx.userId })}::jsonb, ${ctx.userId}) returning id`))!.id;
    });
    this.queue.enqueue(ctx.tenantId, jobId);
    return (await this.getJob(ctx, jobId))!;
  }

  async getJob(ctx: RequestContext, jobId: string): Promise<JobView | null> {
    const r = await this.db.withTenantTx(ctx, (tx) => row<JobRow>(tx, sql`select * from app_job where id = ${jobId}`));
    return r ? toJob(r) : null;
  }

  async listJobs(ctx: RequestContext, installationId: string): Promise<JobView[]> {
    const r = await this.db.withTenantTx(ctx, (tx) => rows<JobRow>(tx, sql`select * from app_job where installation_id = ${installationId} order by created_at desc limit 50`));
    return r.map(toJob);
  }

  /** Runs one job. Failures roll the manifest changes back and record the error on the job and installation. */
  async execute(tenantId: string, jobId: string): Promise<void> {
    const ctx = systemContext(tenantId);
    const job = await this.db.withTenantTx(ctx, (tx) => row<JobRow>(tx, sql`update app_job set status = 'running', started_at = now() where id = ${jobId} and status = 'queued' returning *`));
    if (!job) return;
    const params = job.params ?? {};
    // Act as the user who asked, so hooks and permission checks reflect them.
    const runCtx: RequestContext = params.requestedBy ? { ...ctx, userId: params.requestedBy } : ctx;
    try {
      const inst = (await this.functions.getInstallation(ctx, job.installation_id));
      const diff = await this.runJob(runCtx, inst, job, params);
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update app_job set status = 'succeeded', diff = ${JSON.stringify(diff)}::jsonb, finished_at = now() where id = ${jobId}`));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.log.warn(`app job ${jobId} (${job.kind}) failed: ${message}`);
      await this.db.withTenantTx(ctx, async (tx) => {
        await tx.execute(sql`update app_job set status = 'failed', error = ${message}, finished_at = now() where id = ${jobId}`);
        // A failed first install leaves nothing behind; a failed upgrade keeps the previous version running.
        const next = job.kind === 'install' ? 'failed' : job.kind === 'uninstall' ? 'installed' : 'installed';
        await tx.execute(sql`update app_installation set status = ${next}, error = ${message}, updated_at = now() where id = ${job.installation_id}`);
      }).catch(() => undefined);
    }
  }

  private async runJob(ctx: RequestContext, inst: InstallationRow, job: JobRow, params: JobParams): Promise<ManifestDiff> {
    const scope = (installationId: string) => ({ ctx, installationId, appSlug: inst.slug });
    const hookFn = (m: AppManifest, id: string | undefined) => (id ? m.logicFunctions.find((f) => f.universalId === id) : undefined);
    const runHook = async (m: AppManifest, hook: 'preInstall' | 'postInstall' | 'uninstall', phase: string) => {
      const fn = hookFn(m, m.hooks[hook]);
      if (!fn) return;
      const res = await this.functions.runFunction(ctx, { ...inst, manifest: m }, m, fn, { trigger: 'hook', payload: { hook, phase } });
      if (!res.ok) throw new AppsError('hook_failed', `${hook} hook failed: ${res.error}`, 422);
    };

    if (job.kind === 'uninstall') {
      const prev = inst.manifest;
      if (prev) await runHook(prev, 'uninstall', 'before').catch((e) => this.log.warn(`uninstall hook: ${(e as Error).message}`));
      let diff: ManifestDiff = { changes: [], hasDestructive: false, isEmpty: true };
      await this.db.withTenantTx(ctx, async (tx) => {
        diff = await this.sync.apply(tx, scope(inst.id), prev, null, { allowDestructive: true });
        await this.functions.purgeData(tx, inst.id);
        await tx.execute(sql`delete from role_assignment where target_type = 'app' and target_id = ${inst.id}`);
        await tx.execute(sql`delete from app_installed_item where installation_id = ${inst.id}`);
        await tx.execute(sql`update app_installation set status = 'uninstalled', manifest = null, role_id = null, error = null, updated_at = now() where id = ${inst.id}`);
      });
      await this.metadata.invalidate(ctx.tenantId);
      return diff;
    }

    const next = job.kind === 'apply' ? params.manifest! : (await this.registry.getManifest(inst.registration_id, job.to_version ?? undefined)).manifest;
    const prev = job.kind === 'install' ? null : inst.manifest;
    const isInstall = job.kind === 'install';
    if (isInstall) await runHook(next, 'preInstall', 'before');

    let diff: ManifestDiff = { changes: [], hasDestructive: false, isEmpty: true };
    await this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`update app_installation set status = ${isInstall ? 'installing' : 'upgrading'} where id = ${inst.id}`);
      diff = await this.sync.apply(tx, scope(inst.id), prev, next, { allowDestructive: params.allowDestructive === true });
      if (params.variables && Object.keys(params.variables).length) await this.variables.setManyInTx(tx, ctx, inst.id, next, params.variables);
      await tx.execute(sql`update app_installation set manifest = ${JSON.stringify(next)}::jsonb, version = ${next.version}, status = 'installed', error = null,
        installed_at = coalesce(installed_at, now()), updated_at = now() where id = ${inst.id}`);
    });
    await this.metadata.invalidate(ctx.tenantId);
    if (isInstall) {
      await this.billing.onInstall(ctx, { slug: inst.slug, billing: next.billing });
      // Post-install runs against committed state; a failure is logged but keeps the install.
      await runHook(next, 'postInstall', 'after').catch((e) => this.log.warn('postInstall hook failed: ' + (e as Error).message));
    }
    return diff;
  }

  // ---- queries ----

  async listInstalled(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; slug: string; version: string; status: string; error: string | null; manifest: AppManifest | null; health: unknown; installed_at: string | null; registration_id: string }>(tx,
      sql`select id, slug, version, status, error, manifest, health, installed_at, registration_id from app_installation where status <> 'uninstalled' order by created_at`));
    return r.map((x) => ({
      id: x.id, slug: x.slug, name: x.manifest?.name ?? x.slug, version: x.version, status: x.status, error: x.error, health: x.health, installedAt: x.installed_at,
      icon: x.manifest?.icon ?? null, permissions: x.manifest ? summarizeRequestedPermissions(x.manifest) : null,
    }));
  }

  async getInstalled(ctx: RequestContext, installationId: string) {
    const inst = await this.functions.getInstallation(ctx, installationId);
    if (!inst.manifest) return { ...inst, variables: [], permissions: null };
    return {
      id: inst.id, slug: inst.slug, version: inst.version, status: inst.status, name: inst.manifest.name, description: inst.manifest.description,
      variables: await this.variables.list(ctx, inst.id, inst.manifest),
      permissions: summarizeRequestedPermissions(inst.manifest),
      functions: inst.manifest.logicFunctions.map((f) => ({ name: f.name, universalId: f.universalId, triggers: f.triggers.map((t) => t.type) })),
      frontComponents: inst.manifest.frontComponents.map((f) => ({ name: f.name, universalId: f.universalId, slots: f.slots })),
      billing: inst.manifest.billing,
    };
  }
}
