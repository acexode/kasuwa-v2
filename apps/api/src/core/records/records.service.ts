import { memoInBulk } from './bulk-memo';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql, SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  DEFAULT_PAGE_LIMIT, fieldValueSchema, MAX_PAGE_LIMIT, storageKind, uuidv7,
  type ActorValue, type ExprType, type Filter, type ListEnvelope,
} from '@kasuwa/shared';
import { row, rows, toIso, Tx } from '../db/db.service';
import { badRequest, conflict, forbidden, notFound, preconditionFailed, zodErrors, type FieldError } from '../http/problem';
import { OutboxService } from '../events/outbox.service';
import { RecordLinksService } from './record-links.service';
import { MetadataService } from '../metadata/metadata.service';
import { fieldColumn, jsonColumnOf, type FieldMeta, type ObjectMeta } from '../metadata/metadata.types';
import { READONLY_SYSTEM_FIELDS } from '../metadata/standard-objects';
import { RecordWriteHookRegistry, type WriteOp } from './write-hooks';
import { bindText, DefaultFormulaPort, FORMULA_PORT, kindOfExprType, type FormulaPort, type FormulaSet } from './formula-port';
import { PermissionService } from '../permissions/permission.service';
import { blindTerms, FieldEncryptionService, isEncryptedField } from '../crypto/field-encryption.service';
import type { RequestContext } from '../request-context/request-context';
import {
  buildSort, compileFilter, decodeCursor, emptyCheck, encodeCursor, keysetAfter, normaliseSort, orderBy, param, resolveField,
  sortKeySelects, sortSignature, type SortInput,
} from './query';

export type RecordData = Record<string, unknown> & { id: string };
export type ListQuery = {
  filter?: Filter; sort?: SortInput[] | string; cursor?: string; limit?: number; withDeleted?: boolean;
  /** Skip the `count(*)` query: `totalCount` is then -1. For large tables and polling clients. */
  skipCount?: boolean;
};
export type WriteOptions = { source?: ActorValue['source'] };
export type { WriteOp };
export type PositionInput = number | 'first' | 'last';

export const AGGREGATE_OPS = [
  'count', 'sum', 'avg', 'min', 'max',
  'countUnique', 'countEmpty', 'countNotEmpty', 'percentEmpty', 'percentNotEmpty', 'countTrue', 'countFalse',
] as const;
export const DATE_GRANULARITIES = ['day', 'week', 'month', 'quarter', 'year'] as const;
export type AggregateQuery = {
  filter?: Filter;
  groupBy?: { field: string; granularity?: (typeof DATE_GRANULARITIES)[number] }[];
  aggregates?: { op: (typeof AGGREGATE_OPS)[number]; field?: string; alias?: string }[];
  withDeleted?: boolean;
};

/** Aggregate ops whose result is a JSON number (the others return decimal-safe strings). */
const NUMERIC_RESULT = new Set<string>(['count', 'countUnique', 'countEmpty', 'countNotEmpty', 'percentEmpty', 'percentNotEmpty', 'countTrue', 'countFalse']);

const MAX_BATCH = 100;
const MAX_GROUPS = 1000;

export function actorValue(ctx: RequestContext, source?: ActorValue['source']): ActorValue {
  const bySource: Record<string, ActorValue['source']> = { user: 'MANUAL', api_key: 'API', agent: 'AGENT', system: 'SYSTEM', workflow: 'WORKFLOW' };
  return { source: source ?? bySource[ctx.actor.type] ?? 'SYSTEM', id: ctx.memberId ?? ctx.actor.id, name: ctx.userName ?? (ctx.actor.type === 'system' ? 'System' : '') };
}

type Prepared = {
  columns: Map<string, SQL>;
  json: Record<string, unknown>;
  programmeId?: string | null;
  position?: PositionInput;
  /** field api name -> new value (for unique checks and events) */
  values: Map<string, unknown>;
  /** Encrypted fields written by this request (plaintext, or null when cleared): drives the blind index. */
  encrypted?: Map<string, unknown>;
};

/** Counts of at least this many rows are reused for a few seconds (see `totalCount`). */
const LARGE_COUNT_MIN = 5000;
const LARGE_COUNT_TTL_MS = 15_000;
const LARGE_COUNT_MAX = 500;
const LARGE_COUNTS = new Map<string, { value: number; until: number; pending?: Promise<number> }>();

@Injectable()
export class RecordsService {
  constructor(
    private readonly metadata: MetadataService,
    private readonly permissions: PermissionService,
    private readonly outbox: OutboxService,
    private readonly hooks: RecordWriteHookRegistry,
    private readonly links: RecordLinksService,
    @Optional() @Inject(FORMULA_PORT) formulaPort?: FormulaPort,
    @Optional() private readonly fieldCrypto?: FieldEncryptionService,
  ) {
    this.formulaPort = formulaPort ?? new DefaultFormulaPort();
  }

  private readonly formulaPort: FormulaPort;

  // ---- helpers ------------------------------------------------------------------

  private async object(ctx: RequestContext, tx: Tx, apiName: string): Promise<ObjectMeta> {
    const obj = (await this.metadata.index(ctx.tenantId, tx)).object(apiName);
    if (!obj || !obj.isActive) throw notFound(`Unknown object "${apiName}"`);
    return obj;
  }

  private from(obj: ObjectMeta): SQL {
    return sql`${sql.identifier(obj.tableName)} r`;
  }

