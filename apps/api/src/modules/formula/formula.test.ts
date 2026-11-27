import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { addObject, createTenant, defsOf, q, type S3Fixture } from '../../../test/s3-fixture';
import { bindSql, makeSink } from '../metadata-advanced/bind-sql';
import { FormulaService } from './formula.service';
import { rows } from '../../core/db/db.service';

let f: S3Fixture;
const svc = new FormulaService();
const acme = randomUUID();
const globex = randomUUID();

beforeAll(async () => {
  f = await createTenant();
  await f.db.withTenantTx(f.ctx, async (tx) => {
    await addObject(tx, f.tenantId, { apiName: 'company', storage: 'table', table: 'company', system: true }, [
      { apiName: 'name', type: 'TEXT', isSystem: true },
      { apiName: 'invoiceCount', type: 'FORMULA', settings: { rollup: { childObject: 'invoice', relationField: 'account', op: 'count' }, resultType: 'number', stored: true } },
      { apiName: 'paidTotal', type: 'FORMULA', settings: { rollup: { childObject: 'invoice', relationField: 'account', op: 'sum', field: 'amount', filter: { status: { eq: 'PAID' } } }, resultType: 'number', stored: true } },
      { apiName: 'label', type: 'FORMULA', settings: { expression: 'name & " (" & TEXT(invoiceCount) & ")"', resultType: 'text', stored: true } },
    ]);
    await addObject(tx, f.tenantId, { apiName: 'invoice', storage: 'generic' }, [
      { apiName: 'amount', type: 'NUMBER' },
      { apiName: 'status', type: 'SELECT', options: [{ value: 'OPEN', label: 'Open' }, { value: 'PAID', label: 'Paid' }] },
      { apiName: 'dueDate', type: 'DATE' },
      { apiName: 'account', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } },
      { apiName: 'withTax', type: 'FORMULA', settings: { expression: 'ROUND(amount * 1.075, 2)', resultType: 'number' } },
      { apiName: 'accountName', type: 'FORMULA', settings: { expression: 'account.name', resultType: 'text' } },
      { apiName: 'late', type: 'FORMULA', settings: { expression: 'status != "PAID" && dueDate < TODAY()', resultType: 'boolean' } },
      { apiName: 'grand', type: 'FORMULA', settings: { expression: 'withTax + 1', resultType: 'number' } },
      { apiName: 'band', type: 'FORMULA', settings: { expression: 'accountBand', resultType: 'text', stored: true } },
      { apiName: 'accountBand', type: 'FORMULA', settings: { expression: 'IF(amount >= 1000, "big", "small")', resultType: 'text', stored: true } },
    ]);
    await tx.execute(sql`insert into company (id, tenant_id, name) values (${acme}, ${f.tenantId}, 'Acme'), (${globex}, ${f.tenantId}, 'Globex')`);
  });
});
afterAll(() => f.close());

async function addInvoice(amount: number, status: string, due: string, account: string) {
  const id = randomUUID();
  const defs = await defsOf(f);
  await f.db.withTenantTx(f.ctx, async (tx) => {
    const obj = defs.byApiName.get('invoice')!;
    await tx.execute(sql`insert into custom_record (id, tenant_id, object_id, data) values (${id}, ${f.tenantId}, ${obj.id},
      ${JSON.stringify({ amount, status, dueDate: due, account })}::jsonb)`);
    await svc.handleChange(tx, defs, { object: 'invoice', ids: [id], changedFields: '*' });
  });
  return id;
}

