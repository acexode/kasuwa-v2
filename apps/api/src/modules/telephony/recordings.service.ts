import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { notFound, unprocessable } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { AuditService } from '../audit/audit.service';
import { signDownload, verifyDownload } from '../common/storage';
import { ConnectionsService } from './connections.service';
import type { RecordingStream } from './provider';

/** Signed playback links for the BPO client portal live this long at most. */
export const PORTAL_RECORDING_TTL_SECONDS = 300;
const portalResource = (programmeId: string, callId: string, portalUserId: string): string => `bpo-rec:${programmeId}:${callId}:${portalUserId}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RecordingPolicy = { id: string; programmeId: string | null; retentionDays: number | null; legalHold: boolean };

/** Retention, legal hold and permissioned playback of call recordings. Audio itself stays on the telephony platform. */
@Injectable()
export class RecordingsService {
  constructor(
    private readonly db: DbService,
    private readonly permissions: PermissionService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly connections: ConnectionsService,
  ) {}

  /** The programme's own policy wins; otherwise the tenant-wide one (programme null). */
  async policyFor(tx: Tx, programmeId: string | null): Promise<{ retentionDays: number | null; legalHold: boolean }> {
    const r = await row<{ retention_days: number | null; legal_hold: boolean }>(tx, sql`select retention_days, legal_hold from recording_policy
      where programme_id is null or programme_id = ${programmeId}::uuid
      order by programme_id is null limit 1`);
    return r ? { retentionDays: r.retention_days, legalHold: r.legal_hold } : { retentionDays: null, legalHold: false };
  }

  /** `retention_until` for a recording that ended at `endedAt`, or null for keep-forever. */
  async retentionUntil(tx: Tx, programmeId: string | null, endedAt: Date): Promise<string | null> {
    const p = await this.policyFor(tx, programmeId);
    return p.retentionDays ? new Date(endedAt.getTime() + p.retentionDays * 86_400_000).toISOString() : null;
  }

  async listPolicies(ctx: RequestContext): Promise<RecordingPolicy[]> {
    this.permissions.assertFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; programme_id: string | null; retention_days: number | null; legal_hold: boolean }>(tx, sql`select * from recording_policy order by programme_id nulls first`));
    return rs.map((r) => ({ id: r.id, programmeId: r.programme_id, retentionDays: r.retention_days, legalHold: r.legal_hold }));
  }

  async upsertPolicy(ctx: RequestContext, input: { programmeId?: string | null; retentionDays?: number | null; legalHold?: boolean }): Promise<RecordingPolicy> {
    this.permissions.assertFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ id: string; programme_id: string | null; retention_days: number | null; legal_hold: boolean }>(tx, sql`
      insert into recording_policy (tenant_id, programme_id, retention_days, legal_hold) values (${ctx.tenantId}, ${input.programmeId ?? null}, ${input.retentionDays ?? null}, ${input.legalHold ?? false})
      on conflict (tenant_id, programme_id) do update set retention_days = excluded.retention_days, legal_hold = excluded.legal_hold, updated_at = now() returning *`));
    await this.audit.log(ctx, 'recording.policy_changed', { payload: { programmeId: input.programmeId ?? null, retentionDays: input.retentionDays ?? null, legalHold: input.legalHold ?? false } });
    return { id: r!.id, programmeId: r!.programme_id, retentionDays: r!.retention_days, legalHold: r!.legal_hold };
  }

  async setLegalHold(ctx: RequestContext, callId: string, hold: boolean, reason?: string): Promise<{ id: string; legalHold: boolean }> {
    this.permissions.assertFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ id: string }>(tx, sql`update call_record set legal_hold = ${hold}, updated_at = now() where id = ${callId} and deleted_at is null returning id`));
    if (!r) throw notFound('Call not found');
    await this.audit.log(ctx, hold ? 'recording.legal_hold_set' : 'recording.legal_hold_released', { object: 'call', recordId: callId, payload: { reason: reason ?? null } });
    return { id: callId, legalHold: hold };
  }

  /** Opens the recording for the caller. Needs RECORDING_PLAYBACK and read access to the call; every play is audited. */
  async play(ctx: RequestContext, callId: string, range?: string): Promise<{ stream: RecordingStream; watermark: string }> {
    this.permissions.assertFlag(ctx, PermissionFlag.RECORDING_PLAYBACK);
    await this.permissions.assertObject(ctx, 'call', 'read');
    const call = await this.db.withTenantTx(ctx, (tx) => row<{ id: string; external_call_id: string | null; recording_ref: string | null; provider: string | null; programme_id: string | null }>(tx, sql`
      select id, external_call_id, recording_ref, provider, programme_id from call_record where id = ${callId} and deleted_at is null`));
    if (!call?.recording_ref || !call.external_call_id) throw notFound('This call has no recording');
    const c = await this.connections.resolve(ctx.tenantId, call.programme_id);
    if (!c?.provider.fetchRecording) throw unprocessable('No telephony connection can serve this recording');
    const stream = await c.provider.fetchRecording(c.conn, call.external_call_id, range);
    if (!stream) throw notFound('The platform no longer holds this recording');
    const watermark = `${ctx.userName ?? ctx.userId} · ${new Date().toISOString().slice(0, 19)}Z · ${callId.slice(0, 8)}`;
    await this.audit.log(ctx, 'recording.played', { object: 'call', recordId: callId, payload: { watermark } });
    await this.db.withTenantTx(ctx, (tx) => this.outbox.emit(tx, ctx, { type: 'recording.played', object: 'call', recordId: callId, payload: { callId, memberId: ctx.memberId, programmeId: call.programme_id } }));
    return { stream, watermark };
  }

  /** The programme's own call with a recording that may be shared with its client (not on legal hold, not deleted). */
  private async portalCall(tenantId: string, programmeId: string, callId: string) {
    return this.db.withTenantTx(systemContext(tenantId), (tx) => row<{ id: string; external_call_id: string | null }>(tx, sql`
      select id, external_call_id from call_record where id = ${callId} and programme_id = ${programmeId} and recording_ref is not null and deleted_at is null and not legal_hold`));
  }

  /** Short-lived signed link to a recording of this programme's calls; null when the call is not the programme's or has no shareable recording. */
  async issuePortalUrl(tenantId: string, programmeId: string, callId: string, portalUserId: string): Promise<{ url: string; expiresAt: string } | null> {
    if (![tenantId, programmeId, callId, portalUserId].every((x) => UUID.test(x))) return null;
    if (!(await this.portalCall(tenantId, programmeId, callId))) return null;
    const { exp, sig } = signDownload(tenantId, portalResource(programmeId, callId, portalUserId), PORTAL_RECORDING_TTL_SECONDS);
    const expiresAt = new Date(exp * 1000).toISOString();
    await this.audit.log({ tenantId, actor: { type: 'portal_user', id: portalUserId } }, 'bpo.recording_url_issued', { object: 'call', recordId: callId, payload: { programmeId, expiresAt } });
    return { url: `/api/v1/portal/bpo/recordings/${tenantId}/${programmeId}/${callId}/${portalUserId}/audio?exp=${exp}&sig=${sig}`, expiresAt };
  }

  /** Serves a link from `issuePortalUrl`. The signature authorises the request, but ownership is checked again at play time. */
  async playPortal(tenantId: string, programmeId: string, callId: string, portalUserId: string, exp: number, sig: string, range?: string): Promise<{ stream: RecordingStream } | null> {
    if (![tenantId, programmeId, callId, portalUserId].every((x) => UUID.test(x))) return null;
    if (!verifyDownload(tenantId, portalResource(programmeId, callId, portalUserId), exp, sig)) return null;
    const call = await this.portalCall(tenantId, programmeId, callId);
    if (!call?.external_call_id) return null;
    const c = await this.connections.resolve(tenantId, programmeId);
    if (!c?.provider.fetchRecording) return null;
    const stream = await c.provider.fetchRecording(c.conn, call.external_call_id, range);
    if (!stream) return null;
    await this.audit.log({ tenantId, actor: { type: 'portal_user', id: portalUserId } }, 'bpo.recording_played', { object: 'call', recordId: callId, payload: { programmeId } });
    return { stream };
  }

  /** Drops the recording reference of calls past retention, unless a hold applies. Returns the purged call ids. */
  async purgeExpired(tenantId: string, now = new Date()): Promise<string[]> {
    const ctx = systemContext(tenantId, { type: 'system', id: 'recording-retention' });
    const ids = await this.db.withTenantTx(ctx, async (tx) => {
      const due = await rows<{ id: string; programme_id: string | null }>(tx, sql`select id, programme_id from call_record
        where recording_ref is not null and retention_until is not null and retention_until < ${now.toISOString()} and not legal_hold and deleted_at is null`);
      const out: string[] = [];
      for (const d of due) {
        if ((await this.policyFor(tx, d.programme_id)).legalHold) continue;
        await tx.execute(sql`update call_record set recording_ref = null, retention_until = null, updated_at = now() where id = ${d.id}`);
        await this.outbox.emit(tx, ctx, { type: 'recording.purged', object: 'call', recordId: d.id, payload: { callId: d.id, programmeId: d.programme_id } });
        out.push(d.id);
      }
      return out;
    });
    if (ids.length) await this.audit.log(ctx, 'recording.purged', { payload: { count: ids.length, ids: ids.slice(0, 200), at: toIso(now) } });
    return ids;
  }
}
