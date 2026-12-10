import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '@kasuwa/shared';
import { DbService, row } from '../src/core/db/db.service';
import { systemContext } from '../src/core/request-context/request-context';
import { PartnerPortalService } from '../src/modules/partners/partner-portal.service';
import { LogPortalMail } from '../src/modules/portal/ports';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from './helpers/app';
import { makeContact, makePortal, pget, portalUser, ppost, ppatch } from './w48-fixture';

let app: NestExpressApplication;
let admin: TestTenant;
let A: ReturnType<typeof api>;
let dbs: DbService;
let portal: { portalId: string; slug: string };
let partnerA: string;
let partnerB: string;
let ua: string; // partner A rep (admin role)
let ub: string; // partner B rep
const put = (token: string, path: string, body: object) => request(app.getHttpServer()).put(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);

async function mkPartner(name: string, tier = 'GOLD'): Promise<string> {
  return (await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => row<{ id: string }>(tx, sql`insert into partner (tenant_id, name, tier) values (${admin.tenantId}, ${name}, ${tier}) returning id`)))!.id;
}

beforeAll(async () => {
  app = await startApp();
  dbs = app.get(DbService);
  admin = await signup(app);
  A = api(app, admin.token, admin.slug);
  portal = await makePortal(app, admin, 'partner');
  partnerA = await mkPartner('Alpha Resellers');
  partnerB = await mkPartner('Beta Distribution', 'SILVER');
  ua = (await portalUser(app, admin, portal, { email: `a-${Date.now()}@alpha.test`, partnerId: partnerA, roleKey: 'partner_admin' })).token;
  ub = (await portalUser(app, admin, portal, { email: `b-${Date.now()}@beta.test`, partnerId: partnerB })).token;
});
afterAll(async () => {
  await app.close();
});

const deal = (over: Record<string, unknown> = {}) => ({ name: 'Big rollout', customerName: 'Zenith Foods Ltd', amount: { amountMinor: '5000000', currencyCode: 'NGN' }, expectedCloseDate: '2027-03-01', ...over });

describe('partner records and isolation', () => {
  it('partner is a standard object available through the records API', async () => {
    const r = await A.get('/records/partner');
    expect(r.status).toBe(200);
    expect(r.body.data.map((p: { name: string }) => p.name)).toContain('Alpha Resellers');
    const created = await A.post('/records/dealRegistration', { name: 'Manual', partnerId: partnerA, customerName: 'Manual Customer' });
    expect(created.status).toBe(201);
  });

  it('a partner user only ever sees their own partner', async () => {
    const mine = await pget(app, ua, '/portal/partner/overview');
    expect(mine.body.data.partner.name).toBe('Alpha Resellers');
    const theirs = await pget(app, ub, '/portal/partner/overview');
    expect(theirs.body.data.partner.name).toBe('Beta Distribution');
    expect((await pget(app, ua, '/portal/partner/team')).body.data).toHaveLength(1);
    expect((await pget(app, ub, '/portal/partner/team')).status).toBe(403); // reps cannot list the team
  });
});

