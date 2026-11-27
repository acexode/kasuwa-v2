import { Injectable } from '@nestjs/common';
import { DbService } from '../../core/db/db.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import { MetadataService } from '../../core/metadata/metadata.service';
import type { ObjectMeta } from '../../core/metadata/metadata.types';
import { RecordsService, type RecordData } from '../../core/records/records.service';
import type { RequestContext } from '../../core/request-context/request-context';

export type ManyToMany = {
  junction: string;
  source: string;
  target: string;
  /** Junction field pointing at `source` / `target`. */
  sourceField: string;
  targetField: string;
};

const DESC_PREFIX = 'm2m:';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Native many-to-many: a hidden-by-convention junction object with two many-to-one relations, tagged in its description. */
export const parseJunction = (o: Pick<ObjectMeta, 'apiName' | 'description'>): ManyToMany | undefined => {
  if (!o.description?.startsWith(DESC_PREFIX)) return undefined;
  const [source, target] = o.description.slice(DESC_PREFIX.length).split(':');
  if (!source || !target) return undefined;
  const self = source === target;
  return { junction: o.apiName, source, target, sourceField: self ? 'sourceId' : `${source}Id`, targetField: self ? 'targetId' : `${target}Id` };
};

@Injectable()
export class ManyToManyService {
  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
    private readonly records: RecordsService,
  ) {}

  async list(ctx: RequestContext): Promise<ManyToMany[]> {
    return (await this.metadata.listObjects(ctx)).flatMap((o) => parseJunction(o) ?? []);
  }

  async create(ctx: RequestContext, input: { source: string; target: string; junction?: string }): Promise<ManyToMany> {
    const idx = await this.metadata.index(ctx.tenantId);
    for (const n of [input.source, input.target]) if (!idx.object(n)) throw notFound(`Unknown object "${n}"`);
    const apiName = input.junction ?? `${input.source}${cap(input.target)}Link`;
    if (idx.object(apiName)) throw conflict(`An object named "${apiName}" already exists`, [{ field: 'junction', message: 'Already in use' }]);
    if (!/^[a-z][a-zA-Z0-9]{0,62}$/.test(apiName)) throw badRequest('Invalid junction name', [{ field: 'junction', message: 'Invalid' }]);
    const src = idx.object(input.source)!;
    const tgt = idx.object(input.target)!;
    const obj = await this.metadata.createObject(ctx, {
      apiName, labelSingular: `${src.labelSingular} / ${tgt.labelSingular}`, labelPlural: `${src.labelSingular} / ${tgt.labelSingular} links`,
      description: `${DESC_PREFIX}${input.source}:${input.target}`,
    });
    const def = parseJunction(obj)!;
    for (const [field, target, label] of [[def.sourceField, input.source, src.labelSingular], [def.targetField, input.target, tgt.labelSingular]] as const) {
      await this.metadata.createField(ctx, obj.id, { apiName: field, label, type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: target } });
    }
    return def;
  }

  private async def(ctx: RequestContext, junction: string): Promise<ManyToMany> {
    const o = (await this.metadata.index(ctx.tenantId)).object(junction);
    const d = o && parseJunction(o);
    if (!d) throw notFound(`"${junction}" is not a many-to-many link`);
    return d;
  }

  /** Records on the other side of the link, as seen from `recordId` on `side`. */
  async related(ctx: RequestContext, junction: string, side: 'source' | 'target', recordId: string): Promise<RecordData[]> {
    const d = await this.def(ctx, junction);
    const [mine, theirs, theirObject] = side === 'source' ? [d.sourceField, d.targetField, d.target] : [d.targetField, d.sourceField, d.source];
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const links = await this.records.list(tx, ctx, junction, { filter: { [mine]: { eq: recordId } }, limit: 200 });
      const ids = links.data.map((l) => String(l[theirs])).filter(Boolean);
      if (!ids.length) return [];
      return (await this.records.list(tx, ctx, theirObject, { filter: { id: { in: ids } }, limit: 200 })).data;
    });
  }

  async link(ctx: RequestContext, junction: string, sourceId: string, targetId: string): Promise<RecordData> {
    const d = await this.def(ctx, junction);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const existing = await this.records.list(tx, ctx, junction, { filter: { [d.sourceField]: { eq: sourceId }, [d.targetField]: { eq: targetId } }, limit: 1 });
      if (existing.data.length) throw conflict('These records are already linked');
      return this.records.create(tx, ctx, junction, { name: `${sourceId}:${targetId}`, [d.sourceField]: sourceId, [d.targetField]: targetId });
    });
  }

  async unlink(ctx: RequestContext, junction: string, sourceId: string, targetId: string): Promise<number> {
    const d = await this.def(ctx, junction);
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const links = await this.records.list(tx, ctx, junction, { filter: { [d.sourceField]: { eq: sourceId }, [d.targetField]: { eq: targetId } }, limit: 50 });
      for (const l of links.data) await this.records.destroy(tx, ctx, junction, l.id);
      return links.data.length;
    });
  }
}
