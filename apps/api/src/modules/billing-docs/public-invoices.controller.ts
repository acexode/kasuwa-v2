import { Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { PublicInvoicesService } from './public-invoices.service';

/** Customer-facing invoice endpoints behind `/i/<token>`. Hidden from OpenAPI (public by design); the token is the credential. */
@ApiExcludeController()
@Controller('public/invoices')
export class PublicInvoicesController {
  constructor(private readonly invoices: PublicInvoicesService) {}

  @Get(':token')
  async view(@Param('token') token: string, @Query('r') r?: string, @Query('v') v?: string) {
    return { data: await this.invoices.view(token, { r, v }) };
  }

  @Post(':token/pay') @HttpCode(200)
  async pay(@Param('token') token: string) {
    return { data: await this.invoices.pay(token) };
  }

  @Get(':token/pdf')
  async pdf(@Param('token') token: string, @Res() res: Response) {
    const d = await this.invoices.pdf(token);
    res.setHeader('Content-Type', d.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${d.filename.replace(/[^\w.-]/g, '_')}"`);
    res.send(d.bytes);
  }
}
