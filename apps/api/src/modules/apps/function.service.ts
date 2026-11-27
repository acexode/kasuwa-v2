import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AppManifest, ManifestLogicFunction } from '@kasuwa/shared/app-manifest';
import type { FunctionEvent, HostMethod } from '@kasuwa/sdk';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { NIL_UUID, type RequestContext } from '../../core/request-context/request-context';
import { FUNCTION_RUNTIME, type FunctionRunResult, type FunctionRuntime, type HostCall } from './runtime/function-runtime';
import { VariablesService } from './variables.service';
import {
  APPS_AI_PORT, APPS_BILLING_PORT, APPS_MESSAGING_PORT, APPS_RECORDS_PORT, APPS_TIMELINE_PORT,
  type AppAiPort, type AppBillingPort, type AppMessagingPort, type AppRecordsPort, type AppTimelinePort,
} from './ports';
import { AppsError } from './errors';

export type InstallationRow = {
  id: string; tenant_id: string; registration_id: string; slug: string; version: string; status: string; manifest: AppManifest | null; role_id: string | null;
};

const MAX_KV_VALUE_BYTES = 256_000;
const MAX_FUNCTION_DEPTH = 5;

/** Loads function code for an installation and runs it in the sandbox, as the app (its own role), with logging. */
@Injectable()
export class FunctionService {
  constructor(
    private readonly db: DbService,
    private readonly variables: VariablesService,
    @Inject(FUNCTION_RUNTIME) private readonly runtime: FunctionRuntime,
    @Inject(APPS_RECORDS_PORT) private readonly records: AppRecordsPort,
    @Inject(APPS_AI_PORT) private readonly ai: AppAiPort,
    @Inject(APPS_MESSAGING_PORT) private readonly messaging: AppMessagingPort,
    @Inject(APPS_TIMELINE_PORT) private readonly timeline: AppTimelinePort,
    @Inject(APPS_BILLING_PORT) private readonly billing: AppBillingPort,
  ) {}

  /** The context the app acts under: its own role's flags, tenant-wide programmes, actor = the installation. */
  async appContext(tx: Tx, caller: RequestContext, inst: InstallationRow): Promise<RequestContext> {
    const flags = inst.role_id ? await rows<{ flag: string }>(tx, sql`select flag from role_permission_flag where role_id = ${inst.role_id}`) : [];
    return {
      ...caller,
      memberId: null,
      roleIds: inst.role_id ? [inst.role_id] : [],
      permissionFlags: new Set(flags.map((f) => f.flag)),
      // api_key, not system: system actors bypass object permissions. An 'app' actor type is requested for the shared contract.
      actor: { type: 'api_key', id: inst.id },
    };
  }

  async getInstallation(ctx: RequestContext, installationId: string): Promise<InstallationRow> {
    const inst = await this.db.withTenantTx(ctx, (tx) => row<InstallationRow>(tx, sql`select id, tenant_id, registration_id, slug, version, status, manifest, role_id from app_installation where id = ${installationId}`));
    if (!inst) throw new AppsError('not_found', 'Installation not found', 404);
    return inst;
  }

  /** Runs a function from the installed manifest by name (or universal id). */
  async invoke(ctx: RequestContext, inst: InstallationRow, nameOrId: string, event: FunctionEvent, opts: { depth?: number } = {}): Promise<FunctionRunResult & { invocationId: string }> {
    if (inst.status !== 'installed' && inst.status !== 'upgrading') throw new AppsError('not_installed', `App is ${inst.status}`, 409);
    const manifest = inst.manifest;
    const fn = manifest?.logicFunctions.find((f) => f.name === nameOrId || f.universalId === nameOrId);
    if (!fn) throw new AppsError('function_not_found', `Function ${nameOrId} not found`, 404);
    return this.runFunction(ctx, inst, manifest!, fn, event, opts.depth ?? 0);
  }

