import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../auth/guards';
import { PermissionService } from '../permissions/permission.service';
import type { RequestContext } from '../request-context/request-context';
import { MetadataService } from './metadata.service';

/** Reads are open to every member; changes need the DATA_MODEL flag. */
@ApiTags('metadata')
@Controller('metadata')
@TenantRoute()
export class MetadataController {
  constructor(
    private readonly metadata: MetadataService,
    private readonly permissions: PermissionService,
  ) {}

  @Get('objects')
  @ApiOperation({ summary: 'List objects with their fields' })
  async listObjects(@Ctx() ctx: RequestContext, @Query('includeInactive') includeInactive?: string) {
    return { data: await this.metadata.listObjects(ctx, { includeInactive: includeInactive === 'true' }) };
  }

  @Get('objects-stats')
  @ApiOperation({ summary: 'Live record count per object id (null when an object has no countable table)' })
  async objectStats(@Ctx() ctx: RequestContext) {
    return { data: await this.metadata.objectStats(ctx) };
  }

  @Post('objects')
  @ApiOperation({ summary: 'Create a custom object (stored in custom_record)' })
  async createObject(@Ctx() ctx: RequestContext, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    return { data: await this.metadata.createObject(ctx, body) };
  }

  @Get('objects/:id')
  async getObject(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.metadata.getObject(ctx, id) };
  }

  @Patch('objects/:id')
  async updateObject(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    return { data: await this.metadata.updateObject(ctx, id, body) };
  }

  @Delete('objects/:id')
  @HttpCode(204)
  async deleteObject(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    await this.metadata.deleteObject(ctx, id);
  }

  @Get('objects/:id/fields')
  async listFields(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    return { data: await this.metadata.listFields(ctx, id) };
  }

  @Post('objects/:id/fields')
  @ApiOperation({ summary: 'Create a custom field (stored in the custom jsonb column)' })
  async createField(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    return { data: await this.metadata.createField(ctx, id, body) };
  }

  @Patch('fields/:id')
  async updateField(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    return { data: await this.metadata.updateField(ctx, id, body) };
  }

  @Delete('fields/:id')
  @HttpCode(204)
  async deleteField(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    await this.metadata.deleteField(ctx, id);
  }
}
