import { Injectable } from '@nestjs/common';
import { collectFieldRefs, parseExpression, validateExpression, type ExprType } from '../metadata-advanced/expr';
import { rows, type Tx } from '../../core/db/db.service';
import { bindSql, makeSink } from '../metadata-advanced/bind-sql';
import { jsonContainer, columnOf, resolveColumn, rowSource, type ColumnCtx, type ParamSink } from '../metadata-advanced/field-sql';
import type { FieldDef, ObjectDef, ObjectDefs } from '../metadata-advanced/object-def';
import { compileAnyFormula, rollupConfigOf } from './rollup';

export type QueryTimeFormula = { apiName: string; sql: string; type: ExprType };

/** One hop-chain dependency edge: stored formula `field` on `object` reads `source.field` through `hops`. */
export type Dependency = {
  object: ObjectDef;
  field: FieldDef;
  /** Relation fields walked from `object` to the object that owns the changed field (empty = local). */
  hops: { owner: ObjectDef; relation: FieldDef }[];
  /** For rollups the hop is a child→parent back-reference (walked the other way). */
  rollupChild?: { child: ObjectDef; relation: FieldDef };
  sourceObject: ObjectDef;
  sourceField: string;
};

export type ChangeEvent = { object: string; ids: string[]; changedFields: string[] | '*' };

@Injectable()
export class FormulaService {
  /** Validate a formula for the editor: parse, typecheck against the object, and (if given) check the result type. */
  validate(defs: ObjectDefs, object: ObjectDef, expression: string, expected?: ExprType) {
    const noSink: ParamSink = { param: () => '$0' };
    const ctx: ColumnCtx = { defs, object, alias: 't', sink: noSink };
    const res = validateExpression(expression, (p) => resolveColumn(ctx, p)?.type, { expect: expected });
    return res.ok ? { ok: true as const, type: res.type } : { ok: false as const, error: res.error };
  }

  /** Query-time formulas (expressions and rollups) of an object, as select expressions over alias `alias`. */
  queryTimeFormulas(defs: ObjectDefs, object: ObjectDef, alias: string, sink: ParamSink): QueryTimeFormula[] {
    const out: QueryTimeFormula[] = [];
    for (const f of object.fields) {
      if (f.type !== 'FORMULA' || !f.isActive || f.settings.stored === true) continue;
      const c = compileAnyFormula({ defs, object, alias, sink }, f);
      out.push({ apiName: f.apiName, sql: c.sql, type: c.type });
    }
    return out;
  }

  /**
   * Current values of every formula field (query-time ones computed now, stored ones read back) for the given records.
   * The foundation records API does not return FORMULA fields yet; clients use this until it does.
   */
  async valuesFor(tx: Tx, defs: ObjectDefs, object: ObjectDef, ids: string[]): Promise<Record<string, Record<string, unknown>>> {
    const fields = object.fields.filter((f) => f.type === 'FORMULA' && f.isActive);
    if (!fields.length || !ids.length) return {};
    const { values, sink } = makeSink();
    const cols: string[] = [];
    for (const f of fields) {
      const c = resolveColumn({ defs, object, alias: 't', sink }, [f.apiName]);
      if (c) cols.push(`${c.sql} AS "${f.apiName}"`);
    }
    if (!cols.length) return {};
    const src = rowSource(object);
    const text = `SELECT t.id, ${cols.join(', ')} FROM ${src.from} t WHERE ${src.where('t', sink)} AND t.id = ANY(${sink.param(ids)}::uuid[])`;
    const res = await rows<Record<string, unknown>>(tx, bindSql(text, values));
    return Object.fromEntries(
      res.map((r) => {
        const { id, ...rest } = r;
        for (const k of Object.keys(rest)) if (typeof rest[k] === 'string' && fields.find((f) => f.apiName === k)?.settings.resultType === 'number') rest[k] = Number(rest[k]);
        return [id as string, rest];
      }),
    );
  }

