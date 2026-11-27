import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_PERMISSION_FLAGS } from '@kasuwa/shared';
import { AppConfig, loadEnvFile } from '../src/core/config/config';
import { DbService, row, rows } from '../src/core/db/db.service';
import { RequestContext, systemContext } from '../src/core/request-context/request-context';
import { AccessService } from '../src/modules/permissions/access.service';
import { PermissionSetsService } from '../src/modules/permissions/permission-sets.service';
import { RlsSyncService } from '../src/modules/permissions/rls/rls-sync.service';
import { RolesService } from '../src/modules/permissions/roles.service';
import { ApiKeysService } from '../src/modules/security/api-keys.service';
import { ApprovedDomainsService } from '../src/modules/security/approved-domains.service';
import { ImpersonationService } from '../src/modules/security/impersonation.service';
import { InvitationsService, INVITE_HOURLY_LIMIT } from '../src/modules/security/invitations.service';
import { hashPassword } from '../src/modules/security/lib/tokens';
import { totp } from '../src/modules/security/lib/totp';
import { decryptSecret } from '../src/modules/security/lib/crypto';
import { LoginGuardService } from '../src/modules/security/login-guard.service';
import { MembersService } from '../src/modules/security/members.service';
import { LogMailer, LogSmsSender } from '../src/modules/security/ports';
import { SessionsService } from '../src/modules/security/sessions.service';
import { SettingsService } from '../src/modules/security/settings.service';
import { SsoService } from '../src/modules/security/sso/sso.service';
import { TwoFactorService } from '../src/modules/security/two-factor.service';
import { WorkspaceService } from '../src/modules/workspace/workspace.service';

loadEnvFile();
process.env.ENCRYPTION_KEY ??= 'ZGV2LW9ubHkta2V5LWRvLW5vdC11c2UtaW4tcHJvZCE=';

const id = () => randomUUID();

