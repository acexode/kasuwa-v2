import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { RequestContext, systemContext } from '../../core/request-context/request-context';
import { badRequest, conflict, notFound } from './errors';
import { joinTenant, seatLimitMessage } from './invitations.service';
import { randomToken, sha256 } from './lib/tokens';
import { Mailer } from './ports';
import { emitEvent } from './settings.service';

// Public mailbox providers can never be approved: that would let anyone join.
const FREE_MAIL = new Set(['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'proton.me', 'protonmail.com', 'aol.com', 'live.com', 'yahoo.co.uk']);

@Injectable()
export class ApprovedDomainsService {
  constructor(
    private readonly db: DbService,
    private readonly mailer: Mailer,
  ) {}

  async list(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) => rows<{ id: string; domain: string; verified_at: string | null; default_role_id: string | null }>(tx, sql`select id, domain, verified_at, default_role_id from approved_access_domain order by domain`));
    return r.map((d) => ({ id: d.id, domain: d.domain, verified: !!d.verified_at, defaultRoleId: d.default_role_id }));
  }

  /** Emails a verification token to the requesting admin, who must own an address on that domain. */
  async add(ctx: RequestContext, input: { domain: string; defaultRoleId: string }) {
    const domain = input.domain.trim().toLowerCase().replace(/^@/, '');
    if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) throw badRequest('Invalid domain', [{ field: 'domain', message: 'Invalid domain' }]);
    if (FREE_MAIL.has(domain)) throw badRequest('Public email providers cannot be approved', [{ field: 'domain', message: 'Public email provider' }]);
    const token = randomToken(24);
    const { id, email } = await this.db.withTenantTx(ctx, async (tx) => {
      const u = await row<{ email: string }>(tx, sql`select email from "user" where id = ${ctx.userId}`);
      if (!u?.email.toLowerCase().endsWith(`@${domain}`)) throw badRequest('Verification is sent to your own address, so you need an email on that domain');
      const role = await row(tx, sql`select 1 as x from role where id = ${input.defaultRoleId}`);
      if (!role) throw badRequest('Unknown role', [{ field: 'defaultRoleId', message: 'Unknown role' }]);
      // A domain verified by another tenant cannot be claimed twice (the auto-join lookup would be ambiguous).
      const taken = await row(tx, sql`select 1 as x from kasuwa_approved_domain_lookup(${domain})`);
      if (taken) throw conflict('That domain is already approved');
      const r = await row<{ id: string }>(
        tx,
        sql`insert into approved_access_domain (tenant_id, domain, verification_token_hash, default_role_id) values (${ctx.tenantId}, ${domain}, ${sha256(token)}, ${input.defaultRoleId})
          on conflict (tenant_id, domain) do update set verification_token_hash = excluded.verification_token_hash, default_role_id = excluded.default_role_id returning id`,
      );
      return { id: r!.id, email: u.email };
    });
    await this.mailer.send({ to: email, subject: `Verify ${domain} for Kasuwa`, text: `Verification code: ${token}` });
    return { id, domain, verified: false };
  }

  async verify(ctx: RequestContext, id: string, token: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update approved_access_domain set verified_at = now() where id = ${id} and verified_at is null and verification_token_hash = ${sha256(token)} returning id`);
      if (!r) throw badRequest('Invalid verification code');
      await emitEvent(tx, ctx, 'approved_domain.verified', {}, id);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`delete from approved_access_domain where id = ${id} returning id`);
      if (!r) throw notFound('Domain');
    });
  }

  /**
   * Called by the auth flow after sign-up / verified login: joins the user to the tenant whose verified domain
   * matches their email. Only for users with a verified email. Returns the tenant joined, if any.
   */
  async autoJoin(userId: string, email: string): Promise<{ tenantId: string } | null> {
    const domain = email.split('@')[1]?.toLowerCase();
    if (!domain) return null;
    const hit = await this.db.withGlobalTx((tx) => row<{ tenant_id: string; default_role_id: string | null }>(tx, sql`select * from kasuwa_approved_domain_lookup(${domain})`));
    if (!hit?.default_role_id) return null;
    const ctx = systemContext(hit.tenant_id);
    const joined = await this.db.withTenantTx(ctx, async (tx) => {
      const verified = await row(tx, sql`select 1 as x from "user" where id = ${userId} and email_verified_at is not null`);
      if (!verified) return false;
      const exists = await row(tx, sql`select 1 as x from tenant_member where user_id = ${userId}`);
      if (exists) return false;
      // Joining by email domain is a direct add: it stops at the seat limit like an invitation does.
      if (await seatLimitMessage(tx)) return false;
      const memberId = await joinTenant(tx, hit.tenant_id, userId, hit.default_role_id!);
      await emitEvent(tx, { ...ctx, userId }, 'member.joined_via_domain', { memberId, domain }, memberId);
      return true;
    });
    return joined ? { tenantId: hit.tenant_id } : null;
  }
}
