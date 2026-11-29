import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { notFound } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import type { RequestContext } from '../../core/request-context/request-context';

export type TranscriptLine = { speaker: 'agent' | 'customer'; text: string; atMs?: number };

@Injectable()
export class TranscriptsService {
  constructor(private readonly db: DbService, private readonly permissions: PermissionService, private readonly outbox: OutboxService) {}

  async get(ctx: RequestContext, callId: string): Promise<TranscriptLine[]> {
    await this.permissions.assertObject(ctx, 'call', 'read');
    return this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from call_record where id = ${callId} and deleted_at is null`))) throw notFound('Call not found');
      const t = await row<{ lines: TranscriptLine[] }>(tx, sql`select lines from call_transcript where call_id = ${callId}`);
      return t?.lines ?? [];
    });
  }

  async put(ctx: RequestContext, callId: string, lines: TranscriptLine[]): Promise<{ lines: number }> {
    await this.permissions.assertObject(ctx, 'call', 'update');
    await this.db.withTenantTx(ctx, async (tx) => {
      if (!(await row(tx, sql`select 1 from call_record where id = ${callId} and deleted_at is null`))) throw notFound('Call not found');
      await tx.execute(sql`insert into call_transcript (tenant_id, call_id, lines) values (${ctx.tenantId}, ${callId}, ${JSON.stringify(lines)}::jsonb)
        on conflict (call_id) do update set lines = excluded.lines, updated_at = now()`);
      // The compliance check runs as a job after the transcript is stored.
      await this.outbox.emit(tx, ctx, { type: 'call.transcript_stored', object: 'call', recordId: callId, payload: { callId, lines: lines.length } });
    });
    return { lines: lines.length };
  }
}
