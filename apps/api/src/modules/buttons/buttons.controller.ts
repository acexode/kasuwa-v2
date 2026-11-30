import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { parse } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { ButtonsService } from './buttons.service';

const uuid = z.string().uuid();

/** Button definitions are records (`/records/customButton`); these routes resolve and run them. */
@ApiTags('buttons')
@Controller('buttons')
export class ButtonsController {
  constructor(private readonly svc: ButtonsService) {}

  @Get()
  @TenantRoute()
  async list(@Ctx() ctx: RequestContext, @Query() q: Record<string, string>) {
    const p = parse(z.object({ object: z.string().min(1), placement: z.enum(['RECORD', 'LIST']).default('RECORD'), recordId: uuid.optional() }), q);
    return { data: await this.svc.list(ctx, p) };
  }

  @Post(':id/run')
  @HttpCode(200)
  @TenantRoute()
  async run(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(z.object({ recordId: uuid.optional(), recordIds: z.array(uuid).max(500).optional() }), body ?? {});
    return { data: await this.svc.run(ctx, parse(uuid, id), b) };
  }
}
