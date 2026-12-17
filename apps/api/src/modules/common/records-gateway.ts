import type { Filter, FieldType } from '@kasuwa/shared';
import type { RequestContext } from '../../core/request-context/request-context';

/**
 * The slice of the foundation records/metadata services that S2 depends on.
 * Kept behind an interface so S2 stays testable and can bind to whichever
 * foundation implementation lands (see `RECORDS_GATEWAY`).
 */
export type SelectOption = { value: string; label: string; color?: string };

export type FieldMeta = {
  id: string;
  apiName: string;
  label: string;
  type: FieldType;
  options?: SelectOption[] | null;
  isUnique?: boolean;
  isNullable?: boolean;
  isSystem?: boolean;
  readable?: boolean;
  relation?: { targetObject: string } | null;
};

export type ObjectMeta = {
  id: string;
  apiName: string;
  labelSingular: string;
  labelPlural: string;
  labelIdentifierField?: string | null;
  /** Each entry is a set of field api names that together identify a duplicate. */
  duplicateCriteria: string[][];
  fields: FieldMeta[];
};

export type RecordRow = Record<string, unknown> & { id: string };
export type SortSpec = { field: string; dir: 'asc' | 'desc' };
export type RecordQuery = { filter?: Filter; sort?: SortSpec[]; limit: number; cursor?: string | null };
export type RecordPage = { rows: RecordRow[]; endCursor: string | null; hasNextPage: boolean; totalCount?: number };

export type CreateManyResult = { ok: true; record: RecordRow } | { ok: false; error: string };

export type RecordsGateway = {
  getObject(ctx: RequestContext, objectKeyOrId: string): Promise<ObjectMeta>;
  query(ctx: RequestContext, object: string, q: RecordQuery): Promise<RecordPage>;
  create(ctx: RequestContext, object: string, data: Record<string, unknown>): Promise<RecordRow>;
  update(ctx: RequestContext, object: string, id: string, data: Record<string, unknown>): Promise<RecordRow>;
  /**
   * Optional bulk path: creates many records in one transaction, each in its own savepoint so one bad row does not
   * fail the rest. Results are in input order. Gateways without it are driven one `create` at a time.
   */
  createMany?(ctx: RequestContext, object: string, rows: Record<string, unknown>[]): Promise<CreateManyResult[]>;
  softDelete(ctx: RequestContext, object: string, id: string): Promise<void>;
  restore(ctx: RequestContext, object: string, id: string): Promise<void>;
};

export const RECORDS_GATEWAY = Symbol('RECORDS_GATEWAY');

/** Streams every row matching a query, page by page. */
export async function* iterateRecords(
  gw: RecordsGateway,
  ctx: RequestContext,
  object: string,
  q: Omit<RecordQuery, 'cursor' | 'limit'>,
  pageSize = 200,
): AsyncGenerator<RecordRow[]> {
  let cursor: string | null = null;
  for (;;) {
    const page: RecordPage = await gw.query(ctx, object, { ...q, limit: pageSize, cursor });
    if (page.rows.length) yield page.rows;
    if (!page.hasNextPage || !page.endCursor) return;
    cursor = page.endCursor;
  }
}
