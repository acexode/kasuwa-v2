import type { ObjectAction } from '@kasuwa/shared';
import type { RequestContext } from '../../core/request-context/request-context';

/*
 * Narrow interfaces to the foundation and to other streams. The AI module codes against these so it does
 * not depend on foundation internals; `ai.module.ts` binds them to the real services.
 */

export type RecordData = Record<string, unknown> & { id?: string };

export type FieldInfo = { apiName: string; label: string; type: string; sensitive?: boolean };
export type ObjectInfo = { apiName: string; label: string; fields: FieldInfo[] };

export type RecordGateway = {
  listObjects(ctx: RequestContext): Promise<ObjectInfo[]>;
  /** Free-text search, optionally within one object. */
  search(ctx: RequestContext, args: { query: string; object?: string; limit?: number }): Promise<Array<{ object: string; record: RecordData }>>;
  query(ctx: RequestContext, object: string, args: { filter?: unknown; sort?: unknown; limit?: number }): Promise<RecordData[]>;
  get(ctx: RequestContext, object: string, id: string): Promise<RecordData | null>;
  create(ctx: RequestContext, object: string, data: Record<string, unknown>): Promise<RecordData>;
  update(ctx: RequestContext, object: string, id: string, data: Record<string, unknown>): Promise<RecordData>;
  remove(ctx: RequestContext, object: string, id: string): Promise<void>;
  /** Timeline entries, notes and emails for a record, newest first. */
  timeline(ctx: RequestContext, object: string, id: string): Promise<Array<{ kind: string; at: string; text: string }>>;
};

export type PermissionPort = {
  /** Throws when the actor may not perform `action` on `object`. */
  assertObject(ctx: RequestContext, object: string, action: ObjectAction): Promise<void>;
};

export type ViewsPort = { createView(ctx: RequestContext, args: { object: string; name: string; filter?: unknown; sort?: unknown; fields?: string[] }): Promise<{ id: string }> };
export type WorkflowPort = { run(ctx: RequestContext, args: { workflowId: string; input?: Record<string, unknown> }): Promise<{ runId: string }> };
export type WebSearchPort = { search(query: string, limit: number, ctx?: RequestContext): Promise<Array<{ title: string; url: string; snippet: string }>> };

export const RECORD_GATEWAY = Symbol('S7_RECORD_GATEWAY');
export const PERMISSION_PORT = Symbol('S7_PERMISSION_PORT');
export const VIEWS_PORT = Symbol('S7_VIEWS_PORT');
export const WORKFLOW_PORT = Symbol('S7_WORKFLOW_PORT');
export const WEB_SEARCH_PORT = Symbol('S7_WEB_SEARCH_PORT');
