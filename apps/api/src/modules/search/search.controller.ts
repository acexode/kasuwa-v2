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
        const reindexed = await this.search.reindexObject(tx, ctx.tenantId, object);
        return { fields, isEnabled, reindexed };
      }),
    };
  }

  @Post('metadata/objects/:objectId/search-reindex')
  @HttpCode(200)
  async reindex(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    return {
      data: {
        reindexed: await this.dbs.withTenantTx(ctx, async (tx) => this.search.reindexObject(tx, ctx.tenantId, (await this.defs.objectById(tx, objectId)).object)),
      },
    };
  }
}
