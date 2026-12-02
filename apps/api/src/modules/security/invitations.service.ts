import { HttpException, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, Tx } from '../../core/db/db.service';
import { RequestContext, systemContext } from '../../core/request-context/request-context';
import { badRequest, conflict, forbidden, notFound } from './errors';
import { Mailer } from './ports';
import { emitEvent, SettingsService } from './settings.service';
import { randomToken, sha256 } from './lib/tokens';

export const INVITE_TTL_DAYS = 30;
/** Per-sender throttle: invitations (and resends) per rolling hour. */
export const INVITE_HOURLY_LIMIT = 20;

type InvitationRow = { id: string; email: string; role_id: string; status: string; expires_at: string; last_sent_at: string; send_count: number; created_at: string; invited_by: string };

const present = (r: InvitationRow) => ({
  id: r.id,
  email: r.email,
  roleId: r.role_id,
  status: r.status === 'pending' && new Date(r.expires_at) < new Date() ? 'expired' : r.status,
  expiresAt: r.expires_at,
  lastSentAt: r.last_sent_at,
  sendCount: r.send_count,
  createdAt: r.created_at,
});

/**
 * Settings > Usage can cap seats (a stock limit on `seats`): members plus open invitations must stay within it.
 * Returns the reason a new person cannot be added, or null when there is room (or no cap).
 */
export async function seatLimitMessage(tx: Tx): Promise<string | null> {
  const lim = await row<{ max: string | null }>(tx, sql`select max(coalesce((select max(o.max_value) from usage_limit_override o where o.limit_id = l.id and o.expires_at > now()), l.max_value)) as max
    from usage_limit l where l.enabled and l.metric = 'seats' and l.kind = 'stock' and l.subject_type = 'tenant'`);
  if (lim?.max === null || lim?.max === undefined) return null;
  const used = await row<{ n: number }>(tx, sql`select ((select count(*) from tenant_member where status = 'active') + (select count(*) from invitation where status = 'pending' and expires_at > now()))::int as n`);
  return (used?.n ?? 0) >= Number(lim.max) ? `Your seat limit of ${Number(lim.max)} is reached; raise it in Settings > Usage to add more people` : null;
}

