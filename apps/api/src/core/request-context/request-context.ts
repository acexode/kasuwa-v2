import { AsyncLocalStorage } from 'node:async_hooks';
import { ALL_PERMISSION_FLAGS } from '@kasuwa/shared';

export type ActorType = 'user' | 'api_key' | 'agent' | 'system' | 'workflow' | 'app' | 'portal';
export type Actor = { type: ActorType; id: string };

/**
 * Who is calling, in which tenant, with which programmes and permissions.
 * Built by `TenantGuard` (HTTP) or `systemContext()` (workers, cron). Pass it to `withTenantTx`.
 */
export type RequestContext = {
  tenantId: string;
  /** Global user id. For non-user actors this is the all-zero uuid. */
  userId: string;
  /** `tenant_member.id`; null for api keys, agents and system actors. */
  memberId: string | null;
  /** Visible programmes, or '*' for tenant-wide access. Drives RLS (`app.programme_ids`). */
  programmeIds: string[] | '*';
  roleIds: string[];
  permissionFlags: Set<string>;
  locale: string;
  timeZone: string;
  actor: Actor;
  /** Display name of the acting user (written to created_by/updated_by). Optional additive field. */
  userName?: string;
  /** Set by the workflow engine when actor.type is 'workflow': copied onto record.* events for loop detection. */
  causation?: { workflowIds: string[]; depth: number };
};

export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

type Holder = { ctx?: RequestContext; reqId?: string };
const als = new AsyncLocalStorage<Holder>();

/** Wraps a request (middleware) or job so `getRequestContext()` works anywhere beneath it. */
export function runWithContextHolder<T>(fn: () => T, initial: Holder = {}): T {
  return als.run(initial, fn);
}

/** Runs `fn` with `ctx` as the current context (workers, tests). */
export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return als.run({ ctx }, fn);
}

export function setRequestContext(ctx: RequestContext): void {
  const holder = als.getStore();
  if (holder) holder.ctx = ctx;
}

export function getRequestContext(): RequestContext {
  const ctx = als.getStore()?.ctx;
  if (!ctx) throw new Error('No RequestContext: route is missing TenantGuard (use @TenantRoute())');
  return ctx;
}

export function tryGetRequestContext(): RequestContext | undefined {
  return als.getStore()?.ctx;
}

/** Full-access context for background work in one tenant. The `actor` records who is acting. */
export function systemContext(tenantId: string, actor: Actor = { type: 'system', id: NIL_UUID }): RequestContext {
  return {
    tenantId,
    userId: NIL_UUID,
    memberId: null,
    programmeIds: '*',
    roleIds: [],
    permissionFlags: new Set(ALL_PERMISSION_FLAGS),
    locale: 'en',
    timeZone: 'UTC',
    actor,
  };
}
