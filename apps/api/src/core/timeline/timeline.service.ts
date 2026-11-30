import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { uuidv5 } from '@kasuwa/shared';
import { DbService, row, rows, Tx } from '../db/db.service';
import { OnKasuwaEvent } from '../events/on-event.decorator';
import type { KasuwaEvent, RecordCreatedPayload, RecordDeletedPayload, RecordUpdatedPayload } from '../events/events.types';
import { MetadataService } from '../metadata/metadata.service';
import type { ObjectMeta } from '../metadata/metadata.types';
import { systemContext } from '../request-context/request-context';

const SKIP_OBJECTS = new Set(['timelineActivity']);
const NOISE_FIELDS = new Set(['updatedAt', 'updatedBy', 'position']);

type ActivityInput = {
  name: string;
  properties: Record<string, unknown>;
  targetObject: string;
  targetId: string;
  linkedObject?: string;
  linkedId?: string;
  linkedName?: string | null;
};

/** Writes `timeline_activity` rows for record lifecycle events, including notes and tasks linked to a record. */
@Injectable()
export class TimelineService {
  constructor(
    private readonly dbs: DbService,
    private readonly metadata: MetadataService,
  ) {}

  /** Human label of a record, from the object's label identifier field. */
  private label(obj: ObjectMeta | undefined, record: Record<string, unknown>): string | null {
    const key = obj?.labelIdentifierField;
    if (!key) return null;
    const v = record[key];
    if (v && typeof v === 'object') {
      const n = v as { firstName?: string; lastName?: string };
      return [n.firstName, n.lastName].filter(Boolean).join(' ') || null;
    }
    return typeof v === 'string' && v ? v : null;
  }

  /** Fields whose changes must not be recorded (`field_metadata.audit_disabled`, S4). Read fresh: the flag is not in the metadata cache. */
  private async auditDisabledFields(tenantId: string, object: string): Promise<Set<string>> {
    const r = await this.dbs.withTenantTx(systemContext(tenantId), (tx) =>
      rows<{ api_name: string }>(tx, sql`select f.api_name from field_metadata f join object_metadata o on o.id = f.object_id
        where o.api_name = ${object} and f.audit_disabled`),
    );
    return new Set(r.map((x) => x.api_name));
  }

  @OnKasuwaEvent(['record.created', 'record.updated', 'record.deleted', 'record.restored'])
  async onRecordEvent(event: KasuwaEvent): Promise<void> {
    if (!event.object || !event.recordId || SKIP_OBJECTS.has(event.object)) return;
    const idx = await this.metadata.index(event.tenantId);
    const obj = idx.object(event.object);
    const programmeId = (event.payload.programmeId as string | null | undefined) ?? null;
    const activities: ActivityInput[] = [];

    if (event.object === 'noteTarget' || event.object === 'taskTarget') {
      // A note/task linked to a record shows up on that record's timeline.
      if (event.type !== 'record.created' && event.type !== 'record.deleted') return;
      const rec = (event.payload as RecordCreatedPayload | RecordDeletedPayload).record;
      const isNote = event.object === 'noteTarget';
      const linkedId = (isNote ? rec.noteId : rec.taskId) as string | undefined;
      const targetObject = rec.targetObject as string | undefined;
      const targetId = rec.targetId as string | undefined;
      if (!linkedId || !targetObject || !targetId) return;
      const title = await this.dbs.withTenantTx(systemContext(event.tenantId), async (tx) => {
        const r = await row<{ title: string }>(tx, sql`select title from ${sql.identifier(isNote ? 'note' : 'task')} where id = ${linkedId}`);
        return r?.title ?? null;
      });
      activities.push({
        name: `linked-${isNote ? 'note' : 'task'}.${event.type === 'record.created' ? 'created' : 'removed'}`,
        properties: { [isNote ? 'noteId' : 'taskId']: linkedId, title },
        targetObject, targetId, linkedObject: isNote ? 'note' : 'task', linkedId, linkedName: title,
      });
    } else {
      const action = event.type.slice('record.'.length);
      let properties: Record<string, unknown>;
      if (event.type === 'record.updated') {
        const p = event.payload as RecordUpdatedPayload;
        const diff: Record<string, { before: unknown; after: unknown }> = {};
        const off = await this.auditDisabledFields(event.tenantId, event.object);
        const hidden: string[] = [];
        for (const f of p.changedFields) {
          if (NOISE_FIELDS.has(f) || off.has(f)) continue;
          // Sensitive values never reach the timeline; only the fact that the field changed does.
          if (obj?.fields.find((x) => x.apiName === f)?.settings?.sensitive === true) hidden.push(f);
          else diff[f] = { before: p.before[f] ?? null, after: p.after[f] ?? null };
        }
        if (!Object.keys(diff).length && !hidden.length) return;
        properties = hidden.length ? { diff, sensitiveFieldsChanged: hidden } : { diff };
      } else {
        properties = { label: this.label(obj, (event.payload as RecordCreatedPayload).record) };
      }
      activities.push({ name: `${event.object}.${action}`, properties, targetObject: event.object, targetId: event.recordId });
    }

    await this.dbs.withTenantTx(systemContext(event.tenantId), async (tx) => {
      for (const [i, a] of activities.entries()) await this.insert(tx, event, programmeId, a, i);
    });
  }

  private async insert(tx: Tx, event: KasuwaEvent, programmeId: string | null, a: ActivityInput, n: number): Promise<void> {
    const actor = JSON.stringify({ source: sourceOf(event.actor.type), id: event.actor.id, name: event.actor.name ?? '' });
    await tx.execute(sql`insert into timeline_activity (id, tenant_id, programme_id, name, properties, happened_at, target_object, target_id,
        linked_object, linked_id, linked_cached_name, created_by, updated_by)
      values (${uuidv5(`timeline:${event.id}:${n}`)}, ${event.tenantId}, ${programmeId}, ${a.name}, ${JSON.stringify(a.properties)}::jsonb, ${event.createdAt}::timestamptz,
        ${a.targetObject}, ${a.targetId}, ${a.linkedObject ?? null}, ${a.linkedId ?? null}, ${a.linkedName ?? null}, ${actor}::jsonb, ${actor}::jsonb)
      on conflict (id) do nothing`);
  }
}

function sourceOf(type: string): string {
  return ({ user: 'MANUAL', api_key: 'API', agent: 'AGENT', workflow: 'WORKFLOW' } as Record<string, string>)[type] ?? 'SYSTEM';
}
