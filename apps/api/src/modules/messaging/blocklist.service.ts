import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, rows } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { emailDomain, normalizeEmail } from '../mail-common/addresses';
import { isBlocked, type BlockEntry } from './import-filters';

export type BlocklistEntry = { id: string; memberId: string | null; kind: 'email' | 'domain'; value: string };

@Injectable()
export class BlocklistService {
  constructor(private readonly db: DbService) {}

  async list(ctx: RequestContext): Promise<BlocklistEntry[]> {
    return this.db.withTenantTx(ctx, (tx) =>
      rows<BlocklistEntry>(tx, sql`select id, member_id as "memberId", kind, value from blocklist_entry where tenant_id = ${ctx.tenantId} and (member_id is null or member_id = ${ctx.memberId}) order by created_at`),
    );
  }

  /**
   * Adds an entry (`scope: 'tenant'` is tenant-wide, otherwise the member's own) and removes already-imported
   * messages that no longer have any allowed counterparty in the affected channels.
   */
  async add(ctx: RequestContext, input: { value: string; scope: 'member' | 'tenant' }): Promise<{ entry: BlocklistEntry; removedMessages: number }> {
    const value = input.value.trim().toLowerCase();
    const kind: 'email' | 'domain' = value.includes('@') ? 'email' : 'domain';
    const memberId = input.scope === 'tenant' ? null : ctx.memberId;
    return this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(
        sql`insert into blocklist_entry (tenant_id, member_id, kind, value) values (${ctx.tenantId}, ${memberId}, ${kind}, ${value})
            on conflict (tenant_id, coalesce(member_id, '00000000-0000-0000-0000-000000000000'), kind, value) do nothing`,
      );
      const entry = (await row<BlocklistEntry>(
        tx,
        sql`select id, member_id as "memberId", kind, value from blocklist_entry where tenant_id = ${ctx.tenantId} and member_id is not distinct from ${memberId} and kind = ${kind} and value = ${value}`,
      ))!;
      const removed = await this.cleanup(tx, ctx.tenantId, memberId);
      return { entry, removedMessages: removed };
    });
  }

  async remove(ctx: RequestContext, id: string): Promise<boolean> {
    return this.db.withTenantTx(ctx, async (tx) => {
      const r = await tx.execute(sql`delete from blocklist_entry where id = ${id} and tenant_id = ${ctx.tenantId} and (member_id is null or member_id = ${ctx.memberId})`);
      return (r.rowCount ?? 0) > 0;
    });
  }

  private async cleanup(tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0], tenantId: string, memberId: string | null): Promise<number> {
    // Channels in scope: the member's own, or all (tenant-wide entry).
    const assocs = await rows<{ id: string; message_id: string; channel_id: string; handle: string; aliases: string[]; owner: string | null }>(
      tx,
      sql`select a.id, a.message_id, a.channel_id, c.handle, ca.aliases, ca.owner_member_id as owner
          from message_channel_association a join message_channel c on c.id = a.channel_id join connected_account ca on ca.id = c.connected_account_id
          where a.tenant_id = ${tenantId} and (${memberId}::uuid is null or ca.owner_member_id = ${memberId})`,
    );
    if (!assocs.length) return 0;
    const entriesByOwner = new Map<string | null, BlockEntry[]>();
    const entryFor = async (owner: string | null) => {
      if (!entriesByOwner.has(owner)) {
        entriesByOwner.set(owner, await rows<BlockEntry>(tx, sql`select kind, value from blocklist_entry where tenant_id = ${tenantId} and (member_id is null or member_id = ${owner})`));
      }
      return entriesByOwner.get(owner)!;
    };
    const parts = await rows<{ message_id: string; email: string }>(
      tx,
      sql`select message_id, lower(email) as email from message_participant where tenant_id = ${tenantId} and message_id in (select jsonb_array_elements_text(${JSON.stringify([...new Set(assocs.map((a) => a.message_id))])}::jsonb)::uuid)`,
    );
    const byMsg = new Map<string, string[]>();
    for (const p of parts) byMsg.set(p.message_id, [...(byMsg.get(p.message_id) ?? []), p.email]);

    const doomed: string[] = [];
    for (const a of assocs) {
      const owners = new Set([a.handle, ...a.aliases].map(normalizeEmail));
      const counter = (byMsg.get(a.message_id) ?? []).filter((e) => !owners.has(e));
      const entries = await entryFor(a.owner);
      if (counter.length > 0 && counter.every((e) => isBlocked(e, entries))) doomed.push(a.id);
    }
    if (!doomed.length) return 0;
    await tx.execute(sql`delete from message_channel_association where id in (select jsonb_array_elements_text(${JSON.stringify(doomed)}::jsonb)::uuid)`);
    const orphans = await rows<{ id: string }>(
      tx,
      sql`select m.id from message m where m.tenant_id = ${tenantId} and not exists (select 1 from message_channel_association a where a.message_id = m.id)`,
    );
    if (orphans.length) {
      const ids = JSON.stringify(orphans.map((o) => o.id));
      await tx.execute(sql`delete from timeline_activity where tenant_id = ${tenantId} and linked_object = 'message' and linked_id in (select jsonb_array_elements_text(${ids}::jsonb)::uuid)`);
      await tx.execute(sql`delete from message where id in (select jsonb_array_elements_text(${ids}::jsonb)::uuid)`);
      await tx.execute(sql`delete from message_thread t where t.tenant_id = ${tenantId} and not exists (select 1 from message m where m.thread_id = t.id)`);
    }
    return orphans.length;
  }
}

