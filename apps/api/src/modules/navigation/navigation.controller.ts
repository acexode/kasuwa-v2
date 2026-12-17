import { isBusinessKind } from '@kasuwa/shared';
import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { getRequestContext } from '../../core/request-context/request-context';
import { TenantRoute } from '../common/foundation';
import { CommandsService, type CommandInput } from './commands.service';
import { NavigationService } from './navigation.service';
import type { NavItemInput } from './navigation.types';

@Controller('navigation')
@TenantRoute()
export class NavigationController {
  constructor(private readonly nav: NavigationService) {}

  @Get()
  async get() {
    return { data: await this.nav.get(getRequestContext()) };
  }

  @Get('admin')
  async admin() {
    return { data: await this.nav.getForEditing(getRequestContext()) };
  }

  @Put('hidden')
  @HttpCode(204)
  async hidden(@Body() body: { roleId: string | null; itemIds: string[] }) {
    await this.nav.setHidden(getRequestContext(), body.roleId ?? null, Array.isArray(body.itemIds) ? body.itemIds.filter((x) => typeof x === 'string') : []);
  }

  @Post('seed')
  @HttpCode(200)
  async seed(@Body() body?: { kind?: string; replace?: boolean }) {
    const kind = body && isBusinessKind(body.kind) ? body.kind : undefined;
    return { data: { created: await this.nav.seedDefaults(getRequestContext(), kind, body?.replace === true && kind !== undefined) } };
  }

  @Post('items')
  async create(@Body() body: NavItemInput) {
    return { data: await this.nav.create(getRequestContext(), body) };
  }

  @Patch('items/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: Partial<NavItemInput>) {
    return { data: await this.nav.update(getRequestContext(), id, body) };
  }

  @Delete('items/:id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.nav.remove(getRequestContext(), id);
  }

  @Put('order')
  @HttpCode(204)
  async reorder(@Body() body: { ids: string[] }) {
    await this.nav.reorder(getRequestContext(), body.ids);
  }

  @Post('favourites/toggle')
  @HttpCode(200)
  async favourite(@Body() body: { object: string; recordId: string; label: string }) {
    return { data: await this.nav.toggleFavourite(getRequestContext(), { object: body.object, recordId: body.recordId }, body.label) };
  }
}

@Controller('command-menu-items')
@TenantRoute()
export class CommandsController {
  constructor(private readonly commands: CommandsService) {}

  /** `recordIds` is comma separated; without any filter the full tenant list is returned (settings UI). */
  @Get()
  async list(@Query('available') available?: string, @Query('objectId') objectId?: string, @Query('recordIds') recordIds?: string) {
    const cx = available === 'true' ? { objectId, recordIds: recordIds ? recordIds.split(',') : [] } : undefined;
    return { data: await this.commands.list(getRequestContext(), cx) };
  }

  @Post()
  async create(@Body() body: CommandInput) {
    return { data: await this.commands.create(getRequestContext(), body) };
  }

  @Put(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: CommandInput) {
    return { data: await this.commands.update(getRequestContext(), id, body) };
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.commands.remove(getRequestContext(), id);
  }
}

