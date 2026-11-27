import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { loadConfig } from '../../src/core/config/config';
import { DbService, type Tx } from '../../src/core/db/db.service';
import { systemContext, type RequestContext } from '../../src/core/request-context/request-context';
import { AccountsService, OAUTH_SERVICE } from '../../src/modules/connected-accounts/accounts.service';
import { OAuthService } from '../../src/modules/connected-accounts/oauth';
import { createSecretBox } from '../../src/modules/mail-common/secret-box';
import { ImportService } from '../../src/modules/messaging/import.service';
import { ParticipantService } from '../../src/modules/messaging/participants.service';
import { DriverFactory } from '../../src/modules/messaging/sync/driver-factory';
import { ComposerService } from '../../src/modules/messaging/composer.service';
import { TrackingService } from '../../src/modules/messaging/tracking.service';
import { SyncService } from '../../src/modules/messaging/sync/sync.service';

export const OAUTH_CFG = {
  google: { clientId: 'gid', clientSecret: 'gsecret' },
  microsoft: { clientId: 'mid', clientSecret: 'msecret', tenant: 'common' },
  redirectBase: 'http://localhost:4116',
  stateSecret: 'test-state-secret',
};

export type TenantFixture = { tenantId: string; slug: string; memberId: string; userId: string; ctx: RequestContext };

export function createHarness() {
  const config = loadConfig();
  const db = new DbService(config);
  const box = createSecretBox(config.ENCRYPTION_KEY);
  const oauth = new OAuthService(OAUTH_CFG);
  const accounts = new AccountsService(db, box, oauth);
  const factory = new DriverFactory(accounts);
  const participants = new ParticipantService();
  const importer = new ImportService(participants);
  const sync = new SyncService(db, accounts, factory, importer);
  const tracking = new TrackingService(db, 'http://track.test');
  const composer = new ComposerService(db, accounts, factory, importer, tracking);
  void OAUTH_SERVICE;

  async function addMember(tenantId: string, userId: string): Promise<string> {
    const c = await db.ownerPool.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      const m = await c.query<{ id: string }>(`insert into tenant_member (tenant_id, user_id) values ($1, $2) returning id`, [tenantId, userId]);
      await c.query('commit');
      return m.rows[0]!.id;
    } finally {
      c.release();
    }
  }

  /** Creates a tenant with one active member (via the owner pool, bypassing RLS like provisioning does). */
  async function tenant(label = 't'): Promise<TenantFixture> {
    const id = randomUUID().slice(0, 8);
    const slug = `${label}-${id}`;
    const email = `${label}-${id}@example.com`;
    const r = await db.ownerPool.query<{ id: string }>(`insert into tenant (slug, name) values ($1, $1) returning id`, [slug]);
    const tenantId = r.rows[0]!.id;
    const u = await db.ownerPool.query<{ id: string }>(`insert into "user" (email, password_hash, name) values ($1, 'x', $2) returning id`, [email, label]);
    const userId = u.rows[0]!.id;
    const memberId = await addMember(tenantId, userId);
    const ctx: RequestContext = { ...systemContext(tenantId), userId, memberId, actor: { type: 'user', id: userId } };
    return { tenantId, slug, memberId, userId, ctx };
  }

  async function extraMember(t: TenantFixture, label = 'm'): Promise<TenantFixture> {
    const id = randomUUID().slice(0, 8);
    const u = await db.ownerPool.query<{ id: string }>(`insert into "user" (email, password_hash, name) values ($1, 'x', $2) returning id`, [`${label}-${id}@example.com`, label]);
    const memberId = await addMember(t.tenantId, u.rows[0]!.id);
    return { ...t, userId: u.rows[0]!.id, memberId, ctx: { ...t.ctx, userId: u.rows[0]!.id, memberId, actor: { type: 'user', id: u.rows[0]!.id } } };
  }

  const q = <T>(t: TenantFixture, fn: (tx: Tx) => Promise<T>) => db.withTenantTx(t.ctx, fn);
  const exec = (t: TenantFixture, query: ReturnType<typeof sql>) => db.withTenantTx(t.ctx, (tx) => tx.execute(query));

  return { config, db, box, oauth, accounts, factory, participants, importer, sync, tracking, composer, tenant, extraMember, q, exec };
}
