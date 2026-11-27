import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { PermissionFlag } from '@kasuwa/shared';
import { getRequestContext } from '../../core/request-context/request-context';
import { requireFlag, TenantRoute } from '../common/foundation';
import { LayoutsService } from './layouts.service';
import { LayoutInputSchema, LAYOUT_TYPES, type Layout } from './layout.types';

@Controller('layouts')
@TenantRoute()
export class LayoutsController {
  constructor(private readonly layouts: LayoutsService) {}

  @Get()
  async list(@Query('type') type?: string, @Query('objectId') objectId?: string) {
    return { data: await this.layouts.list(getRequestContext(), { type, objectId }) };
  }

  /** The layout the current viewer should see for an object (optionally filtered by a record's conditional widgets). */
  @Get('resolve')
  async resolve(@Query('objectId', ParseUUIDPipe) objectId: string, @Query('type') type = 'RECORD_PAGE', @Query('recordTypeId') recordTypeId?: string) {
    const t = LAYOUT_TYPES.find((x) => x === type) ?? 'RECORD_PAGE';
    return { data: await this.layouts.resolve(getRequestContext(), { type: t as Layout['type'], objectId, recordTypeId }) };
  }

  @Post('seed')
  @HttpCode(200)
  async seed() {
    const ctx = getRequestContext();
    requireFlag(ctx, PermissionFlag.LAYOUTS);
    return { data: { created: await this.layouts.seedDefaults(ctx) } };
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.layouts.get(getRequestContext(), id) };
  }

  @Post()
  async create(@Body() body: unknown) {
    const ctx = getRequestContext();
    requireFlag(ctx, PermissionFlag.LAYOUTS);
    return { data: await this.layouts.create(ctx, LayoutInputSchema.parse(body)) };
  }

  @Put(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const ctx = getRequestContext();
    requireFlag(ctx, PermissionFlag.LAYOUTS);
    return { data: await this.layouts.update(ctx, id, LayoutInputSchema.parse(body)) };
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    const ctx = getRequestContext();
    requireFlag(ctx, PermissionFlag.LAYOUTS);
    await this.layouts.remove(ctx, id);
  }
}
