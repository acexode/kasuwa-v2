import { ExprError, PermissionFlag } from '@kasuwa/shared';
import { describe, expect, it, vi } from 'vitest';
import { FormulaController } from './formula.controller';

const ctx = {} as never;
const make = (recompute: () => Promise<number>) => {
  const dbs = { withTenantTx: (_c: unknown, fn: (tx: unknown) => unknown) => fn({}) };
  const defs = { objectById: async () => ({ defs: {}, object: {} }) };
  const formulas = { recomputeStored: recompute };
  const permissions = { assertFlag: vi.fn() };
  // Constructor order is irrelevant to this test: the stubs are matched by shape below.
  const c = Object.create(FormulaController.prototype) as Record<string, unknown>;
  Object.assign(c, { dbs, defs, formulas, permissions });
  return { c: c as unknown as FormulaController, permissions };
};

describe('formula recompute', () => {
  it('returns the number of updated rows', async () => {
    const { c, permissions } = make(async () => 3);
    expect(await c.recompute(ctx, 'o1')).toEqual({ data: { updated: 3 } });
    expect(permissions.assertFlag).toHaveBeenCalledWith(ctx, PermissionFlag.DATA_MODEL);
  });

  it('answers 422, not 500, when a stored formula no longer compiles', async () => {
    const { c } = make(async () => { throw new ExprError('Unknown field nope'); });
    await expect(c.recompute(ctx, 'o1')).rejects.toMatchObject({ status: 422 });
  });

  it('lets other failures through', async () => {
    const { c } = make(async () => { throw new Error('db down'); });
    await expect(c.recompute(ctx, 'o1')).rejects.toThrow('db down');
  });
});