  private scope(obj: ObjectMeta, withDeleted: boolean): SQL[] {
    const parts: SQL[] = [];
    if (obj.storage === 'generic') parts.push(sql`r.object_id = ${obj.id}`);
    if (!withDeleted) parts.push(sql`r.deleted_at is null`);
    return parts;
  }

  private where(parts: (SQL | null)[]): SQL {
    const list = parts.filter((p): p is SQL => p !== null);
    return list.length ? sql`where ${sql.join(list, sql` and `)}` : sql``;
  }

  /** FORMULA fields of the object compiled to SQL over alias `r` (empty when it has none). */
  private async formulas(ctx: RequestContext, tx: Tx, obj: ObjectMeta): Promise<FormulaSet> {
    const set: FormulaSet = new Map();
    if (!obj.fields.some((f) => f.isActive && f.type === 'FORMULA')) return set;
    const version = (await this.metadata.index(ctx.tenantId, tx)).version;
    const compiled = await this.formulaPort.compile(tx, ctx.tenantId, version, obj);
    compiled.forEach((c, i) => {
      const f = obj.fields.find((x) => x.apiName === c.apiName)!;
      set.set(c.apiName, {
        apiName: c.apiName, expr: bindText(c.text, c.values), kind: kindOfExprType(c.type), type: c.type, alias: `__f${i}`,
        stored: f.settings.stored === true,
      });
    });
    return set;
  }

  /** `, (expr) as "__fN"` for every query-time formula, to append to a select list. */
  private formulaSelects(fx: FormulaSet): SQL {
    const parts = [...fx.values()].filter((f) => !f.stored).map((f) => sql`, (${f.expr}) as ${sql.identifier(f.alias)}`);
    return parts.length ? sql.join(parts, sql``) : sql``;
  }

  toRecord(obj: ObjectMeta, r: Record<string, unknown>, fx?: FormulaSet): RecordData {
    const jcol = jsonColumnOf(obj);
    const bag = (r[jcol] ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const f of obj.fields) {
      if (!f.isActive) continue;
      if (f.type === 'FORMULA') {
        // Stored formulas live in the json bag; query-time ones are selected as __fN (only when `fx` was supplied).
        const c = fx?.get(f.apiName);
        let fv: unknown;
        if (f.settings.stored === true) fv = bag[f.apiName];
        else if (c) fv = r[c.alias];
        else continue;
        const t = (c?.type ?? f.settings.resultType) as ExprType | undefined;
        if (fv === undefined || fv === null) out[f.apiName] = null;
        else if (t === 'number') out[f.apiName] = Number(fv);
        else if (t === 'datetime') out[f.apiName] = toIso(fv);
        else out[f.apiName] = fv;
        continue;
      }
      let v = f.isCustom ? bag[f.apiName] : r[fieldColumn(f)];
      if (v === undefined || v === null) {
        out[f.apiName] = null;
        continue;
      }
      if (f.type === 'NUMBER' || f.type === 'RATING' || f.type === 'POSITION') v = typeof v === 'string' ? Number(v) : v;
      else if (f.type === 'DATE_TIME') v = toIso(v);
      out[f.apiName] = v;
    }
    return out as RecordData;
  }

  private async strip(ctx: RequestContext, tx: Tx, obj: ObjectMeta, rec: RecordData): Promise<RecordData> {
    const readable = await this.permissions.readableFields(ctx, obj.apiName, tx);
    return this.reveal(ctx, tx, obj, this.permissions.stripUnreadable(readable, rec) as RecordData);
  }

  // ---- field-level encryption (inert unless a field has settings.encrypted) ----

  private encryptedFields(obj: ObjectMeta): FieldMeta[] {
    return this.fieldCrypto ? obj.fields.filter((f) => f.isActive && isEncryptedField(f)) : [];
  }

  /**
   * Decrypts encrypted fields that survived the read-permission strip, so only actors with read access ever see
   * plaintext. Emits one sensitive_field.viewed audit event per record that had a value decrypted.
   */
  private async reveal(ctx: RequestContext, tx: Tx, obj: ObjectMeta, rec: RecordData): Promise<RecordData> {
    const enc = this.encryptedFields(obj);
    if (!enc.length || !this.fieldCrypto) return rec;
    const viewed: string[] = [];
    for (const f of enc) {
      const v = rec[f.apiName];
      if (typeof v === 'string' && v.startsWith('kenc1.')) {
        rec[f.apiName] = await this.fieldCrypto.decryptValue(tx, ctx.tenantId, obj.apiName, f.apiName, v);
        viewed.push(f.apiName);
      }
    }
    if (viewed.length) {
      await this.outbox.emit(tx, ctx, { type: 'sensitive_field.viewed', object: obj.apiName, recordId: rec.id, payload: { fields: viewed } }, actorValue(ctx).name);
    }
    return rec;
  }

  /** Encrypts submitted values of encrypted fields in place (column or json bag) and remembers plaintext for the blind index. */
  private async encryptPrepared(ctx: RequestContext, tx: Tx, obj: ObjectMeta, prepared: Prepared): Promise<void> {
    const enc = this.encryptedFields(obj);
    if (!enc.length || !this.fieldCrypto) return;
    prepared.encrypted = new Map();
    for (const f of enc) {
      if (!prepared.values.has(f.apiName)) continue;
      const plain = prepared.values.get(f.apiName);
      prepared.encrypted.set(f.apiName, plain ?? null);
      if (plain === null || plain === undefined) continue;
      const ct = await this.fieldCrypto.encryptValue(tx, ctx.tenantId, obj.apiName, f.apiName, plain);
      if (f.isCustom) prepared.json[f.apiName] = ct;
      else prepared.columns.set(fieldColumn(f), param(ct, storageKind(f.type) === 'text' ? 'text' : 'json', f.apiName));
    }
  }

