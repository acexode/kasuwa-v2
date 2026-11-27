import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { requireFlag } from '../insights/access';
import { TerritoryService } from './territory.service';

const ObjectName = z.string().min(1).max(60);

@ApiTags('territories')
@Controller()
@TenantRoute()
export class TerritoriesController {
  constructor(private readonly svc: TerritoryService) {}

  @Get('territories/summary/:modelId')
  async summary(@Ctx() ctx: RequestContext, @Param('modelId', ParseUUIDPipe) modelId: string) {
    return { data: await this.svc.summary(ctx, modelId) };
  }

  @Post('territory-models/:id/activate')
  @HttpCode(200)
  async activate(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    return { data: await this.svc.activate(ctx, id) };
  }

  @Post('territory-models/:id/clone')
  async clone(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    const b = parse(z.object({ name: z.string().trim().min(1).max(200) }), body, 'Clone');
    return { data: await this.svc.clone(ctx, id, b.name) };
  }

  /** `dryRun=true` previews what a reassignment would change (works on planning models too). */
  @Post('territory-models/:id/reassign')
  @HttpCode(200)
  async reassign(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('dryRun') dryRun?: string) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    return { data: await this.svc.reassign(ctx, id, { dryRun: dryRun === 'true' }) };
  }

  @Get('territories/:id/members')
  async members(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.members(ctx, id) };
  }

  @Put('territories/:id/members/:memberId')
  async setMember(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('memberId', ParseUUIDPipe) memberId: string, @Body() body: unknown) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    const b = parse(z.object({ role: z.string().trim().min(1).max(60).default('MEMBER') }), body, 'Member');
    await this.svc.setMember(ctx, id, memberId, b.role);
    return { data: { ok: true } };
  }

  @Delete('territories/:id/members/:memberId')
  async removeMember(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('memberId', ParseUUIDPipe) memberId: string) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    await this.svc.removeMember(ctx, id, memberId);
    return { data: { ok: true } };
  }

  @Get('records/:object/:id/territories')
  async forRecord(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.forRecord(ctx, parse(ObjectName, object, 'Object'), id) };
  }

  @Put('records/:object/:id/territories/:territoryId')
  async assign(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string, @Param('territoryId', ParseUUIDPipe) territoryId: string) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    await this.svc.assignManually(ctx, parse(ObjectName, object, 'Object'), id, territoryId);
    return { data: { ok: true } };
  }

  @Delete('records/:object/:id/territories/:territoryId')
  async unassign(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id', ParseUUIDPipe) id: string, @Param('territoryId', ParseUUIDPipe) territoryId: string) {
    requireFlag(ctx, PermissionFlag.REVENUE_ADMIN);
    await this.svc.unassign(ctx, parse(ObjectName, object, 'Object'), id, territoryId);
    return { data: { ok: true } };
  }
}
