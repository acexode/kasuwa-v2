import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res, UseFilters } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../../core/db/db.service';
import { badRequest, notFound, parse, ProblemException } from '../../core/http/problem';
import { BookingService } from '../calendar/booking.service';
import { CampaignsService, parseResendFeedback, parseSesFeedback } from '../campaigns/campaigns.service';
import { UnsubscribeService } from '../campaigns/unsubscribe.service';
import { MailErrorFilter } from '../mail-common/error-filter';
import { PushService } from './push.service';
import { parseResendInbound, parseSesInbound, SharedInboxService } from './shared-inbox.service';
import { TRANSPARENT_GIF, TrackingService } from './tracking.service';

const secretOk = (given: string | undefined, expected: string | undefined): boolean => {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Unauthenticated endpoints: tracking pixel and click redirect, unsubscribe page, public booking, and provider
 * webhooks. Webhooks are authenticated by a shared secret (`MAIL_WEBHOOK_SECRET`, as `?secret=` or `x-webhook-secret`).
 */
@ApiExcludeController()
@Controller()
@UseFilters(MailErrorFilter)
export class PublicController {
  constructor(
    private readonly tracking: TrackingService,
    private readonly unsub: UnsubscribeService,
    private readonly booking: BookingService,
    private readonly campaigns: CampaignsService,
    private readonly shared: SharedInboxService,
    private readonly push: PushService,
    private readonly db: DbService,
  ) {}

  private guard(secret: string | undefined, header: string | undefined): void {
    const expected = process.env.MAIL_WEBHOOK_SECRET;
    if (!expected) throw new ProblemException(503, 'Service Unavailable', 'Webhooks are not configured (MAIL_WEBHOOK_SECRET)');
    if (!secretOk(secret ?? header, expected)) throw new ProblemException(401, 'Unauthorized', 'Invalid webhook secret');
  }

  // Tracking ------------------------------------------------------------------------
  @Get('t/o/:file')
  async pixel(@Param('file') file: string, @Req() req: Request, @Res() res: Response) {
    await this.tracking.record('open', file.replace(/\.gif$/, ''), req.header('user-agent') ?? null).catch(() => undefined);
    res.set({ 'content-type': 'image/gif', 'cache-control': 'no-store, max-age=0', 'content-length': String(TRANSPARENT_GIF.length) }).send(TRANSPARENT_GIF);
  }

  @Get('t/c/:code')
  async click(@Param('code') code: string, @Req() req: Request, @Res() res: Response) {
    const r = await this.tracking.record('click', code, req.header('user-agent') ?? null);
    if (!r.target || !/^https?:\/\//i.test(r.target)) throw notFound('Link not found');
    res.redirect(302, r.target);
  }

  // Unsubscribe ---------------------------------------------------------------------
  @Get('public/unsubscribe/:token')
  async prefs(@Param('token') token: string) {
    return { data: await this.unsub.preferences(token) };
  }

  @Post('public/unsubscribe/:token')
  async change(@Param('token') token: string, @Body() body: unknown) {
    const b = parse(z.object({ action: z.enum(['unsubscribe', 'resubscribe']).default('unsubscribe'), topicId: z.string().uuid().nullable().optional() }), body ?? {});
    if (b.action === 'resubscribe') await this.unsub.resubscribe(token, b.topicId ?? null);
    else await this.unsub.unsubscribe(token, b.topicId ?? null);
    return { data: await this.unsub.preferences(token) };
  }

  /** RFC 8058 one-click: mail clients POST `List-Unsubscribe=One-Click` to the header URL. */
  @Post('public/unsubscribe/:token/one-click')
  @HttpCode(200)
  async oneClick(@Param('token') token: string) {
    await this.unsub.oneClick(token);
    return { data: { ok: true } };
  }

  /** The workspace's privacy-policy and terms links, for the footer of every public page (booking, e-sign, survey, unsubscribe). */
  @Get('public/tenants/:tenant/legal')
  async legal(@Param('tenant') tenant: string) {
    const t = await row<{ name: string; settings: { legal?: { privacyPolicyUrl?: string; termsUrl?: string } } | null }>(this.db.ownerDb, sql`select name, settings from tenant where slug = ${tenant.toLowerCase()} and status = 'active'`);
    if (!t) throw notFound('Workspace not found');
    return { data: { name: t.name, privacyPolicyUrl: t.settings?.legal?.privacyPolicyUrl ?? null, termsUrl: t.settings?.legal?.termsUrl ?? null } };
  }

  // Booking -------------------------------------------------------------------------
  @Get('public/booking/:tenant/:slug')
  async page(@Param('tenant') tenant: string, @Param('slug') slug: string) {
    const p = await this.booking.publicPage(tenant, slug);
    if (!p) throw notFound('Booking page not found');
    return { data: p };
  }

  @Get('public/booking/:tenant/:slug/slots')
  async slots(@Param('tenant') tenant: string, @Param('slug') slug: string, @Query('from') from?: string, @Query('to') to?: string) {
    const f = from ? new Date(from) : new Date();
    const t = to ? new Date(to) : new Date(f.getTime() + 14 * 86400000);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) throw badRequest('from/to must be ISO dates');
    const s = await this.booking.slots(tenant, slug, f, t);
    if (!s) throw notFound('Booking page not found');
    return { data: s };
  }

  @Post('public/booking/:tenant/:slug/book')
  async book(@Param('tenant') tenant: string, @Param('slug') slug: string, @Body() body: unknown) {
    const b = parse(z.object({ name: z.string().min(1).max(200), email: z.string().email(), phone: z.string().max(40).optional(), startsAt: z.coerce.date(), notes: z.string().max(2000).optional(), answers: z.array(z.object({ questionId: z.string().max(40), answer: z.string().max(1000) })).max(12).optional() }), body);
    return { data: await this.booking.book(tenant, slug, b) };
  }

  // Provider webhooks ---------------------------------------------------------------
  private async sns(body: Record<string, unknown>): Promise<boolean> {
    // SES publishes through SNS; a subscription must be confirmed once by visiting SubscribeURL.
    if (body.Type === 'SubscriptionConfirmation' && typeof body.SubscribeURL === 'string' && /^https:\/\/sns\.[a-z0-9-]+\.amazonaws\.com\//.test(body.SubscribeURL)) {
      await fetch(body.SubscribeURL);
      return true;
    }
    return false;
  }

  @Post('webhooks/mail/ses-feedback')
  @HttpCode(200)
  async sesFeedback(@Body() body: Record<string, unknown>, @Query('secret') secret?: string, @Headers('x-webhook-secret') h?: string) {
    this.guard(secret, h);
    if (await this.sns(body)) return { data: { confirmed: true } };
    const applied = await Promise.all(parseSesFeedback(body).map((e) => this.campaigns.applyFeedback(e)));
    return { data: { applied: applied.filter(Boolean).length } };
  }

  @Post('webhooks/mail/resend-feedback')
  @HttpCode(200)
  async resendFeedback(@Body() body: unknown, @Query('secret') secret?: string, @Headers('x-webhook-secret') h?: string) {
    this.guard(secret, h);
    const applied = await Promise.all(parseResendFeedback(body).map((e) => this.campaigns.applyFeedback(e)));
    return { data: { applied: applied.filter(Boolean).length } };
  }

  @Post('webhooks/mail/ses-inbound')
  @HttpCode(200)
  async sesInbound(@Body() body: Record<string, unknown>, @Query('secret') secret?: string, @Headers('x-webhook-secret') h?: string) {
    this.guard(secret, h);
    if (await this.sns(body)) return { data: { confirmed: true } };
    return { data: await this.shared.ingestPayload(parseSesInbound, body) };
  }

  @Post('webhooks/mail/resend-inbound')
  @HttpCode(200)
  async resendInbound(@Body() body: unknown, @Query('secret') secret?: string, @Headers('x-webhook-secret') h?: string) {
    this.guard(secret, h);
    return { data: await this.shared.ingestPayload(parseResendInbound, body) };
  }

  @Post('webhooks/mail/gmail')
  @HttpCode(200)
  async gmail(@Body() body: unknown, @Query('secret') secret?: string, @Headers('x-webhook-secret') h?: string) {
    this.guard(secret, h);
    return { data: await this.push.handleGmail(body) };
  }

  /** Graph first sends `?validationToken=...` and expects it echoed as text/plain within 10 seconds. */
  @Post('webhooks/mail/graph')
  @HttpCode(200)
  async graph(@Body() body: unknown, @Query('validationToken') validation: string | undefined, @Query('secret') secret: string | undefined, @Res() res: Response) {
    if (validation) {
      res.type('text/plain').send(validation);
      return;
    }
    this.guard(secret, undefined);
    res.json({ data: await this.push.handleGraph(body) });
  }
}
