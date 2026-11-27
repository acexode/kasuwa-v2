import type { AiClient, FindOptions, MessagingIngest, RecordData, TimelineWriter } from '@kasuwa/sdk';
import type { RequestContext } from '../../core/request-context/request-context';
import type { Tx } from '../../core/db/db.service';
import type { ManifestChange } from '@kasuwa/shared/app-manifest';

/**
 * Seams to other streams' services. Each has a default in `defaults.ts`; the owning stream's module
 * provides the real one under the same token at integration.
 */

/** Records access on behalf of an app. `ctx` carries the app's role so permissions apply as for any actor. */
export type AppRecordsPort = {
  find(ctx: RequestContext, object: string, options?: FindOptions): Promise<{ data: RecordData[]; pageInfo: { endCursor: string | null; hasNextPage: boolean } }>;
  get(ctx: RequestContext, object: string, id: string): Promise<RecordData | null>;
  create(ctx: RequestContext, object: string, data: RecordData): Promise<RecordData>;
  update(ctx: RequestContext, object: string, id: string, data: RecordData): Promise<RecordData>;
  delete(ctx: RequestContext, object: string, id: string): Promise<void>;
};
export const APPS_RECORDS_PORT = Symbol('APPS_RECORDS_PORT');

/** AI completion (S7). Returns text and the credits used. */
export type AppAiPort = { complete(ctx: RequestContext, input: Parameters<AiClient['complete']>[0]): ReturnType<AiClient['complete']> };
export const APPS_AI_PORT = Symbol('APPS_AI_PORT');

/** Messaging ingest (S6/S9 channel plug-ins). */
export type AppMessagingPort = { ingest(ctx: RequestContext, installationId: string, message: Parameters<MessagingIngest['ingest']>[0]): ReturnType<MessagingIngest['ingest']> };
export const APPS_MESSAGING_PORT = Symbol('APPS_MESSAGING_PORT');

/** Timeline writes; the default writes `timeline_activity` rows directly. */
export type AppTimelinePort = { write(tx: Tx, ctx: RequestContext, installationSlug: string, entry: Parameters<TimelineWriter['write']>[0]): Promise<{ id: string }> };
export const APPS_TIMELINE_PORT = Symbol('APPS_TIMELINE_PORT');

/** Usage and credits (S7). Metered apps call `chargeCredits`; recurring apps are billed by `onInstall`. */
export type AppBillingPort = {
  recordUsage(ctx: RequestContext, usage: { installationId: string; appSlug: string; units: number; reason?: string }): Promise<{ balance: number }>;
  onInstall(ctx: RequestContext, app: { slug: string; billing: unknown }): Promise<void>;
};
export const APPS_BILLING_PORT = Symbol('APPS_BILLING_PORT');

/**
 * Extra manifest collections (views, page layouts, navigation, commands, skills, agents, ...) are owned by
 * other streams. A handler claims collections and applies create/update/delete changes inside the install transaction.
 */
export type CollectionSyncHandler = {
  collections: string[];
  apply(tx: Tx, scope: { ctx: RequestContext; installationId: string; appSlug: string }, change: ManifestChange, item: Record<string, unknown> | null): Promise<{ refId?: string } | void>;
};
export const APPS_COLLECTION_HANDLERS = Symbol('APPS_COLLECTION_HANDLERS');
