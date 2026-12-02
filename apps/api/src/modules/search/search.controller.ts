import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { DbService } from '../../core/db/db.service';
import { badRequest, parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { DefsService } from '../metadata-advanced/defs.service';
import { SearchIndexJobsService } from './search-index-jobs.service';
import { SearchService } from './search.service';

/** Global search plus per-object searchable-field configuration. */
@ApiTags('search')
@Controller()
@TenantRoute()
export class SearchController {
  constructor(
    private readonly dbs: DbService,
    private readonly defs: DefsService,
    private readonly search: SearchService,
    private readonly jobs: SearchIndexJobsService,
    private readonly permissions: PermissionService,
  ) {}

  @Get('search')
  @ApiOperation({ summary: 'Search across objects (ranked; limited to your programmes and readable objects)' })
  @ApiQuery({ name: 'q', description: 'Search text' })
  @ApiQuery({ name: 'objects', required: false, description: 'Comma-separated object api names' })
  @ApiQuery({ name: 'programmeId', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async find(
    @Ctx() ctx: RequestContext,
    @Query('q') q: string,
    @Query('objects') objects?: string,
    @Query('programmeId') programmeId?: string,
    @Query('limit') limit?: string,
  ) {
    if (!q?.trim()) throw badRequest('q is required', [{ field: 'q', message: 'Required' }]);
    const lim = limit ? Number(limit) : undefined;
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) =>
        this.search.search(tx, ctx, await this.defs.load(tx), q, {
          objects: objects ? objects.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
          programmeId,
          limit: lim && lim > 0 ? lim : undefined,
        }),
      ),
    };
  }

  @Get('metadata/objects/:objectId/search-config')
  async getConfig(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string) {
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => this.search.getFields(tx, (await this.defs.objectById(tx, objectId)).object)),
    };
  }

  @Put('metadata/objects/:objectId/search-config')
  async setConfig(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    const { fields, isEnabled } = parse(z.object({ fields: z.array(z.string()).max(30), isEnabled: z.boolean().default(true) }), body);
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        const { object } = await this.defs.objectById(tx, objectId);
        try {
          await this.search.setFields(tx, ctx.tenantId, object, fields, isEnabled);
        } catch (e) {
          throw badRequest((e as Error).message, [{ field: 'fields', message: (e as Error).message }]);
        }
        return { fields, isEnabled, object: object.apiName };
      }).then(async (r) => ({ fields: r.fields, isEnabled: r.isEnabled, indexing: await this.jobs.start(ctx, r.object) })),
    };
  }

  /** Starts a background index build and returns its status; poll `search-index-status` for progress. */
  @Post('metadata/objects/:objectId/search-reindex')
  @HttpCode(202)
  async reindex(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    const { object } = await this.dbs.withTenantTx(ctx, (tx) => this.defs.objectById(tx, objectId));
    return { data: await this.jobs.start(ctx, object.apiName) };
  }

  @Get('metadata/objects/:objectId/search-index-status')
  async indexStatus(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string) {
    const { object } = await this.dbs.withTenantTx(ctx, (tx) => this.defs.objectById(tx, objectId));
    return { data: await this.jobs.latest(ctx, object.apiName) };
  }
}