  /** Stored formulas ordered so that a formula runs after the stored formulas it reads. */
  storedFormulas(object: ObjectDef): FieldDef[] {
    const stored = object.fields.filter((f) => f.type === 'FORMULA' && f.isActive && f.settings.stored === true);
    const names = new Set(stored.map((f) => f.apiName));
    const deps = (f: FieldDef) =>
      typeof f.settings.expression === 'string'
        ? collectFieldRefs(parseExpression(f.settings.expression)).map((r) => r.path[0]!).filter((n) => names.has(n) && n !== f.apiName)
        : [];
    const done: FieldDef[] = [];
    const seen = new Set<string>();
    const visit = (f: FieldDef, stack: string[]) => {
      if (seen.has(f.apiName)) return;
      if (stack.includes(f.apiName)) throw new Error(`Circular stored formula: ${[...stack, f.apiName].join(' -> ')}`);
      for (const d of deps(f)) visit(stored.find((x) => x.apiName === d)!, [...stack, f.apiName]);
      seen.add(f.apiName);
      done.push(f);
    };
    stored.forEach((f) => visit(f, []));
    return done;
  }

  /** Recomputes stored formula values for `ids` (or all records). Writes straight to storage: no events, no updated_at bump. */
  async recomputeStored(tx: Tx, defs: ObjectDefs, object: ObjectDef, opts: { ids?: string[]; fieldIds?: string[] } = {}): Promise<number> {
    let touched = 0;
    const fields = this.storedFormulas(object).filter((f) => !opts.fieldIds || opts.fieldIds.includes(f.id));
    for (const f of fields) {
      const { values, sink } = makeSink();
      const c = compileAnyFormula({ defs, object, alias: 't', sink }, f);
      const container = jsonContainer(object, 't');
      const col = container.slice(2);
      const src = rowSource(object);
      let where = src.where('t', sink);
      if (opts.ids) where += ` AND t.id = ANY(${sink.param(opts.ids)}::uuid[])`;
      const text = `UPDATE ${src.from} t SET ${col} = jsonb_set(t.${col}, '{${f.apiName}}', coalesce(to_jsonb(${c.sql}), 'null'::jsonb))
        WHERE ${where}`;
      const res = await tx.execute(bindSql(text, values));
      touched += res.rowCount ?? 0;
    }
    return touched;
  }

  /** All edges "stored formula X depends on (object.field)". */
  dependencyIndex(defs: ObjectDefs): Dependency[] {
    const deps: Dependency[] = [];
    for (const object of defs.byApiName.values()) {
      for (const field of object.fields) {
        if (field.type !== 'FORMULA' || !field.isActive || field.settings.stored !== true) continue;
        const roll = rollupConfigOf(field);
        if (roll) {
          const child = defs.byApiName.get(roll.childObject);
          const rel = child?.field(roll.relationField);
          if (!child || !rel) continue;
          const watch = new Set<string>([roll.relationField]);
          if (roll.field) watch.add(roll.field.split('.')[0]!);
          for (const k of Object.keys(roll.filter ?? {})) if (!['and', 'or', 'not'].includes(k)) watch.add(k.split('.')[0]!);
          for (const w of watch) deps.push({ object, field, hops: [], rollupChild: { child, relation: rel }, sourceObject: child, sourceField: w });
          continue;
        }
        if (typeof field.settings.expression !== 'string') continue;
        for (const ref of collectFieldRefs(parseExpression(field.settings.expression))) {
          let cur = object;
          const hops: Dependency['hops'] = [];
          for (let i = 0; i < ref.path.length; i++) {
            const f = cur.field(ref.path[i]!);
            if (!f) break;
            const isLast = i === ref.path.length - 1;
            if (f.type === 'RELATION' && !isLast) {
              deps.push({ object, field, hops: [...hops], sourceObject: cur, sourceField: f.apiName });
              hops.push({ owner: cur, relation: f });
              const next = f.relation?.targetObject ? defs.byApiName.get(f.relation.targetObject) : undefined;
              if (!next) break;
              cur = next;
            } else {
              deps.push({ object, field, hops: [...hops], sourceObject: cur, sourceField: f.apiName });
              break;
            }
          }
        }
      }
    }
    return deps;
  }

