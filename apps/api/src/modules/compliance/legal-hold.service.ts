import { Injectable, OnModuleInit, Optional, UnprocessableEntityException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, conflict, notFound } from '../../core/http/problem';
import { RecordsService, actorValue } from '../../core/records/records.service';
import { MaintenanceService } from '../../core/maintenance/maintenance.service';
import { StorageSweepService, type SweptFile } from '../files/storage-sweep.service';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import type { RequestContext } from '../../core/request-context/request-context';

export type HoldScope = 'RECORD' | 'PERSON' | 'PROGRAMME';
export type HoldInfo = { id: string; name: string; scopeType: HoldScope; reason: string | null };

export type PlaceHoldInput = {
  name: string;
  scopeType: HoldScope;
  targetObject?: string;
  targetId?: string;
  programmeId?: string;
  reason?: string;
};

type HoldRow = { id: string; name: string; scope_type: HoldScope; reason: string | null };
const toInfo = (h: HoldRow): HoldInfo => ({ id: h.id, name: h.name, scopeType: h.scope_type, reason: h.reason });

/**
 * Legal holds block deletion, retention and DSAR erasure. A hold covers one record, one person (and the records
 * that belong to that person) or a whole programme. Every place, release and blocked attempt lands in
 * `legal_hold_event` (and in the audit log through outbox events).
 */
@Injectable()
export class LegalHoldService implements OnModuleInit {
  constructor(
    private readonly dbs: DbService,
    private readonly records: RecordsService,
    private readonly outbox: OutboxService,
    private readonly hooks: RecordWriteHookRegistry,
    private readonly maintenance: MaintenanceService,
    @Optional() private readonly sweeper?: StorageSweepService,
  ) {}

  onModuleInit(): void {
    // The trash purge is a retention mechanism too: held records stay in the trash.
    this.maintenance.addPurgeGuard((tx, object, id, programmeId) => this.isHeld(tx, object, id, programmeId));
    // The storage sweep must not delete a blob whose record is held, even after the attachment row is gone.
    this.sweeper?.addHoldGuard((tx, file) => this.isFileHeld(tx, file));
    this.hooks.register({
      id: 'w49-legal-hold', objects: '*', ops: ['delete'], order: 5,
      run: async ({ ctx, object, id, before, tx }) => {
        if (object === 'legalHold') {
          throw new UnprocessableEntityException({ message: 'Legal holds cannot be deleted; release the hold instead', errors: [{ field: 'id', message: 'Release the hold' }] });
        }
        if (!id) return;
        const held = await this.heldBy(tx, object, id, (before?.programmeId as string | null | undefined) ?? null);
        if (held.length) {
          // Own transaction: the write is about to roll back, the attempt must stay on the trail.
          await this.dbs.withTenantTx(ctx, (own) => this.log(own, ctx, held[0]!.id, 'delete_blocked', { object, recordId: id }));
          throw new UnprocessableEntityException({
            message: `Record is under legal hold "${held[0]!.name}"`,
            errors: [{ field: '', message: `Blocked by legal hold ${held[0]!.id}` }],
          });
        }
      },
    });
  }

  private async log(tx: Tx, ctx: RequestContext, holdId: string, action: string, detail: Record<string, unknown>): Promise<void> {
    await tx.execute(sql`insert into legal_hold_event (tenant_id, hold_id, action, actor, detail) values (${ctx.tenantId}, ${holdId}, ${action}, ${JSON.stringify(actorValue(ctx))}::jsonb, ${JSON.stringify(detail)}::jsonb)`);
  }

  async place(ctx: RequestContext, input: PlaceHoldInput) {
    if (input.scopeType === 'PROGRAMME' ? !input.programmeId : !input.targetId) {
      throw badRequest(input.scopeType === 'PROGRAMME' ? 'programmeId is required' : 'targetId is required');
    }
    if (input.scopeType === 'RECORD' && !input.targetObject) throw badRequest('targetObject is required for a record hold');
    return this.dbs.withTenantTx(ctx, async (tx) => {
      // The target must exist and be visible to the caller (RLS and permissions apply through the records service).
      if (input.scopeType === 'PROGRAMME') {
        if (!(await row(tx, sql`select 1 from programme where id = ${input.programmeId}`))) throw notFound('Programme not found');
      } else {
        await this.records.get(tx, ctx, input.scopeType === 'PERSON' ? 'person' : input.targetObject!, input.targetId!);
      }
      const rec = await this.records.create(tx, ctx, 'legalHold', {
        name: input.name, scopeType: input.scopeType, targetObject: input.scopeType === 'PERSON' ? 'person' : input.targetObject ?? null,
        targetId: input.targetId ?? null, scopeProgrammeId: input.programmeId ?? null, reason: input.reason ?? null, status: 'ACTIVE', placedAt: new Date().toISOString(),
      });
      await this.log(tx, ctx, rec.id, 'placed', { scopeType: input.scopeType, targetObject: rec.targetObject, targetId: rec.targetId, programmeId: input.programmeId ?? null, reason: input.reason ?? null });
      await this.outbox.emit(tx, ctx, { type: 'legal_hold.placed', object: 'legalHold', recordId: rec.id, payload: { scopeType: input.scopeType, targetId: input.targetId ?? input.programmeId ?? null } });
      return rec;
    });
  }

