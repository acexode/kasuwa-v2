import { randomInt } from 'node:crypto';
import { HttpException, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest, conflict, notFound, unauthorized } from './errors';
import { decryptSecret, encryptSecret } from './lib/crypto';
import { sha256, safeEqualHex } from './lib/tokens';
import { generateBackupCodes, generateTotpSecret, hashBackupCode, otpauthUri, verifyTotp } from './lib/totp';
import { SmsSender, SmsUnavailableError } from './ports';
import { emitEvent } from './settings.service';

export const SMS_CODE_TTL_MINUTES = 5;
export const SMS_MAX_ATTEMPTS = 5;
export const SMS_SENDS_PER_10_MIN = 3;

@Injectable()
export class TwoFactorService {
  constructor(
    private readonly db: DbService,
    private readonly sms: SmsSender,
  ) {}

  async status(userId: string) {
    return this.db.withGlobalTx(async (tx) => {
      const t = await row<{ confirmed_at: string | null }>(tx, sql`select confirmed_at from user_totp where user_id = ${userId}`);
      const codes = await row<{ n: number }>(tx, sql`select count(*)::int as n from user_backup_code where user_id = ${userId} and used_at is null`);
      const keys = await row<{ n: number }>(tx, sql`select count(*)::int as n from user_passkey where user_id = ${userId}`);
      const u = await row<{ phone: string | null; phone_verified_at: string | null; sms_2fa_enabled: boolean }>(tx, sql`select phone, phone_verified_at, sms_2fa_enabled from "user" where id = ${userId}`);
      const smsEnabled = !!u?.sms_2fa_enabled && !!u.phone_verified_at && !!u.phone;
      return {
        totpEnabled: !!t?.confirmed_at,
        backupCodesRemaining: codes?.n ?? 0,
        passkeys: keys?.n ?? 0,
        smsPhone: u?.phone ? `${u.phone.slice(0, 4)}***${u.phone.slice(-2)}` : null,
        smsEnabled,
        smsVerified: !!u?.phone_verified_at,
        enrolled: !!t?.confirmed_at || (keys?.n ?? 0) > 0 || smsEnabled,
      };
    });
  }

  /** Starts (or restarts, if not yet confirmed) TOTP enrolment. The secret is shown once, for the QR code. */
  async beginSetup(userId: string, issuer = 'Kasuwa') {
    const secret = generateTotpSecret();
    return this.db.withGlobalTx(async (tx) => {
      const u = await row<{ email: string }>(tx, sql`select email from "user" where id = ${userId}`);
      if (!u) throw notFound('User');
      const cur = await row<{ confirmed_at: string | null }>(tx, sql`select confirmed_at from user_totp where user_id = ${userId}`);
      if (cur?.confirmed_at) throw conflict('Two-factor authentication is already enabled');
      await tx.execute(sql`insert into user_totp (user_id, secret_enc) values (${userId}, ${encryptSecret(secret)})
        on conflict (user_id) do update set secret_enc = excluded.secret_enc, last_counter = 0, created_at = now()`);
      return { secret, otpauthUri: otpauthUri({ secret, account: u.email, issuer }) };
    });
  }

  /** Confirms enrolment with a first code. Returns the 10 backup codes (shown once). */
  async confirmSetup(userId: string, code: string): Promise<{ backupCodes: string[] }> {
    return this.db.withGlobalTx(async (tx) => {
      const t = await row<{ secret_enc: string; confirmed_at: string | null; last_counter: string }>(tx, sql`select * from user_totp where user_id = ${userId} for update`);
      if (!t) throw badRequest('Start setup first');
      if (t.confirmed_at) throw conflict('Already enabled');
      const step = verifyTotp(decryptSecret(t.secret_enc), code, Number(t.last_counter));
      if (step === null) throw badRequest('That code is not valid', [{ field: 'code', message: 'Invalid code' }]);
      await tx.execute(sql`update user_totp set confirmed_at = now(), last_counter = ${step} where user_id = ${userId}`);
      return { backupCodes: await this.replaceBackupCodes(tx, userId) };
    });
  }

