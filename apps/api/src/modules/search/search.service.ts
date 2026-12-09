import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { row, rows, type Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { bindSql, makeSink } from '../metadata-advanced/bind-sql';
import type { FieldDef, ObjectDef, ObjectDefs } from '../metadata-advanced/object-def';
import { readRecord } from '../dedup/record-io';

/** Which objects the caller may read; the HTTP layer supplies the real implementation (PermissionService). */
export type SearchPermissions = { readableObjects(ctx: RequestContext, objects: string[]): Promise<string[]> };
export const SEARCH_PERMISSIONS = 'SEARCH_PERMISSIONS';
export const allowAll: SearchPermissions = { readableObjects: async (_c, o) => o };

export type SearchHit = { object: string; id: string; title: string; snippet: string; score: number };

const DEFAULT_FIELDS: Record<string, string[]> = {
  person: ['name', 'emails', 'phones', 'jobTitle', 'city'],
  company: ['name', 'domainName', 'address'],
  opportunity: ['name', 'stage'],
  task: ['title'],
  note: ['title'],
};

/** Turns any field value into searchable text: strings as-is, composites by concatenating their text leaves. */
export function flattenValue(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(flattenValue).filter(Boolean).join(' ');
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    // Money and coordinates are not useful as text.
    if ('amountMinor' in o || 'lat' in o) return '';
    return Object.values(o).map(flattenValue).filter(Boolean).join(' ');
  }
  return '';
}

/** Safe prefix tsquery: every token must match as a prefix. Returns null when nothing searchable remains. */
export function buildPrefixQuery(q: string): string | null {
  const tokens = q
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8);
  return tokens.length ? tokens.map((t) => `${t.replace(/'/g, '')}:*`).join(' & ') : null;
}

const searchable = (f: FieldDef) =>
  f.isActive && !['FILES', 'RAW_JSON', 'POSITION', 'RICH_TEXT', 'RELATION', 'MORPH_RELATION', 'ACTOR', 'ARRAY'].includes(f.type);

@Injectable()
export class SearchService {
  private readonly perms: SearchPermissions;
  constructor(@Optional() @Inject(SEARCH_PERMISSIONS) perms?: SearchPermissions) {
    this.perms = perms ?? allowAll;
  }

  async getFields(tx: Tx, o: ObjectDef): Promise<{ fields: string[]; isEnabled: boolean }> {
    const r = await row<{ fields: string[]; is_enabled: boolean }>(tx, sql`select fields, is_enabled from search_config where object_id = ${o.id}`);
    if (r) return { fields: r.fields, isEnabled: r.is_enabled };
    const fallback = (DEFAULT_FIELDS[o.apiName] ?? (o.labelIdentifierField ? [o.labelIdentifierField] : [])).filter((n) => o.field(n));
    return { fields: fallback, isEnabled: true };
  }

  async setFields(tx: Tx, tenantId: string, o: ObjectDef, fields: string[], isEnabled = true): Promise<void> {
    for (const n of fields) {
      const f = o.field(n);
      if (!f || !searchable(f)) throw new Error(`Field '${n}' cannot be searched`);
    }
    await tx.execute(sql`insert into search_config (tenant_id, object_id, fields, is_enabled)
      values (${tenantId}, ${o.id}, ${`{${fields.map((x) => `"${x}"`).join(',')}}`}::text[], ${isEnabled})
      on conflict (tenant_id, object_id) do update set fields = excluded.fields, is_enabled = excluded.is_enabled`);
  }

  private titleOf(o: ObjectDef, values: Record<string, unknown>, fields: string[]): string {
    const key = o.labelIdentifierField ?? fields[0];
    return key ? flattenValue(values[key]).trim() : '';
  }

  async indexRecord(tx: Tx, tenantId: string, o: ObjectDef, id: string): Promise<boolean> {
    const cfg = await this.getFields(tx, o);
    if (!cfg.isEnabled || !cfg.fields.length) return false;
    const rec = await readRecord(tx, o, id);
    if (!rec) return false;
    const deleted = await row<{ d: boolean }>(
      tx,
      sql`select (deleted_at is not null) as d from ${sql.raw(o.storage === 'generic' ? 'custom_record' : `"${o.tableName}"`)} where id = ${id}`,
    );
    if (deleted?.d) {
      await this.removeRecord(tx, o.apiName, id);
      return false;
    }
    const title = this.titleOf(o, rec.values, cfg.fields);
    const raw = cfg.fields.map((n) => flattenValue(rec.values[n])).filter(Boolean).join(' ');
    // The text parser keeps emails/urls as single tokens; add a split copy so prefixes of each part match.
    const body = `${raw} ${raw.replace(/[@._+/-]+/g, ' ')}`;
    await tx.execute(sql`insert into search_doc (tenant_id, programme_id, object, record_id, title, body)
      values (${tenantId}, ${rec.programmeId}, ${o.apiName}, ${id}, ${title}, ${body})
      on conflict (tenant_id, object, record_id) do update
        set title = excluded.title, body = excluded.body, programme_id = excluded.programme_id, updated_at = now()`);
    return true;
  }

