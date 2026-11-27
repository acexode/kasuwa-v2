import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { notFound } from './errors';
import { SettingsService } from './settings.service';

export type SessionPolicyVerdict = { ok: true } | { ok: false; reason: 'idle_timeout' | 'absolute_lifetime' };

/** Pure policy check used on refresh. Null limits mean "no limit". */
export function checkSessionPolicy(
  s: { createdAt: Date; lastActiveAt: Date },
  policy: { idleMinutes: number | null; absoluteHours: number | null },
  now: Date = new Date(),
): SessionPolicyVerdict {
  if (policy.absoluteHours && now.getTime() - s.createdAt.getTime() > policy.absoluteHours * 3_600_000) return { ok: false, reason: 'absolute_lifetime' };
  if (policy.idleMinutes && now.getTime() - s.lastActiveAt.getTime() > policy.idleMinutes * 60_000) return { ok: false, reason: 'idle_timeout' };
  return { ok: true };
}

@Injectable()
export class SessionsService {
  constructor(
    private readonly db: DbService,
    private readonly settings: SettingsService,
  ) {}

  async listMine(userId: string, currentSessionId?: string) {
    const r = await this.db.withGlobalTx((tx) =>
      rows<{ id: string; user_agent: string | null; ip: string | null; created_at: string; last_active_at: string; auth_method: string; impersonator_user_id: string | null }>(
        tx,
        sql`select id, user_agent, ip, created_at, last_active_at, auth_method, impersonator_user_id from session
            where user_id = ${userId} and revoked_at is null and expires_at > now() order by last_active_at desc`,
      ),
    );
    return r.map((s) => ({ id: s.id, userAgent: s.user_agent, ip: s.ip, createdAt: s.created_at, lastActiveAt: s.last_active_at, authMethod: s.auth_method, impersonated: !!s.impersonator_user_id, current: s.id === currentSessionId }));
  }

  async revoke(userId: string, sessionId: string): Promise<void> {
    const r = await this.db.withGlobalTx((tx) => row(tx, sql`update session set revoked_at = now(), revoke_reason = 'user_revoked' where id = ${sessionId} and user_id = ${userId} and revoked_at is null returning id`));
    if (!r) throw notFound('Session');
  }

  async revokeOthers(userId: string, keepSessionId: string): Promise<number> {
    const r = await this.db.withGlobalTx((tx) => rows(tx, sql`update session set revoked_at = now(), revoke_reason = 'user_revoked_others' where user_id = ${userId} and id <> ${keepSessionId} and revoked_at is null returning id`));
    return r.length;
  }

  /** Called by the refresh path: revokes the session and reports why when the tenant's policy says it is over. */
  async enforcePolicy(ctx: RequestContext, sessionId: string): Promise<SessionPolicyVerdict> {
    const s = await this.settings.get(ctx);
    const sess = await this.db.withGlobalTx((tx) => row<{ created_at: string; last_active_at: string }>(tx, sql`select created_at, last_active_at from session where id = ${sessionId} and revoked_at is null`));
    if (!sess) return { ok: false, reason: 'absolute_lifetime' };
    const verdict = checkSessionPolicy({ createdAt: new Date(sess.created_at), lastActiveAt: new Date(sess.last_active_at) }, { idleMinutes: s.sessionIdleTimeoutMinutes, absoluteHours: s.sessionAbsoluteLifetimeHours });
    if (!verdict.ok) await this.db.withGlobalTx((tx) => tx.execute(sql`update session set revoked_at = now(), revoke_reason = ${verdict.reason} where id = ${sessionId}`));
    return verdict;
  }
}