  private async indexEncrypted(ctx: RequestContext, tx: Tx, obj: ObjectMeta, id: string, prepared: Prepared): Promise<void> {
    if (!prepared.encrypted || !this.fieldCrypto) return;
    for (const [apiName, plain] of prepared.encrypted) {
      const f = obj.fields.find((x) => x.apiName === apiName)!;
      await this.fieldCrypto.setIndex(tx, ctx.tenantId, obj.apiName, apiName, id, f.type, plain);
    }
  }

  /**
   * Equality filters on encrypted fields become "id in (...)" over the blind index; other operators are rejected
   * (ciphertext cannot be ordered or pattern-matched). Returns the filter unchanged when no encrypted field is used.
   */
  private async rewriteEncryptedFilter(ctx: RequestContext, tx: Tx, obj: ObjectMeta, filter: Filter | undefined): Promise<Filter | undefined> {
    const enc = this.encryptedFields(obj);
    if (!filter || !enc.length || !this.fieldCrypto) return filter;
    const byName = new Map(enc.map((f) => [f.apiName, f]));
    const crypto = this.fieldCrypto;
    const walk = async (flt: Filter): Promise<Filter> => {
      const out: Record<string, unknown> = {};
      const extra: Filter[] = [];
      for (const [k, v] of Object.entries(flt as Record<string, unknown>)) {
        if (k === 'and' || k === 'or') {
          out[k] = await Promise.all((v as Filter[]).map(walk));
          continue;
        }
        if (k === 'not') {
          out[k] = await walk(v as Filter);
          continue;
        }
        const f = byName.get(k.split('.')[0]!);
        if (!f) {
          out[k] = v;
          continue;
        }
        for (const [op, val] of Object.entries((v ?? {}) as Record<string, unknown>)) {
          if (op === 'isEmpty' || op === 'isNotEmpty') {
            extra.push({ [k]: { [op]: val } } as Filter);
            continue;
          }
          if (!['eq', 'neq', 'in', 'nin'].includes(op)) {
            throw badRequest('Field "' + f.apiName + '" is encrypted; only equality filters are supported', [{ field: k, message: 'Encrypted field' }]);
          }
          const raw: unknown[] = op === 'in' || op === 'nin' ? (Array.isArray(val) ? val : []) : [val];
          const probes = raw.flatMap((x) => this.probeTerms(f, x));
          const ids = await crypto.lookup(tx, ctx.tenantId, obj.apiName, f.apiName, probes);
          extra.push({ id: { [op === 'eq' || op === 'in' ? 'in' : 'nin']: ids } } as Filter);
        }
      }
      if (!extra.length) return out as Filter;
      return { and: [...(Object.keys(out).length ? [out as Filter] : []), ...extra] } as Filter;
    };
    return walk(filter);
  }

  private probeTerms(f: FieldMeta, x: unknown): string[] {
    if (typeof x !== 'string') return [];
    if (f.type === 'EMAILS') return blindTerms('EMAILS', { primaryEmail: x });
    if (f.type === 'PHONES') return blindTerms('PHONES', { primaryPhoneNumber: x });
    return blindTerms('TEXT', x);
  }

  private assertNotEncrypted(obj: ObjectMeta, paths: string[], what: string): void {
    const enc = new Set(this.encryptedFields(obj).map((f) => f.apiName));
    const hit = paths.map((p) => p.split('.')[0]!).find((p) => enc.has(p));
    if (hit) throw badRequest('Cannot ' + what + ' encrypted field "' + hit + '"', [{ field: hit, message: 'Encrypted field' }]);
  }

  private async assertReadablePaths(ctx: RequestContext, tx: Tx, obj: ObjectMeta, paths: string[], fx?: FormulaSet): Promise<void> {
    for (const p of paths) resolveField(obj, p, fx); // unknown paths are a 400, not a 403
    const readable = await this.permissions.readableFields(ctx, obj.apiName, tx);
    const denied = [...new Set(paths.map((p) => p.split('.')[0]!))].filter((p) => !readable.has(p));
    if (denied.length) throw forbidden(`You cannot query fields: ${denied.join(', ')}`);
  }

  private async defaultProgramme(ctx: RequestContext, tx: Tx): Promise<string | null> {
    if (ctx.programmeIds !== '*' && ctx.programmeIds.length === 1) return ctx.programmeIds[0]!;
    const p = await memoInBulk('defaultProgramme', () => row<{ id: string }>(tx, sql`select id from programme where is_default limit 1`));
    if (p) return p.id;
    if (ctx.programmeIds !== '*' && ctx.programmeIds.length > 1) return null;
    return null;
  }

  private async resolvePosition(tx: Tx, obj: ObjectMeta, p: PositionInput): Promise<number> {
    if (typeof p === 'number') return p;
    const scope = this.where(this.scope(obj, false));
    const agg = p === 'first' ? sql`coalesce(min(r.position), 0) - 1` : sql`coalesce(max(r.position), 0) + 1`;
    const res = await row<{ p: number }>(tx, sql`select ${agg} as p from ${this.from(obj)} ${scope}`);
    return Number(res!.p);
  }

  // ---- validation of writes -----------------------------------------------------

