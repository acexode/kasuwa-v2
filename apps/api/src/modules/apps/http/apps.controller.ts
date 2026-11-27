import { All, Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { diffManifests, parseAppManifest } from '@kasuwa/shared/app-manifest';
import { getRequestContext } from '../../../core/request-context/request-context';
import { LifecycleService } from '../lifecycle.service';
import { FunctionService } from '../function.service';
import { VariablesService } from '../variables.service';
import { RegistryService } from '../registry.service';
import { TriggerService } from '../trigger.service';
import { HooksService } from '../hooks.service';
import { MarketplaceService } from '../marketplace/marketplace.service';
import { AppsError } from '../errors';

import { TenantRoute } from '../../../core/auth/guards';

const AppsRoute = TenantRoute;

const parse = <T extends z.ZodType>(schema: T, v: unknown): z.infer<T> => {
  const r = schema.safeParse(v);
  if (!r.success) throw new AppsError('validation_failed', r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), 422);
  return r.data;
};

const InstallBody = z.object({
  slug: z.string(), version: z.string().optional(), variables: z.record(z.string(), z.string()).optional(),
  acceptPermissions: z.boolean(), acceptBilling: z.boolean().optional(),
});
const UpgradeBody = z.object({ version: z.string().optional(), allowDestructive: z.boolean().optional(), variables: z.record(z.string(), z.string()).optional() });
const ImportBody = z.object({ npm: z.string().optional(), version: z.string().optional(), tarballUrl: z.string().url().optional(), integrity: z.string().optional(), isPublic: z.boolean().optional() })
  .refine((v) => Boolean(v.npm) !== Boolean(v.tarballUrl), 'Provide exactly one of npm or tarballUrl');

type HttpReq = { method: string; query: Record<string, string>; headers: Record<string, string>; body: unknown; params: { path?: string | string[] } };

@Controller('apps')
export class AppsController {
  constructor(
    private readonly lifecycle: LifecycleService,
    private readonly functions: FunctionService,
    private readonly variables: VariablesService,
    private readonly registry: RegistryService,
    private readonly triggers: TriggerService,
    private readonly hooks: HooksService,
  ) {}

  // ---- install flow ----

  @AppsRoute() @Get('preview/:slug')
  preview(@Param('slug') slug: string, @Query('version') version?: string) {
    return this.lifecycle.preview(getRequestContext(), slug, version).then((data) => ({ data }));
  }

  @AppsRoute() @Post('installed') @HttpCode(202)
  async install(@Body() body: unknown) {
    return { data: await this.lifecycle.requestInstall(getRequestContext(), parse(InstallBody, body)) };
  }

  @AppsRoute() @Get('installed')
  async listInstalled() {
    return { data: await this.lifecycle.listInstalled(getRequestContext()) };
  }

  @AppsRoute() @Get('installed/:id')
  async getInstalled(@Param('id') id: string) {
    return { data: await this.lifecycle.getInstalled(getRequestContext(), id) };
  }

  @AppsRoute() @Get('installed/:id/jobs')
  async jobs(@Param('id') id: string) {
    return { data: await this.lifecycle.listJobs(getRequestContext(), id) };
  }

  @AppsRoute() @Get('jobs/:jobId')
  async job(@Param('jobId') jobId: string) {
    const j = await this.lifecycle.getJob(getRequestContext(), jobId);
    if (!j) throw new AppsError('not_found', 'Job not found', 404);
    return { data: j };
  }

  @AppsRoute() @Post('installed/:id/upgrade') @HttpCode(202)
  async upgrade(@Param('id') id: string, @Body() body: unknown) {
    return { data: await this.lifecycle.requestUpgrade(getRequestContext(), id, parse(UpgradeBody, body ?? {})) };
  }

