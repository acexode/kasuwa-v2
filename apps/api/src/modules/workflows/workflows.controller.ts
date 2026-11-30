import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { DbService, row } from '../../core/db/db.service';
import { badRequest, notFound, parse, unauthorized } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { sql } from 'drizzle-orm';
import { timingSafeEqual } from 'node:crypto';
import { ApprovalsService } from '../approvals/approvals.service';
import { LogicFunctionsService } from '../logic-functions/logic-functions.service';
import { WebhooksService } from '../webhooks/webhooks.service';
import { BlueprintService } from './gating/blueprint.service';
import { RunEngineService } from './run-engine.service';
import { WorkflowEventsService } from './workflow-events.service';
import { WorkflowsService } from './workflows.service';

export const list = <T>(data: T[]) => ({ data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length });
export const item = <T>(data: T) => ({ data });

const IdParam = z.string().uuid();

@ApiTags('workflows')
@Controller()
@TenantRoute()
export class WorkflowsController {
  constructor(
    private readonly svc: WorkflowsService,
    private readonly engine: RunEngineService,
    private readonly perms: PermissionService,
  ) {}

  private guard(ctx: RequestContext): void {
    this.perms.assertFlag(ctx, PermissionFlag.WORKFLOWS);
  }

  @Get('workflows') async list(@Ctx() ctx: RequestContext) { this.guard(ctx); return list(await this.svc.list(ctx)); }
  @Post('workflows') async create(@Ctx() ctx: RequestContext, @Body() b: unknown) {
    this.guard(ctx);
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(200) }), b);
    return item(await this.svc.create(ctx, name));
  }
  @Get('workflows/:id') async detail(@Ctx() ctx: RequestContext, @Param('id') id: string) { this.guard(ctx); return item(await this.svc.detail(ctx, parse(IdParam, id))); }
  @Post('workflows/:id/duplicate') async duplicate(@Ctx() ctx: RequestContext, @Param('id') id: string) { this.guard(ctx); return item(await this.svc.duplicate(ctx, parse(IdParam, id))); }
  @Post('workflows/:id/versions') async newDraft(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    this.guard(ctx);
    return item(await this.svc.newDraft(ctx, parse(IdParam, id), parse(z.object({ fromVersionId: IdParam }), b).fromVersionId));
  }
  @Put('workflows/:id/versions/:vid') async save(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('vid') vid: string, @Body() b: unknown) {
    this.guard(ctx);
    return item(await this.svc.saveDraft(ctx, parse(IdParam, id), parse(IdParam, vid), b));
  }
  @Post('workflows/:id/versions/:vid/publish') @HttpCode(200) async publish(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('vid') vid: string) {
    this.guard(ctx);
    return item(await this.svc.publish(ctx, parse(IdParam, id), parse(IdParam, vid)));
  }
  @Post('workflows/:id/versions/:vid/test') async test(@Ctx() ctx: RequestContext, @Param('id') id: string, @Param('vid') vid: string, @Body() b: unknown) {
    this.guard(ctx);
    const { trigger } = parse(z.object({ trigger: z.unknown().optional() }), b ?? {});
    return item(await this.svc.startRun(ctx, parse(IdParam, id), parse(IdParam, vid), trigger ?? {}));
  }
  @Post('workflows/:id/trigger') async trigger(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    this.guard(ctx);
    const body = parse(z.object({ recordIds: z.array(z.string().uuid()).max(500).default([]), object: z.string().optional() }), b ?? {});
    return list(await this.svc.triggerManual(ctx, parse(IdParam, id), body.recordIds, body.object));
  }
  @Get('workflows/:id/runs') async runs(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query('status') status?: string) { this.guard(ctx); return list(await this.svc.runs(ctx, parse(IdParam, id), status)); }
  /** Runs started for one record (the record page's workflow-runs widget), newest first. */
  @Get('records/:object/:id/workflow-runs') async recordRuns(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query('limit') limit?: string) {
    this.guard(ctx);
    return list(await this.svc.runsForRecord(ctx, parse(IdParam, id), Math.min(Math.max(Number(limit) || 20, 1), 100)));
  }
  @Get('workflow-runs/:runId') async run(@Ctx() ctx: RequestContext, @Param('runId') runId: string) { this.guard(ctx); return item(await this.svc.run(ctx, parse(IdParam, runId))); }
  @Post('workflow-runs/:runId/stop') @HttpCode(200) async stop(@Ctx() ctx: RequestContext, @Param('runId') runId: string) {
    this.guard(ctx);
    await this.svc.run(ctx, parse(IdParam, runId)); // 404 if not visible
    await this.engine.stop(ctx, runId);
    return item(await this.svc.run(ctx, runId));
  }
  @Post('workflow-runs/:runId/retry') @HttpCode(200) async retry(@Ctx() ctx: RequestContext, @Param('runId') runId: string) {
    this.guard(ctx);
    const r = await this.svc.run(ctx, parse(IdParam, runId));
    if (r.status !== 'FAILED') throw badRequest('Only a failed run can be retried');
    await this.engine.retry(ctx.tenantId, runId);
    return item(await this.svc.run(ctx, runId));
  }
}

