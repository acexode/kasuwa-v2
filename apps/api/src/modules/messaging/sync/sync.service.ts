import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../../core/db/db.service';
import { systemContext, type RequestContext } from '../../../core/request-context/request-context';
import { AccountsService, type AccountRow } from '../../connected-accounts/accounts.service';
import { ImportService, type ChannelRow } from '../import.service';
import { AuthError, ThrottleError, type MailDriver } from './driver';
import { DriverFactory } from './driver-factory';

export type SyncResult = { status: 'synced' | 'throttled' | 'disabled' | 'failed' | 'retry'; imported: number; skipped: number; duplicates: number; error?: string };

const BATCH = 20;
const LIST_LIMIT = 500;
const MAX_ATTEMPTS = 5;
const STUCK_AFTER_MS = 15 * 60_000;

/** Exponential backoff: 30s, 1m, 2m, ... capped at one hour. */
export function backoffMs(attempts: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 3_600_000);
}

type ChannelState = ChannelRow & {
  is_sync_enabled: boolean;
  sync_stage: string;
  sync_cursor: string | null;
  failed_attempts: number;
  throttle_until: Date | string | null;
  folder_policy: 'all' | 'selected';
  writeback_enabled: boolean;
};

/**
 * Staged sync: pending -> list_fetch -> import -> idle, with failure handling (backoff, throttling,
 * auth failure). The cursor only advances after a fully successful import, so a crash re-lists and
 * the unique (channel, provider message id) constraint dedupes.
 */
@Injectable()
export class SyncService {
  constructor(
    private readonly db: DbService,
    private readonly accounts: AccountsService,
    private readonly factory: DriverFactory,
    private readonly importer: ImportService,
  ) {}

