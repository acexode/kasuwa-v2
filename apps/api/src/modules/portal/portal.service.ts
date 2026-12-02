import { randomBytes } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { DbService, row, rows, toIso, type Tx } from '../../core/db/db.service';
import { OutboxService } from '../../core/events/outbox.service';
import { badRequest, conflict, notFound, parse, unprocessable } from '../../core/http/problem';
import type { RequestContext } from '../../core/request-context/request-context';
import { sha256 } from '../security/lib/tokens';
import { pgArray } from './pg';
import { BRAND_ACCENTS, DEFAULT_ROLE_KEY, DEFAULT_ROLES, PORTAL_KINDS, PORTAL_PERMISSIONS, type PortalKind } from './portal-roles';
import { defaultOidcClient, OIDC_CLIENT, type OidcClient } from './portal-sso';
import { LogPortalMail, PORTAL_MAIL_PORT, type PortalMailPort } from './ports';

export const INVITE_TTL_DAYS = 14;
export const DNS_TXT_RESOLVER = Symbol('DNS_TXT_RESOLVER');
export type DnsTxtResolver = (host: string) => Promise<string[]>;
export const defaultDnsResolver: DnsTxtResolver = async (host) => (await resolveTxt(host)).map((parts) => parts.join(''));

const hostSchema = z.string().trim().toLowerCase().regex(/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, 'Not a valid host name');
const brandingSchema = z.object({
  logoUrl: z.string().url().max(500).refine((u) => u.startsWith('https://'), 'Logo must be https').nullish(),
  accent: z.enum(BRAND_ACCENTS).optional(),
  radius: z.enum(['none', 'sm', 'md', 'lg']).optional(),
  title: z.string().trim().max(120).optional(),
  welcome: z.string().trim().max(500).optional(),
  supportEmail: z.string().email().optional(),
}).strict();
const authSettingsSchema = z.object({
  password: z.boolean().optional(),
  emailOtp: z.boolean().optional(),
  otpAfterPassword: z.boolean().optional(),
  sso: z.object({
    issuer: z.string().url(), clientId: z.string().trim().min(1).max(300).optional(), clientSecret: z.string().min(1).max(500).optional(), label: z.string().trim().max(60).optional(),
    jwksUri: z.string().url().optional(), audience: z.string().min(1).optional(),
  }).nullish(),
}).strict();

const createPortalSchema = z.object({
  kind: z.enum(PORTAL_KINDS as [PortalKind, ...PortalKind[]]),
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/),
  programmeId: z.string().uuid().nullish(),
  branding: brandingSchema.optional(),
  authSettings: authSettingsSchema.optional(),
});
const updatePortalSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  branding: brandingSchema.optional(),
  authSettings: authSettingsSchema.optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});
const roleSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  label: z.string().trim().min(1).max(80),
  permissions: z.array(z.enum(PORTAL_PERMISSIONS)).max(40),
});
const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().max(120).optional(),
  roleKey: z.string().optional(),
  personId: z.string().uuid().nullish(),
  companyId: z.string().uuid().nullish(),
  partnerId: z.string().uuid().nullish(),
  programmeIds: z.array(z.string().uuid()).max(100).optional(),
});
const updateUserSchema = z.object({
  roleKey: z.string().optional(),
  status: z.enum(['active', 'disabled']).optional(),
  name: z.string().trim().max(120).optional(),
  programmeIds: z.array(z.string().uuid()).max(100).optional(),
});

type PortalRow = {
  id: string; programme_id: string | null; kind: PortalKind; name: string; slug: string; status: string; branding: Record<string, unknown>;
  custom_domain: string | null; domain_status: string; domain_token: string | null; auth_settings: Record<string, unknown>; settings: Record<string, unknown>; created_at: string;
};
/** The client secret never leaves the server: callers only learn whether one is stored. */
function publicAuth(a: Record<string, unknown>): Record<string, unknown> {
  const sso = a.sso as { clientSecretEnc?: string } | null | undefined;
  if (!sso) return a;
  const { clientSecretEnc, ...rest } = sso;
  return { ...a, sso: { ...rest, clientSecretSet: !!clientSecretEnc } };
}
const presentPortal = (r: PortalRow) => ({
  id: r.id, programmeId: r.programme_id, kind: r.kind, name: r.name, slug: r.slug, status: r.status, branding: r.branding,
  customDomain: r.custom_domain, domainStatus: r.domain_status, authSettings: publicAuth(r.auth_settings), settings: r.settings, createdAt: toIso(r.created_at),
  ...(r.custom_domain && r.domain_status === 'pending' ? { domainVerification: { recordName: `_kasuwa-portal.${r.custom_domain}`, recordType: 'TXT', recordValue: r.domain_token } } : {}),
});

