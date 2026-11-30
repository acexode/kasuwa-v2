import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AssignmentService } from './assignment.service';
import { CaptureBody, LeadCaptureService } from './capture.service';
import { ConversionService } from './conversion.service';
import { MissedCallService } from './missed-call.service';

const Uuid = new ParseUUIDPipe();

@ApiTags('leads')
@Controller('leads')
@TenantRoute()
export class LeadsController {
  constructor(
    private readonly conversion: ConversionService,
    private readonly assignment: AssignmentService,
    private readonly capture: LeadCaptureService,
    private readonly missed: MissedCallService,
    private readonly permissions: PermissionService,
  ) {}

  @Get(':id/convert-preview') @ApiOperation({ summary: 'What converting this lead would create or link' })
  async preview(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.conversion.preview(ctx, id) };
  }

  @Post(':id/convert') @HttpCode(200) @ApiOperation({ summary: 'Convert a lead to contact, account and optional deal (one transaction)' })
  async convert(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string, @Body() body: unknown) {
    return { data: await this.conversion.convert(ctx, id, body) };
  }

  @Post(':id/assign') @HttpCode(200) @ApiOperation({ summary: 'Assign (or re-assign) one lead by the assignment rules' })
  async assign(@Ctx() ctx: RequestContext, @Param('id', Uuid) id: string) {
    return { data: await this.assignment.assignLead(ctx, id) };
  }

  @Post('assign/rerun') @HttpCode(200) @ApiOperation({ summary: 'Re-run assignment rules over unassigned (or given) leads' })
  async rerun(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.SALES_ADMIN);
    return { data: await this.assignment.rerun(ctx, body) };
  }

  @Get('assign/summary') @ApiOperation({ summary: 'Unassigned open leads and the open load per owner' })
  async assignSummary(@Ctx() ctx: RequestContext) {
    this.permissions.assertFlag(ctx, PermissionFlag.SALES_ADMIN);
    return { data: await this.assignment.summary(ctx) };
  }

  @Post('assign/preview') @HttpCode(200) @ApiOperation({ summary: 'Dry run: which rule a lead with these values would match' })
  async assignPreview(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.SALES_ADMIN);
    return { data: await this.assignment.preview(ctx, body) };
  }

  @Post('capture') @HttpCode(200) @ApiOperation({ summary: 'Capture a lead: dedup, create, assign' })
  async captureLead(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    const b = parse(CaptureBody, body);
    const { source, ...rest } = b;
    return { data: await this.capture.capture(ctx, { ...rest, tenantId: ctx.tenantId }, source ?? 'API') };
  }

  @Get('capture-config') async config(@Ctx() ctx: RequestContext) {
    this.permissions.assertFlag(ctx, PermissionFlag.SALES_ADMIN);
    return { data: await this.missed.config(ctx) };
  }

  @Post('capture-config/rotate-secret') @HttpCode(200) async rotate(@Ctx() ctx: RequestContext) {
    this.permissions.assertFlag(ctx, PermissionFlag.SALES_ADMIN);
    return { data: await this.missed.rotateSecret(ctx) };
  }
}

/** Public webhook. Hidden from OpenAPI (it has its own shared-secret gate, like the workflow hooks). */
@ApiExcludeController()
@Controller()
export class LeadsPublicController {
  constructor(private readonly missed: MissedCallService) {}

  @Post('public/leads/missed-call/:tenant') @HttpCode(202)
  async missedCall(@Param('tenant') tenant: string, @Headers('x-kasuwa-hook-secret') secret: string | undefined, @Body() body: unknown) {
    return { data: await this.missed.handle(tenant, secret, body) };
  }
}