  /**
   * Verifies a login second factor: a TOTP code or an unused backup code. A code (TOTP step or backup) works once.
   * The counter update is conditional, so two concurrent requests cannot both succeed with the same code.
   */
  async verifyLogin(userId: string, code: string): Promise<boolean> {
    const trimmed = code.trim();
    return this.db.withGlobalTx(async (tx) => {
      if (/^\d{6}$/.test(trimmed)) {
        const t = await row<{ secret_enc: string; last_counter: string }>(tx, sql`select secret_enc, last_counter from user_totp where user_id = ${userId} and confirmed_at is not null`);
        if (!t) return false;
        const step = verifyTotp(decryptSecret(t.secret_enc), trimmed, Number(t.last_counter));
        if (step === null) return false;
        const won = await row(tx, sql`update user_totp set last_counter = ${step} where user_id = ${userId} and last_counter < ${step} returning user_id`);
        return !!won;
      }
      const used = await row(tx, sql`update user_backup_code set used_at = now() where user_id = ${userId} and code_hash = ${hashBackupCode(trimmed)} and used_at is null returning id`);
      return !!used;
    });
  }

  async regenerateBackupCodes(userId: string, code: string): Promise<string[]> {
    if (!(await this.verifyLogin(userId, code))) throw unauthorized('Invalid code');
    return this.db.withGlobalTx((tx) => this.replaceBackupCodes(tx, userId));
  }

  async disable(userId: string, code: string): Promise<void> {
    if (!(await this.verifyLogin(userId, code))) throw unauthorized('Invalid code');
    await this.db.withGlobalTx(async (tx) => {
      await tx.execute(sql`delete from user_totp where user_id = ${userId}`);
      await tx.execute(sql`delete from user_backup_code where user_id = ${userId}`);
    });
  }