describe('deal registration', () => {
  it('detects conflicts across partners without revealing who, and staff must override to approve', async () => {
    const a = await ppost(app, ua, '/portal/partner/deals', deal({ submit: true }));
    expect(a.status).toBe(201);
    expect(a.body.data.status).toBe('SUBMITTED');
    expect(a.body.data.hasConflict).toBe(false);
    const b = await ppost(app, ub, '/portal/partner/deals', deal({ name: 'Same customer', customerName: 'ZENITH FOODS Limited', submit: true }));
    expect(b.body.data.hasConflict).toBe(true);
    expect(b.body.data.conflictCount).toBe(1);
    expect(JSON.stringify(b.body)).not.toContain('Alpha');
    expect(JSON.stringify(b.body)).not.toContain(partnerA);

    const staff = await A.get(`/partners/deals/${b.body.data.id}`);
    expect(staff.body.data.conflicts[0]).toMatchObject({ type: 'registration', partnerName: 'Alpha Resellers' });

    // approving the first registration is fine; approving the second needs an explicit override
    const ap = await A.post(`/partners/deals/${a.body.data.id}/decision`, { decision: 'approve' });
    expect(ap.body.data.status).toBe('APPROVED');
    const blocked = await A.post(`/partners/deals/${b.body.data.id}/decision`, { decision: 'approve' });
    expect(blocked.status).toBe(409);
    expect((await A.post(`/partners/deals/${b.body.data.id}/decision`, { decision: 'approve', overrideConflicts: true })).status).toBe(422); // reason needed
    expect((await A.post(`/partners/deals/${b.body.data.id}/decision`, { decision: 'reject' })).status).toBe(422);
    const rej = await A.post(`/partners/deals/${b.body.data.id}/decision`, { decision: 'reject', reason: 'Alpha registered first' });
    expect(rej.body.data.status).toBe('REJECTED');
    const seen = await pget(app, ub, `/portal/partner/deals/${b.body.data.id}`);
    expect(seen.body.data.decisionReason).toBe('Alpha registered first');
    expect((await A.post(`/partners/deals/${b.body.data.id}/decision`, { decision: 'reject', reason: 'again' })).status).toBe(409);
  });

  it('flags existing open opportunities on a matching account', async () => {
    const c = await makeContact(app, admin, 'ngozi');
    await dbs.withTenantTx(systemContext(admin.tenantId), async (tx) => {
      await tx.execute(sql`update company set name = 'Initech Nigeria Ltd', domain_name = ${JSON.stringify({ primaryLinkUrl: 'https://initech.ng' })}::jsonb where id = ${c.companyId}`);
      await tx.execute(sql`insert into opportunity (id, tenant_id, name, stage, company_id) values (${uuidv7()}, ${admin.tenantId}, 'Existing deal', 'PROPOSAL', ${c.companyId})`);
    });
    const byName = await ppost(app, ua, '/portal/partner/deals', deal({ name: 'Initech', customerName: 'initech', submit: true }));
    expect(byName.body.data.hasConflict).toBe(true);
    const byDomain = await ppost(app, ua, '/portal/partner/deals', deal({ name: 'Initech 2', customerName: 'Something else', customerDomain: 'www.initech.ng', submit: true }));
    expect(byDomain.body.data.hasConflict).toBe(true);
    const staff = await A.get(`/partners/deals/${byName.body.data.id}`);
    expect(staff.body.data.conflicts[0]).toMatchObject({ type: 'opportunity', name: 'Existing deal', stage: 'PROPOSAL' });
    expect(staff.body.data.companyId).toBe(c.companyId);
  });

  it('partners cannot read or change each other\'s registrations', async () => {
    const mine = await ppost(app, ua, '/portal/partner/deals', deal({ name: 'Private', customerName: 'Private Customer' }));
    const id = mine.body.data.id as string;
    expect((await pget(app, ub, `/portal/partner/deals/${id}`)).status).toBe(404);
    expect((await put(ub, `/portal/partner/deals/${id}`, { name: 'hijack' })).status).toBe(404);
    expect((await ppost(app, ub, `/portal/partner/deals/${id}/submit`)).status).toBe(404);
    expect((await ppost(app, ub, `/portal/partner/deals/${id}/withdraw`)).status).toBe(404);
    const list = (await pget(app, ub, '/portal/partner/deals')).body.data.map((d: { id: string }) => d.id);
    expect(list).not.toContain(id);
    expect((await put(ua, `/portal/partner/deals/${id}`, { name: 'Renamed draft' })).body.data.name).toBe('Renamed draft');
    expect((await ppost(app, ua, `/portal/partner/deals/${id}/withdraw`)).body.data.status).toBe('WITHDRAWN');
  });

  it('approved deals convert to an opportunity the partner can see (and only that partner)', async () => {
    const d = (await ppost(app, ua, '/portal/partner/deals', deal({ name: 'Convertible', customerName: 'Fresh Customer Co', submit: true }))).body.data;
    expect((await A.post(`/partners/deals/${d.id}/convert`)).status).toBe(409); // not approved yet
    await A.post(`/partners/deals/${d.id}/decision`, { decision: 'approve' });
    const conv = await A.post(`/partners/deals/${d.id}/convert`);
    expect(conv.status).toBe(200);
    expect(conv.body.data.status).toBe('CONVERTED');
    const opps = await pget(app, ua, '/portal/partner/opportunities');
    expect(opps.body.data.map((o: { name: string }) => o.name)).toEqual(['Convertible']);
    expect(opps.body.meta.quotesAvailable).toBe(true); // PRICING_PORT is bound to the commerce module
    expect((await pget(app, ub, '/portal/partner/opportunities')).body.data).toEqual([]);
  });

  it('protection windows lapse', async () => {
    const d = (await ppost(app, ua, '/portal/partner/deals', deal({ name: 'Expiring', customerName: 'Short Lived Ltd', submit: true }))).body.data;
    await A.post(`/partners/deals/${d.id}/decision`, { decision: 'approve' });
    await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => tx.execute(sql`update deal_registration set expires_at = now() - interval '1 day' where id = ${d.id}`));
    const m = await A.post('/partners/maintenance');
    expect(m.body.data.dealsExpired).toBeGreaterThanOrEqual(1);
    expect((await pget(app, ua, `/portal/partner/deals/${d.id}`)).body.data.status).toBe('EXPIRED');
  });

  it('goes through S5 approvals when a process exists, and refuses direct decisions meanwhile', async () => {
    const proc = await A.post('/approval-processes', { id: uuidv7(), object: 'dealRegistration', name: 'Partner deals', steps: [{ id: 's1', approvers: [{ type: 'user', id: admin.userId }] }] });
    expect(proc.status).toBe(201);
    const d = (await ppost(app, ua, '/portal/partner/deals', deal({ name: 'Needs approval', customerName: 'Approval Corp', submit: true }))).body.data;
    const staff = await A.get(`/partners/deals/${d.id}`);
    expect(staff.body.data.approvalRequestId).toBeTruthy();
    expect((await A.post(`/partners/deals/${d.id}/decision`, { decision: 'approve' })).status).toBe(409);
    expect((await A.post(`/approvals/${staff.body.data.approvalRequestId}/approve`, {})).status).toBe(200);
    await drainEvents(app);
    expect((await A.get(`/partners/deals/${d.id}`)).body.data.status).toBe('APPROVED');
    await A.raw('delete', `/approval-processes/${proc.body.data.id}`);
  });

  it('only staff with PARTNERS_MANAGE can decide', async () => {
    const m = await addMember(app, admin, { role: 'Member', programmeIds: [admin.programmeId] });
    const M = api(app, m.token, admin.slug);
    expect((await M.get('/partners/deals')).status).toBe(403);
    expect((await M.post('/partners/leads/distribute', { companyName: 'x' })).status).toBe(403);
  });
});

