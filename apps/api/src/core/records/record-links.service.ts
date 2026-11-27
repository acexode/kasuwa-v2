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
    // The origin is kept on the file so the storage sweep can still check legal holds after the attachment row is gone.
    n('stored_file', await tx.execute(sql`update stored_file f set deleted_at = now(), origin_object = x.target_object, origin_id = x.target_id
      from attachment x where f.deleted_at is null and f.attachment_id = x.id and x.target_object = ${object} and x.target_id = any(${a}::uuid[])`));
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
    await this.cleanupRecordReferences(tx, ctx, object, a, n);
    return out;
  }

  /**
   * Tables that point at a CRM record without a foreign key. One rule per table:
   * - personal pointers (favourite, share, territory, segment membership, checklist ticks, score, search keys): delete;
   * - a pending approval is cancelled with a reason (decided ones stay as history, the record id is kept);
   * - a waiting workflow run for the record is stopped;
   * - compliance and audit rows (legal_hold, retention_log, audit_event, merge_log, usage, outbox) are never touched.
   * Legal-hold targets need no handling here: a held record cannot be destroyed (write hook and purge guard).
   */
  private async cleanupRecordReferences(
    tx: Tx, ctx: Pick<RequestContext, 'tenantId' | 'actor' | 'causation'>, object: string, a: string, n: (k: string, r: { rowCount?: number | null }) => void,
  ): Promise<void> {
    const meta = await rows<{ id: string }>(tx, sql`select id from object_metadata where api_name = ${object}`);
    if (meta[0]) {
      const oid = meta[0].id;
      n('favourite', await tx.execute(sql`delete from favourite where kind = 'RECORD' and object_id = ${oid} and record_id = any(${a}::uuid[])`));
      n('record_share', await tx.execute(sql`delete from record_share where object_id = ${oid} and record_id = any(${a}::uuid[])`));
    }
    n('territory_assignment', await tx.execute(sql`delete from territory_assignment where object = ${object} and record_id = any(${a}::uuid[])`));

    // Segment membership: drop the row, note the leave in the segment history and keep the counters true.
    const left = await rows<{ segment_id: string; record_id: string }>(tx, sql`delete from segment_member m using segment s
      where s.id = m.segment_id and s.object_type = ${object} and m.record_id = any(${a}::uuid[]) returning m.segment_id, m.record_id`);
    n('segment_member', { rowCount: left.length });
    for (const l of left) {
      await tx.execute(sql`insert into segment_membership_event (tenant_id, segment_id, record_id, kind, reason) values (${ctx.tenantId}, ${l.segment_id}, ${l.record_id}, 'leave', 'record_destroyed')`);
    }
    if (left.length) {
      await tx.execute(sql`update segment s set member_count = (select count(*) from segment_member m where m.segment_id = s.id),
          contactable_count = (select count(*) from segment_member m where m.segment_id = s.id and m.contactable)
        where s.id = any(${uuidArray([...new Set(left.map((l) => l.segment_id))])}::uuid[])`);
    }

    n('transition_checklist_state', await tx.execute(sql`delete from transition_checklist_state where record_id = any(${a}::uuid[])`));
    n('record_score', await tx.execute(sql`delete from record_score where object = ${object} and record_id = any(${a}::uuid[])`));
    n('encrypted_field_index', await tx.execute(sql`delete from encrypted_field_index where object = ${object} and record_id = any(${a}::uuid[])`));
    // The search consumer also removes this on record.destroyed; doing it here closes the gap before the event is processed.
    n('search_doc', await tx.execute(sql`delete from search_doc where object = ${object} and record_id = any(${a}::uuid[])`));
    n('upload_session', await tx.execute(sql`update upload_session set status = 'aborted' where status = 'open' and target_object = ${object} and target_id = any(${a}::uuid[])`));

    // Pending approvals: close with a reason (same shape the approvals engine writes on recall); decided requests are history.
    const entry = JSON.stringify([{ at: new Date().toISOString(), userId: 'system', action: 'cancelled', comment: 'Record was permanently deleted' }]);
    const closed = await rows<{ id: string }>(tx, sql`update approval_request set status = 'CANCELLED', updated_at = now(),
        state = jsonb_set(jsonb_set(state, '{status}', '"CANCELLED"'), '{history}', coalesce(state -> 'history', '[]'::jsonb) || ${entry}::jsonb)
      where object = ${object} and record_id = any(${a}::uuid[]) and status = 'PENDING' returning id`);
    n('approval_request.cancelled', { rowCount: closed.length });
    n('workflow_run.stopped', await tx.execute(sql`update workflow_run set status = 'STOPPED', finished_at = now(), error = 'Record was permanently deleted'
      where record_id = any(${a}::uuid[]) and status in ('WAITING', 'ENQUEUED')`));
  }
}