  private async prepare(
    ctx: RequestContext, tx: Tx, obj: ObjectMeta, body: Record<string, unknown>, mode: 'create' | 'update',
    system: Record<string, unknown> = {},
  ): Promise<Prepared> {
    const errors: FieldError[] = [];
    const denied: string[] = [];
    const updatable = await this.permissions.updatableFields(ctx, obj.apiName, tx);
    const prepared: Prepared = { columns: new Map(), json: {}, values: new Map() };
    const known = new Map(obj.fields.filter((f) => f.isActive).map((f) => [f.apiName, f]));

    const apply = (f: FieldMeta, value: unknown): void => {
      prepared.values.set(f.apiName, value);
      if (f.isCustom) {
        prepared.json[f.apiName] = value;
        return;
      }
      const c = fieldColumn(f);
      if (value === null) prepared.columns.set(c, sql`null`);
      else prepared.columns.set(c, param(value, storageKind(f.type), f.apiName));
    };

    for (const [key, raw] of Object.entries(body)) {
      if (key === 'position') {
        if (raw === 'first' || raw === 'last' || (typeof raw === 'number' && Number.isFinite(raw))) prepared.position = raw as PositionInput;
        else errors.push({ field: key, message: 'Expected a number, "first" or "last"' });
        continue;
      }
      if (key === 'programmeId') {
        if (mode === 'update') errors.push({ field: key, message: 'A record cannot move between programmes' });
        else if (!obj.programmeScoped) errors.push({ field: key, message: `${obj.apiName} is not programme-scoped` });
        else if (raw !== null && !z.string().uuid().safeParse(raw).success) errors.push({ field: key, message: 'Expected a uuid' });
        else prepared.programmeId = raw as string | null;
        continue;
      }
      const f = known.get(key);
      if (!f) {
        errors.push({ field: key, message: 'Unknown field' });
        continue;
      }
      // `settings.readOnly` marks fields that only a module's own ingest path writes (it uses SQL or hook values, never client input).
      if (READONLY_SYSTEM_FIELDS.has(key) || f.type === 'FORMULA' || f.settings?.readOnly === true) {
        errors.push({ field: key, message: 'This field is read-only' });
        continue;
      }
      if (!updatable.has(key)) {
        denied.push(key);
        continue;
      }
      if (raw === null) {
        if (!f.isNullable) errors.push({ field: key, message: 'Cannot be null' });
        else apply(f, null);
        continue;
      }
      const parsed = fieldValueSchema(f.type, { options: f.options, settings: f.settings }).safeParse(raw);
      if (!parsed.success) {
        errors.push(...zodErrors(parsed.error, key));
        continue;
      }
      let v: unknown = parsed.data;
      if (f.type === 'DATE_TIME') v = new Date(v as string).toISOString();
      apply(f, v);
    }
    if (denied.length) throw forbidden(`You cannot write fields: ${denied.join(', ')}`);

    // Values assigned by write hooks: type-checked, but not subject to the caller's field permissions.
    for (const [key, raw] of Object.entries(system)) {
      const f = known.get(key);
      if (!f || f.type === 'FORMULA' || READONLY_SYSTEM_FIELDS.has(key)) {
        errors.push({ field: key, message: 'Cannot be set by a write hook' });
        continue;
      }
      if (raw === null || raw === undefined) {
        if (f.isNullable) apply(f, null);
        continue;
      }
      const parsed = fieldValueSchema(f.type, { options: f.options, settings: f.settings }).safeParse(raw);
      if (!parsed.success) {
        errors.push(...zodErrors(parsed.error, key));
        continue;
      }
      apply(f, f.type === 'DATE_TIME' ? new Date(parsed.data as string).toISOString() : parsed.data);
    }

    if (mode === 'create') {
      for (const f of known.values()) {
        if (f.isSystem || f.type === 'FORMULA' || prepared.values.has(f.apiName)) continue;
        if (f.defaultValue !== null && f.defaultValue !== undefined && updatable.has(f.apiName)) apply(f, f.defaultValue);
        else if (!f.isNullable) errors.push({ field: f.apiName, message: 'Required' });
      }
    }
    if (errors.length) throw badRequest('Record validation failed', errors);
    await this.encryptPrepared(ctx, tx, obj, prepared);
    return prepared;
  }

  private async assertUnique(tx: Tx, obj: ObjectMeta, values: Map<string, unknown>, excludeId?: string): Promise<void> {
    const errors: FieldError[] = [];
    for (const f of obj.fields) {
      if (!f.isUnique || !values.has(f.apiName) || isEncryptedField(f)) continue;
      const v = values.get(f.apiName);
      if (v === null || v === undefined) continue;
      const rf = resolveField(obj, f.apiName);
      const parts = [...this.scope(obj, false), sql`${rf.expr} = ${param(v, rf.kind, f.apiName)}`];
      if (excludeId) parts.push(sql`r.id <> ${excludeId}`);
      const hit = await row(tx, sql`select 1 from ${this.from(obj)} ${this.where(parts)} limit 1`);
      if (hit) errors.push({ field: f.apiName, message: 'Must be unique' });
    }
    if (errors.length) throw conflict('Unique constraint violated', errors);
  }

  // ---- reads --------------------------------------------------------------------