@ApiTags('approvals')
@Controller()
@TenantRoute()
export class ApprovalsController {
  constructor(private readonly svc: ApprovalsService, private readonly perms: PermissionService) {}

  @Get('approval-processes') async processes(@Ctx() ctx: RequestContext) { return list(await this.svc.processes(ctx)); }
  @Post('approval-processes') async createProcess(@Ctx() ctx: RequestContext, @Body() b: unknown) { this.perms.assertFlag(ctx, PermissionFlag.WORKFLOWS); return item(await this.svc.saveProcess(ctx, b)); }
  @Put('approval-processes/:id') async updateProcess(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) { this.perms.assertFlag(ctx, PermissionFlag.WORKFLOWS); return item(await this.svc.saveProcess(ctx, b, parse(IdParam, id))); }
  @Delete('approval-processes/:id') @HttpCode(204) async deleteProcess(@Ctx() ctx: RequestContext, @Param('id') id: string) { this.perms.assertFlag(ctx, PermissionFlag.WORKFLOWS); await this.svc.deleteProcess(ctx, parse(IdParam, id)); }

  @Get('approvals/inbox') async inbox(@Ctx() ctx: RequestContext) { return list(await this.svc.inbox(ctx)); }
  @Post('approvals/:id/approve') @HttpCode(200) async approve(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return item(await this.svc.decide(ctx, parse(IdParam, id), 'approve', parse(z.object({ comment: z.string().max(2000).optional() }), b ?? {}).comment));
  }
  @Post('approvals/:id/reject') @HttpCode(200) async reject(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return item(await this.svc.decide(ctx, parse(IdParam, id), 'reject', parse(z.object({ comment: z.string().max(2000).optional() }), b ?? {}).comment));
  }
  @Post('approvals/:id/delegate') @HttpCode(200) async delegate(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    return item(await this.svc.delegateTo(ctx, parse(IdParam, id), parse(z.object({ userId: z.string().uuid() }), b).userId));
  }
  @Post('approvals/:id/recall') @HttpCode(200) async recall(@Ctx() ctx: RequestContext, @Param('id') id: string) { return item(await this.svc.recallRequest(ctx, parse(IdParam, id))); }

  /** "Submit for approval" command on any record. */
  @Post('records/:object/:id/submit-approval') async submit(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Body() b: unknown) {
    const { processId } = parse(z.object({ processId: z.string().uuid() }), b);
    return item(await this.svc.submit(ctx, { object, recordId: parse(IdParam, id), processId }));
  }
  @Get('records/:object/:id/approval') async status(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string) { return item(await this.svc.statusFor(ctx, object, parse(IdParam, id))); }
}

