import { applyDecorators, CanActivate, createParamDecorator, ExecutionContext, Injectable, SetMetadata, UseGuards } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { DbService, row } from '../../core/db/db.service';
import { forbidden, unauthorized } from '../../core/http/problem';
import { NIL_UUID, systemContext, type RequestContext } from '../../core/request-context/request-context';
import { sha256 } from '../security/lib/tokens';
import type { PortalKind } from './portal-roles';

export const PORTAL_TOKEN_PREFIX = 'kpt_';

/** The authenticated portal user. This is NOT a RequestContext: it carries no tenant permission flags and no roles. */
export type PortalPrincipal = {
  tenantId: string;
  portalId: string;
  portalKind: PortalKind;
  portalUserId: string;
  sessionId: string;
  email: string;
  name: string;
  locale: string;
  roleKey: string;
  permissions: ReadonlySet<string>;
  personId: string | null;
  companyId: string | null;
  partnerId: string | null;
  programmeIds: string[];
  /** The portal's feature switches (Settings > Portals). A missing key means on. */
  features: Readonly<Record<string, boolean>>;
};

export type PortalRequest = Request & { portal?: PortalPrincipal };

/** `kpt_<tenant id without dashes>_<secret>`: the tenant is in the token so the lookup can run under that tenant's RLS. */
export function formatPortalToken(tenantId: string, secret: string): string {
  return `${PORTAL_TOKEN_PREFIX}${tenantId.replaceAll('-', '')}_${secret}`;
}

export function parsePortalToken(token: string): { tenantId: string; secret: string } | null {
  const m = /^kpt_([0-9a-f]{32})_([A-Za-z0-9_-]{32,})$/.exec(token);
  if (!m) return null;
  const h = m[1]!;
  return { tenantId: `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`, secret: m[2]! };
}

/**
 * The context portal code uses to touch the database. Deliberately powerless: no member, no roles, no permission flags,
 * and programmes limited to the user's own. Tenant data reachable through it is what RLS allows for those programmes;
 * every portal query additionally scopes by the user's own account, partner or programme explicitly.
 */
export function portalDbContext(p: PortalPrincipal): RequestContext {
  return {
    tenantId: p.tenantId, userId: NIL_UUID, memberId: null, programmeIds: p.programmeIds, roleIds: [], permissionFlags: new Set(),
    locale: p.locale, timeZone: 'UTC', actor: { type: 'portal', id: p.portalUserId }, userName: p.name,
  };
}

/** For the narrow set of writes the portal layer performs on the user's behalf (it applies its own scoping first). */
export function portalSystemContext(tenantId: string, portalUserId: string): RequestContext {
  return systemContext(tenantId, { type: 'portal', id: portalUserId });
}

type SessionRow = {
  session_id: string; portal_user_id: string; portal_id: string; kind: string; email: string; name: string; locale: string; role_key: string;
  person_id: string | null; company_id: string | null; partner_id: string | null; programme_ids: string[]; permissions: string[] | null; features: Record<string, boolean> | null;
};

@Injectable()
export class PortalSessionResolver {
  constructor(private readonly dbs: DbService) {}

  /** Returns the principal for an opaque portal token, or null. Never throws for a bad token. */
  async resolve(token: string): Promise<PortalPrincipal | null> {
    const parsed = parsePortalToken(token);
    if (!parsed) return null;
    const hash = sha256(parsed.secret);
    const r = await this.dbs.withTenantTx(systemContext(parsed.tenantId), (tx) =>
      row<SessionRow>(tx, sql`
        select s.id as session_id, u.id as portal_user_id, u.portal_id, p.kind, u.email, u.name, u.locale, u.role_key, u.person_id, u.company_id,
          u.partner_id, u.programme_ids, r.permissions, p.settings->'features' as features
        from portal_session s
        join portal_user u on u.id = s.portal_user_id
        join portal p on p.id = u.portal_id
        left join portal_role r on r.portal_id = u.portal_id and r.key = u.role_key
        where s.token_hash = ${hash} and s.revoked_at is null and s.expires_at > now() and u.status = 'active' and p.status = 'active'`),
    ).catch(() => undefined);
    if (!r) return null;
    return {
      tenantId: parsed.tenantId, portalId: r.portal_id, portalKind: r.kind as PortalKind, portalUserId: r.portal_user_id, sessionId: r.session_id,
      email: r.email, name: r.name, locale: r.locale, roleKey: r.role_key, permissions: new Set(r.permissions ?? []),
      personId: r.person_id, companyId: r.company_id, partnerId: r.partner_id, programmeIds: r.programme_ids ?? [],
      features: r.features ?? {},
    };
  }
}

/** Features a portal must switch on (a missing key means off); every other feature is on until switched off. */
export const OPT_IN_FEATURES: ReadonlySet<string> = new Set(['invoices', 'contact', 'callback', 'chat']);
export const featureOn = (features: Readonly<Record<string, boolean>>, key: string): boolean => (OPT_IN_FEATURES.has(key) ? features[key] === true : features[key] !== false);

type PortalRouteOpts = { kind?: PortalKind; perms?: string[]; feature?: 'tickets' | 'help' | 'community' | 'assistant' | 'invoices' | 'contact' | 'callback' | 'chat' };
const PORTAL_ROUTE_KEY = 'kasuwa:portal-route';

/** Guards a portal route: opaque portal token only (member JWTs are rejected), optional portal kind and permissions. */
@Injectable()
export class PortalGuard implements CanActivate {
  constructor(private readonly resolver: PortalSessionResolver, private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<PortalRequest>();
    const header = req.header('authorization');
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token.startsWith(PORTAL_TOKEN_PREFIX)) throw unauthorized();
    const principal = await this.resolver.resolve(token);
    if (!principal) throw unauthorized();
    const opts = this.reflector.getAllAndOverride<PortalRouteOpts | undefined>(PORTAL_ROUTE_KEY, [context.getHandler(), context.getClass()]) ?? {};
    if (opts.kind && principal.portalKind !== opts.kind) throw forbidden('This area belongs to a different portal');
    if (opts.feature && !featureOn(principal.features, opts.feature)) throw forbidden('This feature is turned off for this portal');
    for (const perm of opts.perms ?? []) if (!principal.permissions.has(perm)) throw forbidden('Your portal role does not allow this');
    req.portal = principal;
    return true;
  }
}

export const PortalRoute = (opts: PortalRouteOpts = {}): ClassDecorator & MethodDecorator =>
  applyDecorators(SetMetadata(PORTAL_ROUTE_KEY, opts), UseGuards(PortalGuard), ApiBearerAuth('portal'));

export const Portal = createParamDecorator((_d: unknown, host: ExecutionContext): PortalPrincipal => {
  const p = host.switchToHttp().getRequest<PortalRequest>().portal;
  if (!p) throw new Error('Portal() used on a route without @PortalRoute()');
  return p;
});

/** Per-method kind/permission requirement on a controller that already has `@PortalRoute()` (no second guard run). */
export const PortalRequire = (opts: PortalRouteOpts): MethodDecorator => SetMetadata(PORTAL_ROUTE_KEY, opts);
