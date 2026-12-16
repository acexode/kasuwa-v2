import { getPath, type Filter } from '@kasuwa/shared';
import type { RequestContext } from '../../core/request-context/request-context';
import { iterateRecords, type FieldMeta, type ObjectMeta, type RecordRow, type RecordsGateway } from '../common/records-gateway';
import { coerceField, isImportable, type CoerceOptions } from './field-values';
import type { SourceRow } from './spreadsheet';

/** One column of the file mapped to a field (`name`) or composite sub-field (`name.firstName`). `null` ignores the column. */
export type ColumnMapping = { column: number; target: string | null };
export type DedupMode = 'create' | 'skip' | 'update';
export type ImportOptions = CoerceOptions & {
  dedup: DedupMode;
  /** Field paths that identify a duplicate; defaults to the object's first duplicate criteria or its unique fields. */
  matchOn?: string[];
  batchSize?: number;
};

export type ImportCounters = { processed: number; created: number; updated: number; skipped: number; errors: number };
export type RowError = { rowNumber: number; cells: unknown[]; message: string };

const SUBFIELD_ALIASES: Record<string, string> = {
  'first name': 'name.firstName', firstname: 'name.firstName', 'last name': 'name.lastName', lastname: 'name.lastName', surname: 'name.lastName',
  email: 'emails.primaryEmail', 'email address': 'emails.primaryEmail', phone: 'phones.primaryPhoneNumber', mobile: 'phones.primaryPhoneNumber',
  'phone number': 'phones.primaryPhoneNumber', website: 'domainName.primaryLinkUrl', city: 'address.city', state: 'address.state',
  country: 'address.country', street: 'address.street1',
};

const norm = (s: string) => s.toLowerCase().replace(/[_\-\s]+/g, ' ').trim();

/** Suggests a mapping from header names to fields (by api name, label, or common aliases). */
export function autoMap(headers: string[], obj: ObjectMeta): ColumnMapping[] {
  const byName = new Map<string, FieldMeta>();
  for (const f of obj.fields.filter(isImportable)) {
    byName.set(norm(f.apiName), f);
    byName.set(norm(f.label), f);
  }
  const used = new Set<string>();
  return headers.map((h, column) => {
    const n = norm(h);
    let target: string | null = null;
    const f = byName.get(n);
    if (f) target = f.apiName;
    else if (SUBFIELD_ALIASES[n]) {
      const t = SUBFIELD_ALIASES[n]!;
      const root = t.split('.')[0]!;
      if (obj.fields.some((x) => x.apiName === root && isImportable(x))) target = t;
    }
    if (target && used.has(target)) target = null;
    if (target) used.add(target);
    return { column, target };
  });
}

export function validateMapping(mapping: ColumnMapping[], obj: ObjectMeta): string[] {
  const errs: string[] = [];
  const fields = new Map(obj.fields.map((f) => [f.apiName, f]));
  const seen = new Set<string>();
  for (const m of mapping) {
    if (!m.target) continue;
    const root = m.target.split('.')[0]!;
    const f = fields.get(root);
    if (!f) errs.push(`Unknown field "${m.target}"`);
    else if (!isImportable(f)) errs.push(`Field "${f.label}" cannot be imported`);
    if (seen.has(m.target)) errs.push(`Field "${m.target}" is mapped twice`);
    seen.add(m.target);
  }
  return errs;
}

/** Builds the record payload for one source row. Collects every field error rather than stopping at the first. */
export function buildRecord(cells: unknown[], mapping: ColumnMapping[], obj: ObjectMeta, opts: CoerceOptions): { data: Record<string, unknown>; errors: string[] } {
  const fields = new Map(obj.fields.map((f) => [f.apiName, f]));
  const inputs = new Map<string, unknown>();
  for (const m of mapping) {
    if (!m.target) continue;
    const raw = cells[m.column];
    const [root, subKey] = m.target.split('.') as [string, string | undefined];
    if (subKey) {
      const o = (inputs.get(root) as Record<string, unknown> | undefined) ?? {};
      o[subKey] = raw ?? '';
      inputs.set(root, o);
    } else inputs.set(root, raw);
  }
  const data: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const [name, input] of inputs) {
    const f = fields.get(name);
    if (!f) continue;
    const r = coerceField(f, input, opts);
    if (!r.ok) errors.push(`${f.label}: ${r.error}`);
    else if (r.value !== null) data[name] = r.value;
    else if (f.isNullable === false && !f.isSystem) errors.push(`${f.label}: required`);
  }
  return { data, errors };
}

export function defaultMatchOn(obj: ObjectMeta, mappedRoots: Set<string>): string[] {
  for (const c of obj.duplicateCriteria) if (c.length && c.every((p) => mappedRoots.has(p.split('.')[0]!))) return c;
  const uniq = obj.fields.find((f) => f.isUnique && mappedRoots.has(f.apiName));
  return uniq ? [uniq.apiName] : [];
}

/** Stable, case-insensitive identity of a record on the match fields. Null if any part is empty. */
export function dedupKey(rec: unknown, matchOn: string[]): string | null {
  const parts: string[] = [];
  for (const p of matchOn) {
    const v = getPath(rec, p);
    if (v === null || v === undefined || v === '') return null;
    parts.push(String(v).trim().toLowerCase());
  }
  return parts.length ? JSON.stringify(parts) : null;
}

function lookupFilter(keys: { values: unknown[] }[], matchOn: string[]): Filter {
  return { or: keys.map((k) => ({ and: matchOn.map((p, i) => ({ [p]: { eq: k.values[i] } })) })) } as Filter;
}

