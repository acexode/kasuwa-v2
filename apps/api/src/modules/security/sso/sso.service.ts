import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { SAML } from '@node-saml/node-saml';
import * as oidc from 'openid-client';
import { z } from 'zod';
import { DbService, row, rows } from '../../../core/db/db.service';
import { RequestContext, systemContext } from '../../../core/request-context/request-context';
import { badRequest, forbidden, notFound } from '../errors';
import { joinTenant, seatLimitMessage } from '../invitations.service';
import { decryptSecret, encryptSecret } from '../lib/crypto';
import { emitEvent } from '../settings.service';
import { parseSamlMetadata, MetadataError } from './metadata';

const Domains = z.array(z.string().toLowerCase().regex(/^([a-z0-9-]+\.)+[a-z]{2,}$/)).max(20);
const SamlConfig = z.object({ entryPoint: z.string().url().startsWith('https://'), issuer: z.string().min(1), idpCert: z.string().min(1) });
const OidcConfig = z.object({ issuerUrl: z.string().url(), clientId: z.string().min(1), clientSecret: z.string().min(1), scopes: z.string().default('openid email profile') });

export const ProviderInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('saml'), name: z.string().min(1).max(80), domains: Domains.default([]), defaultRoleId: z.string().uuid().nullable().optional(), jitEnabled: z.boolean().optional(), enabled: z.boolean().optional(), config: SamlConfig }),
  z.object({ kind: z.literal('oidc'), name: z.string().min(1).max(80), domains: Domains.default([]), defaultRoleId: z.string().uuid().nullable().optional(), jitEnabled: z.boolean().optional(), enabled: z.boolean().optional(), config: OidcConfig }),
]);

type ProviderRow = { id: string; tenant_id: string; kind: 'saml' | 'oidc'; name: string; domains: string[]; config: Record<string, string>; default_role_id: string | null; jit_enabled: boolean; enabled: boolean };

const present = (p: ProviderRow) => ({
  id: p.id,
  kind: p.kind,
  name: p.name,
  domains: p.domains,
  defaultRoleId: p.default_role_id,
  jitEnabled: p.jit_enabled,
  enabled: p.enabled,
  // Secrets never leave the server.
  config: p.kind === 'saml' ? { entryPoint: p.config.entryPoint, issuer: p.config.issuer } : { issuerUrl: p.config.issuerUrl, clientId: p.config.clientId, scopes: p.config.scopes },
});

export type SsoProfile = { email: string; name?: string };

@Injectable()
export class SsoService {
  constructor(private readonly db: DbService) {}

  private callbackUrl(providerId: string): string {
    return `${process.env.API_URL ?? 'http://localhost:4100'}/api/v1/auth/sso/${providerId}/callback`;
  }