  /** Developer sync: `kasuwa app apply` posts the built manifest here. `dryRun` returns the diff without changing anything. */
  @AppsRoute() @Post('installed/:id/apply') @HttpCode(202)
  async apply(@Param('id') id: string, @Body() body: { manifest?: unknown; allowDestructive?: boolean; dryRun?: boolean }) {
    const ctx = getRequestContext();
    const manifest = parseAppManifest(body?.manifest);
    if (body?.dryRun) {
      const inst = await this.functions.getInstallation(ctx, id);
      return { data: { diff: diffManifests(inst.manifest, manifest) } };
    }
    return { data: await this.lifecycle.requestApply(ctx, id, manifest, body?.allowDestructive === true) };
  }

  @AppsRoute() @Delete('installed/:id') @HttpCode(202)
  async uninstall(@Param('id') id: string, @Query('confirm') confirm?: string) {
    return { data: await this.lifecycle.requestUninstall(getRequestContext(), id, { confirm: confirm === 'true' }) };
  }

  // ---- variables, logs, health ----

  @AppsRoute() @Put('installed/:id/variables/:key') @HttpCode(204)
  async setVariable(@Param('id') id: string, @Param('key') key: string, @Body() body: { value?: unknown }) {
    const ctx = getRequestContext();
    this.requireManage(ctx.permissionFlags);
    const inst = await this.functions.getInstallation(ctx, id);
    if (!inst.manifest) throw new AppsError('invalid_state', 'App is not installed', 409);
    if (typeof body?.value !== 'string') throw new AppsError('validation_failed', 'value must be a string', 422);
    await this.variables.set(ctx, id, inst.manifest, key, body.value);
  }

  @AppsRoute() @Delete('installed/:id/variables/:key') @HttpCode(204)
  async clearVariable(@Param('id') id: string, @Param('key') key: string) {
    const ctx = getRequestContext();
    this.requireManage(ctx.permissionFlags);
    await this.variables.clear(ctx, id, key);
  }

  @AppsRoute() @Get('installed/:id/logs')
  async logs(@Param('id') id: string, @Query('limit') limit?: string) {
    return { data: await this.functions.logs(getRequestContext(), id, limit ? Number(limit) : 100) };
  }

  @AppsRoute() @Post('installed/:id/health')
  async health(@Param('id') id: string) {
    return { data: await this.functions.healthCheck(getRequestContext(), id) };
  }

  // ---- running things ----

  @AppsRoute() @Post('installed/:id/functions/:name/invoke')
  async invoke(@Param('id') id: string, @Param('name') name: string, @Body() body: { payload?: unknown }) {
    const ctx = getRequestContext();
    const inst = await this.functions.getInstallation(ctx, id);
    const res = await this.functions.invoke(ctx, inst, name, { trigger: 'command', payload: body?.payload ?? null });
    return { data: { ok: res.ok, result: res.result, error: res.error, logs: res.logs, durationMs: res.durationMs, invocationId: res.invocationId } };
  }

  /** HTTP trigger: `/apps/installed/:id/http/<path>` runs the function whose manifest declares that route. */
  @AppsRoute() @All('installed/:id/http/*path')
  async http(@Param('id') id: string, @Req() req: HttpReq) {
    const ctx = getRequestContext();
    const inst = await this.functions.getInstallation(ctx, id);
    const raw = req.params.path;
    const path = `/${Array.isArray(raw) ? raw.join('/') : (raw ?? '')}`;
    const hit = inst.manifest ? this.triggers.matchHttp(inst.manifest, req.method, path) : null;
    if (!hit) throw new AppsError('route_not_found', `No function serves ${req.method} ${path}`, 404);
    const res = await this.functions.invoke(ctx, inst, hit.fnName, { trigger: 'http', payload: { method: req.method, path, query: req.query, headers: {}, body: req.body ?? null } });
    if (!res.ok) throw new AppsError('function_failed', res.error ?? 'Function failed', res.timedOut ? 504 : 502);
    return res.result ?? null;
  }

