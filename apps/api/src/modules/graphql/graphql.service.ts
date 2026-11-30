import { Injectable } from '@nestjs/common';
import { createYoga, type YogaServerInstance } from 'graphql-yoga';
import { DbService } from '../../core/db/db.service';
import { MetadataService } from '../../core/metadata/metadata.service';
import { PermissionService } from '../../core/permissions/permission.service';
import { RecordsService } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { DedupService } from '../dedup/dedup.service';
import { FormulaService } from '../formula/formula.service';
import { DefsService } from '../metadata-advanced/defs.service';
import { buildTenantOpenApi } from './openapi';
import { buildTenantSchema, type GqlBackend } from './schema-builder';

type Yoga = YogaServerInstance<{ ctx: RequestContext }, Record<string, never>>;
const MAX_CACHED = 200;

/** Per-tenant GraphQL schema, generated from metadata and cached by metadata version. */
@Injectable()
export class GraphqlService {
  private readonly cache = new Map<string, Yoga>();
  private readonly openapi = new Map<string, Record<string, unknown>>();

  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
    private readonly records: RecordsService,
    private readonly permissions: PermissionService,
    private readonly dedup: DedupService,
    private readonly formulas: FormulaService,
    private readonly defs: DefsService,
  ) {}

  private readonly backend: GqlBackend = {
    list: (c, object, q) =>
      this.dbs.withTenantTx(c as RequestContext, (tx) => this.records.list(tx, c as RequestContext, object, q as never)) as never,
    get: async (c, object, id, withDeleted) => {
      try {
        return await this.dbs.withTenantTx(c as RequestContext, (tx) => this.records.get(tx, c as RequestContext, object, id, { withDeleted }));
      } catch (e) {
        if ((e as { getStatus?: () => number }).getStatus?.() === 404) return null;
        throw e;
      }
    },
    create: (c, object, data) =>
      this.dbs.withTenantTx(c as RequestContext, async (tx) =>
        data.length === 1
          ? [await this.records.create(tx, c as RequestContext, object, data[0]!)]
          : this.records.createMany(tx, c as RequestContext, object, data),
      ),
    update: (c, object, ids, data) =>
      this.dbs.withTenantTx(c as RequestContext, async (tx) => {
        const out = [];
        for (const id of ids) out.push(await this.records.update(tx, c as RequestContext, object, id, data));
        return out;
      }),
    remove: (c, object, ids, hard) =>
      this.dbs.withTenantTx(c as RequestContext, async (tx) => {
        for (const id of ids) {
          await (hard ? this.records.destroy(tx, c as RequestContext, object, id) : this.records.softDelete(tx, c as RequestContext, object, id));
        }
      }),
    restore: (c, object, ids) =>
      this.dbs.withTenantTx(c as RequestContext, async (tx) => {
        const out = [];
        for (const id of ids) out.push(await this.records.restore(tx, c as RequestContext, object, id));
        return out;
      }),
    aggregate: (c, object, q) =>
      this.dbs.withTenantTx(c as RequestContext, (tx) => this.records.aggregate(tx, c as RequestContext, object, q as never)),
    merge: (c, object, input) =>
      this.dbs.withTenantTx(c as RequestContext, async (tx) => {
        const ctx = c as RequestContext;
        await this.permissions.assertObject(ctx, object, 'update', tx);
        await this.permissions.assertObject(ctx, object, 'softDelete', tx);
        return this.dedup.merge(tx, ctx, await this.defs.load(tx), object, input);
      }),
    formulaValues: (c, object, ids) =>
      this.dbs.withTenantTx(c as RequestContext, async (tx) => {
        const { defs, object: o } = await this.defs.object(tx, object);
        await this.permissions.assertObject(c as RequestContext, object, 'read', tx);
        return this.formulas.valuesFor(tx, defs, o, ids);
      }),
  };

  async yogaFor(ctx: RequestContext): Promise<Yoga> {
    const idx = await this.metadata.index(ctx.tenantId);
    const key = `${ctx.tenantId}:${idx.version}`;
    let hit = this.cache.get(key);
    if (!hit) {
      // drop stale versions of this tenant, then bound the cache
      for (const k of [...this.cache.keys()]) if (k.startsWith(`${ctx.tenantId}:`)) this.cache.delete(k);
      if (this.cache.size >= MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
      hit = createYoga<{ ctx: RequestContext }>({
        schema: buildTenantSchema(idx.snapshot, this.backend),
        graphqlEndpoint: '/api/v1/graphql',
        landingPage: false,
        graphiql: false,
        maskedErrors: false,
        logging: false,
      }) as unknown as Yoga;
      this.cache.set(key, hit);
    }
    return hit;
  }

  async openApiFor(ctx: RequestContext): Promise<Record<string, unknown>> {
    const idx = await this.metadata.index(ctx.tenantId);
    const key = `${ctx.tenantId}:${idx.version}`;
    let doc = this.openapi.get(key);
    if (!doc) {
      doc = buildTenantOpenApi(idx.snapshot);
      for (const k of [...this.openapi.keys()]) if (k.startsWith(`${ctx.tenantId}:`)) this.openapi.delete(k);
      this.openapi.set(key, doc);
    }
    return doc;
  }
}