describe('query-time formulas', () => {
  it('compiles expressions, relation lookups and nested formulas into one select', async () => {
    const id = await addInvoice(200, 'OPEN', '2020-01-01', acme);
    const defs = await defsOf(f);
    const inv = defs.byApiName.get('invoice')!;
    const { values, sink } = makeSink();
    const cols = svc.queryTimeFormulas(defs, inv, 't', sink);
    expect(cols.map((c) => c.apiName).sort()).toEqual(['accountName', 'grand', 'late', 'withTax']);
    const selects = cols.map((c) => `${c.sql} AS "${c.apiName}"`).join(', ');
    const res = await f.db.withTenantTx(f.ctx, (tx) =>
      rows<Record<string, unknown>>(tx, bindSql(`SELECT ${selects} FROM custom_record t WHERE t.id = '${id}'`, values)),
    );
    expect(Number(res[0]!.withTax)).toBe(215);
    expect(Number(res[0]!.grand)).toBe(216);
    expect(res[0]!.accountName).toBe('Acme');
    expect(res[0]!.late).toBe(true);
  });

  it('validates formulas for the editor', async () => {
    const defs = await defsOf(f);
    const inv = defs.byApiName.get('invoice')!;
    expect(svc.validate(defs, inv, 'amount * 2', 'number')).toMatchObject({ ok: true, type: 'number' });
    expect(svc.validate(defs, inv, 'account.name & "x"')).toMatchObject({ ok: true });
    expect(svc.validate(defs, inv, 'nope + 1')).toMatchObject({ ok: false });
    expect(svc.validate(defs, inv, 'amount > 1', 'number')).toMatchObject({ ok: false });
  });
});

describe('stored formulas and rollups', () => {
  it('rollups recompute when children change, and dependent formulas cascade', async () => {
    const a = await addInvoice(1500, 'PAID', '2030-01-01', globex);
    await addInvoice(500, 'OPEN', '2030-01-01', globex);
    const get = async () =>
      (await q<{ custom: Record<string, unknown> }>(f, sql`select custom from company where id = ${globex}`))[0]!.custom;
    let c = await get();
    expect(c.invoiceCount).toBe(2);
    expect(c.paidTotal).toBe(1500);
    expect(c.label).toBe('Globex (2)');

    // flip status: filter field change must update the sum
    const defs = await defsOf(f);
    await f.db.withTenantTx(f.ctx, async (tx) => {
      await tx.execute(sql`update custom_record set data = jsonb_set(data, '{status}', '"OPEN"') where id = ${a}`);
      await svc.handleChange(tx, defs, { object: 'invoice', ids: [a], changedFields: ['status'] });
    });
    c = await get();
    expect(c.paidTotal).toBe(0);

    // soft-delete a child
    await f.db.withTenantTx(f.ctx, async (tx) => {
      await tx.execute(sql`update custom_record set deleted_at = now() where id = ${a}`);
      await svc.handleChange(tx, defs, { object: 'invoice', ids: [a], changedFields: '*' });
    });
    c = await get();
    expect(c.invoiceCount).toBe(1);
    expect(c.label).toBe('Globex (1)');
  });

  it('orders stored formulas by dependency and runs them in that order', async () => {
    const id = await addInvoice(2500, 'OPEN', '2030-01-01', acme);
    const rec = (await q<{ data: Record<string, unknown> }>(f, sql`select data from custom_record where id = ${id}`))[0]!.data;
    expect(rec.band).toBe('big');
    const defs = await defsOf(f);
    expect(svc.storedFormulas(defs.byApiName.get('invoice')!).map((x) => x.apiName)).toEqual(['accountBand', 'band']);
  });

  it('relation-path dependency: renaming the company refreshes formulas that read it', async () => {
    const defs = await defsOf(f);
    // company.label reads its own name; changing name must refresh it
    await f.db.withTenantTx(f.ctx, async (tx) => {
      await tx.execute(sql`update company set name = 'Acme Ltd' where id = ${acme}`);
      await svc.handleChange(tx, defs, { object: 'company', ids: [acme], changedFields: ['name'] });
    });
    const c = (await q<{ custom: Record<string, unknown> }>(f, sql`select custom from company where id = ${acme}`))[0]!.custom;
    expect(c.label).toMatch(/^Acme Ltd \(\d+\)$/);
  });

  it('detects circular stored formulas', async () => {
    const defs = await defsOf(f);
    const fake = {
      ...defs.byApiName.get('invoice')!,
      fields: [
        { ...defs.byApiName.get('invoice')!.fields[0]!, apiName: 'a', type: 'FORMULA' as const, isActive: true, settings: { stored: true, expression: 'b' } },
        { ...defs.byApiName.get('invoice')!.fields[0]!, apiName: 'b', type: 'FORMULA' as const, isActive: true, settings: { stored: true, expression: 'a' } },
      ],
    };
    expect(() => svc.storedFormulas(fake)).toThrow(/Circular/);
  });
});