describe('partner lead distribution', () => {
  it('offers by rule, hides contact details until accepted, redistributes on rejection and lapse', async () => {
    const pc = await mkPartner('Gamma Gold', 'PLATINUM');
    const rule = await A.post('/partners/lead-rules', { name: 'Lagos leads', method: 'round_robin', partnerIds: [partnerA, partnerB], criteria: { region: { eq: 'Lagos' } }, acceptHours: 2, maxAttempts: 3 });
    expect(rule.status).toBe(201);
    const none = await A.post('/partners/leads/distribute', { companyName: 'Abuja Ltd', region: 'Abuja', email: 'x@abuja.test' });
    expect(none.body.data.status).toBe('UNASSIGNED');

    const first = (await A.post('/partners/leads/distribute', { firstName: 'Tunde', companyName: 'Lagos Traders', region: 'Lagos', email: 'tunde@lagos.test', phone: '+2348000000000', message: 'We need 20 seats' })).body.data;
    expect(first.status).toBe('OFFERED');
    const owner = first.partnerId === partnerA ? ua : ub;
    const other = first.partnerId === partnerA ? ub : ua;
    const mine = (await pget(app, owner, '/portal/partner/leads')).body.data.find((l: { id: string }) => l.id === first.id);
    expect(mine.lead.email).toBeUndefined();
    expect(mine.lead.companyName).toBe('Lagos Traders');
    expect((await pget(app, other, '/portal/partner/leads')).body.data.find((l: { id: string }) => l.id === first.id)).toBeUndefined();
    expect((await ppost(app, other, `/portal/partner/leads/${first.id}/accept`)).status).toBe(404);
    expect((await ppost(app, owner, `/portal/partner/leads/${first.id}/reject`, {})).status).toBe(400);
    expect((await ppost(app, owner, `/portal/partner/leads/${first.id}/reject`, { reason: 'Out of territory' })).status).toBe(200);

    // the rejection re-offered it to the other partner, who now sees it
    const re = (await A.get('/partners/leads')).body.data.find((l: { status: string; attempt: number; leadId: string | null; lead: { companyName: string } }) => l.status === 'OFFERED' && l.attempt === 2 && l.lead.companyName === 'Lagos Traders');
    expect(re.partnerId).not.toBe(first.partnerId);
    const otherSees = (await pget(app, other, '/portal/partner/leads')).body.data.find((l: { id: string }) => l.id === re.id);
    expect(otherSees).toBeTruthy();

    // lapse: the offer moves on, then runs out of partners
    await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => tx.execute(sql`update partner_lead_assignment set due_at = now() - interval '1 minute' where id = ${re.id}`));
    expect((await ppost(app, other, `/portal/partner/leads/${re.id}/accept`)).status).toBe(409);
    expect((await A.post('/partners/maintenance')).body.data.leadsExpired).toBe(1);
    const all = (await A.get('/partners/leads')).body.data.filter((l: { lead: { companyName: string } }) => l.lead.companyName === 'Lagos Traders');
    expect(all.map((l: { status: string }) => l.status).sort()).toEqual(['EXPIRED', 'REJECTED', 'UNASSIGNED']);
    void pc;
  });

  it('accepting reveals the lead; capacity and tier limits are respected', async () => {
    await A.raw('delete', `/partners/lead-rules/${(await A.get('/partners/lead-rules')).body.data[0].id}`);
    const gold = await mkPartner('Delta Gold', 'GOLD');
    await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => tx.execute(sql`update partner set lead_capacity = 1 where id = ${gold}`));
    const goldUser = (await portalUser(app, admin, portal, { email: `g-${Date.now()}@delta.test`, partnerId: gold })).token;
    await A.post('/partners/lead-rules', { name: 'Gold only', method: 'first_available', partnerIds: [gold, partnerB], minTier: 'GOLD' });
    const l1 = (await A.post('/partners/leads/distribute', { companyName: 'One', email: 'one@x.test', phone: '+2348111111111' })).body.data;
    expect(l1.partnerId).toBe(gold); // partner B is SILVER: filtered out by minTier
    const accepted = await ppost(app, goldUser, `/portal/partner/leads/${l1.id}/accept`);
    expect(accepted.body.data.lead.email).toBe('one@x.test');
    const l2 = (await A.post('/partners/leads/distribute', { companyName: 'Two', email: 'two@x.test' })).body.data;
    expect(l2.status).toBe('UNASSIGNED'); // gold is at capacity (1 open)
  });
});

