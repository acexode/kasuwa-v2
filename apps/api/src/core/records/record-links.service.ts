import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { rows, type Tx } from '../db/db.service';
import { OutboxService } from '../events/outbox.service';
import type { RequestContext } from '../request-context/request-context';

const uuidArray = (ids: string[]) => `{${ids.join(',')}}`;

export type LinkCleanupResult = Record<string, number>;

/**
 * Polymorphic links (`target_object` + `target_id`, or `object` + `record_id`) have no foreign key to the record, so
 * a permanent delete has to clear them in code. It runs inside the destroy transaction (no orphan window).
 * Soft delete deliberately never calls this: restore must bring every link back.
 *
 * Legal holds are enforced earlier (write hook on delete, purge guard), so nothing held reaches this point.
 */
@Injectable()
export class RecordLinksService {
  constructor(private readonly outbox: OutboxService) {}

  async cleanupDestroyed(tx: Tx, ctx: Pick<RequestContext, 'tenantId' | 'actor' | 'causation'>, object: string, ids: string[]): Promise<LinkCleanupResult> {
    const out: LinkCleanupResult = {};
    if (!ids.length) return out;
    const a = uuidArray(ids);
    const n = (k: string, r: { rowCount?: number | null }) => { out[k] = (out[k] ?? 0) + (r.rowCount ?? 0); };

    // Notes and tasks: remove this record's link; one left with no target at all goes to the trash.
    for (const [parent, link, fk] of [['note', 'note_target', 'note_id'], ['task', 'task_target', 'task_id']] as const) {
      const gone = await rows<{ owner: string }>(tx, sql`delete from ${sql.raw(link)} where target_object = ${object} and target_id = any(${a}::uuid[]) returning ${sql.raw(fk)} as owner`);
      n(link, { rowCount: gone.length });
      const owners = [...new Set(gone.map((g) => g.owner))];
      if (!owners.length) continue;
      const trashed = await rows<{ id: string; programme_id: string | null }>(tx, sql`
        update ${sql.raw(parent)} p set deleted_at = date_trunc('milliseconds', clock_timestamp()), updated_at = clock_timestamp()
        where p.id = any(${uuidArray(owners)}::uuid[]) and p.deleted_at is null
          and not exists (select 1 from ${sql.raw(link)} l where l.${sql.raw(fk)} = p.id)
        returning p.id, p.programme_id`);
      n(`${parent}.trashed`, { rowCount: trashed.length });
      for (const t of trashed) {
        await this.outbox.emit(tx, ctx, { type: 'record.deleted', object: parent, recordId: t.id, payload: { record: { id: t.id }, programmeId: t.programme_id, orphaned: true } });
      }
    }

    // Files: mark the stored file deleted before the attachment row goes (its FK would otherwise null the link).
    n('stored_file', await tx.execute(sql`update stored_file set deleted_at = now() where deleted_at is null and attachment_id in
      (select id from attachment where target_object = ${object} and target_id = any(${a}::uuid[]))`));
    n('attachment', await tx.execute(sql`delete from attachment where target_object = ${object} and target_id = any(${a}::uuid[])`));
    if (object === 'attachment') n('stored_file', await tx.execute(sql`update stored_file set deleted_at = now() where deleted_at is null and attachment_id = any(${a}::uuid[])`));

    // Timeline: the record's own history goes; entries on other records that merely mention it keep the cached name.
    n('timeline_activity', await tx.execute(sql`delete from timeline_activity where target_object = ${object} and target_id = any(${a}::uuid[])`));
    n('timeline_activity.linked', await tx.execute(sql`update timeline_activity set linked_id = null where linked_object = ${object} and linked_id = any(${a}::uuid[])`));

    for (const t of ['record_comment', 'library_item_link', 'check_in']) {
      n(t, await tx.execute(sql`delete from ${sql.raw(t)} where target_object = ${object} and target_id = any(${a}::uuid[])`));
    }
    // A signed or sent envelope is evidence: keep it, drop the pointer.
    n('esign_envelope', await tx.execute(sql`update esign_envelope set target_id = null where target_object = ${object} and target_id = any(${a}::uuid[])`));

    for (const t of ['message_record_link', 'calendar_event_record_link']) {
      n(t, await tx.execute(sql`delete from ${sql.raw(t)} where object = ${object} and record_id = any(${a}::uuid[])`));
    }
    return out;
  }
}