  /** Admin reset for a locked-out member: removes every second factor, forcing re-enrolment where 2FA is required. */
  async adminReset(ctx: RequestContext, memberId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const m = await row<{ user_id: string }>(tx, sql`select user_id from tenant_member where id = ${memberId}`);
      if (!m) throw notFound('Member');
      await tx.execute(sql`delete from user_totp where user_id = ${m.user_id}`);
      await tx.execute(sql`delete from user_backup_code where user_id = ${m.user_id}`);
      await tx.execute(sql`delete from user_passkey where user_id = ${m.user_id}`);
      await tx.execute(sql`update "user" set sms_2fa_enabled = false where id = ${m.user_id}`);
      await tx.execute(sql`update session set mfa_verified_at = null where user_id = ${m.user_id}`);
      await emitEvent(tx, ctx, 'member.two_factor_reset', {}, memberId);
    });
  }

  // --- SMS OTP fallback -----------------------------------------------------------
  async setPhone(userId: string, phone: string): Promise<void> {
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw badRequest('Use international format, e.g. +2348012345678', [{ field: 'phone', message: 'Invalid phone number' }]);
    // A changed number has to be proven again; until then SMS is not a sign-in method.
    await this.db.withGlobalTx((tx) => tx.execute(sql`update "user" set phone = ${phone}, phone_verified_at = null, sms_2fa_enabled = false where id = ${userId} and phone is distinct from ${phone}`));
  }

  /** Turns SMS on as a sign-in method once the phone has received and echoed a code. */
  async enableSms(userId: string, code: string): Promise<void> {
    if (!(await this.verifySmsCode(userId, code))) throw badRequest('That code is not valid', [{ field: 'code', message: 'Invalid code' }]);
    await this.db.withGlobalTx((tx) => tx.execute(sql`update "user" set phone_verified_at = now(), sms_2fa_enabled = true where id = ${userId} and phone is not null`));
  }

  /** Turning SMS off needs proof of a second factor: an SMS code, an authenticator code or a backup code. */
  async disableSms(userId: string, code: string): Promise<void> {
    const ok = (await this.verifySmsCode(userId, code)) || (await this.verifyLogin(userId, code));
    if (!ok) throw unauthorized('Invalid code');
    await this.db.withGlobalTx((tx) => tx.execute(sql`update "user" set sms_2fa_enabled = false where id = ${userId}`));
  }

  /** `login` needs SMS to be switched on; `verify` is for proving the phone while setting SMS up. */
  async sendSmsCode(userId: string, mode: 'login' | 'verify' = 'verify'): Promise<void> {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const phone = await this.db.withGlobalTx(async (tx) => {
      const u = await row<{ phone: string | null; sms_2fa_enabled: boolean; phone_verified_at: string | null }>(tx, sql`select phone, sms_2fa_enabled, phone_verified_at from "user" where id = ${userId}`);
      if (!u?.phone) throw badRequest('No phone number on file');
      if (mode === 'login' && !(u.sms_2fa_enabled && u.phone_verified_at)) throw badRequest('SMS sign-in is not turned on for this account');
      const recent = await row<{ n: number }>(tx, sql`select count(*)::int as n from auth_challenge where user_id = ${userId} and kind = 'sms_otp' and created_at > now() - interval '10 minutes'`);
      if ((recent?.n ?? 0) >= SMS_SENDS_PER_10_MIN) throw new HttpException('Too many codes requested; wait a few minutes', 429);
      await tx.execute(sql`update auth_challenge set consumed_at = now() where user_id = ${userId} and kind = 'sms_otp' and consumed_at is null`);
      await tx.execute(sql`insert into auth_challenge (user_id, kind, challenge, expires_at) values (${userId}, 'sms_otp', ${sha256(code)}, now() + make_interval(mins => ${SMS_CODE_TTL_MINUTES}))`);
      return u.phone;
    });
    try {
      await this.sms.send(phone, `Your Kasuwa code is ${code}. It expires in ${SMS_CODE_TTL_MINUTES} minutes.`, userId);
    } catch (e) {
      if (e instanceof SmsUnavailableError) throw badRequest(e.message);
      throw e;
    }
  }

  async verifySmsCode(userId: string, code: string): Promise<boolean> {
    return this.db.withGlobalTx(async (tx) => {
      const c = await row<{ id: string; challenge: string; attempts: number }>(
        tx,
        sql`select id, challenge, attempts from auth_challenge where user_id = ${userId} and kind = 'sms_otp' and consumed_at is null and expires_at > now() order by created_at desc limit 1 for update`,
      );
      if (!c || c.attempts >= SMS_MAX_ATTEMPTS) return false;
      if (!safeEqualHex(c.challenge, sha256(code.trim()))) {
        await tx.execute(sql`update auth_challenge set attempts = attempts + 1 where id = ${c.id}`);
        return false;
      }
      await tx.execute(sql`update auth_challenge set consumed_at = now() where id = ${c.id}`);
      return true;
    });
  }

  private async replaceBackupCodes(tx: Parameters<Parameters<DbService['withGlobalTx']>[0]>[0], userId: string): Promise<string[]> {
    const codes = generateBackupCodes(10);
    await tx.execute(sql`delete from user_backup_code where user_id = ${userId}`);
    for (const c of codes) await tx.execute(sql`insert into user_backup_code (user_id, code_hash) values (${userId}, ${hashBackupCode(c)})`);
    return codes;
  }

  /** True if this user must enrol before continuing: the tenant requires 2FA and they have no factor. */
  async mustEnrol(ctx: RequestContext): Promise<boolean> {
    const req = await this.db.withTenantTx(ctx, (tx) => row<{ require_2fa: boolean }>(tx, sql`select require_2fa from tenant_security_settings where tenant_id = ${ctx.tenantId}`));
    if (!req?.require_2fa) return false;
    return !(await this.status(ctx.userId)).enrolled;
  }

  async listPasskeys(userId: string) {
    const r = await this.db.withGlobalTx((tx) => rows<{ id: string; name: string; created_at: string; last_used_at: string | null }>(tx, sql`select id, name, created_at, last_used_at from user_passkey where user_id = ${userId} order by created_at`));
    return r.map((p) => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsedAt: p.last_used_at }));
  }
}
