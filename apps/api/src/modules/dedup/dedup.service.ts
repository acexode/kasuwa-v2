import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { rows, type Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { bindSql, makeSink } from '../metadata-advanced/bind-sql';
import { columnOf, resolveColumn } from '../metadata-advanced/field-sql';
import type { FieldDef, ObjectDef, ObjectDefs } from '../metadata-advanced/object-def';
import { normalizeEmail, normalizeName, normalizePhone } from './normalise';
import { readRecord, writeFields } from './record-io';

export class DedupError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export type DuplicateMatch = { id: string; score: number; matchedOn: string[] };

type Kind = 'email' | 'phone' | 'text';
type CritField = { path: string; kind: Kind; sql: string };

const DEFAULT_CRITERIA: Record<string, string[][]> = {
  person: [['emails.primaryEmail'], ['phones.primaryPhoneNumber'], ['name.firstName', 'name.lastName']],
  company: [['name'], ['domainName.primaryLinkUrl']],
};

const FUZZY_SIMILARITY = 0.7;
const PHONETIC_FLOOR = 0.4;

const dig = (rec: Record<string, unknown>, path: string[]): unknown => {
  let cur: unknown = rec;
  for (const p of path) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
};

const textNorm = (expr: string) => `btrim(regexp_replace(lower(coalesce(${expr}, '')), '[^a-z0-9]+', ' ', 'g'))`;

@Injectable()
export class DedupService {
  criteriaFor(o: ObjectDef): string[][] {
    if (o.duplicateCriteria.length) return o.duplicateCriteria;
    if (DEFAULT_CRITERIA[o.apiName]) return DEFAULT_CRITERIA[o.apiName]!;
    return o.labelIdentifierField ? [[o.labelIdentifierField]] : [];
  }

  private kindOf(head: FieldDef | undefined): Kind {
    return head?.type === 'EMAILS' ? 'email' : head?.type === 'PHONES' ? 'phone' : 'text';
  }

  /**
   * Finds likely duplicates of `candidate` (field values keyed by api name, same shape as the records API).
   * Exact: every field of a criterion equal after normalisation (lower-cased emails, E.164 phones).
   * Fuzzy: all-text criteria match on trigram similarity or an equal phonetic key (double metaphone).
   */
  async findDuplicates(
    tx: Tx, defs: ObjectDefs, objectApi: string, candidate: Record<string, unknown>,
    opts: { excludeIds?: string[]; limit?: number } = {},
  ): Promise<DuplicateMatch[]> {
    const o = defs.byApiName.get(objectApi);
    if (!o) throw new DedupError(`Unknown object ${objectApi}`, 404);
    const { values, sink } = makeSink();
    const scoreCols: string[] = [];
    const labels: string[] = [];

    for (const crit of this.criteriaFor(o)) {
      const fields: (CritField & { value: string | null })[] = [];
      let usable = true;
      for (const path of crit) {
        const col = resolveColumn({ defs, object: o, alias: 't', sink: { param: () => '$0' } }, path.split('.'));
        if (!col) { usable = false; break; }
        const kind = this.kindOf(o.field(path.split('.')[0]!));
        const raw = dig(candidate, path.split('.'));
        const str = raw === null || raw === undefined ? '' : String(raw);
        const value = kind === 'email' ? normalizeEmail(str) : kind === 'phone' ? normalizePhone(str) : normalizeName(str);
        fields.push({ path, kind, sql: col.sql, value: value || null });
      }
      if (!usable || fields.some((f) => !f.value)) continue; // incomplete criterion cannot match

      // Re-resolve with the real sink so column params (generic object filters) are bound.
      const exact = fields
        .map((f) => {
          const col = resolveColumn({ defs, object: o, alias: 't', sink }, f.path.split('.'))!.sql;
          const p = sink.param(f.value);
          return f.kind === 'email' ? `kasuwa_norm_email(${col}) = ${p}`
            : f.kind === 'phone' ? `kasuwa_norm_phone(${col}) = ${p}`
            : `${textNorm(col)} = ${p}`;
        })
        .join(' AND ');
      const idx = labels.push(crit.join('+')) - 1;
      scoreCols.push(`(CASE WHEN ${exact} THEN 1.0 ELSE 0 END) AS e${idx}`);

      if (fields.every((f) => f.kind === 'text')) {
        const joined = fields
          .map((f) => `coalesce(${resolveColumn({ defs, object: o, alias: 't', sink }, f.path.split('.'))!.sql}, '')`)
          .join(" || ' ' || ");
        const norm = `btrim(regexp_replace(lower(${joined}), '[^a-z0-9]+', ' ', 'g'))`;
        const target = sink.param(fields.map((f) => f.value).join(' '));
        scoreCols.push(
          `(CASE WHEN similarity(${norm}, ${target}) >= ${FUZZY_SIMILARITY}
                   OR (dmetaphone(${norm}) <> '' AND dmetaphone(${norm}) = dmetaphone(${target}) AND similarity(${norm}, ${target}) >= ${PHONETIC_FLOOR})
                 THEN greatest(similarity(${norm}, ${target}), ${PHONETIC_FLOOR}) ELSE 0 END) AS f${idx}`,
        );
      }
    }
    if (!scoreCols.length) return [];

    const src = o.storage === 'generic' ? 'custom_record' : `"${o.tableName}"`;
    const base = o.storage === 'generic' ? `t.object_id = ${sink.param(o.id)}::uuid AND t.deleted_at IS NULL` : 't.deleted_at IS NULL';
    const exclude = opts.excludeIds?.length ? ` AND t.id <> ALL(${sink.param(opts.excludeIds)}::uuid[])` : '';
    const text = `SELECT * FROM (SELECT t.id, ${scoreCols.join(', ')} FROM ${src} t WHERE ${base}${exclude}) s
                  WHERE ${scoreCols.map((c) => c.slice(c.lastIndexOf(' AS ') + 4)).map((n) => `s.${n} > 0`).join(' OR ')}`;
    const res = await rows<Record<string, unknown>>(tx, bindSql(text, values));

    const out: DuplicateMatch[] = res.map((r) => {
      let score = 0;
      const matchedOn: string[] = [];
      labels.forEach((label, i) => {
        const e = Number(r[`e${i}`] ?? 0);
        const fz = Number(r[`f${i}`] ?? 0);
        if (e > 0) matchedOn.push(label);
        else if (fz > 0) matchedOn.push(`${label} (similar)`);
        score = Math.max(score, e, fz);
      });
      return { id: r.id as string, score: Math.round(score * 1000) / 1000, matchedOn };
    });
    out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return out.slice(0, opts.limit ?? 25);
  }

  /** Duplicates of an existing record (POST /records/:object/duplicates with `{ id }`). */
  async findDuplicatesOfRecord(tx: Tx, defs: ObjectDefs, objectApi: string, id: string, limit?: number) {
    const o = defs.byApiName.get(objectApi);
    if (!o) throw new DedupError(`Unknown object ${objectApi}`, 404);
    const rec = await readRecord(tx, o, id);
    if (!rec) throw new DedupError('Record not found', 404);
    return this.findDuplicates(tx, defs, objectApi, rec.values, { excludeIds: [id], limit });
  }

  /** Dedup-on-create warning: strong matches (>= threshold) for a record about to be created. */
  async warnOnCreate(tx: Tx, defs: ObjectDefs, objectApi: string, candidate: Record<string, unknown>, threshold = 0.85) {
    const matches = await this.findDuplicates(tx, defs, objectApi, candidate);
    return { hasDuplicates: matches.some((m) => m.score >= threshold), matches: matches.filter((m) => m.score >= threshold) };
  }

  /**
   * Merges `mergeIds` into `survivorId`.
   * `fieldPriority` maps a field api name to the id of the record whose value wins; other fields keep the survivor's
   * value, filling from the first merged record that has one when the survivor is empty.
   */
  async merge(
    tx: Tx, ctx: RequestContext, defs: ObjectDefs, objectApi: string,
    input: { survivorId: string; mergeIds: string[]; fieldPriority?: Record<string, string> },
  ) {
    const o = defs.byApiName.get(objectApi);
    if (!o) throw new DedupError(`Unknown object ${objectApi}`, 404);
    const mergeIds = [...new Set(input.mergeIds)].filter((i) => i !== input.survivorId);
    if (!mergeIds.length) throw new DedupError('Nothing to merge');
    if (mergeIds.length > 9) throw new DedupError('At most 10 records can be merged at once');

    const survivor = await readRecord(tx, o, input.survivorId);
    if (!survivor) throw new DedupError('Survivor not found', 404);
    const others = new Map<string, NonNullable<Awaited<ReturnType<typeof readRecord>>>>();
    for (const id of mergeIds) {
      const r = await readRecord(tx, o, id);
      if (!r) throw new DedupError(`Record ${id} not found`, 404);
      others.set(id, r);
    }
    const all = new Map([[input.survivorId, survivor], ...others]);
    for (const [field, from] of Object.entries(input.fieldPriority ?? {})) {
      if (!o.field(field)) throw new DedupError(`Unknown field ${field}`);
      if (!all.has(from)) throw new DedupError(`Field priority for ${field} refers to a record outside the merge`);
    }

    const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
    const chosen: Record<string, unknown> = {};
    const changed: string[] = [];
    for (const f of o.fields) {
      if (f.type === 'FORMULA' || f.type === 'POSITION' || !f.isActive) continue;
      const explicit = input.fieldPriority?.[f.apiName];
      let v = explicit ? all.get(explicit)!.values[f.apiName] : survivor.values[f.apiName];
      if (!explicit && blank(v)) {
        for (const r of others.values()) {
          if (!blank(r.values[f.apiName])) { v = r.values[f.apiName]; break; }
        }
      }
      if (JSON.stringify(v ?? null) !== JSON.stringify(survivor.values[f.apiName] ?? null)) {
        chosen[f.apiName] = v ?? null;
        changed.push(f.apiName);
      }
    }
    if (changed.length) await writeFields(tx, o, input.survivorId, chosen);

    const moved = await this.reparent(tx, defs, o, input.survivorId, mergeIds);

    const merged = mergeIds;
    await this.softDelete(tx, o, merged);

    const actor = { type: ctx.actor.type, id: ctx.actor.id };
    await tx.execute(sql`insert into merge_log (tenant_id, object, survivor_id, merged_ids, field_priority, actor)
      values (${ctx.tenantId}, ${objectApi}, ${input.survivorId}, ${pgUuidArray(merged)}::uuid[], ${JSON.stringify(input.fieldPriority ?? {})}::jsonb, ${JSON.stringify(actor)}::jsonb)`);
    await tx.execute(sql`insert into timeline_activity (tenant_id, programme_id, name, properties, target_object, target_id)
      values (${ctx.tenantId}, ${survivor.programmeId}, ${`${objectApi}.merged`},
        ${JSON.stringify({ mergedIds: merged, changedFields: changed, relinked: moved })}::jsonb, ${objectApi}, ${input.survivorId})`);
    await tx.execute(sql`insert into outbox_event (id, tenant_id, type, object, record_id, payload, actor)
      values (gen_random_uuid(), ${ctx.tenantId}, 'record.updated', ${objectApi}, ${input.survivorId},
        ${JSON.stringify({ before: survivor.values, after: { ...survivor.values, ...chosen }, changedFields: changed, programmeId: survivor.programmeId, merged })}::jsonb, ${JSON.stringify(actor)}::jsonb)`);
    for (const id of merged) {
      await tx.execute(sql`insert into outbox_event (id, tenant_id, type, object, record_id, payload, actor)
        values (gen_random_uuid(), ${ctx.tenantId}, 'record.deleted', ${objectApi}, ${id},
          ${JSON.stringify({ record: others.get(id)!.values, programmeId: others.get(id)!.programmeId, mergedInto: input.survivorId })}::jsonb, ${JSON.stringify(actor)}::jsonb)`);
    }
    return { survivorId: input.survivorId, mergedIds: merged, changedFields: changed, relinked: moved };
  }

  private async softDelete(tx: Tx, o: ObjectDef, ids: string[]) {
    const { values, sink } = makeSink();
    const tbl = o.storage === 'generic' ? 'custom_record' : `"${o.tableName}"`;
    await tx.execute(bindSql(`UPDATE ${tbl} SET deleted_at = now(), updated_at = now() WHERE id = ANY(${sink.param(ids)}::uuid[])`, values));
  }

  /** Points every relation, note, task, attachment and timeline entry of the merged records at the survivor. */
  private async reparent(tx: Tx, defs: ObjectDefs, o: ObjectDef, survivor: string, merged: string[]) {
    const counts: Record<string, number> = {};
    const bump = (k: string, n: number | null | undefined) => { counts[k] = (counts[k] ?? 0) + (n ?? 0); };

    for (const owner of defs.byApiName.values()) {
      for (const f of owner.fields) {
        if (f.type !== 'RELATION' || f.relation?.targetObject !== o.apiName || !f.isActive) continue;
        const { values, sink } = makeSink();
        const tbl = owner.storage === 'generic' ? 'custom_record' : `"${owner.tableName}"`;
        let text: string;
        if (!f.isCustom) {
          text = `UPDATE ${tbl} SET "${columnOf(f)}" = ${sink.param(survivor)}::uuid WHERE "${columnOf(f)}" = ANY(${sink.param(merged)}::uuid[])`;
        } else {
          const c = owner.storage === 'generic' ? 'data' : 'custom';
          const objF = owner.storage === 'generic' ? ` AND object_id = ${sink.param(owner.id)}::uuid` : '';
          text = `UPDATE ${tbl} SET ${c} = jsonb_set(${c}, '{${f.apiName}}', to_jsonb(${sink.param(survivor)}::text))
                  WHERE ${c}->>'${f.apiName}' = ANY(${sink.param(merged)}::text[])${objF}`;
        }
        const res = await tx.execute(bindSql(text, values));
        bump(`${owner.apiName}.${f.apiName}`, res.rowCount);
      }
    }

    const m = pgUuidArray(merged);
    // Notes and tasks: drop links that would duplicate an existing survivor link, then move the rest (union).
    for (const [tbl, fk] of [['note_target', 'note_id'], ['task_target', 'task_id']] as const) {
      await tx.execute(sql`delete from ${sql.raw(tbl)} x where x.target_object = ${o.apiName} and x.target_id = any(${m}::uuid[])
        and exists (select 1 from ${sql.raw(tbl)} y where y.${sql.raw(fk)} = x.${sql.raw(fk)} and y.target_object = ${o.apiName} and y.target_id = ${survivor}::uuid)`);
      const r = await tx.execute(sql`update ${sql.raw(tbl)} set target_id = ${survivor}::uuid where target_object = ${o.apiName} and target_id = any(${m}::uuid[])`);
      bump(tbl, r.rowCount);
    }
    let r = await tx.execute(sql`update attachment set target_id = ${survivor}::uuid where target_object = ${o.apiName} and target_id = any(${m}::uuid[])`);
    bump('attachment', r.rowCount);
    r = await tx.execute(sql`update timeline_activity set target_id = ${survivor}::uuid where target_object = ${o.apiName} and target_id = any(${m}::uuid[]) and name <> ${`${o.apiName}.merged`}`);
    bump('timeline_activity', r.rowCount);
    r = await tx.execute(sql`update timeline_activity set linked_id = ${survivor}::uuid where linked_object = ${o.apiName} and linked_id = any(${m}::uuid[])`);
    bump('timeline_activity.linked', r.rowCount);
    // Emails and meetings: composite keys, so copy to the survivor (skipping ones it already has), then drop the old rows.
    for (const [tbl, fk] of [['message_record_link', 'message_id'], ['calendar_event_record_link', 'event_id']] as const) {
      const moved = await tx.execute(sql`insert into ${sql.raw(tbl)} (tenant_id, ${sql.raw(fk)}, object, record_id)
        select tenant_id, ${sql.raw(fk)}, object, ${survivor}::uuid from ${sql.raw(tbl)} where object = ${o.apiName} and record_id = any(${m}::uuid[])
        on conflict do nothing`);
      await tx.execute(sql`delete from ${sql.raw(tbl)} where object = ${o.apiName} and record_id = any(${m}::uuid[])`);
      bump(tbl, moved.rowCount);
    }
    // Comments, library links, check-ins and e-sign envelopes use target_object/target_id like attachments do.
    await tx.execute(sql`insert into library_item_link (tenant_id, programme_id, item_id, target_object, target_id)
      select tenant_id, programme_id, item_id, target_object, ${survivor}::uuid from library_item_link where target_object = ${o.apiName} and target_id = any(${m}::uuid[])
      on conflict do nothing`);
    r = await tx.execute(sql`delete from library_item_link where target_object = ${o.apiName} and target_id = any(${m}::uuid[])`);
    bump('library_item_link', r.rowCount);
    for (const tbl of ['record_comment', 'check_in', 'esign_envelope']) {
      r = await tx.execute(sql`update ${sql.raw(tbl)} set target_id = ${survivor}::uuid where target_object = ${o.apiName} and target_id = any(${m}::uuid[])`);
      bump(tbl, r.rowCount);
    }
    // Favourites, shares, territories and segment membership follow the survivor; rows it already has are dropped.
    const oid = (await rows<{ id: string }>(tx, sql`select id from object_metadata where api_name = ${o.apiName}`))[0]?.id;
    if (oid) {
      await tx.execute(sql`delete from favourite f where f.kind = 'RECORD' and f.object_id = ${oid} and f.record_id = any(${m}::uuid[])
        and exists (select 1 from favourite y where y.kind = 'RECORD' and y.object_id = ${oid} and y.member_id = f.member_id and y.record_id = ${survivor}::uuid)`);
      r = await tx.execute(sql`update favourite set record_id = ${survivor}::uuid where kind = 'RECORD' and object_id = ${oid} and record_id = any(${m}::uuid[])`);
      bump('favourite', r.rowCount);
      const sh = await tx.execute(sql`insert into record_share (tenant_id, object_id, record_id, grantee_type, grantee_id, access, reason, created_by)
        select tenant_id, object_id, ${survivor}::uuid, grantee_type, grantee_id, access, reason, created_by from record_share where object_id = ${oid} and record_id = any(${m}::uuid[])
        on conflict (object_id, record_id, grantee_type, grantee_id) do nothing`);
      await tx.execute(sql`delete from record_share where object_id = ${oid} and record_id = any(${m}::uuid[])`);
      bump('record_share', sh.rowCount);
    }
    const ta = await tx.execute(sql`insert into territory_assignment (tenant_id, model_id, territory_id, object, record_id, source)
      select tenant_id, model_id, territory_id, object, ${survivor}::uuid, source from territory_assignment where object = ${o.apiName} and record_id = any(${m}::uuid[])
      on conflict (model_id, object, record_id, territory_id) do nothing`);
    await tx.execute(sql`delete from territory_assignment where object = ${o.apiName} and record_id = any(${m}::uuid[])`);
    bump('territory_assignment', ta.rowCount);
    const sm = await tx.execute(sql`insert into segment_member (tenant_id, segment_id, record_id, contactable, exclusion_reason)
      select m2.tenant_id, m2.segment_id, ${survivor}::uuid, m2.contactable, m2.exclusion_reason from segment_member m2 join segment s on s.id = m2.segment_id
      where s.object_type = ${o.apiName} and m2.record_id = any(${m}::uuid[]) on conflict (segment_id, record_id) do nothing`);
    await tx.execute(sql`delete from segment_member m2 using segment s where s.id = m2.segment_id and s.object_type = ${o.apiName} and m2.record_id = any(${m}::uuid[])`);
    bump('segment_member', sm.rowCount);
    return counts;
  }
}

const pgUuidArray = (ids: string[]) => `{${ids.join(',')}}`;
