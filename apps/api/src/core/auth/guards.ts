import {
  applyDecorators, CanActivate, ExecutionContext, Injectable, UseGuards, createParamDecorator, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { Inject } from '@nestjs/common';
import { Redis } from 'ioredis';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService, row, rows } from '../db/db.service';
import { forbidden, ProblemException, unauthorized } from '../http/problem';
import { MetadataService } from '../metadata/metadata.service';
import { PermissionService } from '../permissions/permission.service';
import { RedisService } from '../redis/redis.module';
import { NIL_UUID, RequestContext, setRequestContext } from '../request-context/request-context';
import { AuthPrincipal, AuthStrategyRegistry } from './auth-strategy';

export type KasuwaRequest = Request & { principal?: AuthPrincipal; kasuwaCtx?: RequestContext };

/** The SSE route cannot set headers (EventSource), so it may pass the token and tenant as query parameters. */
const QUERY_AUTH_PATH = /\/events\/stream$/;

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly registry: AuthStrategyRegistry) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<KasuwaRequest>();
    const principal = await this.registry.authenticate(req);
    if (!principal) throw unauthorized();
    req.principal = principal;
    return true;
  }
}

type TenantRow = { id: string; slug: string; status: string; default_locale: string; default_time_zone: string };

/** Resolves `X-Kasuwa-Tenant`, checks membership and builds the RequestContext (docs/ARCHITECTURE.md section 5). */
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(
    private readonly dbs: DbService,
    private readonly permissions: PermissionService,
    private readonly metadata: MetadataService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<KasuwaRequest>();
    const principal = req.principal;
    if (!principal) throw unauthorized();

    const header = req.header('x-kasuwa-tenant');
    const fromQuery = QUERY_AUTH_PATH.test(req.path) && typeof req.query.tenant === 'string' ? req.query.tenant : undefined;
    const slug = (header ?? fromQuery ?? '').trim().toLowerCase();

    let tenant: TenantRow | undefined;
    if (principal.tenantId) {
      tenant = await row<TenantRow>(this.dbs.db, sql`select id, slug, status, default_locale, default_time_zone from tenant where id = ${principal.tenantId}`);
    } else {
      if (!slug) throw new ProblemException(400, 'Bad Request', 'X-Kasuwa-Tenant header is required', undefined, 'tenant-required');
      tenant = await row<TenantRow>(this.dbs.db, sql`select id, slug, status, default_locale, default_time_zone from tenant where slug = ${slug}`);
    }
    // Same answer for "no such tenant" and "not a member": do not reveal which tenants exist.
    if (!tenant) throw forbidden('You are not a member of this tenant');
    if (tenant.status !== 'active') throw forbidden('This tenant is suspended');

    const pre: RequestContext = {
      tenantId: tenant.id, userId: principal.userId, memberId: null, programmeIds: [], roleIds: [], permissionFlags: new Set(),
      locale: tenant.default_locale, timeZone: tenant.default_time_zone, actor: principal.actor,
    };

    // Fetched before the transaction so the guard never holds one connection while waiting for another.
    const u = await row<{ name: string; locale: string; time_zone: string }>(this.dbs.db, sql`select name, locale, time_zone from "user" where id = ${principal.userId}`);
    const ctx = await this.dbs.withTenantTx(pre, async (tx) => {
      if (principal.tenantId) {
        // Machine principal: roles come from the principal, no membership row.
        const grants = await this.permissions.loadActorGrants(tx, tenant!.id, principal.actor.type, principal.actor.id);
        const roleIds = principal.roleIds ?? grants.roleIds;
        return { ...pre, roleIds, permissionFlags: grants.flags, programmeIds: principal.programmeIds ?? (grants.accessAllProgrammes ? '*' : []) } satisfies RequestContext;
      }
      const m = await row<{ id: string; status: string }>(tx, sql`select id, status from tenant_member where tenant_id = ${tenant!.id} and user_id = ${principal.userId}`);
      if (!m || m.status !== 'active') throw forbidden('You are not a member of this tenant');
      const grants = await this.permissions.loadActorGrants(tx, tenant!.id, 'member', m.id);
      const programmes = await rows<{ programme_id: string }>(tx, sql`select programme_id from programme_member where user_id = ${principal.userId}`);
      return {
        ...pre,
        memberId: m.id,
        roleIds: grants.roleIds,
        permissionFlags: grants.flags,
        programmeIds: grants.accessAllProgrammes ? ('*' as const) : programmes.map((p) => p.programme_id),
        locale: u?.locale ?? pre.locale,
        timeZone: u?.time_zone ?? pre.timeZone,
        userName: u?.name ?? '',
      } satisfies RequestContext;
    });

    await this.permissions.prime(ctx);
    await this.metadata.index(ctx.tenantId);
    req.kasuwaCtx = ctx;
    setRequestContext(ctx);
    return true;
  }
}

/** Auth + tenant resolution for a route or controller. This is what feature modules use. */
export const TenantRoute = (): ClassDecorator & MethodDecorator =>
  applyDecorators(
    UseGuards(JwtAuthGuard, TenantGuard),
    ApiBearerAuth(),
    ApiHeader({ name: 'X-Kasuwa-Tenant', description: 'Tenant slug', required: true }),
  );

/** Injects the RequestContext built by `TenantGuard`. */
export const Ctx = createParamDecorator((_data: unknown, host: ExecutionContext): RequestContext => {
  const req = host.switchToHttp().getRequest<KasuwaRequest>();
  if (!req.kasuwaCtx) throw new Error('Ctx() used on a route without @TenantRoute()');
  return req.kasuwaCtx;
});

export const Principal = createParamDecorator((_d: unknown, host: ExecutionContext): AuthPrincipal => {
  const req = host.switchToHttp().getRequest<KasuwaRequest>();
  if (!req.principal) throw unauthorized();
  return req.principal;
});

// ---- throttling (Redis token bucket) -------------------------------------------

type ThrottleOpts = { name: string; capacity: number; perMinute: number };
const THROTTLE_KEY = 'kasuwa:throttle';
export const Throttle = (opts: ThrottleOpts) => SetMetadata(THROTTLE_KEY, opts);

const BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil then tokens = capacity; ts = now end
tokens = math.min(capacity, tokens + (now - ts) * rate / 1000)
local allowed = 0
if tokens >= 1 then tokens = tokens - 1; allowed = 1 end
redis.call('HMSET', key, 'tokens', tokens, 'ts', now)
redis.call('PEXPIRE', key, math.ceil(capacity / rate * 1000) + 1000)
return allowed
`;

@Injectable()
export class ThrottleGuard implements CanActivate {
  private readonly redis: Redis;

  constructor(
    private readonly reflector: Reflector,
    redis: RedisService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.redis = redis.client;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const opts = this.reflector.get<ThrottleOpts | undefined>(THROTTLE_KEY, context.getHandler());
    if (!opts || this.config.AUTH_THROTTLE_DISABLED) return true;
    const req = context.switchToHttp().getRequest<Request>();
    try {
      const ok = await this.redis.eval(BUCKET_LUA, 1, `kasuwa:tb:${opts.name}:${req.ip}`, opts.capacity, opts.perMinute / 60, Date.now());
      if (ok !== 1) throw new ProblemException(429, 'Too Many Requests', 'Slow down and try again shortly', undefined, 'rate-limited');
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      // Redis trouble must not lock everyone out of signing in.
    }
    return true;
  }
}

export const NIL_ACTOR_ID = NIL_UUID;
export const AuthenticatedRoute = (): ClassDecorator & MethodDecorator => applyDecorators(UseGuards(JwtAuthGuard), ApiBearerAuth());
