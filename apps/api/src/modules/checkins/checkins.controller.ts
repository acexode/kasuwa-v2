import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { CheckInSchema, CheckOutSchema, CheckinsService } from './checkins.service';

const uuid = z.string().uuid();

@ApiTags('field-sales')
@Controller()
export class CheckinsController {
  constructor(private readonly svc: CheckinsService) {}

  @Post('check-ins')
  @TenantRoute()
  async checkIn(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    return { data: await this.svc.checkIn(ctx, parse(CheckInSchema, body)) };
  }

  @Get('check-ins/open')
  @TenantRoute()
  async open(@Ctx() ctx: RequestContext) {
    return { data: await this.svc.open(ctx) };
  }

  @Get('check-ins/history')
  @TenantRoute()
  async history(@Ctx() ctx: RequestContext, @Query() q: Record<string, string>) {
    const p = parse(z.object({ object: z.string().min(1), id: uuid }), q);
    return { data: await this.svc.history(ctx, p) };
  }

  @Post('check-ins/:id/check-out')
  @HttpCode(200)
  @TenantRoute()
  async checkOut(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    return { data: await this.svc.checkOut(ctx, parse(uuid, id), parse(CheckOutSchema, body)) };
  }

  @Get('map/points')
  @TenantRoute()
  async points(@Ctx() ctx: RequestContext, @Query() q: Record<string, string>) {
    const p = parse(z.object({ object: z.string().min(1), field: z.string().optional(), filter: z.string().max(5000).optional(), limit: z.coerce.number().int().min(1).max(1000).optional() }), q);
    let filter: Record<string, unknown> | undefined;
    if (p.filter) {
      try {
        filter = JSON.parse(p.filter) as Record<string, unknown>;
      } catch {
        filter = undefined;
      }
    }
    return { data: await this.svc.mapPoints(ctx, { object: p.object, field: p.field, filter, limit: p.limit }) };
  }

  @Post('map/route')
  @HttpCode(200)
  @TenantRoute()
  route(@Body() body: unknown) {
    const p = parse(z.object({
      points: z.array(z.object({ id: z.string().max(80), lat: z.number(), lng: z.number() })).max(100),
      start: z.object({ lat: z.number(), lng: z.number() }).optional(),
    }), body);
    return { data: this.svc.route(p.points, p.start) };
  }
}
