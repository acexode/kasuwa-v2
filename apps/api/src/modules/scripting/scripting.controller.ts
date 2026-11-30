import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { ScriptingService } from './scripting.service';

const uuid = z.string().uuid();
const script = z.object({ name: z.string().min(1).max(120), description: z.string().max(1000).nullable().optional(), campaign: z.string().max(120).nullable().optional(), queue: z.string().max(120).nullable().optional(), direction: z.enum(['INBOUND', 'OUTBOUND', 'BOTH']).nullable().optional(), programmeId: uuid.nullable().optional() });
const version = z.object({ graph: z.unknown(), variant: z.string().min(1).max(20).optional(), weight: z.number().int().min(0).max(1000).optional() });

@ApiTags('scripting')
@Controller('scripts')
export class ScriptingController {
  constructor(private readonly svc: ScriptingService) {}

  @Get()
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext, @Query('status') status?: string) {
    return { data: await this.svc.list(ctx, status) };
  }

  @Post()
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.create(ctx, parse(script, body)) };
  }

  // Declared before `:id` so these literal segments are not captured as ids.
  @Get('for-call/:callId')
  @TenantRoute()
  async forCall(@Ctx() ctx: RequestContext, @Param('callId') callId: string) {
    return { data: await this.svc.forCall(ctx, callId) };
  }

  @Post('runs')
  @TenantRoute()
  async start(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.start(ctx, parse(z.object({ versionId: uuid.optional(), scriptId: uuid.optional(), callId: uuid.optional() }), body)) };
  }

  @Get('runs/:runId')
  @TenantRoute()
  async run(@Ctx() ctx: RequestContext, @Param('runId') runId: string) {
    return { data: await this.svc.getRun(ctx, runId) };
  }

  @Post('runs/:runId/advance')
  @TenantRoute()
  @HttpCode(200)
  async advance(@Ctx() ctx: RequestContext, @Param('runId') runId: string, @Body() body: unknown) {
    return { data: await this.svc.advance(ctx, runId, parse(z.object({ answer: z.string().max(2000).optional(), acknowledged: z.boolean().optional(), fields: z.record(z.string(), z.unknown()).optional() }), body ?? {})) };
  }

  @Put('versions/:versionId')
  @TenantRoute()
  async updateVersion(@Ctx() ctx: RequestContext, @Param('versionId') versionId: string, @Body() body: unknown) {
    return { data: await this.svc.updateVersion(ctx, versionId, parse(version.partial(), body)) };
  }

  @Post('versions/:versionId/publish')
  @TenantRoute()
  @HttpCode(200)
  async publish(@Ctx() ctx: RequestContext, @Param('versionId') versionId: string) {
    return { data: await this.svc.publish(ctx, versionId) };
  }

  @Post('versions/:versionId/archive')
  @TenantRoute()
  @HttpCode(200)
  async archive(@Ctx() ctx: RequestContext, @Param('versionId') versionId: string) {
    return { data: await this.svc.archive(ctx, versionId) };
  }

  @Get(':id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.get(ctx, id) };
  }

  @Get(':id/stats')
  @TenantRoute()
  async stats(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.stats(ctx, id) };
  }

  @Patch(':id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.update(ctx, id, parse(script.partial().extend({ active: z.boolean().optional() }), body)) };
  }

  @Delete(':id')
  @TenantRoute()
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string): Promise<void> {
    await this.svc.remove(ctx, id);
  }
  @Post(':id/client-approval')
  @TenantRoute()
  @HttpCode(200)
  async requestApproval(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.requestClientApproval(ctx, id, parse(z.object({ versionId: uuid.optional() }), body ?? {}).versionId) };
  }

  @Delete(':id/client-approval')
  @TenantRoute()
  async clearApproval(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.clearClientApproval(ctx, id) };
  }

  @Post(':id/versions')
  @TenantRoute()
  async createVersion(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.createVersion(ctx, id, parse(version, body)) };
  }
}
