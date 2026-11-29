import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SEGMENT_OBJECTS } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { SegmentsService } from './segments.service';

const Preview = z.object({ object: z.enum(SEGMENT_OBJECTS).default('person'), rules: z.unknown() });

/** Segment CRUD is the generic records API (`/records/segment`). These routes add evaluation, membership and history. */
@ApiTags('segments')
@Controller('segments')
export class SegmentsController {
  constructor(private readonly svc: SegmentsService, private readonly permissions: PermissionService) {}

  @Get('status')
  @TenantRoute()
  status() {
    return { data: this.svc.consentStatus() };
  }

  @Get('overview')
  @TenantRoute()
  async overview(@Ctx() ctx: RequestContext) {
    await this.permissions.assertObject(ctx, 'segment', 'read');
    return { data: await this.svc.overview(ctx) };
  }

  @Get(':id/used-in')
  @TenantRoute()
  async usedIn(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.permissions.assertObject(ctx, 'segment', 'read');
    return { data: await this.svc.usedIn(ctx, id) };
  }

  @Get(':id/reach')
  @TenantRoute()
  async reach(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.permissions.assertObject(ctx, 'segment', 'read');
    return { data: await this.svc.reach(ctx, id) };
  }

  @Post('preview')
  @TenantRoute()
  async preview(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    await this.permissions.assertObject(ctx, 'segment', 'read');
    const b = parse(Preview, body);
    return { data: await this.svc.preview(ctx, { object: b.object, rules: b.rules }) };
  }

  @Post(':id/refresh')
  @TenantRoute()
  async refresh(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.permissions.assertObject(ctx, 'segment', 'update');
    await this.svc.assertVisible(ctx, id);
    const r = await this.svc.materialise(ctx.tenantId, id);
    return { data: { total: r.total, contactable: r.contactable, joined: r.joined.length, left: r.left.length } };
  }

  @Get(':id/members')
  @TenantRoute()
  async members(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('contactable') contactable?: string, @Query('limit') limit?: string) {
    await this.permissions.assertObject(ctx, 'segment', 'read');
    return { data: await this.svc.members(ctx, id, { contactableOnly: contactable === 'true', limit: limit ? Number(limit) : undefined }) };
  }

  @Get(':id/history')
  @TenantRoute()
  async history(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('limit') limit?: string) {
    await this.permissions.assertObject(ctx, 'segment', 'read');
    return { data: await this.svc.history(ctx, id, limit ? Number(limit) : undefined) };
  }
}
