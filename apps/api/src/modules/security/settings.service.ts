import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DbService, row, Tx } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest } from './errors';
import { InvalidCidrError, isIpAllowed, normaliseAllowlist } from './lib/ip-allowlist';
import { invalidateTenantPolicy } from './lib/policy-cache';
import { PasswordPolicy } from './lib/password-policy';
import { randomToken } from './lib/tokens';

export const SecuritySettingsPatch = z
  .object({
    require2fa: z.boolean(),
    sessionIdleTimeoutMinutes: z.number().int().positive().nullable(),
    sessionAbsoluteLifetimeHours: z.number().int().positive().nullable(),
    passwordMinLength: z.number().int().min(8).max(128),
    passwordRequireUpper: z.boolean(),
    passwordRequireLower: z.boolean(),
    passwordRequireDigit: z.boolean(),
    passwordRequireSymbol: z.boolean(),
    passwordHistoryCount: z.number().int().min(0).max(24),
    passwordExpiryDays: z.number().int().positive().nullable(),
    ipAllowlist: z.array(z.string().min(1).max(64)).max(200),
    ipBypassMemberIds: z.array(z.string().uuid()).max(50),
    publicInviteEnabled: z.boolean(),
    publicInviteRoleId: z.string().uuid().nullable(),
    impersonationEnabled: z.boolean(),
    ssoRequired: z.boolean(),
  })
  .partial()
  .strict();
export type SecuritySettingsPatch = z.infer<typeof SecuritySettingsPatch>;

type Row = {
  require_2fa: boolean;
  session_idle_timeout_minutes: number | null;
  session_absolute_lifetime_hours: number | null;
  password_min_length: number;
  password_require_upper: boolean;
  password_require_lower: boolean;
  password_require_digit: boolean;
  password_require_symbol: boolean;
  password_history_count: number;
  password_expiry_days: number | null;
  ip_allowlist: string[];
  ip_bypass_member_ids: string[];
  public_invite_enabled: boolean;
  public_invite_token: string | null;
  public_invite_role_id: string | null;
  impersonation_enabled: boolean;
  sso_required: boolean;
};

export type SecuritySettings = {
  require2fa: boolean;
  sessionIdleTimeoutMinutes: number | null;
  sessionAbsoluteLifetimeHours: number | null;
  passwordPolicy: PasswordPolicy;
  ipAllowlist: string[];
  ipBypassMemberIds: string[];
  publicInviteEnabled: boolean;
  publicInviteRoleId: string | null;
  impersonationEnabled: boolean;
  ssoRequired: boolean;
};

const COLUMNS: Record<keyof SecuritySettingsPatch, string> = {
  require2fa: 'require_2fa',
  sessionIdleTimeoutMinutes: 'session_idle_timeout_minutes',
  sessionAbsoluteLifetimeHours: 'session_absolute_lifetime_hours',
  passwordMinLength: 'password_min_length',
  passwordRequireUpper: 'password_require_upper',
  passwordRequireLower: 'password_require_lower',
  passwordRequireDigit: 'password_require_digit',
  passwordRequireSymbol: 'password_require_symbol',
  passwordHistoryCount: 'password_history_count',
  passwordExpiryDays: 'password_expiry_days',
  ipAllowlist: 'ip_allowlist',
  ipBypassMemberIds: 'ip_bypass_member_ids',
  publicInviteEnabled: 'public_invite_enabled',
  publicInviteRoleId: 'public_invite_role_id',
  impersonationEnabled: 'impersonation_enabled',
  ssoRequired: 'sso_required',
};

export function toSettings(r: Row): SecuritySettings {
  return {
    require2fa: r.require_2fa,
    sessionIdleTimeoutMinutes: r.session_idle_timeout_minutes,
    sessionAbsoluteLifetimeHours: r.session_absolute_lifetime_hours,
    passwordPolicy: {
      minLength: r.password_min_length,
      requireUpper: r.password_require_upper,
      requireLower: r.password_require_lower,
      requireDigit: r.password_require_digit,
      requireSymbol: r.password_require_symbol,
      historyCount: r.password_history_count,
      expiryDays: r.password_expiry_days,
    },
    ipAllowlist: r.ip_allowlist,
    ipBypassMemberIds: r.ip_bypass_member_ids,
    publicInviteEnabled: r.public_invite_enabled,
    publicInviteRoleId: r.public_invite_role_id,
    impersonationEnabled: r.impersonation_enabled,
    ssoRequired: r.sso_required,
  };
}

