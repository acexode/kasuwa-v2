import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addObject, createTenant, defsOf, type S3Fixture } from '../../../test/s3-fixture';
import { RecordWriteHookRegistry } from '../../core/records/write-hooks';
import { ProblemException } from '../../core/http/problem';
import { RuleDefinitionError, ValidationService } from './validation.service';
import { evaluateRules } from './validation-engine';

let f: S3Fixture;
const svc = new ValidationService();
const acct = randomUUID();

beforeAll(async () => {
  f = await createTenant();
  await f.db.withTenantTx(f.ctx, async (tx) => {
    await addObject(tx, f.tenantId, { apiName: 'company', storage: 'table', table: 'company', system: true }, [
      { apiName: 'name', type: 'TEXT', isSystem: true },
      { apiName: 'employees', type: 'NUMBER', isSystem: true },
    ]);
    await addObject(tx, f.tenantId, { apiName: 'deal', storage: 'generic' }, [
      { apiName: 'amount', type: 'NUMBER' },
      { apiName: 'stage', type: 'SELECT', options: [{ value: 'OPEN', label: 'Open' }, { value: 'WON', label: 'Won' }] },
      { apiName: 'reason', type: 'TEXT' },
      { apiName: 'account', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
    ]);
    await tx.execute(sql`insert into company (id, tenant_id, name, employees) values (${acct}, ${f.tenantId}, 'Acme', 5)`);
  });
});
afterAll(() => f.close());

describe('rule admin', () => {
  it('creates, validates, updates, toggles and deletes rules', async () => {
    const defs = await defsOf(f);
    const deal = defs.byApiName.get('deal')!;
    await f.db.withTenantTx(f.ctx, async (tx) => {
      const r = await svc.create(tx, f.tenantId, defs, deal, {
        name: 'positive_amount', expression: 'amount > 0', errorMessage: 'Amount must be positive', errorField: 'amount',
      });
      expect(r.isActive).toBe(true);
      await expect(svc.create(tx, f.tenantId, defs, deal, { name: 'bad', expression: 'amount +', errorMessage: 'x' })).rejects.toThrow(RuleDefinitionError);
      await expect(svc.create(tx, f.tenantId, defs, deal, { name: 'notbool', expression: 'amount + 1', errorMessage: 'x' })).rejects.toThrow(/boolean/);
      await expect(svc.create(tx, f.tenantId, defs, deal, { name: 'nofield', expression: 'true', errorMessage: 'x', errorField: 'zzz' })).rejects.toThrow(/Unknown error field/);
      const u = await svc.update(tx, defs, r.id, { isActive: false });
      expect(u.isActive).toBe(false);
      await svc.remove(tx, r.id);
      expect(await svc.list(tx, deal.id)).toEqual([]);
    });
  });
});

describe('enforcement through the pre-write hook', () => {
  const registry = new RecordWriteHookRegistry();
  registry.register(svc.asWriteHook());

  beforeAll(async () => {
    const defs = await defsOf(f);
    const deal = defs.byApiName.get('deal')!;
    await f.db.withTenantTx(f.ctx, async (tx) => {
      await svc.create(tx, f.tenantId, defs, deal, { name: 'positive', expression: 'amount > 0', errorMessage: 'Amount must be positive', errorField: 'amount' });
      await svc.create(tx, f.tenantId, defs, deal, {
        name: 'lost_needs_reason', expression: 'stage != "LOST" || !ISBLANK(reason)', errorMessage: 'Reason required', errorField: 'reason',
      });
      // transition rule: a won deal can not be reopened
      await svc.create(tx, f.tenantId, defs, deal, {
        name: 'no_reopen', expression: 'PRIOR(stage) != "WON" || stage = "WON"', errorMessage: 'Won deals cannot be reopened', errorField: 'stage',
      });
      // relation lookup
      await svc.create(tx, f.tenantId, defs, deal, {
        name: 'big_deal_big_account', expression: 'amount < 1000 || account.employees >= 10', errorMessage: 'Account too small for this deal', errorField: 'account',
      });
      await svc.create(tx, f.tenantId, defs, deal, { name: 'inactive', expression: 'false', errorMessage: 'never', isActive: false });
    });
  });

  const run = (op: 'create' | 'update', after: Record<string, unknown>, before?: Record<string, unknown>) =>
    f.db.withTenantTx(f.ctx, (tx) => registry.run({ tx, ctx: f.ctx, object: 'deal', op, before: before ?? null, patch: after }));

  it('accepts a valid create', async () => {
    await expect(run('create', { amount: 10, stage: 'OPEN' })).resolves.toBeUndefined();
  });

  it('rejects with field-level errors', async () => {
    const err = await run('create', { amount: -5, stage: 'OPEN' }).catch((e) => e);
    expect(err).toBeInstanceOf(ProblemException);
    expect(err.getStatus()).toBe(422);
    expect(err.errors).toEqual([{ field: 'amount', message: 'Amount must be positive' }]);
  });

  it('reports every failing rule and skips inactive ones', async () => {
    const err = await run('create', { amount: 0, stage: 'LOST' }).catch((e) => e);
    expect(err.errors.map((v: { field: string }) => v.field).sort()).toEqual(['amount', 'reason']);
  });

  it('PRIOR() powers transition rules on update, and is null on create', async () => {
    await expect(run('update', { amount: 5, stage: 'OPEN' }, { amount: 5, stage: 'WON' })).rejects.toMatchObject({ errors: [{ message: 'Won deals cannot be reopened' }] });
    await expect(run('update', { amount: 5, stage: 'WON' }, { amount: 5, stage: 'OPEN' })).resolves.toBeUndefined();
    await expect(run('create', { amount: 5, stage: 'OPEN' })).resolves.toBeUndefined();
  });

  it('resolves relation lookups', async () => {
    await expect(run('create', { amount: 5000, stage: 'OPEN', account: acct })).rejects.toMatchObject({ errors: [{ field: 'account' }] });
    await expect(run('create', { amount: 500, stage: 'OPEN', account: acct })).resolves.toBeUndefined();
    // unknown / missing account: lookup is null, comparison unknown -> passes (only a definite false rejects)
    await expect(run('create', { amount: 5000, stage: 'OPEN' })).resolves.toBeUndefined();
  });

  it('rolls the write back by throwing inside the transaction', async () => {
    await expect(
      f.db.withTenantTx(f.ctx, async (tx) => {
        await registry.run({ tx, ctx: f.ctx, object: 'deal', op: 'create', before: null, patch: { amount: -1, stage: 'OPEN' } });
      }),
    ).rejects.toBeInstanceOf(ProblemException);
  });

  it('test-against-record preview', async () => {
    const defs = await defsOf(f);
    const out = await f.db.withTenantTx(f.ctx, (tx) =>
      svc.test(tx, defs, 'deal', { expression: 'amount > 100', errorMessage: 'too small' }, { after: { amount: 50 } }),
    );
    expect(out).toMatchObject({ passes: false, violations: [{ message: 'too small' }] });
  });
});

describe('engine', () => {
  const typeOf = (p: string[]) => (p[0] === 'n' ? ('number' as const) : undefined);
  it('fails closed on a misconfigured rule', () => {
    const v = evaluateRules([{ name: 'r', expression: 'zzz > 1', errorMessage: 'm' }], { after: {}, typeOf });
    expect(v[0]!.message).toMatch(/misconfigured/);
  });
  it('null result passes', () => {
    expect(evaluateRules([{ name: 'r', expression: 'n > 1', errorMessage: 'm' }], { after: {}, typeOf })).toEqual([]);
  });
});
