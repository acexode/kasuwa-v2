import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import { NIL_UUID, RequestContext, systemContext } from '../../core/request-context/request-context';
import { badRequest, notFound } from './errors';
import { generateApiKey, parseApiKey, safeEqualHex, sha256 } from './lib/tokens';
import { emitEvent } from './settings.service';

type KeyRow = { id: string; name: string; role_id: string; prefix: string; expires_at: string | null; revoked_at: string | null; last_used_at: string | null; created_at: string };
const present = (k: KeyRow) => ({
  id: k.id,
  name: k.name,
  roleId: k.role_id,
  // Enough to recognise a key in a list; never the secret.
  hint: `ksw_${k.prefix}_...`,
  expiresAt: k.expires_at,
  revokedAt: k.revoked_at,
  lastUsedAt: k.last_used_at,
  createdAt: k.created_at,
});

@Injectable()
export class ApiKeysService {
  constructor(private readonly db: DbService) {}

  async list(ctx: RequestContext) {
    const r = await this.db.withTenantTx(ctx, (tx) => rows<KeyRow>(tx, sql`select id, name, role_id, prefix, expires_at, revoked_at, last_used_at, created_at from api_key order by created_at desc`));
    return r.map(present);
  }

  /** The full token is returned exactly once. Only a hash of the secret is stored. */
  async create(ctx: RequestContext, input: { name: string; roleId: string; expiresAt?: string | null }) {
    const name = input.name.trim();
    if (!name) throw badRequest('Name is required', [{ field: 'name', message: 'Required' }]);
    if (input.expiresAt && (Number.isNaN(Date.parse(input.expiresAt)) || Date.parse(input.expiresAt) <= Date.now())) throw badRequest('Expiry must be in the future', [{ field: 'expiresAt', message: 'Must be in the future' }]);
    const key = generateApiKey();
    return this.db.withTenantTx(ctx, async (tx) => {
      const role = await row(tx, sql`select 1 as x from role where id = ${input.roleId}`);
      if (!role) throw badRequest('Unknown role', [{ field: 'roleId', message: 'Unknown role' }]);
      const r = await row<KeyRow>(
        tx,
        sql`insert into api_key (tenant_id, name, role_id, prefix, secret_hash, expires_at, created_by)
          values (${ctx.tenantId}, ${name}, ${input.roleId}, ${key.prefix}, ${key.secretHash}, ${input.expiresAt ?? null}, ${ctx.userId}) returning *`,
      );
      await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${ctx.tenantId}, ${input.roleId}, 'api_key', ${r!.id}) on conflict do nothing`);
      await emitEvent(tx, ctx, 'api_key.created', { name, roleId: input.roleId }, r!.id);
      return { ...present(r!), token: key.token };
    });
  }

  async setRole(ctx: RequestContext, id: string, roleId: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const role = await row(tx, sql`select 1 as x from role where id = ${roleId}`);
      if (!role) throw badRequest('Unknown role', [{ field: 'roleId', message: 'Unknown role' }]);
      const r = await row(tx, sql`update api_key set role_id = ${roleId} where id = ${id} and revoked_at is null returning id`);
      if (!r) throw notFound('API key');
      await tx.execute(sql`delete from role_assignment where target_type = 'api_key' and target_id = ${id}`);
      await tx.execute(sql`insert into role_assignment (tenant_id, role_id, target_type, target_id) values (${ctx.tenantId}, ${roleId}, 'api_key', ${id})`);
    });
  }

  async revoke(ctx: RequestContext, id: string): Promise<void> {
    await this.db.withTenantTx(ctx, async (tx) => {
      const r = await row(tx, sql`update api_key set revoked_at = now() where id = ${id} and revoked_at is null returning id`);
      if (!r) throw notFound('API key');
      await emitEvent(tx, ctx, 'api_key.revoked', {}, id);
    });
  }

  /**
   * Resolves a bearer token to a RequestContext, or null. Registered in the AuthStrategyRegistry as the `api_key`
   * strategy (tokens starting with `ksw_`). Constant-time on the secret; one generic failure for every cause.
   */
  async authenticate(token: string): Promise<RequestContext | null> {
    const parsed = parseApiKey(token);
    if (!parsed) return null;
    const k = await this.db.withGlobalTx((tx) =>
      row<{ id: string; tenant_id: string; role_id: string; secret_hash: string; expires_at: string | null; revoked_at: string | null }>(tx, sql`select * from kasuwa_api_key_lookup(${parsed.prefix})`),
    );
    if (!k || !safeEqualHex(k.secret_hash, sha256(parsed.secret))) return null;
    if (k.revoked_at || (k.expires_at && new Date(k.expires_at) < new Date())) return null;
    const base = systemContext(k.tenant_id, { type: 'api_key', id: k.id });
    return this.db.withTenantTx(base, async (tx) => {
      const role = await row<{ access_all_programmes: boolean }>(tx, sql`select access_all_programmes from role where id = ${k.role_id}`);
      if (!role) return null;
      const flags = await rows<{ flag: string }>(tx, sql`select flag from role_permission_flag where role_id = ${k.role_id}`);
      await tx.execute(sql`update api_key set last_used_at = now() where id = ${k.id} and (last_used_at is null or last_used_at < now() - interval '1 minute')`);
      return {
        ...base,
        userId: NIL_UUID,
        memberId: null,
        programmeIds: role.access_all_programmes ? ('*' as const) : [],
        roleIds: [k.role_id],
        permissionFlags: new Set(flags.map((f) => f.flag)),
      };
    });
  }
}