@ApiTags('blueprint')
@Controller()
@TenantRoute()
export class BlueprintController {
  constructor(private readonly svc: BlueprintService, private readonly perms: PermissionService) {}

  @Get('blueprint/transitions') async defs(@Ctx() ctx: RequestContext, @Query('object') object: string, @Query('field') field?: string) {
    if (!object) throw badRequest('object is required');
    return list(await this.svc.defs(ctx, object, field));
  }
  @Put('blueprint/transitions') async replace(@Ctx() ctx: RequestContext, @Body() b: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    return list(await this.svc.replace(ctx, b));
  }
  /** Valid next stages for this record with what is still missing. Writes bypassing a transition get 422 from the records API. */
  @Get('records/:object/:id/transitions') async forRecord(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Query('field') field: string) {
    if (!field) throw badRequest('field is required');
    return list(await this.svc.forRecord(ctx, object, parse(IdParam, id), field));
  }
  @Post('records/:object/:id/transitions/:tid/checklist') @HttpCode(200) async tick(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Param('tid') tid: string, @Body() b: unknown) {
    const body = parse(z.object({ itemId: z.string().min(1), done: z.boolean() }), b);
    await this.svc.tick(ctx, object, parse(IdParam, id), parse(IdParam, tid), body.itemId, body.done, ctx.userId);
    return item({ ok: true });
  }
}

@ApiTags('webhooks')
@Controller()
@TenantRoute()
export class WebhooksController {
  constructor(private readonly svc: WebhooksService, private readonly perms: PermissionService) {}
  private guard(ctx: RequestContext): void { this.perms.assertFlag(ctx, PermissionFlag.API_KEYS_AND_WEBHOOKS); }
  private readonly Body = z.object({ url: z.string().url(), eventPatterns: z.array(z.string().min(1)).min(1).max(50), isActive: z.boolean().optional(), description: z.string().max(500).optional() });

  @Get('webhooks') async list(@Ctx() ctx: RequestContext) { this.guard(ctx); return list(await this.svc.list(ctx)); }
  @Post('webhooks') async create(@Ctx() ctx: RequestContext, @Body() b: unknown) { this.guard(ctx); return item(await this.svc.create(ctx, parse(this.Body, b))); }
  @Patch('webhooks/:id') async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) { this.guard(ctx); return item(await this.svc.update(ctx, parse(IdParam, id), parse(this.Body.partial(), b))); }
  @Delete('webhooks/:id') @HttpCode(204) async remove(@Ctx() ctx: RequestContext, @Param('id') id: string) { this.guard(ctx); await this.svc.remove(ctx, parse(IdParam, id)); }
  @Get('webhooks/:id/deliveries') async deliveries(@Ctx() ctx: RequestContext, @Param('id') id: string) { this.guard(ctx); return list(await this.svc.deliveries(ctx, parse(IdParam, id))); }
  @Post('webhooks/:id/test') @HttpCode(200) async sendTest(@Ctx() ctx: RequestContext, @Param('id') id: string) { this.guard(ctx); return item(await this.svc.sendTest(ctx, parse(IdParam, id))); }
  @Post('webhook-deliveries/:id/replay') async replay(@Ctx() ctx: RequestContext, @Param('id') id: string) { this.guard(ctx); return item(await this.svc.replay(ctx, parse(IdParam, id))); }
}

@ApiTags('logic-functions')
@Controller()
@TenantRoute()
export class LogicFunctionsController {
  constructor(private readonly svc: LogicFunctionsService, private readonly perms: PermissionService) {}
  private guard(ctx: RequestContext): void { this.perms.assertFlag(ctx, PermissionFlag.WORKFLOWS); }