  private loadChannel(ctx: RequestContext, channelId: string): Promise<{ ch: ChannelState; account: AccountRow } | undefined> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const ch = await row<ChannelState>(
        tx,
        sql`select c.*, a.owner_member_id, a.aliases from message_channel c join connected_account a on a.id = c.connected_account_id where c.id = ${channelId} and c.tenant_id = ${ctx.tenantId}`,
      );
      if (!ch) return undefined;
      const account = await row<AccountRow>(tx, sql`select * from connected_account where id = ${ch.connected_account_id}`);
      return { ch, account: account! };
    });
  }

  private setStage(ctx: RequestContext, id: string, stage: string): Promise<unknown> {
    return this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update message_channel set sync_stage = ${stage}, sync_stage_started_at = now(), updated_at = now() where id = ${id}`));
  }

  async syncFolders(ctx: RequestContext, ch: ChannelState, driver: MailDriver): Promise<Map<string, string>> {
    const remote = await driver.listFolders();
    return this.db.withTenantTx(ctx, async (tx) => {
      for (const f of remote) {
        const inbox = f.role === '\\Inbox' || f.externalId.toUpperCase() === 'INBOX';
        await tx.execute(
          sql`insert into message_folder (tenant_id, channel_id, external_id, name, role, is_synced)
              values (${ctx.tenantId}, ${ch.id}, ${f.externalId}, ${f.name}, ${f.role}, ${ch.folder_policy === 'all' || inbox})
              on conflict (channel_id, external_id) do update set name = excluded.name, role = excluded.role`,
        );
      }
      const all = await rows<{ id: string; external_id: string }>(tx, sql`select id, external_id from message_folder where channel_id = ${ch.id}`);
      return new Map(all.map((f) => [f.external_id, f.id]));
    });
  }

  async syncChannel(ctx: RequestContext, channelId: string): Promise<SyncResult> {
    const loaded = await this.loadChannel(ctx, channelId);
    if (!loaded) throw new Error('Channel not found');
    const { ch, account } = loaded;
    const empty = { imported: 0, skipped: 0, duplicates: 0 };
    if (!ch.is_sync_enabled || account.auth_failed_at) return { status: 'disabled', ...empty };
    if (ch.throttle_until && new Date(ch.throttle_until).getTime() > Date.now()) return { status: 'throttled', ...empty };

    const result = { ...empty };
    try {
      const driver = this.factory.mail(ctx, account);
      await this.setStage(ctx, ch.id, 'list_fetch');
      const folderIds = await this.syncFolders(ctx, ch, driver);
      const selected = ch.folder_policy === 'selected'
        ? await this.db.withTenantTx(ctx, async (tx) => (await rows<{ external_id: string }>(tx, sql`select external_id from message_folder where channel_id = ${ch.id} and is_synced`)).map((r) => r.external_id))
        : null;

      let list = await driver.list(ch.sync_cursor, selected, LIST_LIMIT);
      if (list.resetRequired) list = await driver.list(null, selected, LIST_LIMIT);

      await this.setStage(ctx, ch.id, 'import');
      const blocklist = await this.db.withTenantTx(ctx, (tx) => this.importer.blocklistFor(tx, ctx.tenantId, ch.owner_member_id));
      for (let i = 0; i < list.refs.length; i += BATCH) {
        const parsed = await driver.fetch(list.refs.slice(i, i + BATCH));
        await this.db.withTenantTx(ctx, async (tx) => {
          for (const m of parsed) {
            const out = await this.importer.importMessage(tx, ctx.actor, ch, m, blocklist, m.folderExternalId ? (folderIds.get(m.folderExternalId) ?? null) : null);
            if (out.status === 'imported') result.imported++;
            else if (out.status === 'skipped') result.skipped++;
            else result.duplicates++;
          }
        });
      }

      await this.db.withTenantTx(ctx, (tx) =>
        tx.execute(sql`update message_channel set sync_cursor = ${list.cursor}, sync_stage = 'idle', failed_attempts = 0, throttle_until = null,
            sync_error = null, last_synced_at = now(), updated_at = now() where id = ${ch.id}`),
      );
      return { status: 'synced', ...result };
    } catch (e) {
      return this.handleFailure(ctx, ch, account, e, result);
    }
  }

  private async handleFailure(ctx: RequestContext, ch: ChannelState, account: AccountRow, e: unknown, partial: { imported: number; skipped: number; duplicates: number }): Promise<SyncResult> {
    const message = (e as Error).message.replace(/0000/g, "").slice(0, 500);
    if (e instanceof AuthError) {
      await this.accounts.markAuthFailed(ctx, account.id);
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update message_channel set sync_stage = 'failed', sync_error = ${message}, updated_at = now() where id = ${ch.id}`));
      return { status: 'failed', ...partial, error: message };
    }
    if (e instanceof ThrottleError) {
      await this.db.withTenantTx(ctx, (tx) =>
        tx.execute(sql`update message_channel set sync_stage = 'pending', throttle_until = ${new Date(Date.now() + e.retryAfterMs).toISOString()}, sync_error = ${message}, updated_at = now() where id = ${ch.id}`),
      );
      return { status: 'throttled', ...partial, error: message };
    }
    const attempts = ch.failed_attempts + 1;
    const dead = attempts >= MAX_ATTEMPTS;
    await this.db.withTenantTx(ctx, (tx) =>
      tx.execute(
        sql`update message_channel set sync_stage = ${dead ? 'failed' : 'pending'}, failed_attempts = ${attempts}, sync_error = ${message},
            throttle_until = ${dead ? null : new Date(Date.now() + backoffMs(attempts)).toISOString()}, updated_at = now() where id = ${ch.id}`,
      ),
    );
    return { status: dead ? 'failed' : 'retry', ...partial, error: message };
  }

  /** Manual resync: clears the cursor and failure state. */
  async requestFullResync(ctx: RequestContext, channelId: string): Promise<void> {
    await this.db.withTenantTx(ctx, (tx) =>
      tx.execute(sql`update message_channel set sync_cursor = null, sync_stage = 'pending', failed_attempts = 0, throttle_until = null, sync_error = null where id = ${channelId} and tenant_id = ${ctx.tenantId}`),
    );
  }

  /** Channels stuck mid-stage (worker crash) go back to pending. */
  async recoverStuck(ctx: RequestContext): Promise<number> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(
        sql`update message_channel set sync_stage = 'pending' where tenant_id = ${ctx.tenantId} and sync_stage in ('list_fetch', 'import')
            and sync_stage_started_at < ${new Date(Date.now() - STUCK_AFTER_MS).toISOString()}`,
      );
      return r.rowCount ?? 0;
    });
  }

  /** Cron entry point for one tenant: syncs every due channel sequentially (throttled by design). */
  async tick(tenantId: string, intervalMs = 5 * 60_000): Promise<SyncResult[]> {
    const ctx = systemContext(tenantId);
    await this.recoverStuck(ctx);
    const due = await this.db.withTenantTx(ctx, (tx) =>
      rows<{ id: string }>(
        tx,
        sql`select c.id from message_channel c join connected_account a on a.id = c.connected_account_id
            where c.tenant_id = ${tenantId} and c.is_sync_enabled and a.auth_failed_at is null and c.sync_stage in ('pending', 'idle')
              and (c.throttle_until is null or c.throttle_until <= now())
              and (c.last_synced_at is null or c.last_synced_at <= ${new Date(Date.now() - intervalMs).toISOString()})`,
      ),
    );
    const out: SyncResult[] = [];
    for (const c of due) out.push(await this.syncChannel(ctx, c.id));
    return out;
  }

  /** Pushes pending read/archive changes back to the provider. */
  async pushWriteback(ctx: RequestContext, channelId: string): Promise<number> {
    const loaded = await this.loadChannel(ctx, channelId);
    if (!loaded || !loaded.ch.writeback_enabled) return 0;
    const driver = this.factory.mail(ctx, loaded.account);
    const pending = await this.db.withTenantTx(ctx, (tx) =>
      rows<{ id: string; provider_message_id: string; is_read: boolean; is_archived: boolean; folder: string | null }>(
        tx,
        sql`select a.id, a.provider_message_id, a.is_read, a.is_archived, f.external_id as folder
            from message_channel_association a left join message_folder f on f.id = a.folder_id
            where a.channel_id = ${channelId} and a.writeback_pending`,
      ),
    );
    let done = 0;
    for (const p of pending) {
      const ref = { id: p.provider_message_id, folder: p.folder ?? undefined };
      await driver.setRead(ref, p.is_read);
      if (p.is_archived) await driver.archive(ref);
      await this.db.withTenantTx(ctx, (tx) => tx.execute(sql`update message_channel_association set writeback_pending = false where id = ${p.id}`));
      done++;
    }
    return done;
  }
}
