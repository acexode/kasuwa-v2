import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { SurveyThemesService } from './survey-themes.service';
import { SurveysService } from './surveys.service';

const survey = z.object({
  name: z.string().min(1).max(120), kind: z.enum(['csat', 'nps']), channel: z.enum(['email', 'whatsapp', 'sms']).optional(), question: z.string().min(1).max(500).optional(),
  thankYou: z.string().max(500).optional(), sendOnSolve: z.boolean().optional(), expiresDays: z.number().int().min(1).max(365).optional(), isActive: z.boolean().optional(), programmeId: z.string().uuid().nullable().optional(),
});

@ApiTags('surveys')
@Controller('surveys')
export class SurveysController {
  constructor(private readonly svc: SurveysService, private readonly perms: PermissionService, private readonly themes: SurveyThemesService) {}

  @Get()
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext) { return { data: await this.svc.list(ctx) }; }

  @Post()
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.SERVICE_ADMIN);
    return { data: await this.svc.create(ctx, parse(survey, body)) };
  }

  @Get(':id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) { return { data: await this.svc.get(ctx, id) }; }

  @Patch(':id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.SERVICE_ADMIN);
    return { data: await this.svc.update(ctx, id, parse(survey.partial(), body)) };
  }

  @Delete(':id')
  @TenantRoute()
  async remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.perms.assertFlag(ctx, PermissionFlag.SERVICE_ADMIN);
    await this.svc.remove(ctx, id);
    return { data: { id } };
  }

  /** Groups the survey's comments into themes with the AI gateway. Answers `not_configured` (and changes nothing) when no AI provider is set up. */
  @Post(':id/themes')
  @TenantRoute()
  @HttpCode(200)
  async group(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(z.object({ days: z.number().int().min(1).max(365).default(30) }), body ?? {});
    return { data: await this.themes.group(ctx, id, b.days) };
  }

  @Get(':id/results')
  @TenantRoute()
  async results(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Query('days') days?: string) {
    return { data: await this.svc.results(ctx, id, { days: days ? parse(z.coerce.number().int(), days) : undefined }) };
  }
}

/** Which origins may frame a workspace's web-hosted public pages; read by the web app's middleware, never by browsers directly. */
@ApiExcludeController()
@Controller('public/frame-origins')
export class PublicFrameOriginsController {
  constructor(private readonly svc: SurveysService) {}

  @Get(':kind/:key')
  async origins(@Param('kind') kind: string, @Param('key') key: string) {
    if (kind !== 'tenant' && kind !== 'survey') return { data: { origins: [] as string[] } };
    return { data: { origins: await this.svc.frameOrigins(kind, key) } };
  }
}

/**
 * Unauthenticated survey page API. The signed token is the credential; a GET never records anything (mail scanners prefetch
 * links), only the POST does, and each invite accepts one answer.
 */
@ApiExcludeController()
@Controller('public/surveys')
export class PublicSurveysController {
  constructor(private readonly svc: SurveysService) {}

  @Get(':token')
  async view(@Param('token') token: string) { return { data: await this.svc.publicView(token) }; }

  @Post(':token')
  @HttpCode(200)
  async respond(@Param('token') token: string, @Body() body: unknown) {
    const b = parse(z.object({ score: z.number().int(), comment: z.string().max(2000).optional() }), body);
    return { data: await this.svc.respond(token, b) };
  }
}
