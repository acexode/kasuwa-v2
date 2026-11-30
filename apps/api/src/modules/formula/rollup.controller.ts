import { Body, Controller, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { FilterSchema, PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { DbService } from '../../core/db/db.service';
import { badRequest, parse } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { DefsService } from '../metadata-advanced/defs.service';
import { ExprError } from '../metadata-advanced/expr';
import { compileRollup, ROLLUP_OPS, type RollupConfig } from './rollup';

const Body_ = z.object({
  apiName: z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/),
  label: z.string().min(1).max(200),
  description: z.string().max(500).optional(),
  rollup: z.object({
    childObject: z.string(),
    relationField: z.string(),
    op: z.enum(ROLLUP_OPS),
    field: z.string().optional(),
    filter: FilterSchema.optional(),
  }),
  stored: z.boolean().default(true),
});

/**
 * Rollup fields are FORMULA fields whose `settings.rollup` holds the aggregate definition.
 * The foundation's FORMULA settings schema strips unknown keys, so rollups are created here and the config is
 * written straight to `field_metadata.settings` after the field exists.
 */
@ApiTags('formula')
@Controller('metadata/objects/:objectId/rollup-fields')
@TenantRoute()
export class RollupController {
  constructor(
    private readonly dbs: DbService,
    private readonly defs: DefsService,
    private readonly metadata: MetadataService,
    private readonly permissions: PermissionService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a rollup field (count/sum/avg/min/max over a child relation, optional filter)' })
  async create(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    const input = parse(Body_, body, 'Rollup');
    const rollup: RollupConfig = input.rollup;

    const type = await this.dbs.withTenantTx(ctx, async (tx) => {
      const { defs, object } = await this.defs.objectById(tx, objectId);
      try {
        return compileRollup({ defs, object, alias: 't', sink: { param: () => '$0' } }, rollup).type;
      } catch (e) {
        if (e instanceof ExprError) throw badRequest(e.message, [{ field: 'rollup', message: e.message }]);
        throw e;
      }
    });

    const field = await this.metadata.createField(ctx, objectId, {
      apiName: input.apiName, label: input.label, description: input.description, type: 'FORMULA',
      settings: { expression: '0', resultType: type, stored: input.stored },
    });
    await this.dbs.withTenantTx(ctx, (tx) =>
      tx.execute(sql`update field_metadata set settings = settings || ${JSON.stringify({ rollup })}::jsonb where id = ${field.id}`),
    );
    await this.metadata.invalidate(ctx.tenantId);
    return { data: { ...field, settings: { ...field.settings, rollup } } };
  }
}