  /** Records (grouped by object) whose stored formulas need recomputing after `ev`. */
  async affected(tx: Tx, defs: ObjectDefs, ev: ChangeEvent): Promise<Map<string, { object: ObjectDef; fieldIds: Set<string>; ids: Set<string> }>> {
    const result = new Map<string, { object: ObjectDef; fieldIds: Set<string>; ids: Set<string> }>();
    const source = defs.byApiName.get(ev.object);
    if (!source || !ev.ids.length) return result;
    for (const dep of this.dependencyIndex(defs)) {
      if (dep.sourceObject.apiName !== source.apiName) continue;
      if (ev.changedFields !== '*' && !ev.changedFields.includes(dep.sourceField)) continue;
      let ids = ev.ids;
      if (dep.rollupChild) {
        ids = await this.parentsOf(tx, dep.rollupChild.child, dep.rollupChild.relation, ids);
      } else {
        for (const hop of [...dep.hops].reverse()) ids = await this.referrers(tx, hop.owner, hop.relation, ids);
      }
      if (!ids.length) continue;
      const slot = result.get(dep.object.apiName) ?? { object: dep.object, fieldIds: new Set(), ids: new Set() };
      slot.fieldIds.add(dep.field.id);
      ids.forEach((i) => slot.ids.add(i));
      result.set(dep.object.apiName, slot);
    }
    return result;
  }

  /** ids of `owner` records whose `relation` points at one of `targetIds`. */
  private async referrers(tx: Tx, owner: ObjectDef, relation: FieldDef, targetIds: string[]): Promise<string[]> {
    const { values, sink } = makeSink();
    const src = rowSource(owner);
    const link = this.linkExpr(owner, relation, 'o');
    const text = `SELECT o.id FROM ${src.from} o WHERE ${link} = ANY(${sink.param(targetIds)}::uuid[]) AND ${src.where('o', sink)}`;
    return (await rows<{ id: string }>(tx, bindSql(text, values))).map((r) => r.id);
  }

  /** ids of the parents referenced by `children` (deleted children included, so removals update the parent). */
  private async parentsOf(tx: Tx, child: ObjectDef, relation: FieldDef, childIds: string[]): Promise<string[]> {
    const { values, sink } = makeSink();
    const src = rowSource(child);
    const link = this.linkExpr(child, relation, 'c');
    const objFilter = child.storage === 'generic' ? ` AND c.object_id = ${sink.param(child.id)}::uuid` : '';
    const text = `SELECT DISTINCT ${link} AS id FROM ${src.from} c WHERE c.id = ANY(${sink.param(childIds)}::uuid[])${objFilter}`;
    return (await rows<{ id: string | null }>(tx, bindSql(text, values))).map((r) => r.id).filter((x): x is string => !!x);
  }

  private linkExpr(o: ObjectDef, rel: FieldDef, alias: string) {
    return !rel.isCustom
      ? `${alias}.${columnOf(rel)}`
      : `(${jsonContainer(o, alias)}->>'${rel.apiName}')::uuid`;
  }

  /**
   * Handles one change: recomputes affected stored formulas, then cascades through formulas that read those results.
   * Returns the number of recompute passes (bounded to stop cycles).
   */
  async handleChange(tx: Tx, defs: ObjectDefs, ev: ChangeEvent, maxDepth = 5): Promise<number> {
    let queue: ChangeEvent[] = [ev];
    let passes = 0;
    for (let depth = 0; depth < maxDepth && queue.length; depth++) {
      const next: ChangeEvent[] = [];
      for (const e of queue) {
        for (const { object, fieldIds, ids } of (await this.affected(tx, defs, e)).values()) {
          const idList = [...ids];
          await this.recomputeStored(tx, defs, object, { ids: idList, fieldIds: [...fieldIds] });
          passes++;
          const names = object.fields.filter((f) => fieldIds.has(f.id)).map((f) => f.apiName);
          next.push({ object: object.apiName, ids: idList, changedFields: names });
        }
      }
      queue = next;
    }
    return passes;
  }
}
