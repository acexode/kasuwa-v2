import { randomBytes } from 'node:crypto';
import { Body, Controller, Get, Header, HttpCode, Options, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Throttle, ThrottleGuard } from '../../core/auth/guards';
import { VisitorsService } from '../marketing/visitors.service';
import { FormsService } from './forms.service';
import { embedScript, formScript, renderFormMarkup, renderLandingPage, trackerScript, FORM_CSS } from './render';
import { esc } from '../marketing/util';

const base = (): string => process.env.PUBLIC_BASE_URL ?? 'http://localhost:4100';
const API = '/api/v1/public';

/**
 * Unauthenticated, cross-origin by design (forms are embedded on customer sites, the tracker runs on their pages).
 * Safety comes from: the tenant is resolved from a public slug/site key and only published content is served; submissions are
 * validated against the form definition; every write route is rate-limited per IP; nothing here reads tenant data other than
 * the published form/page.
 */
@ApiExcludeController()
@Controller('public')
@UseGuards(ThrottleGuard)
export class MarketingPublicController {
  constructor(private readonly forms: FormsService, private readonly visitors: VisitorsService) {}

  private cors(res: Response): void {
    res.set({ 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' });
  }

  @Options('*path')
  @HttpCode(204)
  preflight(@Res({ passthrough: true }) res: Response): void {
    this.cors(res);
  }

  // ---- forms ---------------------------------------------------------------------------------------------
  @Get('forms/:tenant/:slug')
  @Throttle({ name: 'mk-form-def', capacity: 60, perMinute: 60 })
  async definition(@Param('tenant') tenant: string, @Param('slug') slug: string, @Res({ passthrough: true }) res: Response) {
    this.cors(res);
    const d = await this.forms.publicDefinition(tenant, slug);
    return { data: d.form };
  }

  @Post('forms/:tenant/:slug/submit')
  @HttpCode(200)
  @Throttle({ name: 'mk-form-submit', capacity: 10, perMinute: 10 })
  async submit(@Param('tenant') tenant: string, @Param('slug') slug: string, @Body() body: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.cors(res);
    const b = (body ?? {}) as { data?: Record<string, unknown>; utm?: Record<string, unknown>; visitorId?: string; captchaToken?: string };
    return this.forms.submit(tenant, slug, b, { ip: req.ip, userAgent: req.header('user-agent') });
  }

  @Get('forms/:tenant/:slug/embed.js')
  @Throttle({ name: 'mk-form-def', capacity: 60, perMinute: 60 })
  @Header('content-type', 'application/javascript; charset=utf-8')
  @Header('cache-control', 'public, max-age=300')
  async embed(@Param('tenant') tenant: string, @Param('slug') slug: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    this.cors(res);
    const d = await this.forms.publicDefinition(tenant, slug);
    void this.forms.recordView(d.tenantId, d.formId, 'embed', req.header('referer') ?? req.header('origin'));
    return embedScript(d.form, `${base()}${API}/forms/${encodeURIComponent(tenant)}/${encodeURIComponent(slug)}/submit`);
  }

  /** Hosted form page: the form on its own, for links in emails and QR codes. */
  @Get('forms/:tenant/:slug/page')
  @Throttle({ name: 'mk-form-def', capacity: 60, perMinute: 60 })
  async hostedForm(@Param('tenant') tenant: string, @Param('slug') slug: string, @Res() res: Response): Promise<void> {
    const d = await this.forms.publicDefinition(tenant, slug);
    void this.forms.recordView(d.tenantId, d.formId, 'hosted');
    const nonce = randomBytes(12).toString('base64');
    const endpoint = `${base()}${API}/forms/${encodeURIComponent(tenant)}/${encodeURIComponent(slug)}/submit`;
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.form.name)}</title><style nonce="${nonce}">body{margin:0;padding:24px;font-family:system-ui,sans-serif}${FORM_CSS}</style></head><body><h1>${esc(d.form.name)}</h1>${renderFormMarkup(d.form)}<script nonce="${nonce}">${formScript(endpoint, d.form.redirectUrl).replace('%ID%', JSON.stringify('kf'))}</script></body></html>`;
    await this.page(res, html, nonce, d.tenantId);
  }

  // ---- landing pages -------------------------------------------------------------------------------------
  @Get('pages/:tenant/:slug')
  @Throttle({ name: 'mk-page', capacity: 60, perMinute: 60 })
  async landing(@Param('tenant') tenant: string, @Param('slug') slug: string, @Res() res: Response): Promise<void> {
    const p = await this.forms.landingPage(tenant, slug);
    const nonce = randomBytes(12).toString('base64');
    const endpoint = p.formSlug ? `${base()}${API}/forms/${encodeURIComponent(tenant)}/${encodeURIComponent(p.formSlug)}/submit` : null;
    const siteKey = await this.visitors.siteKeyOf(p.tenantId);
    const tracker = siteKey ? `${base()}${API}/track/${siteKey}/k.js` : undefined;
    await this.page(res, renderLandingPage(p.page, p.form, endpoint, nonce, tracker), nonce, p.tenantId);
  }

  private async page(res: Response, html: string, nonce: string, tenantId: string): Promise<void> {
    const ancestors = ["'self'", ...(await this.forms.embedOrigins(tenantId))].join(' ');
    res.set({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      // Blocks are escaped text, so the only script is ours (nonce); forms may only post back to this API.
      'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}' 'self' ${base()}; img-src https: http: data:; connect-src ${base()}; form-action 'none'; base-uri 'none'; frame-ancestors ${ancestors}`,
      'x-content-type-options': 'nosniff',
    }).send(html);
  }

  // ---- visitor tracking ----------------------------------------------------------------------------------
  @Get('track/:siteKey/k.js')
  @Throttle({ name: 'mk-track-js', capacity: 120, perMinute: 120 })
  @Header('content-type', 'application/javascript; charset=utf-8')
  @Header('cache-control', 'public, max-age=3600')
  tracker(@Param('siteKey') siteKey: string, @Res({ passthrough: true }) res: Response): string {
    this.cors(res);
    return trackerScript(`${base()}${API}/track/${encodeURIComponent(siteKey)}/pv`);
  }

  @Post('track/:siteKey/pv')
  @HttpCode(202)
  @Throttle({ name: 'mk-track-pv', capacity: 60, perMinute: 120 })
  async pageView(@Param('siteKey') siteKey: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    this.cors(res);
    return { data: await this.visitors.pageView(siteKey, body) };
  }
}
