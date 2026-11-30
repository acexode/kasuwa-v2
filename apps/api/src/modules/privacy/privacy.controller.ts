import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { DsarService } from './dsar.service';

const CreateBody = z.object({
  type: z.enum(['ACCESS', 'ERASURE']), personId: z.string().uuid().optional(), regime: z.enum(['NDPA', 'POPIA', 'KENYA_DPA']).optional(),
  requesterName: z.string().max(200).optional(), requesterEmail: z.string().email().max(320).optional(), notes: z.string().max(5000).optional(),
  receivedAt: z.string().datetime().optional(),
});
const IdentityBody = z.object({ status: z.enum(['VERIFIED', 'FAILED', 'PENDING']), note: z.string().max(2000).optional() });
const RejectBody = z.object({ reason: z.string().min(1).max(2000) });
const ErasureBody = z.object({ mode: z.enum(['anonymise', 'delete']).optional() });

@ApiTags('privacy')
@Controller('privacy/dsar')
@TenantRoute()
export class PrivacyController {
  constructor(
    private readonly dsar: DsarService,
    private readonly permissions: PermissionService,
  ) {}

  private manage(ctx: RequestContext): void {
    this.permissions.assertFlag(ctx, PermissionFlag.DSAR_MANAGE);
  }

  @Get()
  @ApiOperation({ summary: 'DSAR queue with statutory clock state' })
  async list(@Ctx() ctx: RequestContext, @Query('status') status?: string, @Query('overdue') overdue?: string) {
    this.manage(ctx);
    return this.dsar.list(ctx, { status, overdue: overdue === 'true' });
  }

  @Post()
  @ApiOperation({ summary: 'Log an access or erasure request; the due date comes from the regime clock' })
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.dsar.create(ctx, parse(CreateBody, body)) };
  }

  @Get(':id')
  async get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.manage(ctx);
    return { data: await this.dsar.get(ctx, id) };
  }

  @Post(':id/identity')
  @HttpCode(200)
  @ApiOperation({ summary: 'Record the identity-verification outcome' })
  async identity(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.manage(ctx);
    const b = parse(IdentityBody, body);
    return { data: await this.dsar.setIdentity(ctx, id, b.status, b.note) };
  }

  @Post(':id/reject')
  @HttpCode(200)
  async reject(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.manage(ctx);
    return { data: await this.dsar.reject(ctx, id, parse(RejectBody, body).reason) };
  }

  @Post(':id/fulfil-access')
  @HttpCode(200)
  @ApiOperation({ summary: 'Build the ZIP of everything held about the person and complete the request' })
  async fulfilAccess(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.manage(ctx);
    return { data: await this.dsar.fulfilAccess(ctx, id) };
  }

  @Post(':id/fulfil-erasure')
  @HttpCode(200)
  @ApiOperation({ summary: 'Anonymise or delete across objects, respecting legal holds; issues a certificate' })
  async fulfilErasure(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.manage(ctx);
    const out = await this.dsar.fulfilErasure(ctx, id, parse(ErasureBody, body ?? {}));
    return { data: out };
  }

  @Get(':id/export')
  @ApiOperation({ summary: 'Download the access ZIP' })
  async export(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    this.manage(ctx);
    const f = await this.dsar.exportBytes(ctx, id);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    res.send(f.content);
  }
}