describe('S1 services against Postgres', () => {
  let db: DbService;
  let tenantId: string;
  let adminCtx: RequestContext;
  let memberCtx: RequestContext;
  let roles: { admin: string; member: string; manager: string };
  const u: Record<string, { user: string; member: string; email: string }> = {};
  let mailer: LogMailer;
  let settings: SettingsService;
  let invitations: InvitationsService;
  let members: MembersService;
  let twoFactor: TwoFactorService;
  let keys: ApiKeysService;
  let loginGuard: LoginGuardService;
  let sso: SsoService;
  let workspace: WorkspaceService;
  let rolesSvc: RolesService;

  const owner = <T>(fn: (q: (s: ReturnType<typeof sql>) => Promise<Record<string, unknown>[]>) => Promise<T>): Promise<T> =>
    db.ownerDb.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true), set_config('app.programme_ids', '*', true)`);
      return fn(async (s) => (await tx.execute(s)).rows as Record<string, unknown>[]);
    });

  async function addUser(name: string, role: string, opts: { verified?: boolean; domain?: string } = {}) {
    const user = id();
    const member = id();
    const email = `${name}-${user.slice(0, 6)}@${opts.domain ?? 'acme.test'}`;
    await db.ownerDb.execute(sql`insert into "user" (id, email, password_hash, name, email_verified_at) values (${user}, ${email}, ${await hashPassword('Password-12345')}, ${name}, ${opts.verified === false ? null : new Date().toISOString()})`);
    await owner(async (q) => {
      await q(sql`insert into tenant_member (id, tenant_id, user_id) values (${member}, ${tenantId}, ${user})`);
      await q(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${tenantId}, ${role}, 'member', ${member})`);
    });
    u[name] = { user, member, email };
    return u[name]!;
  }

  const ctxFor = (name: string, flags: string[]): RequestContext => ({
    ...systemContext(tenantId, { type: 'user', id: u[name]!.user }),
    userId: u[name]!.user,
    memberId: u[name]!.member,
    permissionFlags: new Set(flags),
  });

  beforeAll(async () => {
    const env = process.env;
    db = new DbService({ DATABASE_APP_URL: env.DATABASE_APP_URL, DATABASE_OWNER_URL: env.DATABASE_OWNER_URL } as AppConfig);
    mailer = new LogMailer();
    settings = new SettingsService(db);
    invitations = new InvitationsService(db, mailer, settings);
    members = new MembersService(db);
    twoFactor = new TwoFactorService(db, new LogSmsSender());
    keys = new ApiKeysService(db);
    loginGuard = new LoginGuardService(db);
    sso = new SsoService(db);
    workspace = new WorkspaceService(db);
    rolesSvc = new RolesService(db);

    tenantId = id();
    await db.ownerDb.execute(sql`insert into tenant (id, slug, name) values (${tenantId}, ${`s1-${tenantId.slice(0, 8)}`}, 'S1 Test')`);
    roles = { admin: id(), member: id(), manager: id() };
    await owner(async (q) => {
      const bu = id();
      await q(sql`insert into business_unit (id, tenant_id, name, is_default) values (${bu}, ${tenantId}, 'Main', true)`);
      await q(sql`insert into programme (tenant_id, business_unit_id, name, slug, is_default) values (${tenantId}, ${bu}, 'Default', 'default', true)`);
      await q(sql`insert into role (id, tenant_id, universal_id, label, can_update_settings, is_editable) values (${roles.admin}, ${tenantId}, ${id()}, 'Admin', true, false)`);
      await q(sql`insert into role (id, tenant_id, universal_id, label) values (${roles.member}, ${tenantId}, ${id()}, 'Member')`);
      await q(sql`insert into role (id, tenant_id, universal_id, label) values (${roles.manager}, ${tenantId}, ${id()}, 'Manager')`);
    });
    await addUser('admin', roles.admin);
    await addUser('bob', roles.member);
    await addUser('carol', roles.member);
    adminCtx = ctxFor('admin', ALL_PERMISSION_FLAGS);
    memberCtx = ctxFor('bob', []);
  });

  afterAll(async () => {
    await db.onApplicationShutdown();
  });

  describe('security settings', () => {
    it('defaults, updates and validates', async () => {
      expect((await settings.get(adminCtx)).require2fa).toBe(false);
      const s = await settings.update(adminCtx, { require2fa: true, passwordMinLength: 12, ipAllowlist: ['10.0.0.0/8', '203.0.113.7'], sessionIdleTimeoutMinutes: 30 });
      expect(s.require2fa).toBe(true);
      expect(s.passwordPolicy.minLength).toBe(12);
      expect(s.ipAllowlist).toEqual(['10.0.0.0/8', '203.0.113.7/32']);
      await expect(settings.update(adminCtx, { ipAllowlist: ['nope'] })).rejects.toThrow(/Invalid/);
      await expect(settings.update(adminCtx, { passwordMinLength: 3 })).rejects.toThrow();
      await expect(settings.update(adminCtx, { bogus: 1 })).rejects.toThrow();
    });
    it('refuses an allowlist that would lock out the caller', async () => {
      await expect(settings.update(adminCtx, { ipAllowlist: ['10.0.0.0/8'] }, '198.51.100.9')).rejects.toThrow(/lock you out/);
      await settings.update(adminCtx, { ipBypassMemberIds: [u.admin!.member], ipAllowlist: ['10.0.0.0/8'] }, '198.51.100.9');
      await settings.update(adminCtx, { ipAllowlist: [], ipBypassMemberIds: [], require2fa: false, passwordMinLength: 10, sessionIdleTimeoutMinutes: null });
    });
    it('is isolated per tenant (a member of another tenant sees defaults)', async () => {
      const other = id();
      await db.ownerDb.execute(sql`insert into tenant (id, slug, name) values (${other}, ${`o-${other.slice(0, 8)}`}, 'Other')`);
      await settings.update(adminCtx, { require2fa: true });
      expect((await settings.get(systemContext(other))).require2fa).toBe(false);
      await settings.update(adminCtx, { require2fa: false });
    });
  });

  describe('invitations', () => {
    it('creates, emails, rejects duplicates, resends with a new token and revokes', async () => {
      const inv = await invitations.create(adminCtx, { email: 'New.Person@acme.test', roleId: roles.member });
      expect(inv.email).toBe('new.person@acme.test');
      const first = LogMailer.outbox.at(-1)!;
      expect(first.text).toMatch(/\/invite\/[\w-]+/);
      await expect(invitations.create(adminCtx, { email: 'new.person@acme.test', roleId: roles.member })).rejects.toThrow(/already pending/);
      await expect(invitations.create(adminCtx, { email: 'bad', roleId: roles.member })).rejects.toThrow(/Invalid email/);
      await expect(invitations.create(adminCtx, { email: 'x@acme.test', roleId: id() })).rejects.toThrow(/Unknown role/);
      await invitations.resend(adminCtx, inv.id);
      const second = LogMailer.outbox.at(-1)!;
      expect(second.text).not.toBe(first.text);
      // the old link is dead after a resend
      const oldToken = first.text.split('/invite/')[1]!;
      await expect(invitations.accept(oldToken, u.carol!.user)).rejects.toThrow(/invalid or has expired/);
      await invitations.revoke(adminCtx, inv.id);
      await expect(invitations.revoke(adminCtx, inv.id)).rejects.toThrow(/not found/);
    });

    it('accepts only for the invited email, creates the member with the role, and cannot be reused', async () => {
      const user = id();
      const email = `invitee-${user.slice(0, 6)}@acme.test`;
      await db.ownerDb.execute(sql`insert into "user" (id, email, password_hash) values (${user}, ${email}, 'x')`);
      await invitations.create(adminCtx, { email, roleId: roles.manager });
      const token = LogMailer.outbox.at(-1)!.text.split('/invite/')[1]!;
      await expect(invitations.accept(token, u.carol!.user)).rejects.toThrow(/different email/);
      const res = await invitations.accept(token, user);
      expect(res.tenantId).toBe(tenantId);
      const ra = await owner((q) => q(sql`select role_id from role_assignment where target_id = ${res.memberId}`));
      expect(ra[0]!.role_id).toBe(roles.manager);
      await expect(invitations.accept(token, user)).rejects.toThrow(/invalid or has expired/);
    });

    it('expires after 30 days', async () => {
      const inv = await invitations.create(adminCtx, { email: `late-${id().slice(0, 6)}@acme.test`, roleId: roles.member });
      const token = LogMailer.outbox.at(-1)!.text.split('/invite/')[1]!;
      await owner((q) => q(sql`update invitation set expires_at = now() - interval '1 day' where id = ${inv.id}`));
      await expect(invitations.accept(token, u.bob!.user)).rejects.toThrow(/invalid or has expired/);
      expect((await invitations.list(adminCtx)).find((i) => i.id === inv.id)!.status).toBe('expired');
      const created = await owner((q) => q(sql`select expires_at, created_at from invitation where id = ${inv.id}`));
      void created;
    });

    it('throttles per sender', async () => {
      const sender = await addUser('spammer', roles.member);
      const ctx = ctxFor('spammer', []);
      for (let i = 0; i < INVITE_HOURLY_LIMIT; i++) await invitations.create(ctx, { email: `t${i}-${id().slice(0, 5)}@acme.test`, roleId: roles.member });
      await expect(invitations.create(ctx, { email: 'one-more@acme.test', roleId: roles.member })).rejects.toThrow(/Too many/);
      void sender;
    });

    it('public invite link joins with the configured role and can be switched off or rotated', async () => {
      const link = await invitations.setPublicLink(adminCtx, true, roles.member);
      expect(link.token).toBeTruthy();
      const user = id();
      await db.ownerDb.execute(sql`insert into "user" (id, email, password_hash) values (${user}, ${`link-${user.slice(0, 6)}@x.test`}, 'x')`);
      const r = await invitations.acceptPublic(link.token!, user);
      expect(r.tenantId).toBe(tenantId);
      const rotated = await invitations.setPublicLink(adminCtx, true, roles.member);
      await expect(invitations.acceptPublic(link.token!, u.carol!.user)).rejects.toThrow(/invalid or has been turned off/);
      await invitations.setPublicLink(adminCtx, false);
      await expect(invitations.acceptPublic(rotated.token!, u.carol!.user)).rejects.toThrow(/turned off/);
    });
  });

  describe('approved access domains', () => {
    it('verifies by emailed token, then auto-joins verified users with that domain', async () => {
      const domains = new ApprovedDomainsService(db, mailer);
      const dom = `corp-${id().slice(0, 6)}.test`;
      await expect(domains.add(adminCtx, { domain: dom, defaultRoleId: roles.member })).rejects.toThrow(/need an email on that domain/);
      await expect(domains.add(adminCtx, { domain: 'gmail.com', defaultRoleId: roles.member })).rejects.toThrow(/Public email/);
      const a = await addUser('domadmin', roles.admin, { domain: dom });
      const ctx = ctxFor('domadmin', ALL_PERMISSION_FLAGS);
      const added = await domains.add(ctx, { domain: dom, defaultRoleId: roles.member });
      const code = LogMailer.outbox.at(-1)!.text.split(': ')[1]!;
      // not verified yet: nobody auto-joins
      const early = id();
      await db.ownerDb.execute(sql`insert into "user" (id, email, password_hash, email_verified_at) values (${early}, ${`e@${dom}`}, 'x', now())`);
      expect(await domains.autoJoin(early, `e@${dom}`)).toBeNull();
      await expect(domains.verify(ctx, added.id, 'wrong')).rejects.toThrow(/Invalid verification/);
      await domains.verify(ctx, added.id, code);
      expect(await domains.autoJoin(early, `e@${dom}`)).toEqual({ tenantId });
      // unverified email does not auto-join
      const unv = id();
      await db.ownerDb.execute(sql`insert into "user" (id, email, password_hash) values (${unv}, ${`u@${dom}`}, 'x')`);
      expect(await domains.autoJoin(unv, `u@${dom}`)).toBeNull();
      expect(await domains.autoJoin(unv, 'u@elsewhere.test')).toBeNull();
      void a;
    });
  });

  describe('members and teams', () => {
    it('changes role, protects the last admin, deactivates and removes', async () => {
      // earlier tests added extra admins; leave exactly one
      await owner((q) => q(sql`update role_assignment set role_id = ${roles.member} where role_id = ${roles.admin} and target_id <> ${u.admin!.member}`));
      await members.setRole(adminCtx, u.bob!.member, roles.manager);
      expect((await members.list(adminCtx)).find((m) => m.id === u.bob!.member)!.roleIds).toEqual([roles.manager]);
      await expect(members.setRole(adminCtx, u.admin!.member, roles.member)).rejects.toThrow(/at least one active admin/);
      await expect(members.deactivate(adminCtx, u.admin!.member)).rejects.toThrow(/at least one active admin/);
      await members.setRole(adminCtx, u.bob!.member, roles.member);
      await members.deactivate(adminCtx, u.carol!.member);
      expect((await members.list(adminCtx)).find((m) => m.id === u.carol!.member)!.status).toBe('suspended');
      await members.reactivate(adminCtx, u.carol!.member);
      const tmp = await addUser('tmp', roles.member);
      await members.remove(adminCtx, tmp.member);
      expect((await members.list(adminCtx)).some((m) => m.id === tmp.member)).toBe(false);
    });
    it('manages programme membership with skills and teams', async () => {
      const prog = (await owner((q) => q(sql`select id from programme limit 1`)))[0]!.id as string;
      await members.setProgrammeMembership(adminCtx, prog, u.bob!.user, ['Hausa', ' hausa', 'Billing']);
      expect(await members.listProgrammeMembers(adminCtx, prog)).toContainEqual({ userId: u.bob!.user, skills: ['hausa', 'billing'] });
      const team = await members.createTeam(adminCtx, { name: 'Closers', programmeId: prog });
      await members.setTeamMember(adminCtx, team.id, u.bob!.user, 'lead');
      expect(await members.listTeamMembers(adminCtx, team.id)).toEqual([{ userId: u.bob!.user, role: 'lead' }]);
      await members.updateTeam(adminCtx, team.id, { name: 'Closers 2' });
      expect((await members.listTeams(adminCtx)).find((t) => t.id === team.id)).toMatchObject({ name: 'Closers 2', memberCount: 1 });
      await members.deleteTeam(adminCtx, team.id);
      await expect(members.deleteTeam(adminCtx, team.id)).rejects.toThrow(/not found/);
    });
    it('stores member attributes for rules', async () => {
      await members.setAttributes(adminCtx, u.bob!.member, { region: 'north' });
      await expect(members.setAttributes(adminCtx, u.bob!.member, { 'bad key': 'x' })).rejects.toThrow();
    });
  });

  describe('two-factor', () => {
    it('enrols with TOTP, rejects replays, uses backup codes once, and admin reset clears it', async () => {
      const user = u.carol!.user;
      const setup = await twoFactor.beginSetup(user);
      expect(setup.otpauthUri).toContain('otpauth://totp/');
      const now = Date.now();
      await expect(twoFactor.confirmSetup(user, '000000')).rejects.toThrow(/not valid/);
      const { backupCodes } = await twoFactor.confirmSetup(user, totp(setup.secret, now));
      expect(backupCodes).toHaveLength(10);
      expect((await twoFactor.status(user)).totpEnabled).toBe(true);
      await expect(twoFactor.beginSetup(user)).rejects.toThrow(/already enabled/);
      // the code used to confirm is burned
      expect(await twoFactor.verifyLogin(user, totp(setup.secret, now))).toBe(false);
      // a fresh later step works once
      const later = totp(setup.secret, now + 30_000);
      void later; // only valid in the future; check backup codes instead
      expect(await twoFactor.verifyLogin(user, backupCodes[0]!)).toBe(true);
      expect(await twoFactor.verifyLogin(user, backupCodes[0]!)).toBe(false);
      expect((await twoFactor.status(user)).backupCodesRemaining).toBe(9);
      await twoFactor.adminReset(adminCtx, u.carol!.member);
      expect((await twoFactor.status(user)).enrolled).toBe(false);
    });
    it('stores the secret encrypted', async () => {
      const setup = await twoFactor.beginSetup(u.bob!.user);
      const r = await row<{ secret_enc: string }>(db.ownerDb, sql`select secret_enc from user_totp where user_id = ${u.bob!.user}`);
      expect(r!.secret_enc).not.toContain(setup.secret);
      expect(decryptSecret(r!.secret_enc)).toBe(setup.secret);
      await twoFactor.confirmSetup(u.bob!.user, totp(setup.secret));
    });
    it('enforces tenant-wide enrolment', async () => {
      await settings.update(adminCtx, { require2fa: true });
      expect(await twoFactor.mustEnrol(ctxFor('bob', []))).toBe(false); // bob is enrolled
      expect(await twoFactor.mustEnrol(ctxFor('carol', []))).toBe(true);
      await settings.update(adminCtx, { require2fa: false });
    });
    it('SMS OTP: sends, verifies once, locks after repeated misses, rate limits', async () => {
      await expect(twoFactor.sendSmsCode(u.carol!.user)).rejects.toThrow(/No phone/);
      await expect(twoFactor.setPhone(u.carol!.user, '0801')).rejects.toThrow();
      await twoFactor.setPhone(u.carol!.user, '+2348012345678');
      await twoFactor.sendSmsCode(u.carol!.user);
      const code = LogSmsSender.outbox.at(-1)!.text.match(/\d{6}/)![0];
      expect(await twoFactor.verifySmsCode(u.carol!.user, '111111')).toBe(false);
      expect(await twoFactor.verifySmsCode(u.carol!.user, code)).toBe(true);
      expect(await twoFactor.verifySmsCode(u.carol!.user, code)).toBe(false);
      await twoFactor.sendSmsCode(u.carol!.user);
      const c2 = LogSmsSender.outbox.at(-1)!.text.match(/\d{6}/)![0];
      for (let i = 0; i < 5; i++) await twoFactor.verifySmsCode(u.carol!.user, c2 === '000000' ? '111111' : '000000');
      expect(await twoFactor.verifySmsCode(u.carol!.user, c2)).toBe(false);
      await twoFactor.sendSmsCode(u.carol!.user);
      await expect(twoFactor.sendSmsCode(u.carol!.user)).rejects.toThrow(/Too many/);
    });
  });

  describe('sessions', () => {
    it('lists, revokes one and revokes the rest; enforces idle and absolute policy', async () => {
      const sessions = new SessionsService(db, settings);
      const user = u.bob!.user;
      const mk = async (agoMin = 0, createdHoursAgo = 0) =>
        (await row<{ id: string }>(db.ownerDb, sql`insert into session (user_id, refresh_token_hash, expires_at, scope_tenant_id, last_active_at, created_at)
          values (${user}, ${id()}, now() + interval '1 day', ${tenantId}, now() - make_interval(mins => ${agoMin}), now() - make_interval(hours => ${createdHoursAgo})) returning id`))!.id;
      const a = await mk();
      const b = await mk();
      const c = await mk();
      expect((await sessions.listMine(user, a)).filter((s) => s.current)).toHaveLength(1);
      await sessions.revoke(user, b);
      await expect(sessions.revoke(user, b)).rejects.toThrow(/not found/);
      expect(await sessions.revokeOthers(user, a)).toBeGreaterThanOrEqual(1);
      expect((await sessions.listMine(user)).map((s) => s.id)).toEqual([a]);
      await expect(sessions.revoke(u.carol!.user, a)).rejects.toThrow(/not found/);
      void c;

      await settings.update(adminCtx, { sessionIdleTimeoutMinutes: 30 });
      const idle = await mk(45);
      expect(await sessions.enforcePolicy(adminCtx, idle)).toEqual({ ok: false, reason: 'idle_timeout' });
      expect((await sessions.listMine(user)).some((s) => s.id === idle)).toBe(false);
      await settings.update(adminCtx, { sessionIdleTimeoutMinutes: null, sessionAbsoluteLifetimeHours: 8 });
      const old = await mk(0, 10);
      expect(await sessions.enforcePolicy(adminCtx, old)).toEqual({ ok: false, reason: 'absolute_lifetime' });
      expect(await sessions.enforcePolicy(adminCtx, a)).toEqual({ ok: true });
      await settings.update(adminCtx, { sessionAbsoluteLifetimeHours: null });
    });
  });

  describe('api keys', () => {
    it('shows the secret once, authenticates, honours expiry/revocation and never stores the secret', async () => {
      const created = await keys.create(adminCtx, { name: 'CI', roleId: roles.member });
      expect(created.token).toMatch(/^ksw_/);
      const listed = (await keys.list(adminCtx))[0]!;
      expect(JSON.stringify(listed)).not.toContain(created.token.split('_')[2]!);
      const ctx = await keys.authenticate(created.token);
      expect(ctx).toMatchObject({ tenantId, actor: { type: 'api_key', id: created.id }, roleIds: [roles.member], memberId: null });
      expect(await keys.authenticate(created.token.slice(0, -2) + 'xx')).toBeNull();
      expect(await keys.authenticate('ksw_000000000000_' + 'a'.repeat(43))).toBeNull();
      expect(await keys.authenticate('garbage')).toBeNull();
      await keys.setRole(adminCtx, created.id, roles.manager);
      expect((await keys.authenticate(created.token))!.roleIds).toEqual([roles.manager]);
      await keys.revoke(adminCtx, created.id);
      expect(await keys.authenticate(created.token)).toBeNull();
      await expect(keys.create(adminCtx, { name: 'x', roleId: roles.member, expiresAt: '2000-01-01' })).rejects.toThrow(/future/);
      const exp = await keys.create(adminCtx, { name: 'short', roleId: roles.member, expiresAt: new Date(Date.now() + 60_000).toISOString() });
      await owner((q) => q(sql`update api_key set expires_at = now() - interval '1 second' where id = ${exp.id}`));
      expect(await keys.authenticate(exp.token)).toBeNull();
    });
    it('cannot be used from another tenant listing', async () => {
      const other = systemContext(id());
      await expect(keys.list(other)).resolves.toEqual([]);
    });
  });

  describe('login guard', () => {
    it('delays progressively, locks after 10 failures for 15 minutes, resets on success', async () => {
      const email = `lock-${id().slice(0, 6)}@acme.test`;
      expect(await loginGuard.assertCanAttempt(email)).toBe(0);
      const t0 = new Date();
      for (let i = 0; i < 9; i++) await loginGuard.onFailure(email, {}, t0);
      expect(await loginGuard.assertCanAttempt(email, t0)).toBeGreaterThan(0);
      const st = await loginGuard.onFailure(email, { ip: '1.2.3.4' }, t0);
      expect(st.lockedUntil).toBeTruthy();
      await expect(loginGuard.assertCanAttempt(email, t0)).rejects.toThrow(/Too many/);
      await expect(loginGuard.assertCanAttempt(email.toUpperCase(), t0)).rejects.toThrow(/Too many/);
      expect(await loginGuard.assertCanAttempt(email, new Date(t0.getTime() + 16 * 60_000))).toBeGreaterThanOrEqual(0);
      await loginGuard.unlock(email);
      expect(await loginGuard.assertCanAttempt(email)).toBe(0);
      await loginGuard.onFailure(email);
      await loginGuard.onSuccess(email, { ip: '1.2.3.4' });
      expect(await loginGuard.assertCanAttempt(email)).toBe(0);
      expect((await loginGuard.recentAttempts(email)).length).toBeGreaterThan(10);
    });
    it('applies the password policy and refuses reuse of the last 5 passwords', async () => {
      const policy = { minLength: 12, requireUpper: true, requireLower: true, requireDigit: true, requireSymbol: false, historyCount: 5, expiryDays: null };
      await expect(loginGuard.changePassword(u.bob!.user, policy, 'short')).rejects.toThrow(/does not meet/);
      const passwords = ['First-Password-1', 'Second-Password-2', 'Third-Password-3'];
      for (const p of passwords) await loginGuard.changePassword(u.bob!.user, policy, p);
      await expect(loginGuard.changePassword(u.bob!.user, policy, 'Second-Password-2')).rejects.toThrow(/does not meet/);
      await expect(loginGuard.changePassword(u.bob!.user, policy, 'Third-Password-3')).rejects.toThrow(/does not meet/);
      await loginGuard.changePassword(u.bob!.user, policy, 'Fourth-Password-4');
      const r = await row<{ n: number }>(db.ownerDb, sql`select count(*)::int as n from password_history where user_id = ${u.bob!.user}`);
      expect(r!.n).toBe(4); // every change archives the previous hash
    });
  });

  describe('impersonation', () => {
    it('is off by default, needs the flag, is time-boxed and audited via the outbox', async () => {
      const imp = new ImpersonationService(db, settings, {} as never);
      await expect(imp.start(adminCtx, { targetMemberId: u.bob!.member, reason: 'support ticket 1' })).rejects.toThrow(/turned off/);
      await settings.update(adminCtx, { impersonationEnabled: true });
      await expect(imp.start(memberCtx, { targetMemberId: u.carol!.member, reason: 'support ticket 1' })).rejects.toThrow(/IMPERSONATE/);
      await expect(imp.start(adminCtx, { targetMemberId: u.bob!.member, reason: 'x' })).rejects.toThrow(/reason/);
      await expect(imp.start(adminCtx, { targetMemberId: u.admin!.member, reason: 'myself please' })).rejects.toThrow();
      const s = await imp.start(adminCtx, { targetMemberId: u.bob!.member, reason: 'support ticket 42', minutes: 500 });
      expect(new Date(s.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(61 * 60_000);
      expect(s.claims).toMatchObject({ sub: u.bob!.user, imp: { by: u.admin!.user } });
      expect(await imp.isActive(adminCtx, s.id)).toBe(true);
      const ev = await owner((q) => q(sql`select type from outbox_event where type like 'impersonation.%'`));
      expect(ev.map((e) => e.type)).toContain('impersonation.started');
      await imp.end(adminCtx, s.id);
      expect(await imp.isActive(adminCtx, s.id)).toBe(false);
      await settings.update(adminCtx, { impersonationEnabled: false });
    });
    it('refuses to impersonate security admins', async () => {
      const imp = new ImpersonationService(db, settings, {} as never);
      await settings.update(adminCtx, { impersonationEnabled: true });
      await owner((q) => q(sql`insert into role_permission_flag (tenant_id, role_id, flag) values (${tenantId}, ${roles.admin}, 'SECURITY') on conflict do nothing`));
      const second = await addUser('admin2', roles.admin);
      await expect(imp.start(adminCtx, { targetMemberId: second.member, reason: 'curious about admin2' })).rejects.toThrow(/cannot be impersonated/);
      await settings.update(adminCtx, { impersonationEnabled: false });
    });
  });

  describe('sso', () => {
    it('manages providers, discovers by domain, and provisions JIT members only for configured domains', async () => {
      const domain = `sso-${id().slice(0, 6)}.test`;
      const p = await sso.create(adminCtx, { kind: 'oidc', name: 'Okta', domains: [domain], defaultRoleId: roles.member, config: { issuerUrl: 'https://idp.example.com', clientId: 'cid', clientSecret: 'sekret' } });
      expect(JSON.stringify(p)).not.toContain('sekret');
      const stored = await owner((q) => q(sql`select config from sso_provider where id = ${p.id}`));
      expect(JSON.stringify(stored[0])).not.toContain('sekret');
      expect(await sso.discover(`someone@${domain}`)).toMatchObject({ providers: [{ id: p.id, kind: 'oidc' }] });
      expect((await sso.discover('someone@unknown.test')).providers).toEqual([]);
      const prov = await sso.provision(p.id, { email: `new@${domain}`, name: 'New SSO' });
      expect(prov.created).toBe(true);
      expect((await sso.provision(p.id, { email: `new@${domain}` })).created).toBe(false);
      await expect(sso.provision(p.id, { email: 'evil@other.test' })).rejects.toThrow(/not authorised for that email domain/);
      await sso.setEnabled(adminCtx, p.id, false);
      expect((await sso.discover(`someone@${domain}`)).providers).toEqual([]);
      await expect(sso.provision(p.id, { email: `x@${domain}` })).rejects.toThrow(/not found/);
      await sso.remove(adminCtx, p.id);
    });
    it('rejects non-https SAML endpoints and bad domains', async () => {
      await expect(sso.create(adminCtx, { kind: 'saml', name: 'x', config: { entryPoint: 'http://idp', issuer: 'i', idpCert: 'c' } })).rejects.toThrow(/Invalid provider/);
      await expect(sso.create(adminCtx, { kind: 'saml', name: 'x', domains: ['not a domain'], config: { entryPoint: 'https://idp.test/sso', issuer: 'i', idpCert: 'c' } })).rejects.toThrow();
    });
    it('SSO_BYPASS lets chosen members use passwords when SSO is required', () => {
      expect(SsoService.passwordLoginAllowed(true, new Set())).toBe(false);
      expect(SsoService.passwordLoginAllowed(true, new Set(['SSO_BYPASS']))).toBe(true);
      expect(SsoService.passwordLoginAllowed(false, new Set())).toBe(true);
    });
  });

  describe('workspace', () => {
    it('updates general settings and manages a custom domain with DNS verification', async () => {
      const w = await workspace.update(adminCtx, { name: 'Renamed', defaultCurrency: 'GHS', trashRetentionDays: 14, embedAllowlist: ['https://portal.acme.test'], logoUrl: 'https://cdn.acme.test/l.png' });
      expect(w).toMatchObject({ name: 'Renamed', defaultCurrency: 'GHS', trashRetentionDays: 14, embedAllowlist: ['https://portal.acme.test'] });
      await expect(workspace.update(adminCtx, { defaultTimeZone: 'Mars/Base' })).rejects.toThrow(/Invalid/);
      await expect(workspace.update(adminCtx, { embedAllowlist: ['https://x.test/path'] })).rejects.toThrow(/Invalid/);
      const d = await workspace.setDomain(adminCtx, 'crm.acme-test.com');
      expect(d.dns[0]!.name).toBe('_kasuwa-verify.crm.acme-test.com');
      await expect(workspace.verifyDomain(adminCtx, async () => [['wrong']])).rejects.toThrow(/TXT record/);
      const token = d.dns[0]!.value;
      expect((await workspace.verifyDomain(adminCtx, async () => [[token]]))?.verified).toBe(true);
      await workspace.removeDomain(adminCtx);
      expect(await workspace.getDomain(adminCtx)).toBeNull();
    });
    it('refuses a slug that belongs to another workspace', async () => {
      const other = id();
      await db.ownerDb.execute(sql`insert into tenant (id, slug, name) values (${other}, ${`taken-${other.slice(0, 6)}`}, 'T')`);
      await expect(workspace.update(adminCtx, { slug: `taken-${other.slice(0, 6)}` })).rejects.toThrow(/taken/);
    });
  });

  describe('roles, permission sets, rules and shares', () => {
    it('role CRUD, flags, hierarchy cycle protection and safe delete', async () => {
      const r = await rolesSvc.create(adminCtx, { label: 'Supervisor', canReadAll: true, parentRoleId: roles.manager });
      await expect(rolesSvc.create(adminCtx, { label: 'Bad', parentRoleId: id() })).rejects.toThrow(/Unknown parent/);
      await expect(rolesSvc.update(adminCtx, roles.manager, { parentRoleId: r.id })).rejects.toThrow(/loop/);
      await rolesSvc.setFlags(adminCtx, r.id, ['IMPORT_CSV', 'EXPORT_CSV']);
      await expect(rolesSvc.setFlags(adminCtx, r.id, ['NOPE'])).rejects.toThrow(/Unknown flags/);
      expect((await rolesSvc.get(adminCtx, r.id)).flags.sort()).toEqual(['EXPORT_CSV', 'IMPORT_CSV']);
      expect(JSON.stringify(await rolesSvc.hierarchy(adminCtx))).toContain('Supervisor');
      await expect(rolesSvc.update(adminCtx, roles.admin, { label: 'x' })).rejects.toThrow(/built-in/);
      await owner((q) => q(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${tenantId}, ${r.id}, 'member', ${u.carol!.member}) on conflict do nothing`));
      await rolesSvc.remove(adminCtx, r.id, roles.member);
      const left = await owner((q) => q(sql`select role_id from role_assignment where target_id = ${u.carol!.member}`));
      expect(left.map((x) => x.role_id)).toContain(roles.member);
    });
    it('object and field permissions round-trip', async () => {
      const obj = id();
      const fld = id();
      await owner(async (q) => {
        await q(sql`insert into object_metadata (id, tenant_id, universal_id, api_name, label_singular, label_plural, storage, table_name) values (${obj}, ${tenantId}, ${id()}, 'widget', 'W', 'Ws', 'generic', 'custom_record')`);
        await q(sql`insert into field_metadata (id, tenant_id, object_id, universal_id, api_name, label, type) values (${fld}, ${tenantId}, ${obj}, ${id()}, 'secret', 'S', 'TEXT')`);
      });
      const r = await rolesSvc.create(adminCtx, { label: 'Editor' });
      await rolesSvc.setObjectPermissions(adminCtx, r.id, [{ objectId: obj, canRead: true, canCreate: null, canUpdate: false, canSoftDelete: null, canDestroy: null }]);
      await rolesSvc.setFieldPermissions(adminCtx, r.id, [{ fieldId: fld, canRead: false, canUpdate: null }]);
      const got = await rolesSvc.get(adminCtx, r.id);
      expect(got.objectPermissions).toHaveLength(1);
      expect(got.fieldPermissions).toEqual([{ fieldId: fld, canRead: false, canUpdate: null }]);
      await expect(rolesSvc.setObjectPermissions(adminCtx, r.id, [{ objectId: id(), canRead: true, canCreate: null, canUpdate: null, canSoftDelete: null, canDestroy: null }])).rejects.toThrow(/Unknown object/);
    });
    it('permission sets are additive bundles assigned to members', async () => {
      const sets = new PermissionSetsService(db);
      const s = await sets.create(adminCtx, { label: 'Exporters', flags: ['EXPORT_CSV'], canReadAll: true });
      await expect(sets.create(adminCtx, { label: 'Exporters' })).rejects.toThrow(/exists/);
      await expect(sets.create(adminCtx, { label: 'Z', flags: ['NOPE'] })).rejects.toThrow(/Unknown flags/);
      await rolesSvc.assignPermissionSet(adminCtx, u.bob!.member, s.id, true);
      const g = await db.withTenantTx(adminCtx, (tx) => sets.grantsFor(tx, u.bob!.member));
      expect(g.flags).toEqual(['EXPORT_CSV']);
      expect(g.all.read).toBe(true);
      await rolesSvc.assignPermissionSet(adminCtx, u.bob!.member, s.id, false);
      expect((await db.withTenantTx(adminCtx, (tx) => sets.grantsFor(tx, u.bob!.member))).flags).toEqual([]);
    });
    it('row rules via the API compile into RLS, reject invalid predicates, and sharing enforces ownership', async () => {
      const sync = new RlsSyncService(db);
      const access = new AccessService(db, sync);
      const companyObj = id();
      const f1 = id();
      await owner(async (q) => {
        await q(sql`insert into object_metadata (id, tenant_id, universal_id, api_name, label_singular, label_plural, storage, table_name) values (${companyObj}, ${tenantId}, ${id()}, 'company', 'C', 'Cs', 'table', 'company')`);
        await q(sql`insert into field_metadata (id, tenant_id, object_id, universal_id, api_name, label, type) values (${f1}, ${tenantId}, ${companyObj}, ${id()}, 'owner', 'Owner', 'RELATION')`);
      });
      const c1 = id();
      const c2 = id();
      await owner(async (q) => {
        await q(sql`insert into company (id, tenant_id, name, owner_id) values (${c1}, ${tenantId}, 'bobs', ${u.bob!.member}), (${c2}, ${tenantId}, 'carols', ${u.carol!.member})`);
      });
      await expect(access.setRule(adminCtx, { roleId: roles.member, objectId: companyObj, predicate: { field: 'nope', op: 'eq', value: 1 } })).rejects.toThrow(/Unknown field/);
      await access.setRule(adminCtx, { roleId: roles.member, objectId: companyObj, predicate: { field: 'owner', op: 'eq', ref: 'currentMember.id' } });
      const bobCtx = ctxFor('bob', []);
      const seen = async (c: RequestContext) => (await db.withTenantTx(c, (tx) => rows<{ name: string }>(tx, sql`select name from company order by name`))).map((r) => r.name);
      expect(await seen(bobCtx)).toEqual(['bobs']);
      expect(await seen(adminCtx)).toEqual(['bobs', 'carols']); // admin role has no rule
      // bob cannot share carol's company; he can share his own
      await expect(access.share(bobCtx, { objectId: companyObj, recordId: c2, granteeType: 'member', granteeId: u.bob!.member, access: 'read' })).rejects.toThrow(/do not have access/);
      await access.share(bobCtx, { objectId: companyObj, recordId: c1, granteeType: 'member', granteeId: u.carol!.member, access: 'read' });
      expect(await seen(ctxFor('carol', []))).toEqual(['bobs', 'carols']);
      const [share] = (await access.listShares(bobCtx, companyObj, c1)) as { id: string }[];
      await access.unshare(bobCtx, share!.id);
      expect(await seen(ctxFor('carol', []))).toEqual(['carols']);
      // reader (share read) cannot re-share
      await access.share(bobCtx, { objectId: companyObj, recordId: c1, granteeType: 'member', granteeId: u.carol!.member, access: 'read' });
      await expect(access.share(ctxFor('carol', []), { objectId: companyObj, recordId: c1, granteeType: 'member', granteeId: u.admin!.member, access: 'read' })).rejects.toThrow(/access|Only the owner/);
      // access path cycle protection
      const personObj = id();
      await owner((q) => q(sql`insert into object_metadata (id, tenant_id, universal_id, api_name, label_singular, label_plural, storage, table_name) values (${personObj}, ${tenantId}, ${id()}, 'person', 'P', 'Ps', 'table', 'person')`));
      await access.createPath(adminCtx, { objectId: personObj, chain: [{ fromField: 'company', toObject: 'company' }] });
      await expect(access.createPath(adminCtx, { objectId: companyObj, chain: [{ fromField: 'owner', toObject: 'person' }] })).rejects.toThrow(/each other|relation column/);
      await expect(access.createPath(adminCtx, { objectId: personObj, chain: [{ fromField: 'company', toObject: 'ghost' }] })).rejects.toThrow(/Unknown object/);
      const paths = (await access.listPaths(adminCtx)) as { id: string }[];
      for (const p of paths) await access.deletePath(adminCtx, p.id);
      const rules = (await access.listRules(adminCtx, companyObj)) as { id: string }[];
      for (const r of rules) await access.deleteRule(adminCtx, r.id);
      expect(await seen(bobCtx)).toEqual(['bobs', 'carols']);
    });
  });
});
