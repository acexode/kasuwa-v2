import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DbService, row, type Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';
import { AppsError } from './errors';
import type { AppAiPort, AppBillingPort, AppMessagingPort, AppRecordsPort, AppTimelinePort } from './ports';

const notWired = (what: string) => () => { throw new AppsError('not_available', `${what} is not available on this deployment yet`, 501); };

/** Replaced by the records module's adapter at integration (provide APPS_RECORDS_PORT). */
@Injectable()
export class UnwiredRecordsPort implements AppRecordsPort {
  find = notWired('Records access') as AppRecordsPort['find'];
  get = notWired('Records access') as AppRecordsPort['get'];
  create = notWired('Records access') as AppRecordsPort['create'];
  update = notWired('Records access') as AppRecordsPort['update'];
  delete = notWired('Records access') as AppRecordsPort['delete'];
}

@Injectable()
export class UnwiredAiPort implements AppAiPort {
  complete = notWired('AI') as AppAiPort['complete'];
}

@Injectable()
export class UnwiredMessagingPort implements AppMessagingPort {
  ingest = notWired('Messaging ingest') as AppMessagingPort['ingest'];
}

/** Writes timeline rows directly; swap for the timeline service if it gains an API. */
@Injectable()
export class SqlTimelinePort implements AppTimelinePort {
  async write(tx: Tx, ctx: RequestContext, slug: string, entry: { object: string; recordId: string; type: string; summary: string; payload?: Record<string, unknown>; occurredAt?: string }): Promise<{ id: string }> {
    const r = await row<{ id: string }>(tx, sql`insert into timeline_activity (tenant_id, name, properties, happened_at, target_object, target_id, created_by)
      values (${ctx.tenantId}, ${entry.type}, ${JSON.stringify({ summary: entry.summary, app: slug, ...(entry.payload ?? {}) })}::jsonb, ${entry.occurredAt ?? new Date().toISOString()}, ${entry.object}, ${entry.recordId},
        ${JSON.stringify({ source: 'APP', name: slug })}::jsonb) returning id`);
    return { id: r!.id };
  }
}

/** Records charges locally; S7 reads `app_credit_charge` (or replaces this port) to bill them. */
@Injectable()
export class SqlBillingPort implements AppBillingPort {
  constructor(private readonly db: DbService) {}

  async recordUsage(ctx: RequestContext, u: { installationId: string; units: number; reason?: string }): Promise<{ balance: number }> {
    if (!(u.units > 0) || !Number.isFinite(u.units)) throw new AppsError('invalid_units', 'units must be a positive number', 422);
    return this.db.withTenantTx(ctx, async (tx) => {
      await tx.execute(sql`insert into app_credit_charge (tenant_id, installation_id, units, reason) values (${ctx.tenantId}, ${u.installationId}, ${u.units}, ${u.reason ?? null})`);
      const total = await row<{ total: string }>(tx, sql`select coalesce(sum(units), 0)::text as total from app_credit_charge where installation_id = ${u.installationId}`);
      return { balance: -Number(total?.total ?? 0) };
    });
  }

  async onInstall(): Promise<void> {
    // Recurring plans are confirmed at install; S7 attaches the subscription here.
  }
}