describe('MDF', () => {
  it('request -> approve -> claim with proof -> approve -> paid, with ownership and limit checks', async () => {
    const m = await ppost(app, ua, '/portal/partner/mdf', { title: 'Lagos roadshow', activityType: 'event', budget: { amountMinor: '100000000', currencyCode: 'NGN' }, submit: true });
    expect(m.status).toBe(201);
    const id = m.body.data.id as string;
    expect(m.body.data.status).toBe('SUBMITTED');
    expect((await pget(app, ub, `/portal/partner/mdf/${id}`)).status).toBe(404);
    expect((await pget(app, ub, '/portal/partner/mdf')).body.data).toEqual([]);
    expect((await ppost(app, ua, `/portal/partner/mdf/${id}/claim`, { claimAmount: { amountMinor: '1', currencyCode: 'NGN' }, evidenceFileIds: [uuidv7()] })).status).toBe(409); // not approved yet

    expect((await A.post(`/partners/mdf/${id}/decision`, { decision: 'approve', approvedAmount: { amountMinor: '200000000', currencyCode: 'NGN' } })).status).toBe(422); // above budget
    const ok = await A.post(`/partners/mdf/${id}/decision`, { decision: 'approve', approvedAmount: { amountMinor: '80000000', currencyCode: 'NGN' } });
    expect(ok.body.data.status).toBe('APPROVED');

    const upload = (tok: string, body: Buffer, name = 'proof.pdf', type = 'application/pdf') => request(app.getHttpServer()).post('/api/v1/portal/partner/mdf-files').set('Authorization', `Bearer ${tok}`).set('Content-Type', 'application/octet-stream').set('X-File-Name', name).set('X-File-Type', type).send(body);
    expect((await upload(ua, Buffer.alloc(0))).status).toBe(422);
    expect((await request(app.getHttpServer()).post('/api/v1/portal/partner/mdf-files').set('Content-Type', 'application/octet-stream').send(Buffer.from('x'))).status).toBe(401);
    // Proof is a photo, scan or office document: no scripts, archives or media, and the type must match the extension.
    expect((await upload(ua, Buffer.from('x'), 'proof.html', 'text/html')).status).toBe(422);
    expect((await upload(ua, Buffer.from('x'), 'proof.zip', 'application/zip')).status).toBe(422);
    expect((await upload(ua, Buffer.from('x'), 'proof.exe', 'application/pdf')).status).toBe(422);
    const up = await upload(ua, Buffer.from('proof'));
    expect(up.status).toBe(201);
    const fileId = up.body.data.fileId as string;
    const evt = await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => row<{ n: string }>(tx, sql`select count(*)::text as n from outbox_event where type = 'mdf.evidence_uploaded' and record_id = ${fileId}`));
    expect(Number(evt!.n)).toBe(1);
    expect((await ppost(app, ub, `/portal/partner/mdf/${id}/claim`, { claimAmount: { amountMinor: '1', currencyCode: 'NGN' }, evidenceFileIds: [fileId] })).status).toBe(404);
    expect((await ppost(app, ua, `/portal/partner/mdf/${id}/claim`, { claimAmount: { amountMinor: '90000000', currencyCode: 'NGN' }, evidenceFileIds: [fileId] })).status).toBe(422);
    expect((await ppost(app, ua, `/portal/partner/mdf/${id}/claim`, { claimAmount: { amountMinor: '70000000', currencyCode: 'NGN' }, evidenceFileIds: [uuidv7()] })).status).toBe(422);
    const claim = await ppost(app, ua, `/portal/partner/mdf/${id}/claim`, { claimAmount: { amountMinor: '70000000', currencyCode: 'NGN' }, evidenceFileIds: [fileId], claimNotes: 'Photos attached' });
    expect(claim.body.data.status).toBe('CLAIM_SUBMITTED');
    expect((await A.post(`/partners/mdf/${id}/paid`)).status).toBe(409);
    expect((await A.post(`/partners/mdf/${id}/decision`, { decision: 'approve' })).body.data.status).toBe('CLAIM_APPROVED');
    expect((await A.post(`/partners/mdf/${id}/paid`)).body.data.status).toBe('PAID');
  });
});

