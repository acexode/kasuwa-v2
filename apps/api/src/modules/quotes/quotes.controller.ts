import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { notFound, parse } from '../../core/http/problem';
import { PAYMENT_TERM_CODES } from '../billing-docs/payment-terms';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { DocPagesService } from '../billing-docs/doc-pages.service';
import { QuotesService } from './quotes.service';

const Currency = z.string().regex(/^[A-Z]{3}$/);
const Line = z.object({
  productId: z.string().uuid().nullable().optional(),
  description: z.string().max(500).optional(),
  quantity: z.union([z.string(), z.number()]),
  unitPriceMinor: z.string().regex(/^\d+$/).nullable().optional(),
  discountPct: z.union([z.string(), z.number()]).nullable().optional(),
  taxCategory: z.string().max(40).optional(),
  selectedOptions: z.array(z.string().uuid()).optional(),
});
const PriceBody = z.object({
  currency: Currency.optional(), priceBookId: z.string().uuid().nullable().optional(), taxInclusive: z.boolean().optional(), applyWht: z.boolean().optional(), lines: z.array(Line).max(200),
});
const FromOpp = z.object({ name: z.string().min(1).optional(), currency: Currency.optional(), priceBookId: z.string().uuid().nullable().optional(), taxInclusive: z.boolean().optional(), applyWht: z.boolean().optional(),
  poNumber: z.string().max(60).optional(), paymentTerms: z.enum(PAYMENT_TERM_CODES).optional(), paymentTermsDays: z.number().int().min(0).max(365).optional() });

const send = (res: Response, d: { filename: string; contentType: string; bytes: Buffer }) => {
  res.setHeader('Content-Type', d.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${d.filename.replace(/[^\w.-]/g, '_')}"`);
  res.send(d.bytes);
};

@ApiTags('quotes')
@Controller('quotes')
@TenantRoute()
export class QuotesController {
  constructor(
    private readonly quotes: QuotesService,
    private readonly pages: DocPagesService,
    private readonly perms: PermissionService,
  ) {}

  /** Stateless pricing for the quote builder: nothing is stored. */
  @Post('price') @HttpCode(200)
  async price(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'quote', 'read');
    return { data: await this.quotes.price(ctx, parse(PriceBody, body)) };
  }

  @Get('overview')
  async overview(@Ctx() ctx: RequestContext) {
    await this.perms.assertObject(ctx, 'quote', 'read');
    return { data: await this.pages.quoteOverview(ctx) };
  }

  @Get(':id/detail')
  async detail(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'quote', 'read');
    return { data: await this.pages.quoteDetail(ctx, id) };
  }

  @Post('from-opportunity/:opportunityId')
  async fromOpportunity(@Ctx() ctx: RequestContext, @Param('opportunityId', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return { data: await this.quotes.createFromOpportunity(ctx, id, parse(FromOpp, body ?? {})) };
  }

  @Get(':id/lines')
  async lines(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'quoteLine', 'read');
    const data = await this.quotes.lines(ctx, id);
    return { data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length };
  }

  @Put(':id/lines')
  async setLines(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'quoteLine', 'create');
    const { lines } = parse(z.object({ lines: z.array(Line).max(200) }), body);
    return { data: await this.quotes.setLines(ctx, id, lines) };
  }

  @Post(':id/lock-fx') @HttpCode(200)
  async lockFx(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'quote', 'update');
    return { data: await this.quotes.lockFx(ctx, id) };
  }

  @Post(':id/submit') @HttpCode(200)
  async submit(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'quote', 'update');
    return { data: await this.quotes.submit(ctx, id) };
  }

  @Post(':id/send') @HttpCode(200)
  async send(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'quote', 'update');
    return { data: await this.quotes.send(ctx, id) };
  }

  @Post(':id/revise')
  async revise(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'quote', 'create');
    return { data: await this.quotes.revise(ctx, id) };
  }

  @Get(':id/versions')
  async versions(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'quote', 'read');
    const data = await this.quotes.versions(ctx, id);
    return { data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length };
  }

  @Post(':id/public-link') @HttpCode(200)
  async publicLink(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'quote', 'update');
    return { data: await this.quotes.publicLink(ctx, id) };
  }

  @Get(':id/pdf')
  async pdf(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.perms.assertObject(ctx, 'quote', 'read');
    send(res, await this.quotes.pdf(ctx, id));
  }

  @Post('expire-due') @HttpCode(200)
  async expire(@Ctx() ctx: RequestContext, @Query('asOf') asOf?: string) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    return { data: { expired: await this.quotes.expireDue(ctx.tenantId, asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : undefined) } };
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Customer-facing quote page. No login: the 192-bit token in the URL is the credential, and the tenant id keeps the lookup
 * inside one tenant. Hidden from OpenAPI (it is public by design).
 */
@ApiExcludeController()
@Controller('public/quotes')
export class PublicQuotesController {
  constructor(private readonly quotes: QuotesService) {}

  private tenant(id: string): string {
    if (!UUID.test(id)) throw notFound();
    return id;
  }

  @Get(':tenant/:token')
  async view(@Param('tenant') tenant: string, @Param('token') token: string) {
    return { data: await this.quotes.publicView(this.tenant(tenant), token) };
  }

  @Post(':tenant/:token/accept') @HttpCode(200)
  async accept(@Param('tenant') tenant: string, @Param('token') token: string, @Body() body: unknown) {
    const b = parse(z.object({ note: z.string().max(1000).optional() }), body ?? {});
    return { data: await this.quotes.publicRespond(this.tenant(tenant), token, 'accept', b.note) };
  }

  @Post(':tenant/:token/reject') @HttpCode(200)
  async reject(@Param('tenant') tenant: string, @Param('token') token: string, @Body() body: unknown) {
    const b = parse(z.object({ note: z.string().max(1000).optional() }), body ?? {});
    return { data: await this.quotes.publicRespond(this.tenant(tenant), token, 'reject', b.note) };
  }

  @Get(':tenant/:token/pdf')
  async pdf(@Req() _req: Request, @Param('tenant') tenant: string, @Param('token') token: string, @Res() res: Response) {
    send(res, await this.quotes.publicPdf(this.tenant(tenant), token));
  }
}