  /**
   * Exact count for small result sets; for large ones a short-lived shared value, because a
   * sequential count over 100k+ rows (with row-level security evaluated per row) held a pool
   * connection for ~80 ms per list call and starved everything else under load.
   */
  private async totalCount(tx: Tx, ctx: RequestContext, obj: ObjectMeta, q: ListQuery, base: (SQL | null)[]): Promise<number> {
    const key = `${ctx.tenantId}|${obj.id}|${q.withDeleted === true}|${JSON.stringify(q.filter ?? null)}|${JSON.stringify(ctx.programmeIds)}`;
    const hit = LARGE_COUNTS.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    if (hit?.pending) return hit.pending; // one caller recounts; the rest share its answer
    const recount = async (): Promise<number> => {
      const n = (await row<{ n: number }>(tx, sql`select count(*)::int as n from ${this.from(obj)} ${this.where(base)}`))?.n ?? 0;
      if (n < LARGE_COUNT_MIN) LARGE_COUNTS.delete(key);
      else {
        if (!LARGE_COUNTS.has(key) && LARGE_COUNTS.size >= LARGE_COUNT_MAX) LARGE_COUNTS.delete(LARGE_COUNTS.keys().next().value as string);
        LARGE_COUNTS.set(key, { value: n, until: Date.now() + LARGE_COUNT_TTL_MS });
      }
      return n;
    };
    if (!hit) return recount();
    const pending = recount().finally(() => { const cur = LARGE_COUNTS.get(key); if (cur) cur.pending = undefined; });
    hit.pending = pending;
    return pending;
  }

  async list(tx: Tx, ctx: RequestContext, object: string, q: ListQuery = {}): Promise<ListEnvelope<RecordData>> {
    const obj = await this.object(ctx, tx, object);
    await this.permissions.assertObject(ctx, object, 'read', tx);
    const limit = Math.min(Math.max(Math.trunc(q.limit ?? DEFAULT_PAGE_LIMIT) || DEFAULT_PAGE_LIMIT, 1), MAX_PAGE_LIMIT);

    const fx = await this.formulas(ctx, tx, obj);
    const sortInput = normaliseSort(q.sort);
    const specs = buildSort(obj, sortInput, fx);
    await this.assertReadablePaths(ctx, tx, obj, [...collectPaths(q.filter), ...specs.map((s) => s.rf.path)], fx);
    this.assertNotEncrypted(obj, specs.map((s) => s.rf.path), 'sort by');
    const predicate = compileFilter(obj, await this.rewriteEncryptedFilter(ctx, tx, obj, q.filter), new Date(), fx);
    const base = [...this.scope(obj, q.withDeleted === true), predicate];

    const sig = sortSignature(specs);
    const after = q.cursor ? keysetAfter(specs, decodeCursor(q.cursor, sig)) : null;
    const data = await rows<Record<string, unknown>>(
      tx,
      sql`select r.*${this.formulaSelects(fx)}, ${sortKeySelects(specs)} from ${this.from(obj)} ${this.where([...base, after])} order by ${orderBy(specs)} limit ${limit + 1}`,
    );
    const total = q.skipCount ? { n: -1 } : { n: await this.totalCount(tx, ctx, obj, q, base) };

    const hasNextPage = data.length > limit;
    const page = hasNextPage ? data.slice(0, limit) : data;
    const readable = await this.permissions.readableFields(ctx, object, tx);
    const last = page[page.length - 1];
    const endCursor = last ? encodeCursor(sig, specs.map((_, i) => (last[`__k${i}`] as string | null) ?? null)) : null;
    return {
      data: await Promise.all(page.map((r) => this.reveal(ctx, tx, obj, this.permissions.stripUnreadable(readable, this.toRecord(obj, r, fx)) as RecordData))),
      pageInfo: { endCursor, hasNextPage },
      totalCount: total?.n ?? 0,
    };
  }

  async get(tx: Tx, ctx: RequestContext, object: string, id: string, opts: { withDeleted?: boolean } = {}): Promise<RecordData> {
    const obj = await this.object(ctx, tx, object);
    await this.permissions.assertObject(ctx, object, 'read', tx);
    const fx = await this.formulas(ctx, tx, obj);
    const r = await this.fetchRow(tx, obj, id, opts.withDeleted === true, false, fx);
    return this.strip(ctx, tx, obj, this.toRecord(obj, r, fx));
  }

  private async fetchRow(tx: Tx, obj: ObjectMeta, id: string, withDeleted: boolean, lock: boolean, fx?: FormulaSet): Promise<Record<string, unknown>> {
    if (!z.string().uuid().safeParse(id).success) throw notFound('Record not found');
    const r = await row<Record<string, unknown>>(
      tx,
      sql`select r.*${fx ? this.formulaSelects(fx) : sql``} from ${this.from(obj)} ${this.where([...this.scope(obj, withDeleted), sql`r.id = ${id}`])} ${lock ? sql`for update` : sql``}`,
    );
    if (!r) throw notFound('Record not found');
    return r;
  }

  // ---- writes -------------------------------------------------------------------

