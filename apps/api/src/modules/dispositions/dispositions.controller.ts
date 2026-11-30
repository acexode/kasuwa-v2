import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { DispositionsService, NodeInput, RecordInput } from './dispositions.service';

const uuid = z.string().uuid();
const tree = z.object({ name: z.string().min(1).max(120), campaign: z.string().max(120).nullable().optional(), programmeId: uuid.nullable().optional() });

@ApiTags('dispositions')
@Controller('dispositions')
export class DispositionsController {
  constructor(private readonly svc: DispositionsService) {}

  @Get('trees')
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.listTrees(ctx) };
  }

  @Post('trees')
  @TenantRoute()
  async create(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.createTree(ctx, parse(tree, body)) };
  }

  @Get('trees/:id')
  @TenantRoute()
  async get(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.svc.getTree(ctx, id) };
  }

  @Patch('trees/:id')
  @TenantRoute()
  async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.updateTree(ctx, id, parse(tree.partial(), body)) };
  }

  @Delete('trees/:id')
  @TenantRoute()
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string): Promise<void> {
    await this.svc.deleteTree(ctx, id);
  }

  @Put('trees/:id/nodes')
  @TenantRoute()
  async nodes(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.replaceNodes(ctx, id, parse(z.object({ nodes: z.array(NodeInput).max(500) }), body).nodes) };
  }

  @Get('calls/:callId')
  @TenantRoute()
  async forCall(@Ctx() ctx: RequestContext, @Param('callId') callId: string) {
    return { data: await this.svc.forCall(ctx, callId) };
  }

  @Post('calls/:callId/record')
  @TenantRoute()
  @HttpCode(200)
  async record(@Ctx() ctx: RequestContext, @Param('callId') callId: string, @Body() body: unknown) {
    return { data: await this.svc.record(ctx, callId, parse(RecordInput, body)) };
  }
}
