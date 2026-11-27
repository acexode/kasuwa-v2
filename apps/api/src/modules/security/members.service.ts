import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows, Tx } from '../../core/db/db.service';
import { RequestContext } from '../../core/request-context/request-context';
import { badRequest, conflict, notFound } from './errors';
import { emitEvent } from './settings.service';

type MemberRow = {
  id: string;
  user_id: string;
  email: string;
  name: string;
  status: string;
  joined_at: string;
  attributes: Record<string, unknown>;
  role_ids: string[] | null;
};

const presentMember = (m: MemberRow) => ({
  id: m.id,
  userId: m.user_id,
  email: m.email,
  name: m.name,
  status: m.status,
  joinedAt: m.joined_at,
  attributes: m.attributes,
  roleIds: m.role_ids ?? [],
});

@Injectable()
export class MembersService {
  constructor(private readonly db: DbService) {}

  async list(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) =>
      rows<MemberRow>(
        tx,
        sql`select m.id, m.user_id, u.email, u.name, m.status, m.joined_at, m.attributes,
              (select array_agg(ra.role_id) from role_assignment ra where ra.target_type = 'member' and ra.target_id = m.id) as role_ids
            from tenant_member m join "user" u on u.id = m.user_id order by u.name, u.email`,
      ),
    );
    return r.map(presentMember);
  }

  /** Id, name and email of active members: enough to pick an owner, readable by every member (no admin flag). */
  async directory(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) =>
      rows<{ id: string; email: string; name: string | null }>(tx, sql`select m.id, u.email, u.name from tenant_member m join "user" u on u.id = m.user_id where m.status = 'active' order by u.name, u.email`),
    );
    return r.map((m) => ({ id: m.id, name: m.name ?? m.email, email: m.email }));
  }

  async setRole(ctx: RequestContext, memberId: string, roleId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      await this.requireMember(tx, memberId);
      const role = await row(tx, sql`select 1 as x from role where id = ${roleId}`);
      if (!role) throw badRequest('Unknown role', [{ field: 'roleId', message: 'Unknown role' }]);
      await this.assertNotLastAdmin(tx, ctx, memberId, roleId);
      await tx.execute(sql`delete from role_assignment where target_type = 'member' and target_id = ${memberId}`);
      await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${ctx.tenantId}, ${roleId}, 'member', ${memberId})`);
      await emitEvent(tx, ctx, 'member.role_changed', { roleId }, memberId);
    });
  }

  async setAttributes(ctx: RequestContext, memberId: string, attributes: Record<string, string | number | boolean>): Promise<void> {
    for (const k of Object.keys(attributes)) if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) throw badRequest(`Invalid attribute name "${k}"`);
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update tenant_member set attributes = ${JSON.stringify(attributes)}::jsonb, updated_at = now() where id = ${memberId} returning id`);
      if (!r) throw notFound('Member');
    });
  }

  async deactivate(ctx: RequestContext, memberId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const m = await this.requireMember(tx, memberId);
      await this.assertNotLastAdmin(tx, ctx, memberId, null);
      await tx.execute(sql`update tenant_member set status = 'suspended', deactivated_at = now(), updated_at = now() where id = ${memberId}`);
      // Sign them out of this workspace everywhere.
      await tx.execute(sql`update session set revoked_at = now(), revoke_reason = 'member_deactivated' where user_id = ${m.user_id} and scope_tenant_id = ${ctx.tenantId} and revoked_at is null`);
      await emitEvent(tx, ctx, 'member.deactivated', {}, memberId);
    });
  }

  async reactivate(ctx: RequestContext, memberId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update tenant_member set status = 'active', deactivated_at = null, updated_at = now() where id = ${memberId} returning id`);
      if (!r) throw notFound('Member');
      await emitEvent(tx, ctx, 'member.reactivated', {}, memberId);
    });
  }

  async remove(ctx: RequestContext, memberId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const m = await this.requireMember(tx, memberId);
      if (memberId === ctx.memberId) throw conflict('You cannot remove yourself');
      await this.assertNotLastAdmin(tx, ctx, memberId, null);
      await tx.execute(sql`delete from role_assignment where target_type = 'member' and target_id = ${memberId}`);
      await tx.execute(sql`delete from programme_member where user_id = ${m.user_id}`);
      await tx.execute(sql`delete from team_member where user_id = ${m.user_id}`);
      await tx.execute(sql`delete from permission_set_assignment where member_id = ${memberId}`);
      await tx.execute(sql`delete from tenant_member where id = ${memberId}`);
      await tx.execute(sql`update session set revoked_at = now(), revoke_reason = 'member_removed' where user_id = ${m.user_id} and scope_tenant_id = ${ctx.tenantId} and revoked_at is null`);
      await emitEvent(tx, ctx, 'member.removed', { userId: m.user_id }, memberId);
    });
  }

  // --- programme membership and skills ------------------------------------
  async listProgrammeMembers(ctx: RequestContext, programmeId: string) {
    return this.db.withTenantTx(ctx, (tx) =>
      rows<{ user_id: string; skills: string[] }>(tx, sql`select user_id, skills from programme_member where programme_id = ${programmeId}`).then((r) => r.map((x) => ({ userId: x.user_id, skills: x.skills }))),
    );
  }

  async setProgrammeMembership(ctx: RequestContext, programmeId: string, userId: string, skills: string[]): Promise<void> {
    const clean = [...new Set(skills.map((s) => s.trim().toLowerCase()).filter(Boolean))].slice(0, 50);
    await this.db.withTenantTx(ctx, async (tx) => {
      const prog = await row(tx, sql`select 1 as x from programme where id = ${programmeId}`);
      const member = await row(tx, sql`select 1 as x from tenant_member where user_id = ${userId}`);
      if (!prog || !member) throw notFound('Programme or member');
      await tx.execute(sql`insert into programme_member (tenant_id, programme_id, user_id, skills) values (${ctx.tenantId}, ${programmeId}, ${userId}, ${`{${clean.map((s) => `"${s.replace(/(["\\])/g, '\\$1')}"`).join(',')}}`}::text[])
        on conflict (programme_id, user_id) do update set skills = excluded.skills`);
    });
  }

  async removeFromProgramme(ctx: RequestContext, programmeId: string, userId: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from programme_member where programme_id = ${programmeId} and user_id = ${userId}`));
  }

  // --- teams -----------------------------------------------------------------
  async listTeams(ctx: RequestContext) {
    return this.db.withTenantTx(ctx, (tx) =>
      rows<{ id: string; name: string; programme_id: string | null; member_count: number }>(
        tx,
        sql`select t.id, t.name, t.programme_id, (select count(*)::int from team_member tm where tm.team_id = t.id) as member_count from team t order by t.name`,
      ).then((r) => r.map((t) => ({ id: t.id, name: t.name, programmeId: t.programme_id, memberCount: t.member_count }))),
    );
  }

  async createTeam(ctx: RequestContext, input: { name: string; programmeId?: string | null }) {
    const name = input.name.trim();
    if (!name) throw badRequest('Name is required', [{ field: 'name', message: 'Required' }]);
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<{ id: string }>(tx, sql`insert into team (tenant_id, name, programme_id) values (${ctx.tenantId}, ${name}, ${input.programmeId ?? null}) returning id`);
      return { id: r!.id, name, programmeId: input.programmeId ?? null };
    });
  }

  async updateTeam(ctx: RequestContext, id: string, input: { name?: string; programmeId?: string | null }): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update team set name = coalesce(${input.name?.trim() ?? null}, name), programme_id = case when ${input.programmeId !== undefined} then ${input.programmeId ?? null}::uuid else programme_id end, updated_at = now() where id = ${id} returning id`);
      if (!r) throw notFound('Team');
    });
  }

  async deleteTeam(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`delete from team where id = ${id} returning id`);
      if (!r) throw notFound('Team');
      // Shares granted to the team die with it.
      await tx.execute(sql`delete from record_share where grantee_type = 'team' and grantee_id = ${id}`);
    });
  }

  async listTeamMembers(ctx: RequestContext, teamId: string) {
    return this.db.withTenantTx(ctx, (tx) =>
      rows<{ user_id: string; role: string }>(tx, sql`select user_id, role from team_member where team_id = ${teamId}`).then((r) => r.map((x) => ({ userId: x.user_id, role: x.role }))),
    );
  }

  async setTeamMember(ctx: RequestContext, teamId: string, userId: string, role: 'member' | 'lead' = 'member'): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const t = await row(tx, sql`select 1 as x from team where id = ${teamId}`);
      const m = await row(tx, sql`select 1 as x from tenant_member where user_id = ${userId}`);
      if (!t || !m) throw notFound('Team or member');
      await tx.execute(sql`insert into team_member (tenant_id, team_id, user_id, role) values (${ctx.tenantId}, ${teamId}, ${userId}, ${role}) on conflict (team_id, user_id) do update set role = excluded.role`);
    });
  }

  async removeTeamMember(ctx: RequestContext, teamId: string, userId: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from team_member where team_id = ${teamId} and user_id = ${userId}`));
  }

  // --- helpers -----------------------------------------------------------------
  private async requireMember(tx: Tx, memberId: string): Promise<{ user_id: string; status: string }> {
    const m = await row<{ user_id: string; status: string }>(tx, sql`select user_id, status from tenant_member where id = ${memberId}`);
    if (!m) throw notFound('Member');
    return m;
  }

  /** A workspace must always keep at least one active member whose role can change settings. */
  private async assertNotLastAdmin(tx: Tx, _ctx: RequestContext, memberId: string, newRoleId: string | null): Promise<void> {
    const isAdminNow = await row(
      tx,
      sql`select 1 as x from role_assignment ra join role r on r.id = ra.role_id where ra.target_type = 'member' and ra.target_id = ${memberId} and r.can_update_settings`,
    );
    if (!isAdminNow) return;
    if (newRoleId) {
      const stays = await row(tx, sql`select 1 as x from role where id = ${newRoleId} and can_update_settings`);
      if (stays) return;
    }
    const others = await row(
      tx,
      sql`select 1 as x from role_assignment ra join role r on r.id = ra.role_id join tenant_member m on m.id = ra.target_id
          where ra.target_type = 'member' and r.can_update_settings and m.status = 'active' and m.id <> ${memberId} limit 1`,
    );
    if (!others) throw conflict('The workspace needs at least one active admin');
  }
}
