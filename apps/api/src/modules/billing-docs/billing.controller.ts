import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { BillingService } from './billing.service';
import { PAYMENT_TERM_CODES } from './payment-terms';
import { InvoiceRemindersService } from './invoice-reminders.service';
import { DocPagesService } from './doc-pages.service';

const Line = z.object({
  productId: z.string().uuid().nullable().optional(),
  description: z.string().max(500).optional(),
  quantity: z.union([z.string(), z.number()]),
  unitPriceMinor: z.string().regex(/^\d+$/).nullable().optional(),
  discountPct: z.union([z.string(), z.number()]).nullable().optional(),
  taxCategory: z.string().max(40).optional(),
});
const InvoiceBody = z.object({
  companyId: z.string().uuid().nullable().optional(), contactId: z.string().uuid().nullable().optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  taxInclusive: z.boolean().optional(), applyWht: z.boolean().optional(), notes: z.string().max(2000).optional(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), lines: z.array(Line).min(1).max(200),
  poNumber: z.string().max(60).optional(), paymentTerms: z.enum(PAYMENT_TERM_CODES).optional(), paymentTermsDays: z.number().int().min(0).max(365).optional(),
});

const send = (res: Response, d: { filename: string; contentType: string; bytes: Buffer }) => {
  res.setHeader('Content-Type', d.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${d.filename.replace(/[^\w.-]/g, '_')}"`);
  res.send(d.bytes);
};

/** Orders, purchase orders and invoices. Plain record CRUD is the generic records API; these are the state-changing actions. */
@ApiTags('billing')
@Controller()
@TenantRoute()
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly pages: DocPagesService,
    private readonly reminders: InvoiceRemindersService,
    private readonly perms: PermissionService,
  ) {}

  /* ---------- orders ---------- */

  @Post('orders/from-quote/:quoteId')
  async fromQuote(@Ctx() ctx: RequestContext, @Param('quoteId', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'salesOrder', 'create');
    return { data: await this.billing.orderFromQuote(ctx, id) };
  }

  @Post('orders/:id/confirm') @HttpCode(200)
  async confirm(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'salesOrder', 'update');
    return { data: await this.billing.confirmOrder(ctx, id) };
  }

  @Post('orders/:id/fulfil') @HttpCode(200)
  async fulfil(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'salesOrder', 'update');
    return { data: await this.billing.fulfilOrder(ctx, id) };
  }

  @Post('orders/:id/cancel') @HttpCode(200)
  async cancel(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'salesOrder', 'update');
    return { data: await this.billing.cancelOrder(ctx, id) };
  }

  @Post('orders/:id/invoice')
  async invoice(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'invoice', 'create');
    return { data: await this.billing.invoiceFromOrder(ctx, id) };
  }

  @Post('purchase-orders/:id/status') @HttpCode(200)
  async poStatus(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'purchaseOrder', 'update');
    const { status } = parse(z.object({ status: z.enum(['SENT', 'RECEIVED', 'CANCELLED']) }), body);
    return { data: await this.billing.setPurchaseOrderStatus(ctx, id, status) };
  }

  /* ---------- invoices ---------- */

  @Post('invoices')
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'invoice', 'create');
    return { data: await this.billing.createInvoice(ctx, parse(InvoiceBody, body)) };
  }

  /** Everything the invoices page shows: tiles, ageing, tab counts and rows with customer and latest activity. */
  @Get('invoices/overview')
  async invoiceOverview(@Ctx() ctx: RequestContext) {
    await this.perms.assertObject(ctx, 'invoice', 'read');
    return { data: await this.pages.invoiceOverview(ctx) };
  }

  @Get('invoices/:id/detail')
  async invoiceDetail(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'invoice', 'read');
    return { data: await this.pages.invoiceDetail(ctx, id) };
  }

  /** Logs that an agent sent a reminder (the message itself goes out through WhatsApp or the mail client). */
  @Post('invoices/:id/reminders') @HttpCode(200)
  async reminder(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'invoice', 'update');
    const { channel } = parse(z.object({ channel: z.enum(['whatsapp', 'email']) }), body);
    return { data: await this.pages.logReminder(ctx, id, channel) };
  }

  /** Turns the automatic reminders on or off for one invoice. */
  @Post('invoices/:id/auto-reminders') @HttpCode(200)
  async autoReminders(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'invoice', 'update');
    const { enabled } = parse(z.object({ enabled: z.boolean() }), body);
    return { data: await this.pages.setAutoReminders(ctx, id, enabled) };
  }

  /** Sends the invoice to the customer on WhatsApp and/or email through the workspace's channels. */
  @Post('invoices/:id/send') @HttpCode(200)
  async sendToCustomer(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'invoice', 'update');
    const { channels } = parse(z.object({ channels: z.array(z.enum(['whatsapp', 'email'])).min(1).max(2) }), body);
    return { data: await this.reminders.sendInvoice(ctx, id, channels) };
  }

  @Get('invoices/ageing')
  async ageing(@Ctx() ctx: RequestContext, @Query('asOf') asOf?: string) {
    await this.perms.assertObject(ctx, 'invoice', 'read');
    return { data: await this.billing.ageing(ctx, asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : undefined) };
  }

  @Post('invoices/:id/issue') @HttpCode(200)
  async issue(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'invoice', 'update');
    const data = await this.billing.issue(ctx, id);
    // The invoice is already issued; a delivery problem is reported, not raised.
    return { data, autoSend: await this.reminders.autoSendOnIssue(ctx, id) };
  }

  @Post('invoices/:id/void') @HttpCode(200)
  async void(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'invoice', 'update');
    return { data: await this.billing.voidInvoice(ctx, id) };
  }

  @Post('invoices/:id/credit-note')
  async creditNote(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.perms.assertObject(ctx, 'invoice', 'create');
    const b = parse(z.object({ lines: z.array(Line).max(200).optional() }), body ?? {});
    return { data: await this.billing.creditNote(ctx, id, b.lines) };
  }

  @Post('invoices/:id/payments')
  async pay(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    this.perms.assertFlag(ctx, PermissionFlag.PAYMENT_LINK_CREATE);
    const b = parse(z.object({ amountMinor: z.string().regex(/^\d+$/), method: z.string().max(40).optional(), reference: z.string().max(120).optional(), paidAt: z.string().optional() }), body);
    return { data: await this.billing.recordManualPayment(ctx, id, b) };
  }

  @Get('invoices/:id/pdf')
  async pdf(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.perms.assertObject(ctx, 'invoice', 'read');
    send(res, await this.billing.pdf(ctx, id));
  }

  @Post('invoices/:id/einvoice') @HttpCode(200)
  async einvoice(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    this.perms.assertFlag(ctx, PermissionFlag.EINVOICE_ISSUE);
    await this.perms.assertObject(ctx, 'invoice', 'update');
    return { data: await this.billing.submitEInvoice(ctx, id) };
  }

  @Get('invoices/:id/einvoice')
  async einvoiceHistory(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.perms.assertObject(ctx, 'invoice', 'read');
    const data = await this.billing.einvoiceHistory(ctx, id);
    return { data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length };
  }

  /* ---------- subscriptions ---------- */

  @Post('subscriptions/run-due') @HttpCode(200)
  async runDue(@Ctx() ctx: RequestContext, @Query('asOf') asOf?: string) {
    this.perms.assertFlag(ctx, PermissionFlag.COMMERCE_ADMIN);
    return { data: await this.billing.runDueSubscriptions(ctx.tenantId, asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : undefined) };
  }
}