describe('assets, referrals and unbound ports', () => {
  it('assets respect the minimum tier and published flag', async () => {
    await A.post('/records/partnerAsset', { name: 'Brochure', category: 'Sales', url: 'https://assets.example.com/brochure.pdf', minTier: 'REGISTERED' });
    await A.post('/records/partnerAsset', { name: 'Gold deck', category: 'Sales', url: 'https://assets.example.com/gold.pdf', minTier: 'GOLD' });
    await A.post('/records/partnerAsset', { name: 'Draft deck', url: 'https://assets.example.com/draft.pdf', isPublished: false });
    const gold = (await pget(app, ua, '/portal/partner/assets')).body.data.map((a: { name: string }) => a.name);
    expect(gold).toContain('Brochure');
    expect(gold).toContain('Gold deck');
    expect(gold).not.toContain('Draft deck');
    const silver = (await pget(app, ub, '/portal/partner/assets')).body.data;
    expect(silver.map((a: { name: string }) => a.name)).toEqual(['Brochure']);
    const goldDeck = (await pget(app, ua, '/portal/partner/assets')).body.data.find((a: { name: string }) => a.name === 'Gold deck');
    expect((await pget(app, ub, `/portal/partner/assets/${goldDeck.id}/download`)).status).toBe(404);
    expect((await pget(app, ua, `/portal/partner/assets/${goldDeck.id}/download`)).body.data.url).toBe('https://assets.example.com/gold.pdf');
  });

  it('referrals say "not available" while LEAD_PORT is unbound, and use it once bound', async () => {
    const svc = app.get(PartnerPortalService) as unknown as { leadPort: unknown };
    const real = svc.leadPort;
    svc.leadPort = undefined; // simulate lead capture being unavailable
    expect((await ppost(app, ua, '/portal/partner/referrals', { companyName: 'Referral Ltd', email: 'r@ref.test' })).status).toBe(503);
    const calls: unknown[] = [];
    (app.get(PartnerPortalService) as unknown as { leadPort: unknown }).leadPort = { async captureLead(...a: unknown[]) { calls.push(a); return { leadId: uuidv7(), deduped: false }; } };
    const ok = await ppost(app, ua, '/portal/partner/referrals', { companyName: 'Referral Ltd', email: 'r@ref.test' });
    expect(ok.status).toBe(201);
    expect(calls).toHaveLength(1);
    expect((calls[0] as unknown[])[2]).toMatchObject({ channel: 'partner_referral', partnerId: partnerA });
    svc.leadPort = real;
  });

  it('the customer and client areas are closed to partner tokens and vice versa', async () => {
    expect((await pget(app, ua, '/portal/tickets')).status).toBe(403);
    const cust = await makePortal(app, admin, 'customer');
    const c = await makeContact(app, admin, 'kemi');
    const cu = await portalUser(app, admin, cust, { email: c.email, personId: c.personId });
    expect((await pget(app, cu.token, '/portal/partner/deals')).status).toBe(403);
    expect((await pget(app, cu.token, '/portal/partner/overview')).status).toBe(403);
  });

  it('suspended partners cannot register deals; invitations announce leads by email', async () => {
    const sus = await mkPartner('Suspended Ltd');
    const u = await portalUser(app, admin, portal, { email: `s-${Date.now()}@sus.test`, partnerId: sus });
    await dbs.withTenantTx(systemContext(admin.tenantId), (tx) => tx.execute(sql`update partner set status = 'SUSPENDED' where id = ${sus}`));
    expect((await ppost(app, u.token, '/portal/partner/deals', deal())).status).toBe(403);
    expect(LogPortalMail.outbox.some((m) => m.subject.includes('new lead'))).toBe(true);
    void ppatch;
  });
});
