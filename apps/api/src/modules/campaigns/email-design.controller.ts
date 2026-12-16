import { Body, Controller, Delete, Get, Param, Post, UseFilters } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import type { RequestContext } from '../../core/request-context/request-context';
import { MailErrorFilter } from '../mail-common/error-filter';
import { EmailDesignService } from './email-design.service';

@ApiTags('email-design')
@Controller('email-design')
@UseFilters(MailErrorFilter)
export class EmailDesignController {
  constructor(private readonly svc: EmailDesignService) {}

  @Get('templates')
  @TenantRoute()
  async templates(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.listTemplates(ctx) };
  }

  @Get('templates/:id')
  @TenantRoute()
  async template(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.getTemplate(ctx, id) };
  }

  @Post('templates')
  @TenantRoute()
  async saveTemplate(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.saveTemplate(ctx, body) };
  }

  @Delete('templates/:id')
  @TenantRoute()
  async deleteTemplate(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.svc.deleteTemplate(ctx, id);
    return { data: { id } };
  }

  @Get('blocks')
  @TenantRoute()
  async blocks(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.listBlocks(ctx) };
  }

  @Post('blocks')
  @TenantRoute()
  async saveBlock(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.saveBlock(ctx, body) };
  }

  @Delete('blocks/:id')
  @TenantRoute()
  async deleteBlock(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.svc.deleteBlock(ctx, id);
    return { data: { id } };
  }

  @Post('render')
  @TenantRoute()
  render(@Body() body: unknown) {
    return { data: this.svc.render(body) };
  }

  @Post('import')
  @TenantRoute()
  importHtml(@Body() body: unknown) {
    return { data: this.svc.importHtml(body) };
  }

  @Post('spam-check')
  @TenantRoute()
  spam(@Body() body: unknown) {
    return { data: this.svc.spamCheck(body) };
  }
}