/** Adds a user to a tenant with a role. Idempotent; reactivates a suspended membership. */
export async function joinTenant(tx: Tx, tenantId: string, userId: string, roleId: string): Promise<string> {
  const m = await row<{ id: string }>(
    tx,
    sql`insert into tenant_member (tenant_id, user_id, status) values (${tenantId}, ${userId}, 'active')
      on conflict (tenant_id, user_id) do update set status = 'active', deactivated_at = null, updated_at = now() returning id`,
  );
  const memberId = m!.id;
  await tx.execute(sql`delete from role_assignment where tenant_id = ${tenantId} and target_type = 'member' and target_id = ${memberId}`);
  await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${tenantId}, ${roleId}, 'member', ${memberId})`);
  const prog = await row<{ id: string }>(tx, sql`select id from programme where tenant_id = ${tenantId} and is_default limit 1`);
  if (prog) {
    await tx.execute(sql`insert into programme_member (tenant_id, programme_id, user_id) values (${tenantId}, ${prog.id}, ${userId}) on conflict do nothing`);
  }
  return memberId;
}

@Injectable()
export class InvitationsService {
  constructor(
    private readonly db: DbService,
    private readonly mailer: Mailer,
    private readonly settings: SettingsService,
  ) {}

  private link(token: string): string {
    return `${process.env.WEB_URL ?? 'http://localhost:3100'}/invite/${token}`;
  }

  async list(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) => rows<InvitationRow>(tx, sql`select * from invitation order by created_at desc limit 500`));
    return r.map(present);
  }

  async create(ctx: RequestContext, input: { email: string; roleId: string }) {
    const email = input.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest('Invalid email', [{ field: 'email', message: 'Invalid email' }]);
    const token = randomToken(32);
    const inv = await this.db.withTenantTx(ctx, async (tx) => {
      await this.throttle(tx, ctx);
      await this.assertSeatFree(tx);
      const role = await row(tx, sql`select 1 as x from role where id = ${input.roleId}`);
      if (!role) throw badRequest('Unknown role', [{ field: 'roleId', message: 'Unknown role' }]);
      const existing = await row(tx, sql`select 1 as x from tenant_member m join "user" u on u.id = m.user_id where lower(u.email) = ${email} and m.status = 'active'`);
      if (existing) throw conflict('That person is already a member');
      // An expired pending invitation must not block a fresh one.
      await tx.execute(sql`update invitation set status = 'expired' where lower(email) = ${email} and status = 'pending' and expires_at < now()`);
      const dup = await row(tx, sql`select 1 as x from invitation where lower(email) = ${email} and status = 'pending'`);
      if (dup) throw conflict('An invitation is already pending for that email; resend it instead');
      const r = await row<InvitationRow>(
        tx,
        sql`insert into invitation (tenant_id, email, role_id, token_hash, invited_by, expires_at)
          values (${ctx.tenantId}, ${email}, ${input.roleId}, ${sha256(token)}, ${ctx.userId}, now() + make_interval(days => ${INVITE_TTL_DAYS})) returning *`,
      );
      await emitEvent(tx, ctx, 'invitation.created', { email, roleId: input.roleId }, r!.id);
      return r!;
    });
    await this.mailer.send({ to: email, subject: 'You have been invited to Kasuwa', text: `Accept your invitation: ${this.link(token)}` });
    return present(inv);
  }

  async resend(ctx: RequestContext, id: string) {
    const token = randomToken(32);
    const inv = await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<InvitationRow>(tx, sql`select * from invitation where id = ${id}`);
      if (!cur) throw notFound('Invitation');
      if (cur.status !== 'pending' && cur.status !== 'expired') throw conflict(`Invitation is ${cur.status}`);
      await this.throttle(tx, ctx);
      const r = await row<InvitationRow>(
        tx,
        sql`update invitation set token_hash = ${sha256(token)}, status = 'pending', last_sent_at = now(), send_count = send_count + 1,
          expires_at = now() + make_interval(days => ${INVITE_TTL_DAYS}) where id = ${id} returning *`,
      );
      return r!;
    });
    await this.mailer.send({ to: inv.email, subject: 'Your Kasuwa invitation', text: `Accept your invitation: ${this.link(token)}` });
    return present(inv);
  }

  async revoke(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update invitation set status = 'revoked' where id = ${id} and status = 'pending' returning id`);
      if (!r) throw notFound('Pending invitation');
      await emitEvent(tx, ctx, 'invitation.revoked', {}, id);
    });
  }

  /** Accepts an emailed invitation as the signed-in user. The user's email must match the invitation. */
  async accept(token: string, userId: string): Promise<{ tenantId: string; memberId: string }> {
    const inv = await this.db.withGlobalTx((tx) =>
      row<{ id: string; tenant_id: string; email: string; role_id: string; status: string; expires_at: string }>(tx, sql`select * from kasuwa_invitation_lookup(${sha256(token)})`),
    );
    // One generic message: do not reveal whether a token ever existed.
    if (!inv || inv.status !== 'pending' || new Date(inv.expires_at) < new Date()) throw badRequest('This invitation is invalid or has expired');
    const ctx = systemContext(inv.tenant_id);
    return this.db.withTenantTx(ctx, async (tx) => {
      const u = await row<{ email: string }>(tx, sql`select email from "user" where id = ${userId}`);
      if (!u || u.email.toLowerCase() !== inv.email.toLowerCase()) throw forbidden('This invitation was sent to a different email address');
      const memberId = await joinTenant(tx, inv.tenant_id, userId, inv.role_id);
      await tx.execute(sql`update invitation set status = 'accepted', accepted_at = now() where id = ${inv.id}`);
      await emitEvent(tx, { ...ctx, userId }, 'invitation.accepted', { memberId }, inv.id);
      return { tenantId: inv.tenant_id, memberId };
    });
  }

  /** Joins through the public invite link (admin must have enabled it). */
  async acceptPublic(token: string, userId: string): Promise<{ tenantId: string; memberId: string }> {
    const hit = await this.db.withGlobalTx((tx) => row<{ tenant_id: string; role_id: string }>(tx, sql`select * from kasuwa_public_invite_lookup(${token})`));
    if (!hit) throw badRequest('This invite link is invalid or has been turned off');
    const ctx = systemContext(hit.tenant_id);
    const memberId = await this.db.withTenantTx(ctx, async (tx) => {
      await this.assertSeatFree(tx);
      const id = await joinTenant(tx, hit.tenant_id, userId, hit.role_id);
      await emitEvent(tx, { ...ctx, userId }, 'member.joined_via_link', { memberId: id }, id);
      return id;
    });
    return { tenantId: hit.tenant_id, memberId };
  }

  async setPublicLink(ctx: RequestContext, enabled: boolean, roleId?: string): Promise<{ enabled: boolean; token: string | null }> {
    if (enabled && !roleId) {
      const s = await this.settings.get(ctx);
      if (!s.publicInviteRoleId) throw badRequest('Choose the role new people get', [{ field: 'roleId', message: 'Required' }]);
    }
    const token = enabled ? await this.settings.rotatePublicInviteToken(ctx) : null;
    await this.settings.update(ctx, { publicInviteEnabled: enabled, ...(roleId ? { publicInviteRoleId: roleId } : {}) });
    return { enabled, token };
  }

  private async assertSeatFree(tx: Tx): Promise<void> {
    const msg = await seatLimitMessage(tx);
    if (msg) throw conflict(msg);
  }

  private async throttle(tx: Tx, ctx: RequestContext): Promise<void> {
    const r = await row<{ n: number }>(tx, sql`select count(*)::int as n from invitation where invited_by = ${ctx.userId} and last_sent_at > now() - interval '1 hour'`);
    if ((r?.n ?? 0) >= INVITE_HOURLY_LIMIT) throw new HttpException('Too many invitations sent; try again later', 429);
  }
}
