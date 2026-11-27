import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { PermissionFlag } from '@kasuwa/shared';
import { DbService, row, rows } from '../../core/db/db.service';
import { EncryptionService } from '../../core/crypto/encryption.service';
import { badRequest, notFound } from '../../core/http/problem';
import { PermissionService } from '../../core/permissions/permission.service';
import { systemContext, type RequestContext } from '../../core/request-context/request-context';
import { TELEPHONY_PROVIDERS, type ProviderConnection, type TelephonyProvider } from './provider';

type ConnRow = { id: string; programme_id: string | null; provider: string; name: string; config: Record<string, unknown>; secrets_enc: string | null; active: boolean; is_default: boolean; created_at: string };

export type ConnectionView = {
  id: string; programmeId: string | null; provider: string; name: string; config: Record<string, unknown>; active: boolean; isDefault: boolean;
  hasApiToken: boolean; webhookPath: string; createdAt: string;
};

export type ConnectionInput = {
  provider: string; name: string; programmeId?: string | null; config?: Record<string, unknown>; active?: boolean; isDefault?: boolean;
  secrets?: { apiToken?: string; webhookSecret?: string };
};

/** Telephony connections: one row per platform account, secrets encrypted at rest. */
@Injectable()
export class ConnectionsService {
  constructor(
    private readonly db: DbService,
    private readonly enc: EncryptionService,
    private readonly permissions: PermissionService,
    @Inject(TELEPHONY_PROVIDERS) readonly providers: Map<string, TelephonyProvider>,
  ) {}

  private secrets(r: ConnRow): Record<string, string> {
    return r.secrets_enc ? (JSON.parse(this.enc.decrypt(r.secrets_enc)) as Record<string, string>) : {};
  }

  private view(r: ConnRow, tenantId: string): ConnectionView {
    return {
      id: r.id, programmeId: r.programme_id, provider: r.provider, name: r.name, config: r.config, active: r.active, isDefault: r.is_default,
      hasApiToken: !!this.secrets(r).apiToken, webhookPath: `/api/v1/telephony/webhooks/${tenantId}/${r.id}`, createdAt: new Date(r.created_at).toISOString(),
    };
  }

  private assertAdmin(ctx: RequestContext): void {
    this.permissions.assertFlag(ctx, PermissionFlag.TELEPHONY_ADMIN);
  }

  async list(ctx: RequestContext): Promise<ConnectionView[]> {
    this.assertAdmin(ctx);
    const rs = await this.db.withTenantTx(ctx, (tx) => rows<ConnRow>(tx, sql`select * from telephony_connection order by created_at`));
    return rs.map((r) => this.view(r, ctx.tenantId));
  }

  /** Returns the webhook secret once, on creation and rotation. */
  async create(ctx: RequestContext, input: ConnectionInput): Promise<ConnectionView & { webhookSecret: string }> {
    this.assertAdmin(ctx);
    if (!this.providers.has(input.provider)) throw badRequest(`Unknown telephony provider "${input.provider}"`);
    const webhookSecret = input.secrets?.webhookSecret ?? randomBytes(24).toString('base64url');
    const secrets = this.enc.encrypt(JSON.stringify({ ...input.secrets, webhookSecret }));
    const r = await this.db.withTenantTx(ctx, async (tx) => {
      if (input.isDefault) await tx.execute(sql`update telephony_connection set is_default = false`);
      return row<ConnRow>(tx, sql`insert into telephony_connection (tenant_id, programme_id, provider, name, config, secrets_enc, active, is_default)
        values (${ctx.tenantId}, ${input.programmeId ?? null}, ${input.provider}, ${input.name}, ${JSON.stringify(input.config ?? {})}::jsonb, ${secrets}, ${input.active ?? true}, ${input.isDefault ?? false}) returning *`);
    });
    return { ...this.view(r!, ctx.tenantId), webhookSecret };
  }

  async update(ctx: RequestContext, id: string, patch: Partial<Omit<ConnectionInput, 'provider'>>): Promise<ConnectionView> {
    this.assertAdmin(ctx);
    const r = await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<ConnRow>(tx, sql`select * from telephony_connection where id = ${id} for update`);
      if (!cur) throw notFound('Connection not found');
      if (patch.isDefault) await tx.execute(sql`update telephony_connection set is_default = false`);
      const secrets = patch.secrets ? this.enc.encrypt(JSON.stringify({ ...this.secrets(cur), ...patch.secrets })) : cur.secrets_enc;
      return row<ConnRow>(tx, sql`update telephony_connection set name = ${patch.name ?? cur.name}, config = ${JSON.stringify(patch.config ?? cur.config)}::jsonb,
        secrets_enc = ${secrets}, active = ${patch.active ?? cur.active}, is_default = ${patch.isDefault ?? cur.is_default},
        programme_id = ${patch.programmeId === undefined ? cur.programme_id : patch.programmeId}, updated_at = now() where id = ${id} returning *`);
    });
    return this.view(r!, ctx.tenantId);
  }

  async rotateSecret(ctx: RequestContext, id: string): Promise<{ webhookSecret: string }> {
    this.assertAdmin(ctx);
    const webhookSecret = randomBytes(24).toString('base64url');
    await this.db.withTenantTx(ctx, async (tx) => {
      const cur = await row<ConnRow>(tx, sql`select * from telephony_connection where id = ${id} for update`);
      if (!cur) throw notFound('Connection not found');
      await tx.execute(sql`update telephony_connection set secrets_enc = ${this.enc.encrypt(JSON.stringify({ ...this.secrets(cur), webhookSecret }))}, updated_at = now() where id = ${id}`);
    });
    return { webhookSecret };
  }

  async remove(ctx: RequestContext, id: string): Promise<void> {
    this.assertAdmin(ctx);
    const n = await this.db.withTenantTx(ctx, (tx) => rows(tx, sql`delete from telephony_connection where id = ${id} returning id`));
    if (!n.length) throw notFound('Connection not found');
  }

  /** Loads a connection with decrypted secrets. System use (webhooks, workers, click-to-call): no admin flag needed. */
  async load(tenantId: string, id: string): Promise<{ conn: ProviderConnection; provider: TelephonyProvider; active: boolean } | null> {
    const r = await this.db.withTenantTx(systemContext(tenantId), (tx) => row<ConnRow>(tx, sql`select * from telephony_connection where id = ${id}`));
    return r ? this.toProvider(tenantId, r) : null;
  }

  /** The connection for a programme: programme-specific first, then the tenant default, then any active one. */
  async resolve(tenantId: string, programmeId?: string | null): Promise<{ conn: ProviderConnection; provider: TelephonyProvider; active: boolean } | null> {
    const r = await this.db.withTenantTx(systemContext(tenantId), (tx) => row<ConnRow>(tx, sql`select * from telephony_connection where active
      order by (programme_id is not distinct from ${programmeId ?? null}::uuid) desc, is_default desc, created_at limit 1`));
    return r ? this.toProvider(tenantId, r) : null;
  }

  private toProvider(tenantId: string, r: ConnRow): { conn: ProviderConnection; provider: TelephonyProvider; active: boolean } | null {
    const provider = this.providers.get(r.provider);
    if (!provider) return null;
    return { conn: { tenantId, connectionId: r.id, provider: r.provider, config: r.config, secrets: this.secrets(r) }, provider, active: r.active };
  }
}
