import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row } from '../../core/db/db.service';
import { ProblemException } from '../../core/http/problem';
import { RequestContext } from '../../core/request-context/request-context';
import { AuthEventsService } from './auth-events.service';
import { badRequest, conflict } from './errors';
import { randomToken, sha256, verifyPassword } from './lib/tokens';
import { Mailer } from './ports';

export const EMAIL_CHANGE_TTL_HOURS = 24;
/** Per-user cap on change requests (each one sends two emails) per rolling hour. */
export const EMAIL_CHANGE_HOURLY_LIMIT = 3;

const requestSchema = z.object({
  newEmail: z.string().trim().toLowerCase().email().max(320),
  currentPassword: z.string().min(1).max(256),
}).strict();
const confirmSchema = z.object({ token: z.string().min(20).max(200) }).strict();

type Pending = { id: string; new_email: string; expires_at: string; created_at: string };
const isUniqueViolation = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
};

@Injectable()
export class EmailChangeService {
  constructor(
    private readonly db: DbService,
    private readonly mailer: Mailer,
    private readonly events: AuthEventsService,
  ) {}

  private link(token: string): string {
    return `${process.env.WEB_URL ?? 'http://localhost:3100'}/confirm-email/${token}`;
  }

  /** The caller's pending request, if any. Never exposes the token. */
  async pending(ctx: RequestContext): Promise<{ newEmail: string; expiresAt: string; requestedAt: string } | null> {
    const p = await this.db.withGlobalTx((tx) => row<Pending>(tx, sql`
      select id, new_email, expires_at, created_at from email_change_request
      where user_id = ${ctx.userId} and consumed_at is null and cancelled_at is null and expires_at > now()
      order by created_at desc limit 1`));
    return p ? { newEmail: p.new_email, expiresAt: p.expires_at, requestedAt: p.created_at } : null;
  }

  async cancel(ctx: RequestContext): Promise<void> {
    await this.db.withGlobalTx((tx) => tx.execute(sql`
      update email_change_request set cancelled_at = now() where user_id = ${ctx.userId} and consumed_at is null and cancelled_at is null`));
  }

  async request(ctx: RequestContext, body: unknown, ip?: string): Promise<{ newEmail: string; expiresAt: string }> {
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) throw badRequest('Invalid request', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const { newEmail, currentPassword } = parsed.data;
    const token = randomToken(32);
    const hash = sha256(token);
    const result = await this.db.withGlobalTx(async (tx) => {
      const u = await row<{ email: string; password_hash: string }>(tx, sql`select email, password_hash from "user" where id = ${ctx.userId} for update`);
      if (!u) throw badRequest('Unknown user');
      // Re-authenticate: a stolen session alone must not be able to repoint the account's sign-in.
      if (!(await verifyPassword(u.password_hash, currentPassword))) throw badRequest('Current password is incorrect', [{ field: 'currentPassword', message: 'Incorrect password' }]);
      if (u.email.toLowerCase() === newEmail) throw badRequest('That is already your email', [{ field: 'newEmail', message: 'Same as current email' }]);
      const taken = await row(tx, sql`select 1 as x from "user" where lower(email) = ${newEmail} and id <> ${ctx.userId}`);
      if (taken) throw conflict('That email is already in use');
      const recent = await row<{ n: number }>(tx, sql`select count(*)::int as n from email_change_request where user_id = ${ctx.userId} and created_at > now() - interval '1 hour'`);
      if ((recent?.n ?? 0) >= EMAIL_CHANGE_HOURLY_LIMIT) throw new ProblemException(429, 'Too Many Requests', 'Too many email change requests; try again later', undefined, 'rate-limited');
      // Only the latest link works.
      await tx.execute(sql`update email_change_request set cancelled_at = now() where user_id = ${ctx.userId} and consumed_at is null and cancelled_at is null`);
      const r = await row<{ expires_at: string }>(tx, sql`
        insert into email_change_request (user_id, old_email, new_email, token_hash, expires_at, requested_ip)
        values (${ctx.userId}, ${u.email}, ${newEmail}, ${hash}, now() + make_interval(hours => ${EMAIL_CHANGE_TTL_HOURS}), ${ip ?? null})
        returning expires_at`);
      return { oldEmail: u.email, expiresAt: r!.expires_at };
    });
    await this.mailer.send({ to: newEmail, subject: 'Confirm your new Kasuwa email', text: `Confirm this address to use it for signing in to Kasuwa: ${this.link(token)}\n\nThe link works once and expires in ${EMAIL_CHANGE_TTL_HOURS} hours. If you did not ask for this, ignore this message.` });
    await this.mailer.send({ to: result.oldEmail, subject: 'Email change requested on your Kasuwa account', text: `Someone asked to change the sign-in email on your account to ${newEmail}. Nothing changes until that address is confirmed. If this was not you, change your password now.` });
    return { newEmail, expiresAt: result.expiresAt };
  }

  /** Public: possession of the token (sent to the new inbox) is the proof. Single use. */
  async confirm(body: unknown): Promise<{ email: string }> {
    const parsed = confirmSchema.safeParse(body);
    const invalid = () => badRequest('This link is invalid or has expired');
    if (!parsed.success) throw invalid();
    let done: { userId: string; oldEmail: string; newEmail: string };
    try {
      done = await this.db.withGlobalTx(async (tx) => {
        // The row lock serialises concurrent clicks: the second one sees consumed_at set.
        const r = await row<{ id: string; user_id: string; old_email: string; new_email: string }>(tx, sql`
          select id, user_id, old_email, new_email from email_change_request
          where token_hash = ${sha256(parsed.data.token)} and consumed_at is null and cancelled_at is null and expires_at > now() for update`);
        if (!r) throw invalid();
        const taken = await row(tx, sql`select 1 as x from "user" where lower(email) = ${r.new_email} and id <> ${r.user_id}`);
        if (taken) throw conflict('That email is already in use');
        await tx.execute(sql`update "user" set email = ${r.new_email}, email_verified_at = now(), updated_at = now() where id = ${r.user_id}`);
        await tx.execute(sql`update email_change_request set consumed_at = now() where id = ${r.id}`);
        await tx.execute(sql`update email_change_request set cancelled_at = now() where user_id = ${r.user_id} and consumed_at is null and cancelled_at is null`);
        // The sign-in identity changed: retire every session so none outlives the old address.
        await tx.execute(sql`update session set revoked_at = now(), revoke_reason = 'email_changed' where user_id = ${r.user_id} and revoked_at is null`);
        return { userId: r.user_id, oldEmail: r.old_email, newEmail: r.new_email };
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('That email is already in use');
      throw e;
    }
    await this.events.tryEmit(done.userId, 'auth.email_changed', { from: done.oldEmail, to: done.newEmail });
    await this.mailer.send({ to: done.oldEmail, subject: 'Your Kasuwa sign-in email was changed', text: `The sign-in email on your account is now ${done.newEmail}. If this was not you, contact your workspace admin immediately.` }).catch(() => undefined);
    return { email: done.newEmail };
  }
}