  async create(tx: Tx, ctx: RequestContext, object: string, body: Record<string, unknown>, opts: WriteOptions = {}): Promise<RecordData> {
    const obj = await this.object(ctx, tx, object);
    await this.permissions.assertObject(ctx, object, 'create', tx);
    const id = uuidv7();
    // Hooks run first and may rewrite `patch` / fill `system`; the result is then validated like any other write.
    const patch = { ...body };
    const system: Record<string, unknown> = {};
    await this.hooks.run({ ctx, object, op: 'create', id, before: null, patch, system, tx });
    const prepared = await this.prepare(ctx, tx, obj, patch, 'create', system);
    await this.assertUnique(tx, obj, prepared.values);

    let programmeId: string | null = null;
    if (obj.programmeScoped) {
      programmeId = prepared.programmeId !== undefined ? prepared.programmeId : await this.defaultProgramme(ctx, tx);
      if (!programmeId && ctx.programmeIds !== '*') throw badRequest('programmeId is required', [{ field: 'programmeId', message: 'Choose a programme' }]);
    }
    const position = prepared.position !== undefined ? await this.resolvePosition(tx, obj, prepared.position) : 0;
    const actor = JSON.stringify(actorValue(ctx, opts.source));

    const cols: [string, SQL][] = [
      ['id', sql`${id}::uuid`], ['tenant_id', sql`${ctx.tenantId}::uuid`], ['programme_id', sql`${programmeId}::uuid`],
      ['position', sql`${position}::double precision`], ['created_by', sql`${actor}::jsonb`], ['updated_by', sql`${actor}::jsonb`],
      ['created_at', sql`date_trunc('milliseconds', clock_timestamp())`], ['updated_at', sql`date_trunc('milliseconds', clock_timestamp())`],
    ];
    if (obj.storage === 'generic') cols.push(['object_id', sql`${obj.id}::uuid`]);
    for (const [c, v] of prepared.columns) cols.push([c, v]);
    cols.push([jsonColumnOf(obj), sql`${JSON.stringify(prepared.json)}::jsonb`]);

    const inserted = await row<Record<string, unknown>>(
      tx,
      sql`insert into ${sql.identifier(obj.tableName)} as r (${sql.join(cols.map(([c]) => sql.identifier(c)), sql`, `)})
          values (${sql.join(cols.map(([, v]) => v), sql`, `)}) returning r.*`,
    );
    await this.indexEncrypted(ctx, tx, obj, id, prepared);
    const rec = this.toRecord(obj, inserted!);
    await this.outbox.emit(tx, ctx, { type: 'record.created', object, recordId: id, payload: { record: rec, programmeId } }, actorValue(ctx).name);
    return this.strip(ctx, tx, obj, rec);
  }

  async createMany(tx: Tx, ctx: RequestContext, object: string, bodies: Record<string, unknown>[], opts: WriteOptions = {}): Promise<RecordData[]> {
    if (bodies.length === 0) throw badRequest('records must not be empty');
    if (bodies.length > MAX_BATCH) throw badRequest(`At most ${MAX_BATCH} records per batch`);
    const out: RecordData[] = [];
    const errors: FieldError[] = [];
    for (const [i, b] of bodies.entries()) {
      try {
        out.push(await this.createIsolated(tx, ctx, object, b, opts));
      } catch (e) {
        const pe = e as { errors?: FieldError[]; detail?: string; title?: string; getStatus?: () => number };
        if (typeof pe.getStatus === 'function' && pe.getStatus() === 403) throw e;
        if (!pe.errors && !pe.detail) throw e;
        for (const fe of pe.errors ?? [{ field: '', message: pe.detail ?? 'Invalid' }]) errors.push({ field: `records[${i}]${fe.field ? '.' + fe.field : ''}`, message: fe.message });
      }
    }
    if (errors.length) throw badRequest('Batch validation failed; nothing was created', errors);
    return out;
  }

  /** Savepoint so a failing batch item rolls back cleanly (the whole batch is then rejected). */
  private createIsolated(tx: Tx, ctx: RequestContext, object: string, body: Record<string, unknown>, opts: WriteOptions): Promise<RecordData> {
    return tx.transaction((sp) => this.create(sp, ctx, object, body, opts));
  }

  async update(
    tx: Tx, ctx: RequestContext, object: string, id: string, body: Record<string, unknown>,
    opts: WriteOptions & { ifMatch?: string } = {},
  ): Promise<RecordData> {
    const obj = await this.object(ctx, tx, object);
    await this.permissions.assertObject(ctx, object, 'update', tx);
    const current = await this.fetchRow(tx, obj, id, false, true);
    const before = this.toRecord(obj, current);
    if (opts.ifMatch !== undefined && opts.ifMatch !== '*' && opts.ifMatch !== (before.updatedAt as string)) {
      throw preconditionFailed('The record was modified since you loaded it');
    }
    const patch = { ...body };
    const system: Record<string, unknown> = {};
    await this.hooks.run({ ctx, object, op: 'update', id, before, patch, system, tx });
    const prepared = await this.prepare(ctx, tx, obj, patch, 'update', system);
    await this.assertUnique(tx, obj, prepared.values, id);
    if (prepared.position !== undefined) prepared.columns.set('position', sql`${await this.resolvePosition(tx, obj, prepared.position)}::double precision`);

    const sets: SQL[] = [];
    for (const [c, v] of prepared.columns) sets.push(sql`${sql.identifier(c)} = ${v}`);
    const jcol = jsonColumnOf(obj);
    if (Object.keys(prepared.json).length) sets.push(sql`${sql.identifier(jcol)} = ${sql.identifier(jcol)} || ${JSON.stringify(prepared.json)}::jsonb`);
    if (!sets.length) return this.strip(ctx, tx, obj, before);

    sets.push(sql`updated_by = ${JSON.stringify(actorValue(ctx, opts.source))}::jsonb`);
    sets.push(sql`updated_at = greatest(date_trunc('milliseconds', clock_timestamp()), updated_at + interval '1 millisecond')`);
    const updated = await row<Record<string, unknown>>(
      tx,
      sql`update ${sql.identifier(obj.tableName)} as r set ${sql.join(sets, sql`, `)} ${this.where([...this.scope(obj, false), sql`r.id = ${id}`])} returning r.*`,
    );
    await this.indexEncrypted(ctx, tx, obj, id, prepared);
    const after = this.toRecord(obj, updated!);
    const changedFields = Object.keys(after).filter((k) => k !== 'updatedAt' && k !== 'updatedBy' && JSON.stringify(after[k]) !== JSON.stringify(before[k]));
    if (changedFields.length) {
      await this.outbox.emit(
        tx, ctx,
        { type: 'record.updated', object, recordId: id, payload: { before, after, changedFields, programmeId: (after.programmeId as string | null) ?? null } },
        actorValue(ctx).name,
      );
    }
    return this.strip(ctx, tx, obj, after);
  }