  /** Runs function code that is not stored yet (install hooks run before the install transaction commits). */
  async runFunction(ctx: RequestContext, inst: InstallationRow, manifest: AppManifest, fn: ManifestLogicFunction, event: FunctionEvent, depth = 0): Promise<FunctionRunResult & { invocationId: string }> {
    if (!fn.code) throw new AppsError('no_code', `Function ${fn.name} has no bundled code; run \`kasuwa app build\``, 422);
    const invocationId = randomUUID();
    const { appCtx, variables } = await this.db.withTenantTx(ctx, async (tx) => ({
      appCtx: await this.appContext(tx, ctx, inst),
      variables: { ...(await this.variables.resolve(tx, inst.id, manifest, ctx.userId)) },
    }));
    const host = this.buildHost(appCtx, inst, manifest, depth);
    const result = await this.runtime.run({
      code: fn.code, event,
      context: { tenantId: ctx.tenantId, appSlug: inst.slug, invocationId, variables },
      limits: { timeoutMs: fn.timeoutMs, memoryMb: fn.memoryMb },
      networkAllowlist: fn.networkAllowlist,
      host,
    });
    await this.writeLog(ctx, inst, fn.name, event.trigger, invocationId, result);
    return { ...result, invocationId };
  }

  private buildHost(appCtx: RequestContext, inst: InstallationRow, manifest: AppManifest, depth: number): HostCall {
    const kvKey = (k: unknown) => {
      if (typeof k !== 'string' || k.length === 0 || k.length > 256) throw new AppsError('invalid_key', 'KV keys are 1-256 characters', 422);
      return k;
    };
    const handlers: Record<HostMethod, (args: unknown[]) => Promise<unknown>> = {
      'records.find': ([o, opts]) => this.records.find(appCtx, String(o), opts as never),
      'records.get': ([o, id]) => this.records.get(appCtx, String(o), String(id)),
      'records.create': ([o, d]) => this.records.create(appCtx, String(o), d as never),
      'records.update': ([o, id, d]) => this.records.update(appCtx, String(o), String(id), d as never),
      'records.delete': async ([o, id]) => { await this.records.delete(appCtx, String(o), String(id)); },
      'kv.get': ([k]) => this.db.withTenantTx(appCtx, async (tx) => {
        const r = await row<{ value: unknown }>(tx, sql`select value from app_kv where installation_id = ${inst.id} and key = ${kvKey(k)} and (expires_at is null or expires_at > now())`);
        return r ? r.value : null;
      }),
      'kv.set': ([k, v, o]) => this.db.withTenantTx(appCtx, async (tx) => {
        const json = JSON.stringify(v ?? null);
        if (json.length > MAX_KV_VALUE_BYTES) throw new AppsError('value_too_large', 'KV values are limited to 256KB', 413);
        const ttl = (o as { ttlSeconds?: number } | undefined)?.ttlSeconds;
        await tx.execute(sql`insert into app_kv (tenant_id, installation_id, key, value, expires_at) values (${appCtx.tenantId}, ${inst.id}, ${kvKey(k)}, ${json}::jsonb, ${ttl ? sql`now() + ${ttl} * interval '1 second'` : null})
          on conflict (installation_id, key) do update set value = excluded.value, expires_at = excluded.expires_at, updated_at = now()`);
      }),
      'kv.delete': ([k]) => this.db.withTenantTx(appCtx, async (tx) => { await tx.execute(sql`delete from app_kv where installation_id = ${inst.id} and key = ${kvKey(k)}`); }),
      'kv.list': ([prefix]) => this.db.withTenantTx(appCtx, async (tx) => {
        const p = typeof prefix === 'string' ? prefix : '';
        return rows(tx, sql`select key, value from app_kv where installation_id = ${inst.id} and key like ${p.replace(/[\\%_]/g, '\\$&') + '%'} and (expires_at is null or expires_at > now()) order by key limit 200`);
      }),
      'jobs.enqueue': async ([name, payload, o]) => {
        if (depth >= MAX_FUNCTION_DEPTH) throw new AppsError('too_deep', 'Function chain too deep', 429);
        const jobId = randomUUID();
        const delay = Math.min(Math.max(Number((o as { delayMs?: number } | undefined)?.delayMs ?? 0), 0), 24 * 3600_000);
        // Same process for now; BullMQ takes this over (queue `apps-functions`) when the worker lands.
        setTimeout(() => { void this.invoke(appCtx, inst, String(name), { trigger: 'job', payload }, { depth: depth + 1 }).catch(() => undefined); }, delay).unref();
        return { jobId };
      },
      'ai.complete': ([input]) => this.ai.complete(appCtx, input as never),
      'messaging.ingest': ([m]) => this.messaging.ingest(appCtx, inst.id, m as never),
      'timeline.write': ([e]) => this.db.withTenantTx(appCtx, (tx) => this.timeline.write(tx, appCtx, inst.slug, e as never)),
      'chargeCredits': ([units, meta]) => {
        if (manifest.billing.model !== 'metered') throw new AppsError('not_metered', 'This app does not use metered billing', 403);
        return this.billing.recordUsage(appCtx, { installationId: inst.id, appSlug: inst.slug, units: Number(units), reason: (meta as { reason?: string } | undefined)?.reason });
      },
      'fetch': async () => { throw new Error('fetch is handled by the sandbox guard'); },
    };
    return async (method, args) => {
      const h = handlers[method];
      if (!h) throw new Error(`Unknown host method ${method}`);
      return h(args);
    };
  }

