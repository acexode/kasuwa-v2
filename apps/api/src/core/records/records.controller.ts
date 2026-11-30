import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, Res, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { FilterSchema } from '@kasuwa/shared';
import { Ctx, TenantRoute } from '../auth/guards';
import { DbService } from '../db/db.service';
import { IdempotencyInterceptor } from '../http/idempotency.interceptor';
import { badRequest, parse } from '../http/problem';
import type { RequestContext } from '../request-context/request-context';
import { AGGREGATE_OPS, DATE_GRANULARITIES, RecordsService, type ListQuery, type RecordData } from './records.service';

const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);

const QuerySchema = z.object({
  filter: FilterSchema.optional(),
  sort: z.union([z.string(), z.array(z.object({ field: z.string(), direction: z.enum(['asc', 'desc']).optional() }))]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  withDeleted: bool.optional(),
  skipCount: bool.optional(),
});

const AggregateSchema = z.object({
  filter: FilterSchema.optional(),
  groupBy: z.array(z.object({ field: z.string(), granularity: z.enum(DATE_GRANULARITIES).optional() })).max(2).optional(),
  aggregates: z.array(z.object({ op: z.enum(AGGREGATE_OPS), field: z.string().optional(), alias: z.string().optional() })).max(10).optional(),
  withDeleted: bool.optional(),
});

const BodyObject = z.record(z.string(), z.unknown());
const BatchSchema = z.object({ records: z.array(BodyObject).min(1).max(100) });

const etag = (res: Response, rec: RecordData): void => {
  if (typeof rec.updatedAt === 'string') res.setHeader('ETag', `"${rec.updatedAt}"`);
};

const ifMatch = (req: Request): string | undefined => {
  const h = req.header('if-match');
  return h ? h.replace(/^W\//, '').replace(/^"|"$/g, '') : undefined;
};

const FILTER_DOC = 'JSON filter DSL, e.g. {"stage":{"in":["WON"]},"name.firstName":{"startsWith":"A"}}';

/** Generic records API: one implementation for standard (table-backed) and custom (generic) objects. */
@ApiTags('records')
@Controller('records')
@TenantRoute()
@UseInterceptors(IdempotencyInterceptor)
@ApiParam({ name: 'object', description: 'Object api name, e.g. company, person, or a custom object', example: 'company' })
export class RecordsController {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
  ) {}

  private tx<T>(ctx: RequestContext, fn: Parameters<DbService['withTenantTx']>[1]): Promise<T> {
    return this.dbs.withTenantTx(ctx, fn) as Promise<T>;
  }

  @Get(':object')
  @ApiOperation({ summary: 'List records (keyset pagination)' })
  @ApiQuery({ name: 'filter', required: false, description: FILTER_DOC })
  @ApiQuery({ name: 'sort', required: false, description: 'e.g. name:asc,createdAt:desc', example: 'createdAt:desc' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, description: 'Default 50, max 200' })
  @ApiQuery({ name: 'withDeleted', required: false, description: 'Include trashed records' })
  @ApiQuery({ name: 'skipCount', required: false, description: 'Skip the total count (totalCount is -1)' })
  async list(@Ctx() ctx: RequestContext, @Param('object') object: string, @Query() query: Record<string, string>) {
    let filter: unknown;
    if (query.filter) {
      try {
        filter = JSON.parse(query.filter);
      } catch {
        throw badRequest('filter must be valid JSON', [{ field: 'filter', message: 'Invalid JSON' }]);
      }
    }
    const q = parse(QuerySchema, { ...query, filter }, 'Query') as ListQuery;
    return this.tx(ctx, (tx) => this.records.list(tx, ctx, object, q));
  }

  @Post(':object/query')
  @HttpCode(200)
  @ApiOperation({ summary: 'List records with the filter in the request body' })
  @ApiBody({ schema: { type: 'object', properties: { filter: { type: 'object' }, sort: { type: 'string' }, cursor: { type: 'string' }, limit: { type: 'integer' }, withDeleted: { type: 'boolean' } } } })
  async query(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    const q = parse(QuerySchema, body ?? {}, 'Query') as ListQuery;
    return this.tx(ctx, (tx) => this.records.list(tx, ctx, object, q));
  }

  @Post(':object/aggregate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Group-by and aggregate (count, sum, avg, min, max, countUnique, countEmpty, countNotEmpty, percentEmpty, percentNotEmpty, countTrue, countFalse); up to 2 group fields, date granularity day..year' })
  @ApiBody({ schema: { type: 'object', properties: { filter: { type: 'object' }, groupBy: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, granularity: { type: 'string', enum: [...DATE_GRANULARITIES] } } } }, aggregates: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: [...AGGREGATE_OPS] }, field: { type: 'string' }, alias: { type: 'string' } } } } } } })
  async aggregate(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    const q = parse(AggregateSchema, body ?? {}, 'Aggregate');
    return { data: await this.tx(ctx, (tx) => this.records.aggregate(tx, ctx, object, q)) };
  }

  @Post(':object/batch')
  @ApiOperation({ summary: 'Create up to 100 records atomically' })
  @ApiBody({ schema: { type: 'object', required: ['records'], properties: { records: { type: 'array', items: { type: 'object' } } } } })
  async batch(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown) {
    const { records } = parse(BatchSchema, body, 'Batch');
    return { data: await this.tx<RecordData[]>(ctx, (tx) => this.records.createMany(tx, ctx, object, records)) };
  }

  @Post(':object')
  @ApiOperation({ summary: 'Create a record. Honours Idempotency-Key.' })
  @ApiBody({ schema: { type: 'object', description: 'Field values keyed by field api name' } })
  async create(@Ctx() ctx: RequestContext, @Param('object') object: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const data = parse(BodyObject, body, 'Record');
    const rec = await this.tx<RecordData>(ctx, (tx) => this.records.create(tx, ctx, object, data));
    etag(res, rec);
    return { data: rec };
  }

  @Get(':object/:id')
  @ApiParam({ name: 'id' })
  async get(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Query('withDeleted') withDeleted: string | undefined, @Res({ passthrough: true }) res: Response) {
    const rec = await this.tx<RecordData>(ctx, (tx) => this.records.get(tx, ctx, object, id, { withDeleted: withDeleted === 'true' }));
    etag(res, rec);
    return { data: rec };
  }

  @Patch(':object/:id')
  @ApiOperation({ summary: 'Update fields. Send If-Match with the ETag to detect concurrent edits (412).' })
  @ApiParam({ name: 'id' })
  async update(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const data = parse(BodyObject, body, 'Record');
    const rec = await this.tx<RecordData>(ctx, (tx) => this.records.update(tx, ctx, object, id, data, { ifMatch: ifMatch(req) }));
    etag(res, rec);
    return { data: rec };
  }

  @Delete(':object/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Soft delete (trash). With ?hard=true the record is destroyed permanently.' })
  @ApiParam({ name: 'id' })
  @ApiQuery({ name: 'hard', required: false })
  async remove(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string, @Query('hard') hard?: string) {
    await this.tx<void>(ctx, (tx) => (hard === 'true' ? this.records.destroy(tx, ctx, object, id) : this.records.softDelete(tx, ctx, object, id)));
  }

  @Post(':object/:id/restore')
  @HttpCode(200)
  @ApiParam({ name: 'id' })
  async restore(@Ctx() ctx: RequestContext, @Param('object') object: string, @Param('id') id: string) {
    return { data: await this.tx<RecordData>(ctx, (tx) => this.records.restore(tx, ctx, object, id)) };
  }
}