  /** Soft delete (moves to trash). */
  async softDelete(tx: Tx, ctx: RequestContext, object: string, id: string): Promise<void> {
    const obj = await this.object(ctx, tx, object);
    await this.permissions.assertObject(ctx, object, 'softDelete', tx);
    const cur = await this.fetchRow(tx, obj, id, false, true);
    await this.hooks.run({ ctx, object, op: 'delete', id, before: this.toRecord(obj, cur), patch: {}, system: {}, tx });
    const r = await row<Record<string, unknown>>(
      tx,
      sql`update ${sql.identifier(obj.tableName)} as r set deleted_at = date_trunc('milliseconds', clock_timestamp()),
            updated_at = greatest(date_trunc('milliseconds', clock_timestamp()), updated_at + interval '1 millisecond')
          ${this.where([...this.scope(obj, false), sql`r.id = ${id}`])} returning r.*`,
    );
    const rec = this.toRecord(obj, r!);
    await this.outbox.emit(tx, ctx, { type: 'record.deleted', object, recordId: id, payload: { record: rec, programmeId: (rec.programmeId as string | null) ?? null } }, actorValue(ctx).name);
  }

  async restore(tx: Tx, ctx: RequestContext, object: string, id: string): Promise<RecordData> {
    const obj = await this.object(ctx, tx, object);
    await this.permissions.assertObject(ctx, object, 'softDelete', tx);
    const cur = await this.fetchRow(tx, obj, id, true, true);
    if (!cur.deleted_at) throw conflict('Record is not in the trash');
    await this.hooks.run({ ctx, object, op: 'restore', id, before: this.toRecord(obj, cur), patch: {}, system: {}, tx });
    const r = await row<Record<string, unknown>>(
      tx,
      sql`update ${sql.identifier(obj.tableName)} as r set deleted_at = null,
            updated_at = greatest(date_trunc('milliseconds', clock_timestamp()), updated_at + interval '1 millisecond')
          ${this.where([...this.scope(obj, true), sql`r.id = ${id}`])} returning r.*`,
    );
    const rec = this.toRecord(obj, r!);
    await this.outbox.emit(tx, ctx, { type: 'record.restored', object, recordId: id, payload: { record: rec, programmeId: (rec.programmeId as string | null) ?? null } }, actorValue(ctx).name);
    return this.strip(ctx, tx, obj, rec);
  }

  /** Permanent delete. */
  async destroy(tx: Tx, ctx: RequestContext, object: string, id: string): Promise<void> {
    const obj = await this.object(ctx, tx, object);
    await this.permissions.assertObject(ctx, object, 'destroy', tx);
    const cur = await this.fetchRow(tx, obj, id, true, true);
    const rec = this.toRecord(obj, cur);
    await this.hooks.run({ ctx, object, op: 'delete', id, before: rec, patch: {}, system: {}, tx });
    await tx.execute(sql`delete from ${sql.identifier(obj.tableName)} as r ${this.where([...this.scope(obj, true), sql`r.id = ${id}`])}`);
    if (this.encryptedFields(obj).length) await this.fieldCrypto!.clearRecord(tx, ctx.tenantId, obj.apiName, id);
    await this.links.cleanupDestroyed(tx, ctx, obj.apiName, [id]);
    await this.outbox.emit(tx, ctx, { type: 'record.destroyed', object, recordId: id, payload: { record: rec, programmeId: (rec.programmeId as string | null) ?? null } }, actorValue(ctx).name);
  }

  // ---- aggregate ----------------------------------------------------------------