type UserRow = {
  id: string; portal_id: string; email: string; name: string; status: string; role_key: string; person_id: string | null; company_id: string | null;
  partner_id: string | null; programme_ids: string[]; last_login_at: string | null; created_at: string;
};
const presentUser = (r: UserRow) => ({
  id: r.id, portalId: r.portal_id, email: r.email, name: r.name, status: r.status, roleKey: r.role_key, personId: r.person_id, companyId: r.company_id,
  partnerId: r.partner_id, programmeIds: r.programme_ids, lastLoginAt: r.last_login_at ? toIso(r.last_login_at) : null, createdAt: toIso(r.created_at),
});

export const portalUrl = (tenantSlug: string, portalSlug: string, path = ''): string => `${process.env.WEB_URL ?? 'http://localhost:3100'}/portal/${tenantSlug}/${portalSlug}${path}`;

/** Admin side of the portal framework: portals, roles, users, invitations, branding, custom domains. */
@Injectable()
export class PortalService {
  constructor(
    private readonly dbs: DbService,
    private readonly outbox: OutboxService,
    @Optional() @Inject(PORTAL_MAIL_PORT) private readonly mail: PortalMailPort = new LogPortalMail(),
    @Optional() @Inject(DNS_TXT_RESOLVER) private readonly dns: DnsTxtResolver = defaultDnsResolver,
    @Optional() private readonly crypto?: EncryptionService,
    @Optional() @Inject(OIDC_CLIENT) private readonly oidc: OidcClient = defaultOidcClient,
  ) {}

  /** "Test connection": reads the provider's discovery document for the saved issuer. */
  async testSso(ctx: RequestContext, id: string) {
    const r = await this.t(ctx, (tx) => row<{ auth_settings: { sso?: { issuer?: string } } }>(tx, sql`select auth_settings from portal where id = ${id}`));
    if (!r) throw notFound('Portal not found');
    const issuer = r.auth_settings.sso?.issuer;
    if (!issuer) throw unprocessable('Save the single sign-on settings first');
    try {
      const m = await this.oidc.discover(issuer);
      return { ok: true, issuer: m.issuer, authorizationEndpoint: m.authorization_endpoint };
    } catch (e) {
      throw unprocessable((e as Error).message);
    }
  }

  /** Merges an auth-settings patch: seals a new client secret, keeps the stored one when none is sent. */
  private mergeAuth(cur: Record<string, unknown>, patch: z.infer<typeof authSettingsSchema> | undefined): Record<string, unknown> {
    if (!patch) return cur;
    const { sso, ...flags } = patch;
    const out: Record<string, unknown> = { ...cur, ...flags };
    if (sso === null) delete out.sso;
    else if (sso) {
      const old = (cur.sso as { clientSecretEnc?: string } | undefined) ?? {};
      const { clientSecret, ...rest } = sso;
      if (clientSecret && !this.crypto) throw unprocessable('Single sign-on needs the workspace encryption key');
      const enc = clientSecret ? this.crypto!.encrypt(clientSecret) : old.clientSecretEnc;
      if (!rest.jwksUri && !(rest.clientId && enc)) throw unprocessable('Enter the client ID and client secret from your identity provider', [{ field: 'sso', message: 'Client ID and secret are required' }]);
      out.sso = { ...rest, ...(enc ? { clientSecretEnc: enc } : {}) };
    }
    return out;
  }

