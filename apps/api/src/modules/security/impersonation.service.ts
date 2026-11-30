import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { AuthService, type ClientMeta } from '../../core/auth/auth.service';
import { DbService, row, rows } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest, forbidden, notFound } from './errors';
import { emitEvent, SettingsService } from './settings.service';

export const IMPERSONATION_MAX_MINUTES = 60;
export const IMPERSONATION_DEFAULT_MINUTES = 30;

/** Claims the auth service must embed in the JWT so every request is marked as impersonated. */
export type ImpersonationClaims = { sub: string; imp: { id: string; by: string; exp: number } };

@Injectable()
export class ImpersonationService {
  constructor(
    private readonly db: DbService,
    private readonly settings: SettingsService,
    private readonly auth: AuthService,
  ) {}

  /**
   * Starts the impersonation record and issues a real session for the target, marked with the impersonator and an
   * expiry. TenantPolicyInterceptor rejects it once `impersonation_expires_at` passes and tags responses with
   * `X-Kasuwa-Impersonating`. The tokens belong to the target user: the client swaps them in for the duration.
   */
  async startSession(ctx: RequestContext, input: { targetMemberId: string; reason: string; minutes?: number }, meta: ClientMeta) {
    const started = await this.start(ctx, input);
    const targetUserId = started.claims.sub;
    const tokens = await this.auth.createSession(targetUserId, meta);
    await this.db.withTenantTx(ctx, (tx) =>
      tx.execute(sql`update session set scope_tenant_id = ${ctx.tenantId}, impersonator_user_id = ${ctx.userId}, impersonation_expires_at = ${started.expiresAt}, auth_method = 'impersonation'
        where user_id = ${targetUserId} and refresh_token_hash = (select refresh_token_hash from session where user_id = ${targetUserId} order by created_at desc limit 1)`),
    );
    return { id: started.id, expiresAt: started.expiresAt, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresIn: tokens.expiresIn };
  }

  /**
   * Starts a time-boxed session acting as another member. Requirements: the workspace has switched the feature on,
   * the caller holds IMPERSONATE, the target is not themselves or another impersonator, and, unless the caller has
   * IMPERSONATE_ACROSS_PROGRAMMES, the target shares a programme with the caller.
   */
  async start(ctx: RequestContext, input: { targetMemberId: string; reason: string; minutes?: number }) {
    if (!ctx.permissionFlags.has(PermissionFlag.IMPERSONATE)) throw forbidden('Missing IMPERSONATE permission');
    if (ctx.actor.type !== 'user') throw forbidden('Only a signed-in user can impersonate');
    const reason = input.reason?.trim();
    if (!reason || reason.length < 5) throw badRequest('Give a reason (at least 5 characters)', [{ field: 'reason', message: 'Required' }]);
    const minutes = Math.min(Math.max(input.minutes ?? IMPERSONATION_DEFAULT_MINUTES, 1), IMPERSONATION_MAX_MINUTES);

    return this.db.withTenantTx(ctx, async (tx) => {
      const s = await this.settings.load(tx, ctx.tenantId);
      if (!s.impersonationEnabled) throw forbidden('Impersonation is turned off for this workspace');
      const target = await row<{ id: string; user_id: string; status: string }>(tx, sql`select id, user_id, status from tenant_member where id = ${input.targetMemberId}`);
      if (!target) throw notFound('Member');
      if (target.status !== 'active') throw badRequest('That member is not active');
      if (target.user_id === ctx.userId) throw badRequest('You cannot impersonate yourself');
      const privileged = await row(
        tx,
        sql`select 1 as x from role_assignment ra join role_permission_flag f on f.role_id = ra.role_id
            where ra.target_type = 'member' and ra.target_id = ${target.id} and f.flag in (${PermissionFlag.IMPERSONATE}, ${PermissionFlag.SECURITY})`,
      );
      if (privileged) throw forbidden('Members who can manage security or impersonate cannot be impersonated');
      if (ctx.programmeIds !== '*' && !ctx.permissionFlags.has(PermissionFlag.IMPERSONATE_ACROSS_PROGRAMMES)) {
        const shared = await row(tx, sql`select 1 as x from programme_member where user_id = ${target.user_id} and programme_id = any (${`{${ctx.programmeIds.join(',')}}`}::uuid[])`);
        if (!shared) throw forbidden('You can only impersonate members of your own programmes');
      }
      const r = await row<{ id: string; expires_at: string }>(
        tx,
        sql`insert into impersonation_session (tenant_id, impersonator_user_id, target_user_id, reason, expires_at)
          values (${ctx.tenantId}, ${ctx.userId}, ${target.user_id}, ${reason}, now() + make_interval(mins => ${minutes})) returning id, expires_at`,
      );
      await emitEvent(tx, ctx, 'impersonation.started', { targetUserId: target.user_id, targetMemberId: target.id, reason, expiresAt: r!.expires_at }, r!.id);
      const exp = Math.floor(new Date(r!.expires_at).getTime() / 1000);
      const claims: ImpersonationClaims = { sub: target.user_id, imp: { id: r!.id, by: ctx.userId, exp } };
      return { id: r!.id, expiresAt: r!.expires_at, claims };
    });
  }

  async end(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ impersonator_user_id: string; target_user_id: string }>(
        tx,
        sql`update impersonation_session set ended_at = now() where id = ${id} and ended_at is null returning impersonator_user_id, target_user_id`,
      );
      if (!r) throw notFound('Impersonation session');
      await tx.execute(sql`update session set revoked_at = now(), revoke_reason = 'impersonation_ended' where impersonator_user_id = ${r.impersonator_user_id} and user_id = ${r.target_user_id} and revoked_at is null`);
      await emitEvent(tx, ctx, 'impersonation.ended', {}, id);
    });
  }

  /** Per-request check for tokens carrying an `imp` claim. */
  async isActive(ctx: RequestContext, id: string): Promise<boolean> {
    const r = await this.db.withTenantTx(ctx, (tx) => row(tx, sql`select 1 as x from impersonation_session where id = ${id} and ended_at is null and expires_at > now()`));
    return !!r;
  }

  async list(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) => rows(tx, sql`select id, impersonator_user_id, target_user_id, reason, started_at, expires_at, ended_at from impersonation_session order by started_at desc limit 200`));
  }
}
