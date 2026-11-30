import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from './helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let other: TestTenant;
let B: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app);
  other = await signup(app);
  A = api(app, t.token, t.slug);
  B = api(app, other.token, other.slug);
});
afterAll(async () => {
  await app.close();
});

describe('W20-C: record counts per object', () => {
  it('counts live records of table and generic objects, and keeps tenants apart', async () => {
    const o = await A.post('/metadata/objects', { apiName: 'fleetVehicle', labelSingular: 'Fleet vehicle', labelPlural: 'Fleet vehicles' });
    const id = o.body.data.id as string;
    await A.post('/records/fleetVehicle', { name: 'Hilux 1' });
    await A.post('/records/fleetVehicle', { name: 'Hilux 2' });
    const company = await A.post('/records/company', { name: 'Stats Co' });
    expect(company.status).toBe(201);

    const res = await A.get('/metadata/objects-stats');
    expect(res.status).toBe(200);
    const stats = res.body.data as Record<string, number | null>;
    expect(stats[id]).toBe(2);
    const objects = (await A.get('/metadata/objects')).body.data as { id: string; apiName: string }[];
    expect(stats[objects.find((x) => x.apiName === 'company')!.id]).toBe(1);

    const other = (await B.get('/metadata/objects-stats')).body.data as Record<string, number | null>;
    expect(other[id]).toBeUndefined();
  });

  it('is readable by every member', async () => {
    expect((await B.get('/metadata/objects-stats')).status).toBe(200);
  });
});