  /** Source of a front component bundle for the sandboxed iframe host. */
  @AppsRoute() @Get('installed/:id/front-components/:componentId')
  async frontComponent(@Param('id') id: string, @Param('componentId') componentId: string) {
    const inst = await this.functions.getInstallation(getRequestContext(), id);
    const fc = inst.manifest?.frontComponents.find((f) => f.universalId === componentId || f.name === componentId);
    if (!fc?.code) throw new AppsError('not_found', 'Front component not found', 404);
    return { data: { name: fc.name, universalId: fc.universalId, code: fc.code, slots: fc.slots } };
  }

  // ---- outbound hooks (Zapier REST hooks and API-created subscriptions) ----

  @AppsRoute() @Post('hooks') @HttpCode(201)
  async subscribe(@Body() body: unknown) {
    const b = parse(z.object({ targetUrl: z.string(), event: z.string(), object: z.string().optional(), source: z.enum(['api', 'zapier']).optional() }), body);
    return { data: await this.hooks.subscribe(getRequestContext(), b) };
  }

  @AppsRoute() @Get('hooks')
  async listHooks() {
    return { data: await this.hooks.list(getRequestContext()) };
  }

  @AppsRoute() @Delete('hooks/:id') @HttpCode(204)
  async unsubscribe(@Param('id') id: string) {
    await this.hooks.unsubscribe(getRequestContext(), id);
  }

  // ---- developer registrations ----

  @AppsRoute() @Get('registrations')
  async registrations() {
    return { data: await this.registry.listOwned(getRequestContext().tenantId) };
  }

  @AppsRoute() @Post('registrations') @HttpCode(201)
  async publish(@Body() body: { manifest?: unknown }) {
    const ctx = getRequestContext();
    this.requireManage(ctx.permissionFlags);
    const { registration, created } = await this.registry.publishVersion({ manifest: body?.manifest, sourceType: 'local', ownerTenantId: ctx.tenantId });
    return { data: { registration, created } };
  }

  @AppsRoute() @Get('registrations/:slug/versions')
  async versions(@Param('slug') slug: string) {
    const ctx = getRequestContext();
    const reg = await this.registry.getBySlug(slug);
    if (!reg || reg.ownerTenantId !== ctx.tenantId) throw new AppsError('app_not_found', 'App not found', 404);
    return { data: await this.registry.listVersions(reg.id) };
  }

  private requireManage(flags: Set<string>): void {
    if (!flags.has(PermissionFlag.APPLICATIONS)) throw new AppsError('forbidden', 'The APPLICATIONS permission is required', 403);
  }
}

/** Public catalogue (no auth) plus npm/tarball import for developers. */
@Controller('apps/marketplace')
export class MarketplaceController {
  constructor(private readonly market: MarketplaceService) {}

  @Get()
  async list(@Query('q') q?: string, @Query('category') category?: string, @Query('featured') featured?: string) {
    return { data: await this.market.list({ q, category, featured: featured === undefined ? undefined : featured === 'true' }) };
  }

  @Get('featured')
  async featured() {
    return { data: await this.market.list({ featured: true }) };
  }

  @Get(':slug')
  async detail(@Param('slug') slug: string) {
    return { data: await this.market.detail(slug) };
  }

  @AppsRoute() @Post('import') @HttpCode(201)
  async importPackage(@Body() body: unknown) {
    const ctx = getRequestContext();
    if (!ctx.permissionFlags.has(PermissionFlag.APPLICATIONS)) throw new AppsError('forbidden', 'The APPLICATIONS permission is required', 403);
    const b = parse(ImportBody, body);
    const owner = { tenantId: ctx.tenantId, isPublic: b.isPublic };
    const data = b.npm ? await this.market.importFromNpm(b.npm, b.version, owner) : await this.market.importTarball(b.tarballUrl!, { sourceType: 'tarball', integrity: b.integrity, owner });
    return { data };
  }
}