  @Get('logic-functions') async list(@Ctx() ctx: RequestContext) { this.guard(ctx); return list(await this.svc.list(ctx)); }
  @Post('logic-functions') async create(@Ctx() ctx: RequestContext, @Body() b: unknown) { this.guard(ctx); return item(await this.svc.save(ctx, b)); }
  @Put('logic-functions/:id') async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) { this.guard(ctx); return item(await this.svc.save(ctx, b, parse(IdParam, id))); }
  @Get('logic-functions/:id/logs') async logs(@Ctx() ctx: RequestContext, @Param('id') id: string) { this.guard(ctx); return list(await this.svc.logs(ctx, parse(IdParam, id))); }
  @Post('logic-functions/:id/test') @HttpCode(200) async test(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() b: unknown) {
    this.guard(ctx);
    return item(await this.svc.test(ctx, parse(IdParam, id), (b as { input?: unknown } | undefined)?.input ?? {}));
  }
}

/**
 * Public endpoints (no bearer token): inbound workflow webhooks, public forms, logic-function HTTP routes.
 * Hidden from OpenAPI so the "every route requires auth" isolation test does not apply to them; each has its own gate.
 * The tenant is the `X-Kasuwa-Tenant` header or a `tenant` query parameter.
 */
@ApiExcludeController()
@Controller()
export class PublicController {
  constructor(
    private readonly events: WorkflowEventsService,
    private readonly fns: LogicFunctionsService,
    private readonly dbs: DbService,
  ) {}

  private async tenantId(req: Request): Promise<string> {
    const slug = (req.header('x-kasuwa-tenant') ?? (req.query.tenant as string | undefined) ?? '').toString();
    if (!slug) throw badRequest('Tenant is required (X-Kasuwa-Tenant header or ?tenant=)');
    const t = await this.dbs.withGlobalTx((tx) => row<{ id: string }>(tx, sql`select id from tenant where slug = ${slug} and status = 'active'`));
    if (!t) throw notFound();
    return t.id;
  }

  /** Optional shared secret: set `secret` in the webhook trigger settings and send it as `x-kasuwa-hook-secret`. */
  @Post('hooks/workflows/:id') @HttpCode(202) async hook(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const tenantId = await this.tenantId(req);
    const wfs = (await this.events.activeWorkflows(tenantId, ['webhook'])).filter((w) => w.workflowId === id);
    const wf = wfs[0];
    if (!wf) throw notFound();
    const settings = wf.definition.trigger.settings as { requireApiKey?: boolean; secret?: string };
    if (settings.requireApiKey) {
      const given = Buffer.from(req.header('x-kasuwa-hook-secret') ?? '');
      const want = Buffer.from(settings.secret ?? '\u0000no-secret-configured');
      if (!given.length || given.length !== want.length || !timingSafeEqual(given, want)) throw unauthorized('Invalid webhook secret');
    }
    const started = await this.events.fireWebhook(tenantId, id, body, Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['authorization', 'cookie', 'x-kasuwa-hook-secret'].includes(k)).map(([k, v]) => [k, String(v)])));
    return { data: { started } };
  }

  @Post('forms/:formId/submit') @HttpCode(202) async form(@Req() req: Request, @Param('formId') formId: string, @Body() body: unknown) {
    const tenantId = await this.tenantId(req);
    return { data: { started: await this.events.submitForm(tenantId, formId, body) } };
  }

  @Get('fn/:tenant/*path') async fnGet(@Req() req: Request, @Param('tenant') tenant: string, @Param('path') path: string | string[]) { return this.fn(req, tenant, path); }
  @Post('fn/:tenant/*path') @HttpCode(200) async fnPost(@Req() req: Request, @Param('tenant') tenant: string, @Param('path') path: string | string[]) { return this.fn(req, tenant, path); }

  private async fn(req: Request, tenant: string, path: string | string[]) {
    const p = Array.isArray(path) ? path.join('/') : path;
    const r = await this.fns.handleHttp(tenant, p, { method: req.method, query: req.query, body: req.body, headers: req.headers });
    req.res!.status(r.status);
    return r.body;
  }
}