export type ImportRun = {
  rows: AsyncIterable<SourceRow>;
  headerRow: number;
  mapping: ColumnMapping[];
  object: ObjectMeta;
  gateway: RecordsGateway;
  ctx: RequestContext;
  options: ImportOptions;
  /** Rows with rowNumber <= resumeAfterRow were handled by an earlier attempt (resumable jobs). */
  resumeAfterRow?: number;
  counters?: ImportCounters;
  onBatch?: (counters: ImportCounters, lastRowNumber: number) => Promise<void>;
  onReject?: (errs: RowError[]) => Promise<void>;
  shouldStop?: () => boolean;
};

/** The reason a record was refused, in words for the rejected-rows file (service errors carry it in `errors`/`detail`, not `message`). */
export function failureText(e: unknown): string {
  const x = e as { errors?: { field?: string; message: string }[]; detail?: string; message?: string };
  if (x?.errors?.length) return x.errors.map((f) => (f.field ? `${f.field}: ${f.message}` : f.message)).join('; ');
  return x?.detail ?? (e instanceof Error ? e.message : String(e));
}

export async function runImport(run: ImportRun): Promise<ImportCounters> {
  const { object, gateway, ctx, options, mapping } = run;
  const counters = run.counters ?? { processed: 0, created: 0, updated: 0, skipped: 0, errors: 0 };
  const batchSize = options.batchSize ?? 200;
  const roots = new Set(mapping.filter((m) => m.target).map((m) => m.target!.split('.')[0]!));
  const matchOn = options.dedup === 'create' ? [] : options.matchOn?.length ? options.matchOn : defaultMatchOn(object, roots);
  const seen = new Map<string, string>(); // key -> record id (in-file duplicates)
  const resumeAfter = run.resumeAfterRow ?? run.headerRow;

  type Parsed = { row: SourceRow; data: Record<string, unknown>; key: string | null };
  let batch: SourceRow[] = [];

  const flush = async () => {
    if (!batch.length) return;
    const rejects: RowError[] = [];
    const parsed: Parsed[] = [];
    for (const row of batch) {
      // A line of nothing but empty cells is a spacer, not a record.
      if (row.cells.every((c) => c === null || c === undefined || String(c).trim() === '')) { counters.skipped++; continue; }
      const { data, errors } = buildRecord(row.cells, mapping, object, options);
      if (errors.length) rejects.push({ rowNumber: row.rowNumber, cells: row.cells, message: errors.join('; ') });
      else if (Object.keys(data).length === 0) counters.skipped++; // blank line
      else parsed.push({ row, data, key: matchOn.length ? dedupKey(data, matchOn) : null });
    }
    // One lookup per batch for keys not yet seen in this file.
    const existing = new Map<string, RecordRow>();
    const need = parsed.filter((p) => p.key && !seen.has(p.key));
    if (need.length && matchOn.length) {
      const uniq = new Map<string, unknown[]>();
      for (const p of need) uniq.set(p.key!, matchOn.map((m) => getPath(p.data, m)));
      const filter = lookupFilter([...uniq.values()].map((values) => ({ values })), matchOn);
      for await (const rows of iterateRecords(gateway, ctx, object.apiName, { filter })) {
        for (const r of rows) {
          const k = dedupKey(r, matchOn);
          if (k && !existing.has(k)) existing.set(k, r);
        }
      }
    }
    for (const p of parsed) {
      try {
        const knownId = p.key ? (seen.get(p.key) ?? existing.get(p.key)?.id) : undefined;
        if (knownId && options.dedup === 'skip') counters.skipped++;
        else if (knownId && options.dedup === 'update') {
          await gateway.update(ctx, object.apiName, knownId, p.data);
          counters.updated++;
          if (p.key) seen.set(p.key, knownId);
        } else {
          const created = await gateway.create(ctx, object.apiName, p.data);
          counters.created++;
          if (p.key) seen.set(p.key, created.id);
        }
      } catch (e) {
        rejects.push({ rowNumber: p.row.rowNumber, cells: p.row.cells, message: failureText(e) });
      }
    }
    counters.errors += rejects.length;
    counters.processed += batch.length;
    const last = batch[batch.length - 1]!.rowNumber;
    batch = [];
    if (rejects.length) await run.onReject?.(rejects);
    await run.onBatch?.(counters, last);
  };

  for await (const row of run.rows) {
    if (row.rowNumber <= resumeAfter) continue;
    batch.push(row);
    if (batch.length >= batchSize) {
      await flush();
      if (run.shouldStop?.()) return counters;
    }
  }
  await flush();
  return counters;
}

/** Cheap pre-flight: validates the first rows without writing anything. */
export function previewValidation(rows: SourceRow[], mapping: ColumnMapping[], obj: ObjectMeta, opts: CoerceOptions) {
  return rows.map((r) => {
    const { data, errors } = buildRecord(r.cells, mapping, obj, opts);
    return { rowNumber: r.rowNumber, data, errors };
  });
}

/** Saved mapping templates are keyed by header name so they survive column reordering between files. */
export type TemplateMapping = { header: string; target: string | null };

export function toTemplate(headers: string[], mapping: ColumnMapping[]): TemplateMapping[] {
  return mapping.filter((m) => m.target).map((m) => ({ header: headers[m.column] ?? '', target: m.target }));
}

export function applyTemplate(headers: string[], tpl: TemplateMapping[]): ColumnMapping[] {
  const byHeader = new Map(tpl.map((t) => [norm(t.header), t.target]));
  return headers.map((h, column) => ({ column, target: byHeader.get(norm(h)) ?? null }));
}
