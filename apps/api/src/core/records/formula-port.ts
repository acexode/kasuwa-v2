import { Injectable } from '@nestjs/common';
import { sql, SQL } from 'drizzle-orm';
import type { ExprType, StorageKind } from '@kasuwa/shared';
import type { Tx } from '../db/db.service';
import type { ObjectMeta } from '../metadata/metadata.types';
// The formula compilers live with the formula module; importing them here also registers the rollup compiler.
import { makeSink } from '../../modules/metadata-advanced/bind-sql';
import { resolveColumn } from '../../modules/metadata-advanced/field-sql';
import { loadObjectDefs } from '../../modules/metadata-advanced/object-def';
import '../../modules/formula/rollup';

/** One FORMULA field compiled to a SQL expression over the row alias `r`. `text` uses `$n` placeholders bound to `values`. */
export type CompiledFormula = { apiName: string; text: string; values: unknown[]; type: ExprType };

/**
 * Compiles an object's FORMULA fields (expressions, rollups, stored ones) to SQL so the records engine can return,
 * filter and sort by them. The default implementation reuses the shared expression compiler through the formula
 * module; provide `FORMULA_PORT` to replace it.
 */
export type FormulaPort = {
  compile(tx: Tx, tenantId: string, version: number, obj: ObjectMeta): Promise<CompiledFormula[]>;
};
export const FORMULA_PORT = Symbol('FORMULA_PORT');

/** A compiled formula as drizzle SQL plus how to type it. */
export type FormulaExpr = { apiName: string; expr: SQL; kind: StorageKind; type: ExprType; alias: string; stored: boolean };
export type FormulaSet = Map<string, FormulaExpr>;

export const kindOfExprType = (t: ExprType): StorageKind => {
  switch (t) {
    case 'number': return 'numeric';
    case 'boolean': return 'boolean';
    case 'date': return 'date';
    case 'datetime': return 'timestamptz';
    case 'money': return 'json';
    default: return 'text';
  }
};

const BS = String.fromCharCode(92);
/** Postgres array literal (drizzle would expand a JS array into a list). */
const pgArray = (v: unknown[]): string =>
  `{${v.map((x) => `"${String(x).split(BS).join(BS + BS).split('"').join(BS + '"')}"`).join(',')}}`;

/** Replaces `$n` placeholders by drizzle parameters. */
export function bindText(text: string, values: unknown[]): SQL {
  const parts = text.split(/\$(\d+)/);
  const out: SQL[] = [sql.raw(parts[0]!)];
  for (let i = 1; i < parts.length; i += 2) {
    const v = values[Number(parts[i]) - 1];
    out.push(sql`${Array.isArray(v) ? pgArray(v) : v}`);
    out.push(sql.raw(parts[i + 1]!));
  }
  return sql.join(out, sql.raw(''));
}

@Injectable()
export class DefaultFormulaPort implements FormulaPort {
  private readonly cache = new Map<string, CompiledFormula[]>();

  async compile(tx: Tx, tenantId: string, version: number, obj: ObjectMeta): Promise<CompiledFormula[]> {
    const key = `${tenantId}:${version}:${obj.apiName}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const defs = await loadObjectDefs(tx);
    const def = defs.byApiName.get(obj.apiName);
    const out: CompiledFormula[] = [];
    for (const f of def?.fields ?? []) {
      if (f.type !== 'FORMULA' || !f.isActive) continue;
      try {
        const { values, sink } = makeSink();
        const c = resolveColumn({ defs, object: def!, alias: 'r', sink }, [f.apiName]);
        if (c) out.push({ apiName: f.apiName, text: c.sql, values, type: c.type });
      } catch {
        // A broken formula must not break reads of the other fields; it just is not returned or queryable.
      }
    }
    if (this.cache.size > 500) this.cache.clear();
    this.cache.set(key, out);
    return out;
  }
}
