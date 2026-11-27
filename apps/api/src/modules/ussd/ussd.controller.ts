import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import type { RequestContext } from '../../core/request-context/request-context';
import { UssdService } from './ussd.service';

@ApiTags('ussd')
@Controller('ussd/menus')
export class UssdController {
  constructor(private readonly ussd: UssdService) {}

  @Get()
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.ussd.list(ctx) };
  }

  @Post()
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.ussd.create(ctx, body) };
  }

  @Get(':id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.ussd.get(ctx, id) };
  }

  @Patch(':id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.ussd.update(ctx, id, body) };
  }

  @Delete(':id')
  @HttpCode(204)
  @TenantRoute()
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.ussd.remove(ctx, id);
  }

  @Post(':id/simulate')
  @TenantRoute()
  async simulate(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: { answers?: string[] }) {
    return { data: await this.ussd.simulate(ctx, id, body ?? {}) };
  }
}
