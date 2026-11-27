import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PermissionFlag } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../../core/auth/guards';
import { DbService } from '../../core/db/db.service';
import { badRequest, notFound, parse } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { DefsService } from '../metadata-advanced/defs.service';
import { RuleDefinitionError, ValidationService } from './validation.service';

const RuleBody = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).nullish(),
  expression: z.string().min(1).max(4000),
  errorMessage: z.string().min(1).max(500),
  errorField: z.string().nullish(),
  isActive: z.boolean().optional(),
});
const PatchBody = RuleBody.partial();
const TestBody = z.object({
  expression: z.string().min(1).max(4000),
  errorMessage: z.string().default('Validation failed'),
  errorField: z.string().nullish(),
  record: z.record(z.string(), z.unknown()),
  prior: z.record(z.string(), z.unknown()).nullish(),
});

const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof RuleDefinitionError) throw badRequest(e.message, [{ field: 'expression', message: e.message }]);
    throw e;
  }
};

/** Validation rules per object. Reads are open to members; changes need DATA_MODEL. */
@ApiTags('validation-rules')
@Controller('metadata')
@TenantRoute()
export class ValidationController {
  constructor(
    private readonly dbs: DbService,
    private readonly defs: DefsService,
    private readonly rules: ValidationService,
    private readonly permissions: PermissionService,
  ) {}

  @Get('objects/:objectId/validation-rules')
  async list(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string) {
    return { data: await this.dbs.withTenantTx(ctx, async (tx) => (await this.defs.objectById(tx, objectId), this.rules.list(tx, objectId))) };
  }

  @Post('objects/:objectId/validation-rules')
  @ApiOperation({ summary: 'Create a rule: the expression must evaluate true for a write to succeed' })
  async create(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    const input = parse(RuleBody, body, 'Rule');
    return {
      data: await wrap(() =>
        this.dbs.withTenantTx(ctx, async (tx) => {
          const { defs, object } = await this.defs.objectById(tx, objectId);
          return this.rules.create(tx, ctx.tenantId, defs, object, input);
        }),
      ),
    };
  }

  @Patch('validation-rules/:id')
  async update(@Ctx() ctx: RequestContext, @Param('id') id: string, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    const patch = parse(PatchBody, body, 'Rule');
    return {
      data: await wrap(() =>
        this.dbs.withTenantTx(ctx, async (tx) => this.rules.update(tx, await this.defs.load(tx), id, patch)).catch((e: Error) => {
          if (e instanceof RuleDefinitionError && e.message === 'Rule not found') throw notFound('Rule not found');
          throw e;
        }),
      ),
    };
  }

  @Delete('validation-rules/:id')
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestContext, @Param('id') id: string) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    await this.dbs.withTenantTx(ctx, (tx) => this.rules.remove(tx, id));
  }

  @Post('objects/:objectId/validation-rules/test')
  @HttpCode(200)
  @ApiOperation({ summary: 'Test an unsaved rule against a record (and optionally its previous values)' })
  async test(@Ctx() ctx: RequestContext, @Param('objectId') objectId: string, @Body() body: unknown) {
    this.permissions.assertFlag(ctx, PermissionFlag.DATA_MODEL);
    const input = parse(TestBody, body, 'Test');
    return {
      data: await wrap(() =>
        this.dbs.withTenantTx(ctx, async (tx) => {
          const { defs, object } = await this.defs.objectById(tx, objectId);
          return this.rules.test(tx, defs, object.apiName, input, { after: input.record, before: input.prior ?? null });
        }),
      ),
    };
  }
}