  private async writeLog(ctx: RequestContext, inst: InstallationRow, fnName: string, trigger: string, invocationId: string, r: FunctionRunResult): Promise<void> {
    const status = r.ok ? 'ok' : r.timedOut ? 'timeout' : 'error';
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into app_function_log (tenant_id, installation_id, function_name, invocation_id, trigger, status, duration_ms, logs, result, error)
      values (${ctx.tenantId}, ${inst.id}, ${fnName}, ${invocationId}, ${trigger}, ${status}, ${r.durationMs}, ${JSON.stringify(r.logs)}::jsonb,
        ${r.ok && JSON.stringify(r.result ?? null).length < 20_000 ? JSON.stringify(r.result ?? null) : null}::jsonb, ${r.error ?? null})`)).catch(() => undefined);
  }

  async logs(ctx: RequestContext, installationId: string, limit = 100): Promise<unknown[]> {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, function_name as "functionName", invocation_id as "invocationId", trigger, status, duration_ms as "durationMs", logs, error, created_at as "createdAt"
      from app_function_log where installation_id = ${installationId} order by created_at desc limit ${Math.min(limit, 500)}`));
  }

  /** Runs the manifest's health-check function and stores the outcome. */
  async healthCheck(ctx: RequestContext, installationId: string): Promise<{ ok: boolean; message?: string; checkedAt: string }> {
    const inst = await this.getInstallation(ctx, installationId);
    const hookId = inst.manifest?.hooks.healthCheck;
    let out: { ok: boolean; message?: string };
    if (!hookId) out = { ok: inst.status === 'installed', message: inst.status === 'installed' ? undefined : `status is ${inst.status}` };
    else {
      const res = await this.invoke(ctx, inst, hookId, { trigger: 'hook', payload: { hook: 'healthCheck' } });
      const v = res.result as { ok?: boolean; message?: string } | undefined;
      out = res.ok ? { ok: v?.ok !== false, message: v?.message } : { ok: false, message: res.error };
    }
    const health = { ...out, checkedAt: new Date().toISOString() };
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update app_installation set health = ${JSON.stringify(health)}::jsonb where id = ${installationId}`));
    return health;
  }

  /** Cleans up per-installation data when uninstalling. */
  async purgeData(tx: Tx, installationId: string): Promise<void> {
    await tx.execute(sql`delete from app_kv where installation_id = ${installationId}`);
    await tx.execute(sql`delete from app_variable where installation_id = ${installationId}`);
  }
}

export { NIL_UUID };
