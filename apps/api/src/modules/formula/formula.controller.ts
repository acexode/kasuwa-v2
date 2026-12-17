import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ExprError, PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { DbService } from '../../core/db/db.service';
import { parse, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { DefsService } from '../metadata-advanced/defs.service';
import { FormulaService } from './formula.service';

const ValidateBody = z.object({
  expression: z.string().min(1).max(4000),
  resultType: z.enum(['number', 'text', 'boolean', 'date', 'datetime']).optional(),
});

@ApiTags('formula')
@Controller('metadata/objects/:objectId/formula')
@TenantRoute()
export class FormulaController {
  constructor(
    private readonly dbs: DbService,
    private readonly defs: DefsService,
    private readonly formulas: FormulaService,
    private readonly permissions: PermissionService,
  ) {}

  @Post('validate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Parse and type-check a formula against the object (editor live validation)' })
  async validate(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Body() body: unknown) {
    const { expression, resultType } = parse(ValidateBody, body);
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        const { defs, object } = await this.defs.objectById(tx, objectId);
        return this.formulas.validate(defs, object, expression, resultType);
      }),
    };
  }

  @Post('values')
  @HttpCode(200)
  @ApiOperation({ summary: 'Formula and rollup values for up to 200 record ids of this object' })
  async values(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Body() body: unknown) {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }), body);
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        const { defs, object } = await this.defs.objectById(tx, objectId);
        await this.permissions.assertObject(ctx, object.apiName, 'read', tx);
        return this.formulas.valuesFor(tx, defs, object, ids);
      }),
    };
  }

  @Post('recompute')
  @HttpCode(200)
  @ApiOperation({ summary: 'Recompute all stored formulas and rollups of the object (admin job)' })
  async recompute(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    return {
      data: await this.dbs.withTenantTx(ctx, async (tx) => {
        const { defs, object } = await this.defs.objectById(tx, objectId);
        // A stored formula that no longer compiles is the admin's to fix, not a server fault.
        try {
          return { updated: await this.formulas.recomputeStored(tx, defs, object) };
        } catch (e) {
          if (e instanceof ExprError) throw unprocessable(`A stored formula cannot be computed: ${e.message}`);
          throw e;
        }
      }),
    };
  }
}
