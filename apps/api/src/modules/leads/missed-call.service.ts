import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row } from '../../core/db/db.service';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { notFound, parse, unauthorized } from '../../core/http/problem';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { LeadCaptureService } from './capture.service';
import type { LeadCaptureResult } from './lead.port';

export const MissedCallBody = z.object({
  /** The caller's number. */
  caller: z.string().min(5).max(32),
  callerName: z.string().max(200).optional(),
  /** The number that was called (the tenant's line). */
  calledNumber: z.string().max(32).optional(),
  callId: z.string().max(100).optional(),
  at: z.string().optional(),
  programmeId: z.string().uuid().optional(),
});

/**
 * Inbound "missed call" webhook. W4-6 points the dialler at it later; until then any telephony provider can post here.
 * Authenticated by a per-tenant shared secret (header `x-kasuwa-hook-secret`) that admins can rotate.
 */
@Injectable()
export class MissedCallService {
  constructor(private readonly db: DbService, private readonly crypto: EncryptionService, private readonly capture: LeadCaptureService) {}

  /** Creates the secret on first use. The plaintext is returned only here (create or rotate); afterwards only a hint. */
  async rotateSecret(ctx: RequestContext): Promise<{ secret: string }> {
    const secret = randomBytes(24).toString('hex');
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`insert into lead_capture_config (tenant_id, missed_call_secret) values (${ctx.tenantId}, ${this.crypto.encrypt(secret)})
      on conflict (tenant_id) do update set missed_call_secret = excluded.missed_call_secret, updated_at = now()`));
    return { secret };
  }

  async config(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) => row<{ missed_call_secret: string; missed_call_source: string }>(tx, sql`select missed_call_secret, missed_call_source from lead_capture_config`));
    if (!r) return { configured: false as const };
    return { configured: true as const, secretHint: `…${this.crypto.decrypt(r.missed_call_secret).slice(-4)}`, source: r.missed_call_source };
  }

  async handle(tenantSlug: string, secret: string | undefined, raw: unknown): Promise<LeadCaptureResult> {
    const t = await this.db.withGlobalTx((tx) => row<{ id: string }>(tx, sql`select id from tenant where slug = ${tenantSlug} and status = 'active'`));
    if (!t) throw notFound();
    const ctx = systemContext(t.id);
    const cfg = await this.db.withTenantTx(ctx, (tx) => row<{ missed_call_secret: string }>(tx, sql`select missed_call_secret from lead_capture_config`));
    const want = cfg ? Buffer.from(this.crypto.decrypt(cfg.missed_call_secret)) : null;
    const given = Buffer.from(secret ?? '');
    if (!want || !given.length || given.length !== want.length || !timingSafeEqual(given, want)) throw unauthorized('Invalid webhook secret');

    const body = parse(MissedCallBody, raw);
    const when = body.at && !Number.isNaN(Date.parse(body.at)) ? new Date(body.at).toISOString() : new Date().toISOString();
    const notes = `Missed call${body.calledNumber ? ` to ${body.calledNumber}` : ''} at ${when}${body.callId ? ` (call ${body.callId})` : ''}`;
    return this.capture.capture({ ...ctx, userName: 'Missed-call capture' }, {
      tenantId: t.id, programmeId: body.programmeId, phone: body.caller, notes,
      name: body.callerName ?? { firstName: 'Missed call', lastName: body.caller },
    }, 'MISSED_CALL');
  }
}
