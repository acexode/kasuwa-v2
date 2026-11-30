import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { DbService } from '../src/core/db/db.service';
import type { AppConfig } from '../src/core/config/config';
import type { RequestContext } from '../src/core/request-context/request-context';
import './setup-env';

export type S2Fixture = {
  db: DbService;
  tenantId: string;
  otherTenantId: string;
  /** A plain member (no VIEWS flag). */
  ctx: RequestContext;
  /** Another member of the same tenant, with the VIEWS flag. */
  adminCtx: RequestContext;
  otherCtx: RequestContext;
  objects: { person: string; opportunity: string };
  fieldIds: Record<string, string>;
  close: () => Promise<void>;
};

/** Seeds two tenants, members and minimal object metadata through the owner role. */
export async function createS2Fixture(): Promise<S2Fixture> {
  const pool = new Pool({ connectionString: process.env.DATABASE_OWNER_URL, max: 1 });
  const db = new DbService({ DATABASE_APP_URL: process.env.DATABASE_APP_URL, DATABASE_OWNER_URL: process.env.DATABASE_OWNER_URL } as AppConfig);
  const suffix = randomUUID().slice(0, 8);
  // FORCE RLS applies to the owner too: switch the session tenant before writing each tenant's rows.
  const as = (tenantId: string) => pool.query(`select set_config('app.tenant_id', $1, false)`, [tenantId]);
  const one = async (q: string, p: unknown[]) => (await pool.query(q, p)).rows[0].id as string;

  const tenant = async (name: string) => one(`insert into tenant (slug, name) values ($1, $1) returning id`, [`s2-${name}-${suffix}`]);
  const member = async (t: string, label: string) => {
    const userId = await one(`insert into "user" (email, password_hash) values ($1, 'x') returning id`, [`${label}-${suffix}@x.test`]);
    await as(t);
    const memberId = await one(`insert into tenant_member (tenant_id, user_id) values ($1, $2) returning id`, [t, userId]);
    return { userId, memberId };
  };
  const tA = await tenant('a');
  const tB = await tenant('b');
  const alice = await member(tA, 'alice');
  const bob = await member(tA, 'bob');
  const eve = await member(tB, 'eve');

  await as(tA);
  const objects: Record<string, string> = {};
  const fieldIds: Record<string, string> = {};
  for (const [api, plural] of [['person', 'People'], ['opportunity', 'Opportunities']] as const) {
    const o = await one(
      `insert into object_metadata (tenant_id, universal_id, api_name, label_singular, label_plural, storage, table_name)
       values ($1, gen_random_uuid(), $2, $2, $3, 'table', $2) returning id`, [tA, api, plural]);
    objects[api] = o;
    const fields = api === 'opportunity' ? [['name', 'TEXT'], ['stage', 'SELECT'], ['amount', 'CURRENCY']] : [['name', 'FULL_NAME'], ['city', 'TEXT']];
    for (const [fname, type] of fields) {
      fieldIds[`${api}.${fname}`] = await one(
        `insert into field_metadata (tenant_id, object_id, universal_id, api_name, label, type) values ($1, $2, gen_random_uuid(), $3, $3, $4) returning id`,
        [tA, o, fname, type]);
    }
  }
  await pool.end();

  const base = (tenantId: string, who: { userId: string; memberId: string }, flags: string[]): RequestContext => ({
    tenantId, userId: who.userId, memberId: who.memberId, programmeIds: '*', roleIds: [], permissionFlags: new Set(flags),
    locale: 'en', timeZone: 'UTC', actor: { type: 'user', id: who.userId },
  });
  return {
    db, tenantId: tA, otherTenantId: tB,
    ctx: base(tA, bob, []),
    adminCtx: base(tA, alice, ['VIEWS']),
    otherCtx: base(tB, eve, ['VIEWS']),
    objects: objects as S2Fixture['objects'], fieldIds,
    close: () => db.onApplicationShutdown(),
  };
}
