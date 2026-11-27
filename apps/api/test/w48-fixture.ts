import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { uuidv7 } from '@kasuwa/shared';
import { DbService } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { LogPortalMail } from '../src/modules/portal/ports';
import { api, rand, type TestTenant } from './helpers/app';

export const PW = 'portal-password-123';

/** Creates a company and a contact in a tenant. */
export async function makeContact(app: NestExpressApplication, t: TestTenant, label: string): Promise<{ companyId: string; personId: string; email: string }> {
  const dbs = app.get(DbService);
  const companyId = uuidv7();
  const personId = uuidv7();
  const email = `${label}-${rand(3)}@customer.test`;
  await dbs.withTenantTx(systemContext(t.tenantId), async (tx) => {
    await tx.execute(sql`insert into company (id, tenant_id, name) values (${companyId}, ${t.tenantId}, ${`Co ${label}`})`);
    await tx.execute(sql`insert into person (id, tenant_id, name, company_id) values (${personId}, ${t.tenantId}, ${JSON.stringify({ firstName: label, lastName: 'Contact' })}::jsonb, ${companyId})`);
  });
  return { companyId, personId, email };
}

export const lastMail = (to: string): { subject: string; text: string } | undefined => [...LogPortalMail.outbox].reverse().find((m) => m.to === to);
export const tokenFromMail = (to: string): string => /token=([A-Za-z0-9_-]+)/.exec(lastMail(to)!.text)![1]!;

export type PortalCtx = { portalId: string; slug: string };

export async function makePortal(app: NestExpressApplication, t: TestTenant, kind: 'customer' | 'partner' | 'bpo', extra: Record<string, unknown> = {}): Promise<PortalCtx> {
  const slug = `p-${kind}-${rand(3)}`;
  const res = await api(app, t.token, t.slug).post('/portals', { kind, name: `${kind} portal`, slug, ...extra });
  if (res.status !== 201) throw new Error(`makePortal failed ${res.status} ${JSON.stringify(res.body)}`);
  return { portalId: res.body.data.id, slug };
}

/** Invites, accepts and returns a portal bearer token. */
export async function portalUser(
  app: NestExpressApplication, t: TestTenant, portal: PortalCtx, body: { email: string; name?: string; roleKey?: string; personId?: string; partnerId?: string; programmeIds?: string[] },
): Promise<{ token: string; userId: string; email: string }> {
  const inv = await api(app, t.token, t.slug).post(`/portals/${portal.portalId}/users`, body);
  if (inv.status !== 201) throw new Error(`invite failed ${inv.status} ${JSON.stringify(inv.body)}`);
  const acc = await request(app.getHttpServer()).post(`/api/v1/portal/public/${t.slug}/${portal.slug}/accept`).send({ token: tokenFromMail(body.email), password: PW });
  if (acc.status !== 201) throw new Error(`accept failed ${acc.status} ${JSON.stringify(acc.body)}`);
  return { token: acc.body.data.accessToken as string, userId: inv.body.data.id as string, email: body.email };
}

export const pget = (app: NestExpressApplication, token: string, path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
export const ppost = (app: NestExpressApplication, token: string, path: string, body: object = {}) => request(app.getHttpServer()).post(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
export const ppatch = (app: NestExpressApplication, token: string, path: string, body: object = {}) => request(app.getHttpServer()).patch(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
