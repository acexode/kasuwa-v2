import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, type Tx } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { loadObjectDefs } from '../src/modules/metadata-advanced/object-def';
import { api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
});
afterAll(async () => {
  await app.close();
});

const read = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => app.get(DbService).withTenantTx(systemContext(t.tenantId), fn);

describe('object definition cache', () => {
  it('reuses definitions until metadata changes, then sees the edit', async () => {
    const a = await read((tx) => loadObjectDefs(tx));
    const b = await read((tx) => loadObjectDefs(tx));
    expect(b).toBe(a);

    const field = `cachetest${Date.now()}`;
    const company = a.byApiName.get('company')!;
    const res = await api(app, t.token, t.slug).post(`/metadata/objects/${company.id}/fields`, { apiName: field, label: 'Cache test', type: 'TEXT' });
    expect(res.status).toBeLessThan(300);
    const c = await read((tx) => loadObjectDefs(tx));
    expect(c).not.toBe(a);
    expect(c.byApiName.get('company')?.field(field)).toBeDefined();
    expect(a.byApiName.get('company')?.field(field)).toBeUndefined();
  });

  it('sees raw SQL edits and ignores a rolled-back one', async () => {
    const before = await read((tx) => loadObjectDefs(tx));
    await expect(
      read(async (tx) => {
        await tx.execute(sql`update field_metadata set label = 'rolled back' where api_name = 'name' and object_id = (select id from object_metadata where api_name = 'company')`);
        const inside = await loadObjectDefs(tx);
        expect(inside.byApiName.get('company')?.field('name')?.label).toBe('rolled back');
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    const after = await read((tx) => loadObjectDefs(tx));
    expect(after.byApiName.get('company')?.field('name')?.label).toBe(before.byApiName.get('company')?.field('name')?.label);

    await read((tx) => tx.execute(sql`update field_metadata set label = 'Renamed' where api_name = 'name' and object_id = (select id from object_metadata where api_name = 'company')`));
    const renamed = await read((tx) => loadObjectDefs(tx));
    expect(renamed.byApiName.get('company')?.field('name')?.label).toBe('Renamed');
  });
});
