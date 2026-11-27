import type { Actor } from '../request-context/request-context';

/** Built-in types are `record.*`; other streams add their own (`workflow.run.finished`, `message.received`, ...). */
export type KasuwaEventType = 'record.created' | 'record.updated' | 'record.deleted' | 'record.restored' | 'record.destroyed' | (string & {});

export type KasuwaEvent<P = Record<string, unknown>> = {
  id: string;
  tenantId: string;
  type: KasuwaEventType;
  object: string | null;
  recordId: string | null;
  payload: P;
  actor: Actor & { name?: string };
  createdAt: string;
};

/** Payloads of the built-in record events. `programmeId` lets consumers route and filter by programme. */
export type RecordCreatedPayload = { record: Record<string, unknown>; programmeId: string | null };
export type RecordUpdatedPayload = {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  changedFields: string[];
  programmeId: string | null;
};
export type RecordDeletedPayload = { record: Record<string, unknown>; programmeId: string | null };

export const EVENTS_QUEUE = 'events';
export const realtimeChannel = (tenantId: string): string => `kasuwa:events:${tenantId}`;
