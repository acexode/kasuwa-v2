import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import type { RequestContext } from '../../core/request-context/request-context';
import { ChatbotsService } from './chatbots.service';

@ApiTags('chatbots')
@Controller('chatbots')
export class ChatbotsController {
  constructor(private readonly bots: ChatbotsService) {}

  @Get()
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.bots.list(ctx) };
  }

  @Post()
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.bots.create(ctx, body) };
  }

  @Get(':id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.bots.get(ctx, id) };
  }

  @Patch(':id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.bots.update(ctx, id, body) };
  }

  @Delete(':id')
  @HttpCode(204)
  @TenantRoute()
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.bots.remove(ctx, id);
  }

  @Post(':id/simulate')
  @TenantRoute()
  async simulate(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: { inputs?: string[] }) {
    return { data: await this.bots.simulate(ctx, id, body ?? {}) };
  }
}
