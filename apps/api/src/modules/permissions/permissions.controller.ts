import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ALL_PERMISSION_FLAGS, PermissionFlag } from '@kasuwa/shared';
import { currentCtx, RequireFlags } from '../security/http';
import { AccessService } from './access.service';
import { PermissionSetsService } from './permission-sets.service';
import { RuleNode } from './rls/compiler';
import { RolesService } from './roles.service';

const F = PermissionFlag;
const uuid = () => new ParseUUIDPipe();
const data = <T>(d: T) => ({ data: d });

@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('flags') @RequireFlags()
  flags() { return data(ALL_PERMISSION_FLAGS); }

  @Get('hierarchy') @RequireFlags(F.ROLES)
  async hierarchy() { return data(await this.roles.hierarchy(currentCtx())); }

  @Get() @RequireFlags()
  async list() { return data(await this.roles.list(currentCtx())); }

  @Get(':id') @RequireFlags(F.ROLES)
  async get(@Param('id', uuid()) id: string) { return data(await this.roles.get(currentCtx(), id)); }

  @Post() @RequireFlags(F.ROLES)
  async create(@Body() b: unknown) { return data(await this.roles.create(currentCtx(), b)); }

  @Patch(':id') @RequireFlags(F.ROLES)
  async update(@Param('id', uuid()) id: string, @Body() b: unknown) { return data(await this.roles.update(currentCtx(), id, b)); }

  @Delete(':id') @RequireFlags(F.ROLES) @HttpCode(204)
  async remove(@Param('id', uuid()) id: string, @Query('replacement', uuid()) replacement: string) { await this.roles.remove(currentCtx(), id, replacement); }

  @Put(':id/flags') @RequireFlags(F.ROLES) @HttpCode(204)
  async flagsPut(@Param('id', uuid()) id: string, @Body() b: { flags: string[] }) { await this.roles.setFlags(currentCtx(), id, b.flags ?? []); }

  @Put(':id/object-permissions') @RequireFlags(F.ROLES) @HttpCode(204)
  async objects(@Param('id', uuid()) id: string, @Body() b: unknown) { await this.roles.setObjectPermissions(currentCtx(), id, b); }

  @Put(':id/field-permissions') @RequireFlags(F.ROLES) @HttpCode(204)
  async fields(@Param('id', uuid()) id: string, @Body() b: unknown) { await this.roles.setFieldPermissions(currentCtx(), id, b); }
}

@Controller('permission-sets')
export class PermissionSetsController {
  constructor(private readonly sets: PermissionSetsService, private readonly roles: RolesService) {}

  @Get() @RequireFlags(F.ROLES)
  async list() { return data(await this.sets.list(currentCtx())); }

  @Post() @RequireFlags(F.ROLES)
  async create(@Body() b: unknown) { return data(await this.sets.create(currentCtx(), b)); }

  @Patch(':id') @RequireFlags(F.ROLES)
  async update(@Param('id', uuid()) id: string, @Body() b: unknown) { return data(await this.sets.update(currentCtx(), id, b)); }

  @Delete(':id') @RequireFlags(F.ROLES) @HttpCode(204)
  async remove(@Param('id', uuid()) id: string) { await this.sets.remove(currentCtx(), id); }

  @Put(':id/object-permissions') @RequireFlags(F.ROLES) @HttpCode(204)
  async objects(@Param('id', uuid()) id: string, @Body() b: unknown) { await this.sets.setObjects(currentCtx(), id, b); }

  @Put(':id/members/:memberId') @RequireFlags(F.ROLES) @HttpCode(204)
  async assign(@Param('id', uuid()) id: string, @Param('memberId', uuid()) memberId: string) { await this.roles.assignPermissionSet(currentCtx(), memberId, id, true); }

  @Delete(':id/members/:memberId') @RequireFlags(F.ROLES) @HttpCode(204)
  async unassign(@Param('id', uuid()) id: string, @Param('memberId', uuid()) memberId: string) { await this.roles.assignPermissionSet(currentCtx(), memberId, id, false); }
}

@Controller('access')
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Get('rules') @RequireFlags(F.ROLES)
  async rules(@Query('objectId') objectId?: string) { return data(await this.access.listRules(currentCtx(), objectId)); }

  @Put('rules') @RequireFlags(F.ROLES) @HttpCode(204)
  async setRule(@Body() b: { roleId: string; objectId: string; predicate: RuleNode }) { await this.access.setRule(currentCtx(), b); }

  @Delete('rules/:id') @RequireFlags(F.ROLES) @HttpCode(204)
  async deleteRule(@Param('id', uuid()) id: string) { await this.access.deleteRule(currentCtx(), id); }

  @Put('objects/:id/private') @RequireFlags(F.ROLES) @HttpCode(204)
  async setPrivate(@Param('id', uuid()) id: string, @Body() b: { private: boolean }) { await this.access.setPrivate(currentCtx(), id, !!b.private); }

  /** Every object with its privacy flag, for the record access screen. */
  @Get('objects') @RequireFlags(F.ROLES)
  async objects() { return data(await this.access.listObjects(currentCtx())); }

  @Get('paths') @RequireFlags(F.ROLES)
  async paths() { return data(await this.access.listPaths(currentCtx())); }

  @Post('paths') @RequireFlags(F.ROLES)
  async createPath(@Body() b: unknown) { return data(await this.access.createPath(currentCtx(), b)); }

  @Delete('paths/:id') @RequireFlags(F.ROLES) @HttpCode(204)
  async deletePath(@Param('id', uuid()) id: string) { await this.access.deletePath(currentCtx(), id); }

  // Sharing is available to any member; the service checks they own or fully control the record.
  @Get('shares') @RequireFlags()
  async shares(@Query('objectId', uuid()) objectId: string, @Query('recordId', uuid()) recordId: string) { return data(await this.access.listShares(currentCtx(), objectId, recordId)); }

  @Post('shares') @RequireFlags()
  async share(@Body() b: unknown) { return data(await this.access.share(currentCtx(), b)); }

  @Delete('shares/:id') @RequireFlags() @HttpCode(204)
  async unshare(@Param('id', uuid()) id: string) { await this.access.unshare(currentCtx(), id); }
}
