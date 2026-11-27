import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import type { RequestContext } from '../../core/request-context/request-context';
import { presentConversation } from '../inbox/conversations.service';
import { RoutingService } from './routing.service';

@ApiTags('routing')
@Controller('routing')
export class RoutingController {
  constructor(private readonly routing: RoutingService) {}

  @Get('queues')
  @TenantRoute()
  async queues(@Ctx() ctx: RequestContext) {
    return { data: await this.routing.listQueues(ctx) };
  }

  @Post('queues')
  @TenantRoute()
  async createQueue(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.routing.createQueue(ctx, body) };
  }

  @Patch('queues/:id')
  @TenantRoute()
  async updateQueue(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.routing.updateQueue(ctx, id, body) };
  }

  @Delete('queues/:id')
  @HttpCode(204)
  @TenantRoute()
  async deleteQueue(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    await this.routing.deleteQueue(ctx, id);
  }

  @Get('agents')
  @TenantRoute()
  async agents(@Ctx() ctx: RequestContext) {
    return { data: await this.routing.listProfiles(ctx) };
  }

  @Get('me')
  @TenantRoute()
  async me(@Ctx() ctx: RequestContext) {
    return { data: await this.routing.profile(ctx) };
  }

  @Patch('agents/:memberId')
  @TenantRoute()
  async updateAgent(@Ctx() ctx: RequestContext, @Param('memberId') memberId: string, @Body() body: unknown) {
    return { data: await this.routing.updateProfile(ctx, memberId, body) };
  }

  @Post('pull')
  @TenantRoute()
  async pull(@Ctx() ctx: RequestContext, @Query('queueId') queueId?: string) {
    const c = await this.routing.pull(ctx, queueId);
    return { data: c ? presentConversation(c) : null };
  }
}
