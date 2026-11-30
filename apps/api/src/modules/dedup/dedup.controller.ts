import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { DbService } from '../../core/db/db.service';
import { badRequest, notFound, parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { DefsService } from '../metadata-advanced/defs.service';
import { DedupError, DedupService } from './dedup.service';

const Uuid = z.string().uuid();
const DuplicatesBody = z.union([
  z.object({ id: Uuid, limit: z.number().int().min(1).max(100).optional() }),
  z.object({ record: z.record(z.string(), z.unknown()), excludeIds: z.array(Uuid).optional(), limit: z.number().int().min(1).max(100).optional() }),
]);
const MergeBody = z.object({
  survivorId: Uuid,
  mergeIds: z.array(Uuid).min(1).max(9),
  fieldPriority: z.record(z.string(), Uuid).optional(),
});

const mapErr = (e: unknown): never => {
  if (e instanceof DedupError) throw e.status === 404 ? notFound(e.message) : badRequest(e.message);
  throw e;
};

@ApiTags('dedup')
@Controller('records/:object')
@TenantRoute()
export class DedupController {
  constructor(
    private readonly dbs: DbService,
    private readonly defs: DefsService,
    private readonly dedup: DedupService,
    private readonly permissions: PermissionService,
  ) {}

  @Post('duplicates')
  @HttpCode(200)
  @ApiOperation({ summary: 'Find likely duplicates of an existing record (`id`) or of a candidate (`record`)' })
  async duplicates(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    const input = parse(DuplicatesBody, body);
    return {
      data: await this.dbs
        .withTenantTx(ctx, async (tx) => {
          await this.permissions.assertObject(ctx, object, 'read', tx);
          const defs = await this.defs.load(tx);
          return 'id' in input
            ? this.dedup.findDuplicatesOfRecord(tx, defs, object, input.id, input.limit)
            : this.dedup.findDuplicates(tx, defs, object, input.record, { excludeIds: input.excludeIds, limit: input.limit });
        })
        .catch(mapErr),
    };
  }

  @Post('duplicates/check')
  @HttpCode(200)
  @ApiOperation({ summary: 'Dedup-on-create warning: strong matches for a record about to be created' })
  async check(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    const { record } = parse(z.object({ record: z.record(z.string(), z.unknown()) }), body);
    return {
      data: await this.dbs
        .withTenantTx(ctx, async (tx) => {
          await this.permissions.assertObject(ctx, object, 'create', tx);
          return this.dedup.warnOnCreate(tx, await this.defs.load(tx), object, record);
        })
        .catch(mapErr),
    };
  }

  @Post('merge')
  @HttpCode(200)
  @ApiOperation({ summary: 'Merge records into a survivor (field priority map; relations, notes, tasks, files re-parented)' })
  async merge(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    const input = parse(MergeBody, body);
    return {
      data: await this.dbs
        .withTenantTx(ctx, async (tx) => {
          await this.permissions.assertObject(ctx, object, 'update', tx);
          await this.permissions.assertObject(ctx, object, 'softDelete', tx);
          return this.dedup.merge(tx, ctx, await this.defs.load(tx), object, input);
        })
        .catch(mapErr),
    };
  }
}