  async aggregate(tx: Tx, ctx: RequestContext, object: string, q: AggregateQuery) {
    const obj = await this.object(ctx, tx, object);
    await this.permissions.assertObject(ctx, object, 'read', tx);
    const groupBy = q.groupBy ?? [];
    if (groupBy.length > 2) throw badRequest('At most 2 groupBy fields', [{ field: 'groupBy', message: 'Max 2' }]);
    const aggregates = q.aggregates?.length ? q.aggregates : [{ op: 'count' as const }];
    if (aggregates.length > 10) throw badRequest('At most 10 aggregates');

    const fx = await this.formulas(ctx, tx, obj);
    await this.assertReadablePaths(ctx, tx, obj, [
      ...collectPaths(q.filter), ...groupBy.map((g) => g.field), ...aggregates.flatMap((a) => (a.field ? [a.field] : [])),
    ], fx);
    this.assertNotEncrypted(obj, groupBy.map((g) => g.field), 'group by');
    this.assertNotEncrypted(obj, aggregates.filter((a) => a.field && a.op !== 'count' && a.op !== 'countEmpty' && a.op !== 'countNotEmpty').map((a) => a.field!), 'aggregate');

    const groupSelects: SQL[] = [];
    const groupExprs: SQL[] = [];
    groupBy.forEach((g, i) => {
      const rf = resolveField(obj, g.field, fx);
      if (rf.kind === 'json') throw badRequest(`Cannot group by ${g.field}`, [{ field: g.field, message: 'Not groupable' }]);
      let expr = rf.expr;
      if (g.granularity) {
        if (!(DATE_GRANULARITIES as readonly string[]).includes(g.granularity)) throw badRequest(`Bad granularity "${g.granularity}"`);
        if (rf.kind !== 'timestamptz' && rf.kind !== 'date') throw badRequest(`${g.field} is not a date field`, [{ field: g.field, message: 'Not a date' }]);
        const ts = rf.kind === 'date' ? sql`${rf.expr}::timestamp` : sql`${rf.expr} at time zone 'UTC'`;
        expr = sql`to_char(date_trunc(${sql.raw(`'${g.granularity}'`)}, ${ts}), 'YYYY-MM-DD')`;
      } else if (rf.kind === 'timestamptz' || rf.kind === 'date') {
        expr = sql`${rf.expr}::text`;
      }
      groupExprs.push(expr);
      groupSelects.push(sql`${expr} as ${sql.identifier(`g${i}`)}`);
    });
    const aggSelects: SQL[] = [];
    const aliases: string[] = [];
    aggregates.forEach((a, i) => {
      if (!(AGGREGATE_OPS as readonly string[]).includes(a.op)) throw badRequest(`Unknown aggregate "${a.op}"`);
      const alias = a.alias ?? (a.field ? `${a.op}_${a.field.replace(/\./g, '_')}` : a.op);
      if (!/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(alias)) throw badRequest(`Bad alias "${alias}"`);
      aliases.push(alias);
      const out = sql.identifier(`a${i}`);
      if (a.op === 'count') {
        aggSelects.push(a.field ? sql`count(${resolveField(obj, a.field, fx).expr})::bigint as ${out}` : sql`count(*)::bigint as ${out}`);
        return;
      }
      if (!a.field) throw badRequest(`"${a.op}" needs a field`, [{ field: 'aggregates', message: 'field required' }]);
      const rf = resolveField(obj, a.field, fx);
      switch (a.op) {
        case 'countUnique':
          aggSelects.push(sql`count(distinct ${rf.kind === 'json' ? sql`${rf.expr}::text` : rf.expr}) filter (where not ${emptyCheck(rf)})::bigint as ${out}`);
          return;
        case 'countEmpty':
          aggSelects.push(sql`count(*) filter (where ${emptyCheck(rf)})::bigint as ${out}`);
          return;
        case 'countNotEmpty':
          aggSelects.push(sql`count(*) filter (where not ${emptyCheck(rf)})::bigint as ${out}`);
          return;
        case 'percentEmpty':
          aggSelects.push(sql`round(100.0 * count(*) filter (where ${emptyCheck(rf)}) / nullif(count(*), 0), 2)::text as ${out}`);
          return;
        case 'percentNotEmpty':
          aggSelects.push(sql`round(100.0 * count(*) filter (where not ${emptyCheck(rf)}) / nullif(count(*), 0), 2)::text as ${out}`);
          return;
        case 'countTrue':
        case 'countFalse':
          if (rf.kind !== 'boolean') throw badRequest(`"${a.op}" needs a boolean field`, [{ field: a.field, message: 'Not boolean' }]);
          aggSelects.push(sql`count(*) filter (where ${rf.expr} is ${sql.raw(a.op === 'countTrue' ? 'true' : 'false')})::bigint as ${out}`);
          return;
      }
      if ((a.op === 'sum' || a.op === 'avg') && rf.kind !== 'numeric' && rf.kind !== 'float') {
        throw badRequest(`"${a.op}" needs a numeric field`, [{ field: a.field, message: 'Not numeric' }]);
      }
      if (rf.kind === 'json' || rf.kind === 'boolean' || rf.kind === 'uuid') throw badRequest(`Cannot ${a.op} ${a.field}`, [{ field: a.field, message: 'Unsupported type' }]);
      aggSelects.push(sql`${sql.raw(a.op)}(${rf.expr})::text as ${sql.identifier(`a${i}`)}`);
    });

    const predicate = compileFilter(obj, await this.rewriteEncryptedFilter(ctx, tx, obj, q.filter), new Date(), fx);
    const where = this.where([...this.scope(obj, q.withDeleted === true), predicate]);
    const result = await rows<Record<string, unknown>>(
      tx,
      sql`select ${sql.join([...groupSelects, ...aggSelects], sql`, `)} from ${this.from(obj)} ${where}
          ${groupExprs.length ? sql`group by ${sql.join(groupExprs, sql`, `)} order by ${sql.join(groupExprs.map((e) => sql`${e} nulls last`), sql`, `)}` : sql``}
          limit ${MAX_GROUPS}`,
    );
    return result.map((r) => ({
      group: Object.fromEntries(groupBy.map((g, i) => [g.granularity ? `${g.field}:${g.granularity}` : g.field, r[`g${i}`] ?? null])),
      values: Object.fromEntries(aggregates.map((a, i) => [aliases[i]!, NUMERIC_RESULT.has(a.op) ? (r[`a${i}`] === null || r[`a${i}`] === undefined ? null : Number(r[`a${i}`])) : (r[`a${i}`] ?? null)])),
    }));
  }
}

/** Field paths referenced by a filter (for read-permission checks). */
export function collectPaths(filter: Filter | undefined | null): string[] {
  if (!filter) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(filter)) {
    if (k === 'and' || k === 'or') (v as Filter[]).forEach((f) => out.push(...collectPaths(f)));
    else if (k === 'not') out.push(...collectPaths(v as Filter));
    else out.push(k);
  }
  return out;
}
