import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql, SQL } from 'drizzle-orm';
import { Pool, types } from 'pg';
import { APP_CONFIG, AppConfig } from '../config/config';
import type { RequestContext } from '../request-context/request-context';

// Dates stay strings (no timezone surprises); bigint as string; numeric stays string.
types.setTypeParser(1082, (v) => v);
types.setTypeParser(20, (v) => v);

export type Db = NodePgDatabase;
/** A drizzle transaction. All repositories take one of these explicitly. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Runs a query on a Tx (or Db) and returns its rows. */
export async function rows<T = Record<string, unknown>>(tx: Tx | Db, query: SQL): Promise<T[]> {
  const res = await tx.execute(query);
  return res.rows as T[];
}

export async function row<T = Record<string, unknown>>(tx: Tx | Db, query: SQL): Promise<T | undefined> {
  return (await rows<T>(tx, query))[0];
}

/** drizzle returns timestamps as raw Postgres text ('2026-11-27 01:14:15.945+00'); this turns them into Dates. */
export function toDate(v: unknown): Date {
  if (v instanceof Date) return v;
  let s = String(v).replace(' ', 'T');
  if (/[+-]\d\d$/.test(s)) s += ':00';
  else if (!/(Z|[+-]\d\d:\d\d)$/.test(s)) s += 'Z';
  return new Date(s);
}

export const toIso = (v: unknown): string => toDate(v).toISOString();

export function programmeSetting(ids: string[] | '*'): string {
  return ids === '*' ? '*' : `{${ids.join(',')}}`;
}

@Injectable()
export class DbService implements OnApplicationShutdown {
  /** Runtime pool: role `kasuwa_app` (NOBYPASSRLS). Everything request-driven goes through this. */
  readonly appPool: Pool;
  /** Owner pool: migrations, outbox dispatcher, key bootstrap. Never use it for request-driven queries. */
  readonly ownerPool: Pool;
  readonly db: Db;
  readonly ownerDb: Db;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.appPool = new Pool({ connectionString: config.DATABASE_APP_URL, max: 10 });
    this.ownerPool = new Pool({ connectionString: config.DATABASE_OWNER_URL, max: 4 });
    this.appPool.on('error', () => undefined);
    this.ownerPool.on('error', () => undefined);
    this.db = drizzle(this.appPool);
    this.ownerDb = drizzle(this.ownerPool);
  }

  /**
   * Opens a transaction on the app role with the tenant, user, programme, member and role settings that RLS policies read
   * (`app.member_id` and `app.role_ids` feed S1's row rules; empty means "derive from the database").
   * This is the only way feature code should touch tenant data.
   */
  async withTenantTx<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select
        set_config('app.tenant_id', ${ctx.tenantId}, true),
        set_config('app.user_id', ${ctx.userId}, true),
        set_config('app.programme_ids', ${programmeSetting(ctx.programmeIds)}, true),
        set_config('app.member_id', ${ctx.memberId ?? ''}, true),
        set_config('app.role_ids', ${ctx.roleIds.join(',')}, true),
        set_config('statement_timeout', '30000', true)`);
      return fn(tx);
    });
  }

  /** For auth flows that run before a tenant is chosen: sets only `app.user_id` (sees the user's own memberships). */
  async withUserTx<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      return fn(tx);
    });
  }

  /** Plain transaction for global tables (`user`, `session`, `tenant`) that have no RLS. */
  async withGlobalTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.appPool.end(), this.ownerPool.end()]);
  }
}
