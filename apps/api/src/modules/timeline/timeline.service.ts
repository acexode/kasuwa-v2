import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, rows, Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { listRegisteredTimelineTypes, type TimelineActivityType } from './timeline.registry';

/** Which fields of an object the viewer may read. `'*'` means all. Provided by the permissions core; defaults to all. */
export const FIELD_READ_POLICY = Symbol('FIELD_READ_POLICY');
export type FieldReadPolicy = { readableFields(ctx: RequestContext, objectApiName: string): Promise<Set<string> | '*'> };

export type RecordActivityInput = {
  name: string;
  target: { object: string; id: string };
  properties?: Record<string, unknown>;
  linked?: { object: string; id: string; name?: string };
  happenedAt?: string;
  programmeId?: string | null;
};

export type TimelineEntry = {
  id: string; name: string; happenedAt: string; properties: Record<string, unknown> | null;
  linkedObject: string | null; linkedId: string | null; linkedName: string | null; actor: unknown;
};

/**
 * Pure: removes fields opted out of audit from a diff. The foundation subscriber writes every changed field, so the
 * opt-out is also applied at read time; entries left with an empty diff are dropped.
 */
export function stripAuditDisabled(entry: TimelineEntry, off: Set<string>): TimelineEntry | null {
  const diff = entry.properties?.diff as Record<string, unknown> | undefined;
  if (!diff || !off.size) return entry;
  const kept = Object.fromEntries(Object.entries(diff).filter(([f]) => !off.has(f.split('.')[0]!)));
  if (!Object.keys(kept).length && Object.keys(diff).length) return null;
  return { ...entry, properties: { ...entry.properties, diff: kept } };
}

/** Pure: removes diff entries (and the whole entry if nothing remains visible) the viewer cannot read. */
export function redactEntry(entry: TimelineEntry, readable: Set<string> | '*'): TimelineEntry | null {
  const diff = entry.properties?.diff as Record<string, unknown> | undefined;
  if (!diff || readable === '*') return entry;
  const visible = Object.fromEntries(Object.entries(diff).filter(([f]) => readable.has(f.split('.')[0]!)));
  if (!Object.keys(visible).length && Object.keys(diff).length) return null;
  return { ...entry, properties: { ...entry.properties, diff: visible } };
}

@Injectable()
export class TimelineActivityService {
  constructor(private readonly dbs: DbService, @Optional() @Inject(FIELD_READ_POLICY) private readonly policy?: FieldReadPolicy) {}

  /** Writes one activity inside an existing transaction (use from services that already hold one). */
  async recordInTx(tx: Tx, ctx: RequestContext, input: RecordActivityInput): Promise<void> {
    await tx.execute(sql`
      insert into timeline_activity (tenant_id, programme_id, name, properties, happened_at, target_object, target_id,
                                     linked_object, linked_id, linked_cached_name, created_by)
      values (${ctx.tenantId}, ${input.programmeId ?? null}, ${input.name}, ${JSON.stringify({ ...input.properties, actor: ctx.actor })}::jsonb,
              ${input.happenedAt ?? new Date().toISOString()}, ${input.target.object}, ${input.target.id},
              ${input.linked?.object ?? null}, ${input.linked?.id ?? null}, ${input.linked?.name ?? null},
              ${JSON.stringify({ source: ctx.actor.type.toUpperCase(), name: ctx.actor.id })}::jsonb)`);
  }

  async record(ctx: RequestContext, input: RecordActivityInput): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => this.recordInTx(tx, ctx, input));
  }

  async auditDisabledFields(ctx: RequestContext, objectApiName: string): Promise<Set<string>> {
    const r = await this.dbs.withTenantTx(ctx, (tx) => rows<{ api_name: string }>(tx, sql`
      select f.api_name from field_metadata f join object_metadata o on o.id = f.object_id
      where o.api_name = ${objectApiName} and f.audit_disabled`));
    return new Set(r.map((x) => x.api_name));
  }

  async setFieldAudit(ctx: RequestContext, fieldId: string, enabled: boolean): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`update field_metadata set audit_disabled = ${!enabled} where id = ${fieldId}`));
  }

  /** Timeline of a record, newest first. Fields the viewer cannot read are stripped from diffs. */
  async list(ctx: RequestContext, target: { object: string; id: string }, opts: { limit?: number; before?: string } = {}): Promise<TimelineEntry[]> {
    const limit = Math.min(opts.limit ?? 50, 200);
    const data = await this.dbs.withTenantTx(ctx, (tx) => rows<{
      id: string; name: string; happened_at: string; properties: Record<string, unknown> | null;
      linked_object: string | null; linked_id: string | null; linked_cached_name: string | null;
    }>(tx, sql`
      select id, name, happened_at, properties, linked_object, linked_id, linked_cached_name from timeline_activity
      where target_object = ${target.object} and target_id = ${target.id} and deleted_at is null
        and (${opts.before ?? null}::timestamptz is null or happened_at < ${opts.before ?? null}::timestamptz)
      order by happened_at desc, id desc limit ${limit}`));
    const readable = this.policy ? await this.policy.readableFields(ctx, target.object) : '*';
    const off = await this.auditDisabledFields(ctx, target.object);
    const out: TimelineEntry[] = [];
    for (const d of data) {
      const entry: TimelineEntry = {
        id: d.id, name: d.name, happenedAt: d.happened_at, properties: d.properties, linkedObject: d.linked_object,
        linkedId: d.linked_id, linkedName: d.linked_cached_name, actor: d.properties?.actor ?? null,
      };
      const e = redactEntry(entry, readable);
      const kept = e && stripAuditDisabled(e, off);
      if (kept) out.push(kept);
    }
    return out;
  }

  /** Registered types plus any tenant-defined ones. */
  async listTypes(ctx: RequestContext): Promise<TimelineActivityType[]> {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const objs = await rows<{ api_name: string }>(tx, sql`select api_name from object_metadata where is_active`);
      const custom = await rows<TimelineActivityType>(tx, sql`select name, label, icon from timeline_activity_type`);
      const base = listRegisteredTimelineTypes(objs.map((o) => o.api_name));
      const seen = new Set(base.map((b) => b.name));
      return [...base, ...custom.filter((c) => !seen.has(c.name))];
    });
  }

  async registerTenantType(ctx: RequestContext, t: TimelineActivityType): Promise<void> {
    await this.dbs.withTenantTx(ctx, (tx) => tx.execute(sql`
      insert into timeline_activity_type (tenant_id, name, label, icon, registered_by)
      values (${ctx.tenantId}, ${t.name}, ${t.label}, ${t.icon ?? null}, ${ctx.actor.type})
      on conflict (tenant_id, name) do update set label = excluded.label, icon = excluded.icon`));
  }
}
