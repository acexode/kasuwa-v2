import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { systemContext } from '../../core/request-context/request-context';

export type AuthEventType = 'auth.login' | 'auth.logout' | 'auth.login_failed' | 'auth.email_changed';

/**
 * Sign-in, sign-out and failed-login events for the audit log (S7 consumes them from the outbox).
 * Identity is global, but outbox events are tenant-scoped, so one event is written per workspace the user belongs to
 * (each tenant's admins see that person's sign-ins; no tenant sees another's).
 */
@Injectable()
export class AuthEventsService {
  constructor(private readonly db: DbService, private readonly outbox: OutboxService) {}

  async userIdByEmail(email: string): Promise<string | null> {
    const r = await row<{ id: string }>(this.db.db, sql`select id from "user" where lower(email) = ${email.trim().toLowerCase()}`);
    return r?.id ?? null;
  }

  async userIdByRefreshToken(token: string): Promise<string | null> {
    const h = createHash('sha256').update(token).digest('hex');
    const r = await row<{ user_id: string }>(this.db.db, sql`select user_id from session where revoked_at is null and (refresh_token_hash = ${h} or prev_refresh_token_hash = ${h})`);
    return r?.user_id ?? null;
  }

  async emit(userId: string, type: AuthEventType, payload: Record<string, unknown>): Promise<void> {
    const tenants = await this.db.withUserTx(userId, (tx) => rows<{ tenant_id: string }>(tx, sql`select tenant_id from tenant_member where user_id = ${userId}`));
    for (const t of tenants) {
      await this.db.withTenantTx(systemContext(t.tenant_id), (tx) => this.outbox.emitFor(tx, t.tenant_id, { type: 'user', id: userId }, { type, payload }));
    }
  }

  /** Never throws: auditing must not turn a sign-in into a failure. */
  async tryEmit(userId: string | null, type: AuthEventType, payload: Record<string, unknown>): Promise<void> {
    if (!userId) return;
    await this.emit(userId, type, payload).catch(() => undefined);
  }
}
