import { HttpException, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { badRequest } from './errors';
import { isLocked, LockoutState, progressiveDelayMs, recordFailure } from './lib/lockout';
import { isIpAllowed } from './lib/ip-allowlist';
import { PasswordPolicy, validatePassword } from './lib/password-policy';
import { invalidateUserPassword } from './lib/policy-cache';
import { hashPassword, verifyPassword } from './lib/tokens';

type LockRow = { failures: number; last_failed_at: string | null; locked_until: string | null };
const toState = (r?: LockRow): LockoutState => ({ failures: r?.failures ?? 0, lastFailedAt: r?.last_failed_at ? new Date(r.last_failed_at) : null, lockedUntil: r?.locked_until ? new Date(r.locked_until) : null });

/**
 * Hooks for the login flow (called by the core auth service):
 *   assertCanAttempt -> verify credentials -> onFailure / onSuccess
 * Keyed by email so unknown accounts are throttled identically (no account enumeration).
 */
@Injectable()
export class LoginGuardService {
  constructor(private readonly db: DbService) {}

  /** Throws 429 while locked. Returns the progressive delay (ms) the caller should wait before checking credentials. */
  async assertCanAttempt(email: string, now: Date = new Date()): Promise<number> {
    const key = email.trim().toLowerCase();
    const r = await this.db.withGlobalTx((tx) => row<LockRow>(tx, sql`select failures, last_failed_at, locked_until from login_lockout where email_key = ${key}`));
    const st = toState(r);
    if (isLocked(st, now)) {
      const retry = Math.ceil((st.lockedUntil!.getTime() - now.getTime()) / 1000);
      throw new HttpException({ message: 'Too many failed attempts. Try again later.', retryAfterSeconds: retry }, 429, { cause: 'locked' });
    }
    return progressiveDelayMs(st.failures);
  }

  async onFailure(email: string, meta: { ip?: string; userAgent?: string; tenantId?: string; reason?: string } = {}, now: Date = new Date()): Promise<LockoutState> {
    const key = email.trim().toLowerCase();
    return this.db.withGlobalTx(async (tx) => {
      await tx.execute(sql`insert into login_lockout (email_key) values (${key}) on conflict do nothing`);
      const cur = await row<LockRow>(tx, sql`select failures, last_failed_at, locked_until from login_lockout where email_key = ${key} for update`);
      const next = recordFailure(toState(cur), now);
      await tx.execute(sql`update login_lockout set failures = ${next.failures}, last_failed_at = ${next.lastFailedAt}, locked_until = ${next.lockedUntil} where email_key = ${key}`);
      await tx.execute(sql`insert into login_attempt (email_key, scope_tenant_id, ip, user_agent, success, reason) values (${key}, ${meta.tenantId ?? null}, ${meta.ip ?? null}, ${meta.userAgent ?? null}, false, ${meta.reason ?? 'bad_credentials'})`);
      return next;
    });
  }

  async onSuccess(email: string, meta: { ip?: string; userAgent?: string; tenantId?: string } = {}): Promise<void> {
    const key = email.trim().toLowerCase();
    await this.db.withGlobalTx(async (tx) => {
      await tx.execute(sql`delete from login_lockout where email_key = ${key}`);
      await tx.execute(sql`insert into login_attempt (email_key, scope_tenant_id, ip, user_agent, success) values (${key}, ${meta.tenantId ?? null}, ${meta.ip ?? null}, ${meta.userAgent ?? null}, true)`);
    });
  }

  async recentAttempts(email: string, limit = 50) {
    return this.db.withGlobalTx((tx) => rows(tx, sql`select ip, user_agent, success, reason, created_at from login_attempt where email_key = ${email.trim().toLowerCase()} order by created_at desc limit ${limit}`));
  }

  /** Admin unlock. */
  async unlock(email: string): Promise<void> {
    await this.db.withGlobalTx((tx) => tx.execute(sql`delete from login_lockout where email_key = ${email.trim().toLowerCase()}`));
  }

  // --- password policy -------------------------------------------------------
  /** Throws 400 listing every violation, including reuse of the last N passwords. */
  async assertPasswordAcceptable(userId: string | null, policy: PasswordPolicy, password: string): Promise<void> {
    const problems = validatePassword(policy, password);
    if (userId && policy.historyCount > 0) {
      const hist = await this.db.withGlobalTx(async (tx) => {
        const cur = await row<{ password_hash: string }>(tx, sql`select password_hash from "user" where id = ${userId}`);
        const past = await rows<{ password_hash: string }>(tx, sql`select password_hash from password_history where user_id = ${userId} order by created_at desc limit ${policy.historyCount}`);
        return [...(cur ? [cur.password_hash] : []), ...past.map((p) => p.password_hash)].slice(0, policy.historyCount);
      });
      for (const h of hist) {
        if (await verifyPassword(h, password)) {
          problems.push(`Choose a password you have not used in your last ${policy.historyCount}.`);
          break;
        }
      }
    }
    if (problems.length) throw badRequest('Password does not meet the policy', problems.map((message) => ({ field: 'password', message })));
  }

  /** Stores a new password and archives the old hash. */
  async changePassword(userId: string, policy: PasswordPolicy, newPassword: string): Promise<void> {
    await this.assertPasswordAcceptable(userId, policy, newPassword);
    const h = await hashPassword(newPassword);
    await this.db.withGlobalTx(async (tx) => {
      const cur = await row<{ password_hash: string }>(tx, sql`select password_hash from "user" where id = ${userId} for update`);
      if (cur) await tx.execute(sql`insert into password_history (user_id, password_hash) values (${userId}, ${cur.password_hash})`);
      await tx.execute(sql`update "user" set password_hash = ${h}, password_changed_at = now(), updated_at = now() where id = ${userId}`);
      await tx.execute(sql`delete from password_history where user_id = ${userId} and id not in (select id from password_history where user_id = ${userId} order by created_at desc limit 24)`);
    });
    invalidateUserPassword(userId);
  }

  /** IP allowlist verdict for a request. `bypass` is true for break-glass members. */
  static ipVerdict(allowlist: string[], bypassMemberIds: string[], memberId: string | null, ip: string | undefined): boolean {
    if (memberId && bypassMemberIds.includes(memberId)) return true;
    return isIpAllowed(allowlist, ip);
  }
}