  private t<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.dbs.withTenantTx(ctx, fn);
  }

  /* ---------- portals ---------- */

  async list(ctx: RequestContext) {
    return (await this.t(ctx, (tx) => rows<PortalRow>(tx, sql`select * from portal order by created_at`))).map(presentPortal);
  }

  async get(ctx: RequestContext, id: string) {
    const r = await this.t(ctx, (tx) => row<PortalRow>(tx, sql`select * from portal where id = ${id}`));
    if (!r) throw notFound('Portal not found');
    return presentPortal(r);
  }

  async create(ctx: RequestContext, input: unknown) {
    const body = parse(createPortalSchema, input);
    return this.t(ctx, async (tx) => {
      if (body.programmeId && !(await row(tx, sql`select 1 from programme where id = ${body.programmeId}`))) throw badRequest('Unknown programme', [{ field: 'programmeId', message: 'Unknown programme' }]);
      if (await row(tx, sql`select 1 from portal where slug = ${body.slug}`)) throw conflict('That portal address is taken', [{ field: 'slug', message: 'Taken' }]);
      const r = await row<PortalRow>(tx, sql`
        insert into portal (tenant_id, programme_id, kind, name, slug, branding, auth_settings)
        values (${ctx.tenantId}, ${body.programmeId ?? null}, ${body.kind}, ${body.name}, ${body.slug}, ${JSON.stringify(body.branding ?? {})}::jsonb,
          ${JSON.stringify(this.mergeAuth({ password: true, emailOtp: true }, body.authSettings))}::jsonb) returning *`);
      for (const role of DEFAULT_ROLES[body.kind]) {
        await tx.execute(sql`insert into portal_role (tenant_id, portal_id, key, label, permissions, is_system)
          values (${ctx.tenantId}, ${r!.id}, ${role.key}, ${role.label}, ${pgArray(role.permissions)}::text[], true)`);
      }
      await this.outbox.emit(tx, ctx, { type: 'portal.created', recordId: r!.id, payload: { kind: body.kind, slug: body.slug } });
      return presentPortal(r!);
    });
  }

  async update(ctx: RequestContext, id: string, input: unknown) {
    const body = parse(updatePortalSchema, input);
    return this.t(ctx, async (tx) => {
      const cur = await row<PortalRow>(tx, sql`select * from portal where id = ${id} for update`);
      if (!cur) throw notFound('Portal not found');
      const branding = body.branding ? { ...cur.branding, ...body.branding } : cur.branding;
      const auth = this.mergeAuth(cur.auth_settings, body.authSettings);
      if (auth.password === false && auth.emailOtp === false && !auth.sso) throw unprocessable('At least one sign-in method must stay enabled');
      const r = await row<PortalRow>(tx, sql`
        update portal set name = ${body.name ?? cur.name}, status = ${body.status ?? cur.status}, branding = ${JSON.stringify(branding)}::jsonb,
          auth_settings = ${JSON.stringify(auth)}::jsonb, settings = ${JSON.stringify(body.settings ?? cur.settings)}::jsonb, updated_at = now()
        where id = ${id} returning *`);
      if (body.status === 'disabled') await tx.execute(sql`update portal_session set revoked_at = now() where revoked_at is null and portal_user_id in (select id from portal_user where portal_id = ${id})`);
      return presentPortal(r!);
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.t(ctx, async (tx) => {
      const cur = await row<{ slug: string; custom_domain: string | null }>(tx, sql`select slug, custom_domain from portal where id = ${id}`);
      if (!cur) throw notFound('Portal not found');
      if (cur.custom_domain) await this.dbs.withGlobalTx((g) => g.execute(sql`delete from portal_domain_route where host = ${cur.custom_domain}`));
      await tx.execute(sql`delete from portal where id = ${id}`);
    });
  }

  /* ---------- custom domain ---------- */

  async setDomain(ctx: RequestContext, id: string, hostInput: string | null) {
    const host = hostInput === null ? null : parse(hostSchema, hostInput, 'Domain');
    return this.t(ctx, async (tx) => {
      const cur = await row<PortalRow & { tenant_slug: string }>(tx, sql`select p.*, (select slug from tenant where id = p.tenant_id) as tenant_slug from portal p where id = ${id} for update`);
      if (!cur) throw notFound('Portal not found');
      if (cur.custom_domain) await this.dbs.withGlobalTx((g) => g.execute(sql`delete from portal_domain_route where host = ${cur.custom_domain}`));
      if (host === null) {
        const r = await row<PortalRow>(tx, sql`update portal set custom_domain = null, domain_status = 'none', domain_token = null, updated_at = now() where id = ${id} returning *`);
        return presentPortal(r!);
      }
      if (await row(tx, sql`select 1 from portal where lower(custom_domain) = ${host} and id <> ${id}`)) throw conflict('That domain is already used by another portal');
      const taken = await this.dbs.withGlobalTx((g) => row(g, sql`select 1 from portal_domain_route where host = ${host}`));
      if (taken) throw conflict('That domain is already in use');
      const token = `kasuwa-portal-verify=${randomBytes(16).toString('hex')}`;
      const r = await row<PortalRow>(tx, sql`update portal set custom_domain = ${host}, domain_status = 'pending', domain_token = ${token}, updated_at = now() where id = ${id} returning *`);
      return presentPortal(r!);
    });
  }

  /** Checks the TXT record and, when it matches, publishes the host in the routing table. */
  async verifyDomain(ctx: RequestContext, id: string) {
    const cur = await this.t(ctx, (tx) => row<PortalRow & { tenant_slug: string }>(tx, sql`select p.*, (select slug from tenant where id = p.tenant_id) as tenant_slug from portal p where id = ${id}`));
    if (!cur) throw notFound('Portal not found');
    if (!cur.custom_domain || !cur.domain_token) throw unprocessable('Set a custom domain first');
    let records: string[];
    try {
      records = await this.dns(`_kasuwa-portal.${cur.custom_domain}`);
    } catch {
      records = [];
    }
    if (!records.includes(cur.domain_token)) throw unprocessable('The verification TXT record was not found yet; DNS changes can take a while');
    await this.dbs.withGlobalTx((g) => g.execute(sql`insert into portal_domain_route (host, tenant_slug, portal_slug) values (${cur.custom_domain}, ${cur.tenant_slug}, ${cur.slug})
      on conflict (host) do update set tenant_slug = excluded.tenant_slug, portal_slug = excluded.portal_slug`));
    const r = await this.t(ctx, (tx) => row<PortalRow>(tx, sql`update portal set domain_status = 'verified', updated_at = now() where id = ${id} returning *`));
    return presentPortal(r!);
  }

  /* ---------- roles ---------- */

  async roles(ctx: RequestContext, portalId: string) {
    await this.get(ctx, portalId);
    return (await this.t(ctx, (tx) => rows<{ id: string; key: string; label: string; permissions: string[]; is_system: boolean }>(tx, sql`select id, key, label, permissions, is_system from portal_role where portal_id = ${portalId} order by is_system desc, key`)))
      .map((r) => ({ id: r.id, key: r.key, label: r.label, permissions: r.permissions, isSystem: r.is_system }));
  }

  async saveRole(ctx: RequestContext, portalId: string, input: unknown) {
    const body = parse(roleSchema, input);
    return this.t(ctx, async (tx) => {
      const p = await row<{ kind: PortalKind }>(tx, sql`select kind from portal where id = ${portalId}`);
      if (!p) throw notFound('Portal not found');
      // a role can only hold permissions that make sense for the portal kind
      const allowed = new Set(DEFAULT_ROLES[p.kind].flatMap((r) => r.permissions));
      const bad = body.permissions.filter((x) => !allowed.has(x));
      if (bad.length) throw unprocessable(`These permissions do not apply to a ${p.kind} portal: ${bad.join(', ')}`);
      const existing = await row<{ is_system: boolean }>(tx, sql`select is_system from portal_role where portal_id = ${portalId} and key = ${body.key}`);
      if (existing?.is_system) throw conflict('Built-in roles cannot be changed; create a custom role instead');
      const r = await row<{ id: string }>(tx, sql`
        insert into portal_role (tenant_id, portal_id, key, label, permissions) values (${ctx.tenantId}, ${portalId}, ${body.key}, ${body.label}, ${pgArray(body.permissions)}::text[])
        on conflict (portal_id, key) do update set label = excluded.label, permissions = excluded.permissions returning id`);
      return { id: r!.id, key: body.key, label: body.label, permissions: body.permissions, isSystem: false };
    });
  }

  async deleteRole(ctx: RequestContext, portalId: string, key: string): Promise<void> {
    await this.t(ctx, async (tx) => {
      const r = await row<{ is_system: boolean }>(tx, sql`select is_system from portal_role where portal_id = ${portalId} and key = ${key}`);
      if (!r) throw notFound('Role not found');
      if (r.is_system) throw conflict('Built-in roles cannot be deleted');
      if (await row(tx, sql`select 1 from portal_user where portal_id = ${portalId} and role_key = ${key}`)) throw conflict('Users still hold this role');
      await tx.execute(sql`delete from portal_role where portal_id = ${portalId} and key = ${key}`);
    });
  }

  /* ---------- users and invitations ---------- */

  async users(ctx: RequestContext, portalId: string) {
    await this.get(ctx, portalId);
    return (await this.t(ctx, (tx) => rows<UserRow>(tx, sql`select * from portal_user where portal_id = ${portalId} order by created_at desc limit 500`))).map(presentUser);
  }

  async invite(ctx: RequestContext, portalId: string, input: unknown) {
    const body = parse(inviteSchema, input);
    const token = randomBytes(32).toString('base64url');
    const result = await this.t(ctx, async (tx) => {
      const p = await row<{ id: string; kind: PortalKind; slug: string; name: string; status: string }>(tx, sql`select id, kind, slug, name, status from portal where id = ${portalId}`);
      if (!p) throw notFound('Portal not found');
      const roleKey = body.roleKey ?? DEFAULT_ROLE_KEY[p.kind];
      if (!(await row(tx, sql`select 1 from portal_role where portal_id = ${portalId} and key = ${roleKey}`))) throw badRequest('Unknown role', [{ field: 'roleKey', message: 'Unknown role' }]);
      let companyId = body.companyId ?? null;
      let partnerId = body.partnerId ?? null;
      const personId = body.personId ?? null;
      let programmeIds = body.programmeIds ?? [];
      if (p.kind === 'customer') {
        if (!personId) throw unprocessable('A customer portal user must be linked to a contact', [{ field: 'personId', message: 'Required' }]);
        const person = await row<{ company_id: string | null }>(tx, sql`select company_id from person where id = ${personId} and deleted_at is null`);
        if (!person) throw badRequest('Unknown contact', [{ field: 'personId', message: 'Unknown contact' }]);
        // The account always follows the contact; it can only be overridden to another real account the admin names.
        companyId = companyId ?? person.company_id;
        if (!companyId) throw unprocessable('The contact has no account; link the contact to an account first', [{ field: 'companyId', message: 'Required' }]);
      }
      if (p.kind === 'partner') {
        if (!partnerId) throw unprocessable('A partner portal user must belong to a partner', [{ field: 'partnerId', message: 'Required' }]);
        if (!(await row(tx, sql`select 1 from partner where id = ${partnerId} and deleted_at is null`))) throw badRequest('Unknown partner', [{ field: 'partnerId', message: 'Unknown partner' }]);
      } else partnerId = null;
      if (p.kind === 'bpo') {
        if (!programmeIds.length) throw unprocessable('A client stakeholder needs at least one programme', [{ field: 'programmeIds', message: 'Required' }]);
        const found = await rows<{ id: string }>(tx, sql`select id from programme where id = any(${pgArray(programmeIds)}::uuid[])`);
        if (found.length !== new Set(programmeIds).size) throw badRequest('Unknown programme', [{ field: 'programmeIds', message: 'Unknown programme' }]);
      } else programmeIds = [];
      if (companyId && !(await row(tx, sql`select 1 from company where id = ${companyId} and deleted_at is null`))) throw badRequest('Unknown account', [{ field: 'companyId', message: 'Unknown account' }]);
      if (await row(tx, sql`select 1 from portal_user where portal_id = ${portalId} and lower(email) = ${body.email}`)) throw conflict('That email already has access to this portal');
      const u = await row<UserRow>(tx, sql`
        insert into portal_user (tenant_id, portal_id, email, name, role_key, person_id, company_id, partner_id, programme_ids, locale)
        values (${ctx.tenantId}, ${portalId}, ${body.email}, ${body.name ?? ''}, ${roleKey}, ${personId}, ${p.kind === 'partner' || p.kind === 'bpo' ? null : companyId}, ${partnerId}, ${pgArray(programmeIds)}::uuid[],
          coalesce((select default_locale from tenant where id = ${ctx.tenantId}), 'en')) returning *`);
      await this.createInvitation(tx, ctx, portalId, u!.id, token);
      const tenantSlug = (await row<{ slug: string }>(tx, sql`select slug from tenant where id = ${ctx.tenantId}`))!.slug;
      await this.outbox.emit(tx, ctx, { type: 'portal.user_invited', recordId: u!.id, payload: { portalId, kind: p.kind } });
      return { user: presentUser(u!), portalName: p.name, portalSlug: p.slug, tenantSlug };
    });
    await this.sendInvite(result.user.email, result.portalName, portalUrl(result.tenantSlug, result.portalSlug, `/accept?token=${token}`));
    return result.user;
  }

  private async createInvitation(tx: Tx, ctx: RequestContext, portalId: string, userId: string, token: string): Promise<void> {
    await tx.execute(sql`update portal_invitation set expires_at = now() where portal_user_id = ${userId} and accepted_at is null and expires_at > now()`);
    await tx.execute(sql`insert into portal_invitation (tenant_id, portal_id, portal_user_id, token_hash, expires_at, created_by)
      values (${ctx.tenantId}, ${portalId}, ${userId}, ${sha256(token)}, now() + make_interval(days => ${INVITE_TTL_DAYS}), ${ctx.userId})`);
  }

  private sendInvite(email: string, portalName: string, link: string): Promise<void> {
    return this.mail.send({ to: email, subject: `You have been invited to ${portalName}`, text: `Open this link to set your password and sign in: ${link}\n\nThe link expires in ${INVITE_TTL_DAYS} days.` });
  }

  async resendInvite(ctx: RequestContext, portalId: string, userId: string): Promise<void> {
    const token = randomBytes(32).toString('base64url');
    const info = await this.t(ctx, async (tx) => {
      const u = await row<{ email: string; status: string; portal_name: string; portal_slug: string; tenant_slug: string }>(tx, sql`
        select u.email, u.status, p.name as portal_name, p.slug as portal_slug, (select slug from tenant where id = u.tenant_id) as tenant_slug
        from portal_user u join portal p on p.id = u.portal_id where u.id = ${userId} and u.portal_id = ${portalId}`);
      if (!u) throw notFound('Portal user not found');
      if (u.status !== 'invited') throw conflict('This user has already accepted their invitation');
      await this.createInvitation(tx, ctx, portalId, userId, token);
      return u;
    });
    await this.sendInvite(info.email, info.portal_name, portalUrl(info.tenant_slug, info.portal_slug, `/accept?token=${token}`));
  }

  async updateUser(ctx: RequestContext, portalId: string, userId: string, input: unknown) {
    const body = parse(updateUserSchema, input);
    return this.t(ctx, async (tx) => {
      const cur = await row<UserRow & { kind: PortalKind }>(tx, sql`select u.*, p.kind from portal_user u join portal p on p.id = u.portal_id where u.id = ${userId} and u.portal_id = ${portalId} for update of u`);
      if (!cur) throw notFound('Portal user not found');
      if (body.roleKey && !(await row(tx, sql`select 1 from portal_role where portal_id = ${portalId} and key = ${body.roleKey}`))) throw badRequest('Unknown role', [{ field: 'roleKey', message: 'Unknown role' }]);
      if (body.status === 'active' && cur.status === 'invited') throw unprocessable('The user must accept their invitation first');
      if (body.programmeIds) {
        if (cur.kind !== 'bpo') throw unprocessable('Only client portal users have programmes');
        const found = await rows<{ id: string }>(tx, sql`select id from programme where id = any(${pgArray(body.programmeIds)}::uuid[])`);
        if (!body.programmeIds.length || found.length !== new Set(body.programmeIds).size) throw badRequest('Unknown programme', [{ field: 'programmeIds', message: 'Unknown programme' }]);
      }
      const r = await row<UserRow>(tx, sql`
        update portal_user set role_key = ${body.roleKey ?? cur.role_key}, status = ${body.status ?? cur.status}, name = ${body.name ?? cur.name},
          programme_ids = ${pgArray(body.programmeIds ?? cur.programme_ids)}::uuid[], updated_at = now() where id = ${userId} returning *`);
      if (body.status === 'disabled' || body.programmeIds || body.roleKey) {
        // Sessions are resolved live, so a role or programme change applies at once; disabling also revokes.
        if (body.status === 'disabled') await tx.execute(sql`update portal_session set revoked_at = now() where portal_user_id = ${userId} and revoked_at is null`);
      }
      return presentUser(r!);
    });
  }

  async removeUser(ctx: RequestContext, portalId: string, userId: string): Promise<void> {
    await this.t(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from portal_user where id = ${userId} and portal_id = ${portalId}`);
      if (!r.rowCount) throw notFound('Portal user not found');
    });
  }
}