  async release(ctx: RequestContext, id: string, reason: string) {
    if (!reason.trim()) throw badRequest('A release reason is required');
    return this.dbs.withTenantTx(ctx, async (tx) => {
      const cur = await row<{ status: string }>(tx, sql`select status from legal_hold where id = ${id} and deleted_at is null`);
      if (!cur) throw notFound('Legal hold not found');
      if (cur.status !== 'ACTIVE') throw conflict('The hold is already released');
      const rec = await this.records.update(tx, ctx, 'legalHold', id, { status: 'RELEASED', releasedAt: new Date().toISOString(), releaseReason: reason });
      await this.log(tx, ctx, id, 'released', { reason });
      await this.outbox.emit(tx, ctx, { type: 'legal_hold.released', object: 'legalHold', recordId: id, payload: { reason } });
      return rec;
    });
  }

  async events(ctx: RequestContext, holdId: string) {
    return this.dbs.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from legal_hold where id = ${holdId}`))) throw notFound('Legal hold not found');
      const r = await rows<{ id: string; action: string; actor: unknown; detail: unknown; created_at: string }>(
        tx, sql`select id, action, actor, detail, created_at from legal_hold_event where hold_id = ${holdId} order by created_at, id`);
      return r.map((e) => ({ id: e.id, action: e.action, actor: e.actor, detail: e.detail, createdAt: toIso(e.created_at) }));
    });
  }

  // ---- queries used by the write hook, retention and DSAR ------------------------

  /** Person ids a record belongs to (so a PERSON hold covers their notes, tasks, messages, timeline, files, deals and consents). */
  async personsOf(tx: Tx, object: string, id: string): Promise<string[]> {
    const col = async (q: ReturnType<typeof sql>): Promise<string[]> => (await rows<{ p: string | null }>(tx, q)).flatMap((r) => (r.p ? [r.p] : []));
    switch (object) {
      case 'person': return [id];
      case 'note': return col(sql`select target_id as p from note_target where note_id = ${id} and target_object = 'person'`);
      case 'task': return col(sql`select target_id as p from task_target where task_id = ${id} and target_object = 'person'`);
      case 'attachment': return col(sql`select target_id as p from attachment where id = ${id} and target_object = 'person'`);
      case 'timelineActivity': return col(sql`select target_id as p from timeline_activity where id = ${id} and target_object = 'person'`);
      case 'opportunity': return col(sql`select point_of_contact_id as p from opportunity where id = ${id}`);
      case 'consentRecord': return col(sql`select person_id as p from consent_record where id = ${id}`);
      case 'dsarRequest': return col(sql`select person_id as p from dsar_request where id = ${id}`);
      default: return [];
    }
  }

  /** Active holds covering a record. */
  async heldBy(tx: Tx, object: string, id: string, programmeId: string | null): Promise<HoldInfo[]> {
    const persons = await this.personsOf(tx, object, id);
    const personArray = persons.length ? sql`array[${sql.join(persons.map((p) => sql`${p}::uuid`), sql`, `)}]::uuid[]` : sql`'{}'::uuid[]`;
    const r = await rows<HoldRow>(
      tx,
      sql`select id, name, scope_type, reason from legal_hold where status = 'ACTIVE' and deleted_at is null and (
            (scope_type = 'RECORD' and target_object = ${object} and target_id = ${id})
            or (scope_type = 'PERSON' and target_id = any(${personArray}))
            or (scope_type = 'PROGRAMME' and ${programmeId}::uuid is not null and scope_programme_id = ${programmeId}::uuid)
          ) order by placed_at limit 5`,
    );
    return r.map(toInfo);
  }

  /** A stored file is held when the record it hangs off (now or when it was detached) or its attachment is held. */
  async isFileHeld(tx: Tx, file: SweptFile): Promise<boolean> {
    if (file.originObject && file.originId && (await this.isHeld(tx, file.originObject, file.originId))) return true;
    if (!file.attachmentId) return false;
    const a = await row<{ target_object: string | null; target_id: string | null; programme_id: string | null }>(tx, sql`select target_object, target_id, programme_id from attachment where id = ${file.attachmentId}`);
    if (!a) return false;
    if (await this.isHeld(tx, 'attachment', file.attachmentId, a.programme_id)) return true;
    return a.target_object && a.target_id ? this.isHeld(tx, a.target_object, a.target_id, a.programme_id) : false;
  }

  async isHeld(tx: Tx, object: string, id: string, programmeId: string | null = null): Promise<boolean> {
    return (await this.heldBy(tx, object, id, programmeId)).length > 0;
  }
}