  async removeRecord(tx: Tx, object: string, id: string): Promise<void> {
    await tx.execute(sql`delete from search_doc where object = ${object} and record_id = ${id}`);
  }

  /** Event consumer entry point (record.created|updated|deleted|restored|destroyed). */
  async handleEvent(tx: Tx, tenantId: string, defs: ObjectDefs, ev: { type: string; object: string; recordId: string }) {
    const o = defs.byApiName.get(ev.object);
    if (!o) return;
    if (ev.type === 'record.deleted' || ev.type === 'record.destroyed') await this.removeRecord(tx, ev.object, ev.recordId);
    else await this.indexRecord(tx, tenantId, o, ev.recordId);
  }

  /** Ids of every live record of the object, for a background build. */
  async indexableIds(tx: Tx, o: ObjectDef): Promise<string[]> {
    const src = o.storage === 'generic' ? 'custom_record' : `"${o.tableName}"`;
    const { values, sink } = makeSink();
    const where = o.storage === 'generic' ? `object_id = ${sink.param(o.id)}::uuid AND deleted_at IS NULL` : 'deleted_at IS NULL';
    return (await rows<{ id: string }>(tx, bindSql(`SELECT id FROM ${src} WHERE ${where} ORDER BY id`, values))).map((r) => r.id);
  }

  async reindexObject(tx: Tx, tenantId: string, o: ObjectDef): Promise<number> {
    await tx.execute(sql`delete from search_doc where object = ${o.apiName}`);
    const src = o.storage === 'generic' ? 'custom_record' : `"${o.tableName}"`;
    const { values, sink } = makeSink();
    const where = o.storage === 'generic' ? `object_id = ${sink.param(o.id)}::uuid AND deleted_at IS NULL` : 'deleted_at IS NULL';
    const ids = await rows<{ id: string }>(tx, bindSql(`SELECT id FROM ${src} WHERE ${where}`, values));
    let n = 0;
    for (const { id } of ids) if (await this.indexRecord(tx, tenantId, o, id)) n++;
    return n;
  }

  /**
   * Global search: prefix full-text (every token) OR trigram-similar title, ranked together.
   * RLS limits rows to the caller's programmes; `programmeId` narrows further to one programme.
   */
  async search(
    tx: Tx, ctx: RequestContext, defs: ObjectDefs, query: string,
    opts: { objects?: string[]; limit?: number; programmeId?: string } = {},
  ): Promise<SearchHit[]> {
    const q = query.trim().slice(0, 200);
    if (!q) return [];
    const wanted = (opts.objects?.length ? opts.objects : [...defs.byApiName.keys()]).filter((n) => defs.byApiName.has(n));
    const readable = await this.perms.readableObjects(ctx, wanted);
    if (!readable.length) return [];
    const ts = buildPrefixQuery(q);
    const { values, sink } = makeSink();
    const tsq = ts ? `to_tsquery('simple', ${sink.param(ts)})` : `''::tsquery`;
    const lq = sink.param(q.toLowerCase());
    const limit = Math.min(opts.limit ?? 20, 100);
    const prog = opts.programmeId ? ` AND (programme_id IS NULL OR programme_id = ${sink.param(opts.programmeId)}::uuid)` : '';
    const text = `
      SELECT object, record_id AS id, title,
             ts_headline('simple', body, ${tsq}, 'MaxWords=12, MinWords=4, MaxFragments=1') AS snippet,
             (ts_rank(tsv, ${tsq}) * 2 + similarity(lower(title), ${lq}) * 3
               + CASE WHEN lower(title) LIKE ${lq} || '%' THEN 1 ELSE 0 END) AS score
        FROM search_doc
       WHERE object = ANY(${sink.param(readable)}::text[])${prog}
         AND ((${ts ? `tsv @@ ${tsq}` : 'false'}) OR lower(title) % ${lq})
       ORDER BY score DESC, title
       LIMIT ${limit}`;
    const res = await rows<{ object: string; id: string; title: string; snippet: string; score: string }>(tx, bindSql(text, values));
    return res.map((r) => ({ object: r.object, id: r.id, title: r.title, snippet: r.snippet, score: Math.round(Number(r.score) * 1000) / 1000 }));
  }
}
