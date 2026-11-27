import { Injectable } from '@nestjs/common';
import type { Tx } from '../../core/db/db.service';
import type { RequestContext } from '../../core/request-context/request-context';

/**
 * Pre-write hook point (proposed for the foundation records service; additive).
 * The records service must call `PreWriteHookRegistry.run()` inside the write transaction, once per record,
 * before the INSERT/UPDATE statement, for create, update and every item of a batch write.
 * A hook rejects the write by throwing (e.g. `ValidationFailedError`); the transaction then rolls back.
 */
export type PreWriteInput = {
  tx: Tx;
  ctx: RequestContext;
  object: string;
  op: 'create' | 'update';
  /** Present on update. Values are keyed by field api name. */
  id?: string;
  before?: Record<string, unknown> | null;
  /** The full record as it will be stored (before overlaid with the patch). */
  after: Record<string, unknown>;
};

export type PreWriteHook = {
  readonly name: string;
  beforeWrite(input: PreWriteInput): Promise<void>;
};

@Injectable()
export class PreWriteHookRegistry {
  private readonly hooks: PreWriteHook[] = [];

  register(hook: PreWriteHook): void {
    if (!this.hooks.some((h) => h.name === hook.name)) this.hooks.push(hook);
  }

  async run(input: PreWriteInput): Promise<void> {
    for (const h of this.hooks) await h.beforeWrite(input);
  }
}

export type RuleViolation = { rule: string; field?: string; message: string };

/** Mapped to a 422 `application/problem+json` response by the HTTP layer. */
export class ValidationFailedError extends Error {
  readonly status = 422;
  constructor(public readonly violations: RuleViolation[]) {
    super(violations.map((v) => v.message).join('; '));
    this.name = 'ValidationFailedError';
  }

  toProblem() {
    return {
      type: 'https://kasuwa.dev/problems/validation-rule',
      title: 'Validation rule failed',
      status: 422,
      detail: this.message,
      errors: this.violations.map((v) => ({ field: v.field ?? '', message: v.message, rule: v.rule })),
    };
  }
}
