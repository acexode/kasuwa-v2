import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AppManifest, ManifestVariable } from '@kasuwa/shared/app-manifest';
import { DbService, row, rows, type Tx } from '../../core/db/db.service';
import { NIL_UUID, type RequestContext } from '../../core/request-context/request-context';
import { AppSecretsService } from './secrets.service';
import { AppsError } from './errors';

export type VariableView = { key: string; description?: string; type: string; scope: string; isSecret: boolean; isRequired: boolean; hasValue: boolean; value: string | null };

function validateValue(v: ManifestVariable, value: string): void {
  if (v.type === 'number' && (value.trim() === '' || Number.isNaN(Number(value)))) throw new AppsError('invalid_variable', `${v.key} must be a number`, 422);
  if (v.type === 'boolean' && value !== 'true' && value !== 'false') throw new AppsError('invalid_variable', `${v.key} must be true or false`, 422);
  if (v.type === 'url') { try { new URL(value); } catch { throw new AppsError('invalid_variable', `${v.key} must be a URL`, 422); } }
  if (value.length > 10_000) throw new AppsError('invalid_variable', `${v.key} is too long`, 422);
}

/** App variables, encrypted at rest. Secrets are write-only through the API; only the sandbox receives plaintext. */
@Injectable()
export class VariablesService {
  constructor(private readonly db: DbService, private readonly secrets: AppSecretsService) {}

  /** Throws when a required workspace variable has neither a provided value nor a default. */
  assertRequired(manifest: AppManifest, provided: Record<string, string>): void {
    const missing = manifest.variables.filter((v) => v.isRequired && v.scope === 'workspace' && provided[v.key] === undefined && v.defaultValue === undefined).map((v) => v.key);
    if (missing.length) throw new AppsError('missing_variables', `Required variables not set: ${missing.join(', ')}`, 422);
  }

  async setManyInTx(tx: Tx, ctx: RequestContext, installationId: string, manifest: AppManifest, values: Record<string, string>): Promise<void> {
    for (const [key, value] of Object.entries(values)) {
      const def = manifest.variables.find((v) => v.key === key);
      if (!def) throw new AppsError('unknown_variable', `${key} is not declared by this app`, 422);
      validateValue(def, value);
      const userId = def.scope === 'user' ? ctx.userId : NIL_UUID;
      await tx.execute(sql`insert into app_variable (tenant_id, installation_id, key, user_id, value_enc, is_secret)
        values (${ctx.tenantId}, ${installationId}, ${key}, ${userId}, ${this.secrets.encrypt(value)}, ${def.isSecret})
        on conflict (installation_id, key, user_id) do update set value_enc = excluded.value_enc, is_secret = excluded.is_secret, updated_at = now()`);
    }
  }

  async set(ctx: RequestContext, installationId: string, manifest: AppManifest, key: string, value: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => this.setManyInTx(tx, ctx, installationId, manifest, { [key]: value }));
  }

  async clear(ctx: RequestContext, installationId: string, key: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`delete from app_variable where installation_id = ${installationId} and key = ${key} and (user_id = ${NIL_UUID} or user_id = ${ctx.userId})`));
  }

  async list(ctx: RequestContext, installationId: string, manifest: AppManifest): Promise<VariableView[]> {
    const stored = await this.db.withTenantTx(ctx, (tx) => rows<{ key: string; user_id: string; value_enc: string; is_secret: boolean }>(tx,
      sql`select key, user_id, value_enc, is_secret from app_variable where installation_id = ${installationId} and (user_id = ${NIL_UUID} or user_id = ${ctx.userId})`));
    return manifest.variables.map((v) => {
      const hit = stored.find((s) => s.key === v.key && (v.scope === 'user' ? s.user_id === ctx.userId : s.user_id === NIL_UUID));
      return {
        key: v.key, description: v.description, type: v.type, scope: v.scope, isSecret: v.isSecret, isRequired: v.isRequired,
        hasValue: Boolean(hit) || v.defaultValue !== undefined,
        value: v.isSecret ? null : hit ? this.secrets.decrypt(hit.value_enc) : (v.defaultValue ?? null),
      };
    });
  }

  /** Plaintext values the sandbox receives: workspace values, then the calling user's overrides. */
  async resolve(tx: Tx, installationId: string, manifest: AppManifest, userId: string): Promise<Record<string, string>> {
    const stored = await rows<{ key: string; user_id: string; value_enc: string }>(tx, sql`select key, user_id, value_enc from app_variable where installation_id = ${installationId} and (user_id = ${NIL_UUID} or user_id = ${userId})`);
    const out: Record<string, string> = {};
    for (const v of manifest.variables) {
      if (v.defaultValue !== undefined) out[v.key] = v.defaultValue;
      const hit = stored.find((s) => s.key === v.key && (v.scope === 'user' ? s.user_id === userId : s.user_id === NIL_UUID));
      if (hit) out[v.key] = this.secrets.decrypt(hit.value_enc);
    }
    return out;
  }

  /** Server variables are operator-set per registration (not editable by tenants). */
  async resolveServer(registrationId: string): Promise<Record<string, string>> {
    const r = await this.db.withGlobalTx((tx) => rows<{ key: string; value_enc: string }>(tx, sql`select key, value_enc from app_server_variable where registration_id = ${registrationId}`));
    return Object.fromEntries(r.map((x) => [x.key, this.secrets.decrypt(x.value_enc)]));
  }

  async setServer(registrationId: string, key: string, value: string): Promise<void> {
    await this.db.withGlobalTx((tx) => tx.execute(sql`insert into app_server_variable (registration_id, key, value_enc) values (${registrationId}, ${key}, ${this.secrets.encrypt(value)})
      on conflict (registration_id, key) do update set value_enc = excluded.value_enc`));
  }

  async hasStored(tx: Tx, installationId: string, key: string): Promise<boolean> {
    return Boolean(await row(tx, sql`select 1 from app_variable where installation_id = ${installationId} and key = ${key} limit 1`));
  }
}
