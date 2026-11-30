import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService, row } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W22B Locale');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

describe('workspace default language', () => {
  it('is the starting language of people invited to a portal', async () => {
    const portal = await A.post('/portals', { kind: 'customer', name: 'Help', slug: 'help' });
    const companyId = (await A.post('/records/company', { name: 'Chisco' })).body.data.id as string;
    const contact = async (email: string) => (await A.post('/records/person', { name: { firstName: 'Pat', lastName: email }, emails: { primaryEmail: email }, companyId })).body.data.id as string;
    const first = await A.post(`/portals/${portal.body.data.id}/users`, { email: 'en-user@example.net', personId: await contact('en-user@example.net') });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect((await A.patch('/workspace', { defaultLocale: 'fr' })).status).toBe(200);
    const second = await A.post(`/portals/${portal.body.data.id}/users`, { email: 'fr-user@example.net', personId: await contact('fr-user@example.net') });
    expect(second.status).toBe(201);
    const locale = (id: string) => app.get(DbService).withTenantTx(systemContext(t.tenantId), async (tx) => (await row<{ locale: string }>(tx, sql`select locale from portal_user where id = ${id}`))?.locale);
    expect(await locale(first.body.data.id)).toBe('en');
    expect(await locale(second.body.data.id)).toBe('fr');
  });
});
