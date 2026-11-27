import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { SandboxesService } from './sandboxes.service';

const uuid = z.string().uuid();

/** Configuration export, sandbox import, diff preview and deploy. All routes need SANDBOX_MANAGE. */
@ApiTags('sandboxes')
@Controller('sandboxes')
export class SandboxesController {
  constructor(private readonly svc: SandboxesService) {}

  @Get('export')
  @TenantRoute()
  async export(@Ctx() ctx: RequestContext, @Query() q: Record<string, string>) {
    const p = parse(z.object({ sampleObjects: z.string().max(500).optional(), sampleLimit: z.coerce.number().int().min(1).max(100).optional() }), q);
    return { data: await this.svc.exportConfig(ctx, { sampleObjects: p.sampleObjects?.split(',').map((s) => s.trim()).filter(Boolean), sampleLimit: p.sampleLimit }) };
  }

  @Get()
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.list(ctx) };
  }

  @Post()
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().trim().min(1).max(120), manifest: z.unknown() }), body);
    return { data: await this.svc.create(ctx, b) };
  }

  @Get(':id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.get(ctx, parse(uuid, id)) };
  }

  @Post(':id/preview')
  @HttpCode(200)
  @TenantRoute()
  async preview(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.preview(ctx, parse(uuid, id)) };
  }

  @Post(':id/deploy')
  @HttpCode(200)
  @TenantRoute()
  async deploy(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ includeSample: z.boolean().optional() }), body ?? {});
    return { data: await this.svc.deploy(ctx, parse(uuid, id), b) };
  }

  @Delete(':id')
  @HttpCode(204)
  @TenantRoute()
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.svc.remove(ctx, parse(uuid, id));
  }
}
