import { Injectable } from '@nestjs/common';
import type { Tx } from '../db/db.service';
import type { RequestContext } from '../request-context/request-context';

export type WriteOp = 'create' | 'update' | 'delete' | 'restore';

export type RecordWriteHookInput = {
  ctx: RequestContext;
  object: string;
  op: WriteOp;
  /** Record id (for `create` this is the id the new record will get). */
  id?: string;
  /** Current stored record (null on create). */
  before: Record<string, unknown> | null;
  /**
   * Submitted field values (empty for delete/restore). A mutable copy of the request body: hooks may add or change
   * entries and the records service validates the result afterwards (field permissions and types apply).
   */
  patch: Record<string, unknown>;
  /**
   * Values the hook assigns on its own authority (auto-numbers, derived fields). Validated against the field type but
   * not against the caller's field permissions. Ignored for delete/restore. Always present when run through the
   * registry (optional only so existing callers that build inputs by hand keep compiling).
   */
  system?: Record<string, unknown>;
  /** The write transaction: hooks may read through it. */
  tx: Tx;
};

export type RecordWriteHook = {
  id: string;
  objects?: string[] | '*';
  ops: WriteOp[];
  /** Lower runs first. Default 100. */
  order?: number;
  /** Throw `UnprocessableEntityException({ message, errors: [{field, message}] })` (HTTP 422) to reject the write. */
  run(input: RecordWriteHookInput): Promise<void> | void;
};

/**
 * Synchronous pre-write hooks (validation rules, stage gating). Run inside the write transaction, before the write,
 * for single create/update/delete/restore and every item of a batch.
 */
@Injectable()
export class RecordWriteHookRegistry {
  private hooks: RecordWriteHook[] = [];

  register(hook: RecordWriteHook): void {
    if (this.hooks.some((h) => h.id === hook.id)) throw new Error(`Write hook "${hook.id}" already registered`);
    this.hooks.push(hook);
    this.hooks.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  unregister(id: string): void {
    this.hooks = this.hooks.filter((h) => h.id !== id);
  }

  async run(raw: RecordWriteHookInput): Promise<void> {
    const input: RecordWriteHookInput = { ...raw, system: raw.system ?? {} };
    for (const h of this.hooks) {
      if (!h.ops.includes(input.op)) continue;
      if (h.objects && h.objects !== '*' && !h.objects.includes(input.object)) continue;
      await h.run(input);
    }
  }
}