  async list(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) => rows<ProviderRow>(tx, sql`select * from sso_provider order by name`));
    return r.map(present);
  }

  async create(ctx: RequestContext, input: unknown) {
    const parsed = ProviderInput.safeParse(input);
    if (!parsed.success) throw badRequest('Invalid provider', parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })));
    const p = parsed.data;
    const config = p.kind === 'oidc' ? { issuerUrl: p.config.issuerUrl, clientId: p.config.clientId, clientSecretEnc: encryptSecret(p.config.clientSecret), scopes: p.config.scopes } : p.config;
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await row<ProviderRow>(
        tx,
        sql`insert into sso_provider (tenant_id, kind, name, domains, config, default_role_id, jit_enabled, enabled)
          values (${ctx.tenantId}, ${p.kind}, ${p.name}, ${`{${p.domains.join(',')}}`}::text[], ${JSON.stringify(config)}::jsonb, ${p.defaultRoleId ?? null}, ${p.jitEnabled ?? true}, ${p.enabled ?? true}) returning *`,
      );
      await emitEvent(tx, ctx, 'sso.provider.created', { kind: p.kind, name: p.name }, r!.id);
      return present(r!);
    });
  }

  async setEnabled(ctx: RequestContext, id: string, enabled: boolean): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update sso_provider set enabled = ${enabled}, updated_at = now() where id = ${id} returning id`);
      if (!r) throw notFound('Provider');
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`delete from sso_provider where id = ${id} returning id`);
      if (!r) throw notFound('Provider');
      await emitEvent(tx, ctx, 'sso.provider.deleted', {}, id);
    });
  }

  /** Builds SAML provider settings from pasted IdP metadata XML. */
  importSamlMetadata(xml: string): { entryPoint: string; issuer: string; idpCert: string } {
    try {
      const m = parseSamlMetadata(xml);
      return { entryPoint: m.entryPoint, issuer: m.entityId, idpCert: m.certs[0]! };
    } catch (e) {
      if (e instanceof MetadataError) throw badRequest(e.message, [{ field: 'metadataXml', message: e.message }]);
      throw e;
    }
  }

  /** Public: which IdP, if any, handles this email domain. Generic answer when none, so domains are not enumerable beyond need. */
  async discover(email: string) {
    const domain = email.split('@')[1]?.toLowerCase();
    if (!domain) return { providers: [] };
    const r = await this.db.withGlobalTx((tx) => rows<{ id: string; tenant_slug: string; kind: string; name: string }>(tx, sql`select id, tenant_slug, kind, name from kasuwa_sso_discover(${domain})`));
    return { providers: r.map((p) => ({ id: p.id, tenantSlug: p.tenant_slug, kind: p.kind, name: p.name })) };
  }

  private async loadProvider(id: string): Promise<ProviderRow> {
    // Pre-login: tenant unknown, so resolve the tenant through the discovery function, then read under that tenant.
    const hit = await this.db.withGlobalTx((tx) => row<{ tenant_id: string }>(tx, sql`select tenant_id from kasuwa_sso_provider_tenant(${id})`)).catch(() => undefined);
    if (!hit) throw notFound('Provider');
    const p = await this.db.withTenantTx(systemContext(hit.tenant_id), (tx) => row<ProviderRow>(tx, sql`select * from sso_provider where id = ${id} and enabled`));
    if (!p) throw notFound('Provider');
    return p;
  }

  /** Step 1: where to send the browser. `state` is an opaque, single-use value the caller stores in a cookie. */
  async startLogin(providerId: string, state: string): Promise<{ redirectUrl: string; cookie?: Record<string, string> }> {
    const p = await this.loadProvider(providerId);
    if (p.kind === 'saml') {
      const saml = this.saml(p);
      return { redirectUrl: await saml.getAuthorizeUrlAsync(state, undefined, {}) };
    }
    const cfg = await this.oidcConfig(p);
    const verifier = oidc.randomPKCECodeVerifier();
    const nonce = oidc.randomNonce();
    const url = oidc.buildAuthorizationUrl(cfg, {
      redirect_uri: this.callbackUrl(p.id),
      scope: p.config.scopes ?? 'openid email profile',
      state,
      nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
    });
    return { redirectUrl: url.href, cookie: { verifier, nonce } };
  }

  /** Step 2 (SAML): validates the signed POST response. */
  async completeSaml(providerId: string, body: Record<string, string>): Promise<SsoProfile> {
    const p = await this.loadProvider(providerId);
    if (p.kind !== 'saml') throw badRequest('Not a SAML provider');
    const { profile } = await this.saml(p).validatePostResponseAsync(body).catch(() => {
      throw forbidden('SSO response could not be validated');
    });
    const email = String(profile?.email ?? profile?.nameID ?? '').toLowerCase();
    if (!email.includes('@')) throw forbidden('The identity provider did not release an email address');
    return { email, name: typeof profile?.displayName === 'string' ? profile.displayName : undefined };
  }

  /** Step 2 (OIDC): exchanges the code (PKCE, state and nonce checked by the library). */
  async completeOidc(providerId: string, currentUrl: URL, saved: { verifier: string; nonce: string; state: string }): Promise<SsoProfile> {
    const p = await this.loadProvider(providerId);
    if (p.kind !== 'oidc') throw badRequest('Not an OIDC provider');
    const cfg = await this.oidcConfig(p);
    const tokens = await oidc.authorizationCodeGrant(cfg, currentUrl, { pkceCodeVerifier: saved.verifier, expectedNonce: saved.nonce, expectedState: saved.state }).catch(() => {
      throw forbidden('SSO response could not be validated');
    });
    const claims = tokens.claims();
    const email = String(claims?.email ?? '').toLowerCase();
    if (!email.includes('@') || claims?.email_verified === false) throw forbidden('The identity provider did not release a verified email address');
    return { email, name: typeof claims?.name === 'string' ? claims.name : undefined };
  }

  /**
   * After a validated assertion: finds the user, or creates one just-in-time with the provider's default role.
   * The email's domain must be one the provider is configured for, so an IdP cannot mint users for other domains.
   */
  async provision(providerId: string, profile: SsoProfile): Promise<{ userId: string; tenantId: string; memberId: string; created: boolean }> {
    const p = await this.loadProvider(providerId);
    const domain = profile.email.split('@')[1]!;
    if (p.domains.length > 0 && !p.domains.includes(domain)) throw forbidden('This identity provider is not authorised for that email domain');
    const ctx = systemContext(p.tenant_id);
    return this.db.withTenantTx(ctx, async (tx) => {
      let created = false;
      let u = await row<{ id: string }>(tx, sql`select id from "user" where lower(email) = ${profile.email}`);
      const existing = u ? await row<{ id: string; status: string }>(tx, sql`select id, status from tenant_member where user_id = ${u.id}`) : undefined;
      if (existing) {
        if (existing.status !== 'active') throw forbidden('This account has been deactivated');
        return { userId: u!.id, tenantId: p.tenant_id, memberId: existing.id, created: false };
      }
      if (!p.jit_enabled || !p.default_role_id) throw forbidden('You have not been invited to this workspace');
      if (!u) {
        // Random password hash: SSO users cannot sign in with a password until they set one via reset.
        u = await row<{ id: string }>(tx, sql`insert into "user" (id, email, password_hash, name, email_verified_at) values (${randomUUID()}, ${profile.email}, ${`!sso-${randomUUID()}`}, ${profile.name ?? ''}, now()) returning id`);
        created = true;
      }
      const full = await seatLimitMessage(tx);
      if (full) throw forbidden(full);
      const memberId = await joinTenant(tx, p.tenant_id, u!.id, p.default_role_id);
      await emitEvent(tx, { ...ctx, userId: u!.id }, 'member.provisioned_via_sso', { providerId, memberId }, memberId);
      return { userId: u!.id, tenantId: p.tenant_id, memberId, created };
    });
  }

  /**
   * Password login is blocked when the tenant requires SSO, unless the member holds SSO_BYPASS.
   * `flags` are the member's effective permission flags.
   */
  static passwordLoginAllowed(ssoRequired: boolean, flags: ReadonlySet<string>): boolean {
    return !ssoRequired || flags.has('SSO_BYPASS');
  }

  private saml(p: ProviderRow): SAML {
    return new SAML({
      callbackUrl: this.callbackUrl(p.id),
      entryPoint: p.config.entryPoint,
      issuer: process.env.SAML_SP_ENTITY_ID ?? `${process.env.API_URL ?? 'http://localhost:4100'}/saml/sp`,
      idpCert: p.config.idpCert!,
      wantAssertionsSigned: true,
      wantAuthnResponseSigned: false,
      audience: process.env.SAML_SP_ENTITY_ID ?? `${process.env.API_URL ?? 'http://localhost:4100'}/saml/sp`,
      acceptedClockSkewMs: 120_000,
      disableRequestedAuthnContext: true,
    });
  }

  private async oidcConfig(p: ProviderRow): Promise<oidc.Configuration> {
    const secret = decryptSecret(p.config.clientSecretEnc!);
    const insecure = process.env.NODE_ENV !== 'production' && p.config.issuerUrl!.startsWith('http://');
    return oidc.discovery(new URL(p.config.issuerUrl!), p.config.clientId!, secret, undefined, insecure ? { execute: [oidc.allowInsecureRequests] } : undefined);
  }
}