/** Writes an outbox event in the caller's transaction (docs/ARCHITECTURE.md section 8). */
export async function emitEvent(tx: Tx, ctx: RequestContext, type: string, payload: Record<string, unknown>, recordId: string | null = null): Promise<void> {
  await tx.execute(sql`insert into outbox_event (id, tenant_id, type, object, record_id, payload, actor)
    values (${randomUUID()}, ${ctx.tenantId}, ${type}, null, ${recordId}, ${JSON.stringify(payload)}::jsonb, ${JSON.stringify(ctx.actor)}::jsonb)`);
}

@Injectable()
export class SettingsService {
  constructor(private readonly db: DbService) {}

  async get(ctx: RequestContext): Promise<SecuritySettings> {
    return this.db.withTenantTx(ctx, (tx) => this.load(tx, ctx.tenantId));
  }

  async load(tx: Tx, tenantId: string): Promise<SecuritySettings> {
    await tx.execute(sql`insert into tenant_security_settings (tenant_id) values (${tenantId}) on conflict do nothing`);
    const r = await row<Row>(tx, sql`select * from tenant_security_settings where tenant_id = ${tenantId}`);
    return toSettings(r!);
  }

  async update(ctx: RequestContext, input: unknown, callerIp?: string): Promise<SecuritySettings> {
    const parsed = SecuritySettingsPatch.safeParse(input);
    if (!parsed.success) throw badRequest('Invalid settings', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const patch: Record<string, unknown> = { ...parsed.data };
    if (patch.ipAllowlist) {
      try {
        patch.ipAllowlist = normaliseAllowlist(patch.ipAllowlist as string[]);
      } catch (e) {
        if (e instanceof InvalidCidrError) throw badRequest(e.message, [{ field: 'ipAllowlist', message: e.message }]);
        throw e;
      }
    }
    return this.db.withTenantTx(ctx, async (tx) => {
      const current = await this.load(tx, ctx.tenantId);
      const nextList = (patch.ipAllowlist as string[] | undefined) ?? current.ipAllowlist;
      const nextBypass = (patch.ipBypassMemberIds as string[] | undefined) ?? current.ipBypassMemberIds;
      // Safety rail against self-lockout: the caller must stay inside the list or be on the bypass list.
      if (patch.ipAllowlist !== undefined && nextList.length > 0 && ctx.memberId && !nextBypass.includes(ctx.memberId)) {
        if (callerIp && !isIpAllowed(nextList, callerIp)) throw badRequest('This change would lock you out: add your own IP or put yourself on the bypass list.');
      }
      const entries = Object.entries(patch);
      if (entries.length > 0) {
        const sets = entries.map(([k, v]) => {
          const col = COLUMNS[k as keyof SecuritySettingsPatch];
          if (k === 'ipAllowlist' || k === 'ipBypassMemberIds') return sql`${sql.raw(col)} = ${`{${(v as string[]).join(',')}}`}::${sql.raw(k === 'ipAllowlist' ? 'text[]' : 'uuid[]')}`;
          return sql`${sql.raw(col)} = ${v}`;
        });
        await tx.execute(sql`update tenant_security_settings set ${sql.join(sets, sql`, `)}, updated_at = now() where tenant_id = ${ctx.tenantId}`);
      }
      await emitEvent(tx, ctx, 'security.settings.updated', { changed: Object.keys(patch) });
      const next = await this.load(tx, ctx.tenantId);
      invalidateTenantPolicy(ctx.tenantId);
      return next;
    });
  }

  /** Rotating the token invalidates the previous public invite link. */
  async rotatePublicInviteToken(ctx: RequestContext): Promise<string> {
    const token = randomToken(24);
    await this.db.withTenantTx(ctx, async (tx) => {
      await this.load(tx, ctx.tenantId);
      await tx.execute(sql`update tenant_security_settings set public_invite_token = ${token} where tenant_id = ${ctx.tenantId}`);
    });
    return token;
  }
}
