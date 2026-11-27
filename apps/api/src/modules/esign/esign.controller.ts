import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { CreateEnvelopeSchema, EsignService, type SignerContext } from './esign.service';

const uuid = z.string().uuid();

@ApiTags('esign')
@Controller('esign')
export class EsignController {
  constructor(private readonly svc: EsignService) {}

  @Get('envelopes')
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext, @Query() q: Record<string, string>) {
    const p = parse(z.object({ object: z.string().optional(), id: uuid.optional(), status: z.string().max(20).optional() }), q);
    return { data: await this.svc.list(ctx, { status: p.status, target: p.object && p.id ? { object: p.object, id: p.id } : undefined }) };
  }

  @Post('envelopes')
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.create(ctx, parse(CreateEnvelopeSchema, body)) };
  }

  @Get('envelopes/:id')
  @TenantRoute()
  async detail(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.detail(ctx, parse(uuid, id)) };
  }

  @Post('envelopes/:id/send')
  @HttpCode(200)
  @TenantRoute()
  async send(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.send(ctx, parse(uuid, id)) };
  }

  @Post('envelopes/:id/remind')
  @HttpCode(200)
  @TenantRoute()
  async remind(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.remind(ctx, parse(uuid, id)) };
  }

  @Post('envelopes/:id/void')
  @HttpCode(200)
  @TenantRoute()
  async voidIt(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.voidEnvelope(ctx, parse(uuid, id), parse(z.object({ reason: z.string().max(500).optional() }), body ?? {}).reason) };
  }

  @Get('envelopes/:id/audit')
  @TenantRoute()
  async audit(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.audit(ctx, parse(uuid, id)) };
  }

  @Get('envelopes/:id/tracking')
  @TenantRoute()
  async tracking(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.tracking(ctx, parse(uuid, id)) };
  }

  @Get('envelopes/:id/downloads')
  @TenantRoute()
  async downloads(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.downloads(ctx, parse(uuid, id)) };
  }
}

const who = (req: Request, ua?: string): SignerContext => ({ ip: req.ip ?? null, userAgent: ua?.slice(0, 300) ?? null });

/**
 * Signer-facing routes. No session: the signing token in the path is the credential (HMAC-signed, names tenant and
 * signer). They are on the isolation suite's PUBLIC list for that reason; each route re-validates the token.
 */
@ApiTags('esign-public')
@Controller('public/sign')
export class EsignPublicController {
  constructor(private readonly svc: EsignService) {}

  @Get(':token')
  async view(@Param('token') token: string, @Req() req: Request, @Headers('user-agent') ua?: string) {
    return { data: await this.svc.publicView(token, who(req, ua)) };
  }

  @Get(':token/document')
  async document(@Param('token') token: string, @Res() res: Response) {
    const d = await this.svc.publicDocument(token);
    res.set({ 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${d.filename.replace(/[^\w.\- ()]/g, '_')}"`, 'cache-control': 'no-store' }).send(d.content);
  }

  @Post(':token/otp')
  @HttpCode(200)
  async otp(@Param('token') token: string, @Req() req: Request, @Headers('user-agent') ua?: string) {
    return { data: await this.svc.requestOtp(token, who(req, ua)) };
  }

  @Post(':token/otp/verify')
  @HttpCode(200)
  async verify(@Param('token') token: string, @Body() body: unknown, @Req() req: Request, @Headers('user-agent') ua?: string) {
    return { data: await this.svc.verifyOtp(token, parse(z.object({ code: z.string().regex(/^\d{6}$/) }), body).code, who(req, ua)) };
  }

  @Post(':token/track')
  @HttpCode(200)
  async track(@Param('token') token: string, @Body() body: unknown) {
    return { data: await this.svc.track(token, parse(z.object({ seconds: z.number().min(0).max(3600) }), body).seconds) };
  }

  @Post(':token/sign')
  @HttpCode(200)
  async sign(@Param('token') token: string, @Body() body: unknown, @Req() req: Request, @Headers('user-agent') ua?: string) {
    const b = parse(z.object({ values: z.record(z.string(), z.unknown()), consent: z.boolean() }), body);
    return { data: await this.svc.sign(token, b, who(req, ua)) };
  }

  @Post(':token/decline')
  @HttpCode(200)
  async decline(@Param('token') token: string, @Body() body: unknown, @Req() req: Request, @Headers('user-agent') ua?: string) {
    return { data: await this.svc.decline(token, parse(z.object({ reason: z.string().max(500).optional() }), body ?? {}).reason, who(req, ua)) };
  }
}
