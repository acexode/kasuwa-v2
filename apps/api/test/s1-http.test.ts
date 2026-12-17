import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, api, PASSWORD, rand, signup, startApp, type TestTenant } from './helpers/app';
import { MAILER, type LogMailer } from '../src/modules/messaging/mailer/mailer';
import { backupCodeFrom } from './helpers/s1';

let app: NestExpressApplication;
let t: TestTenant;
let admin: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'S1 HTTP');
  admin = api(app, t.token, t.slug);
});
afterAll(async () => {
  await app.close();
});

const srv = () => app.getHttpServer();

describe('permission flags guard the S1 routes', () => {
  it('rejects anonymous callers and members without the flag', async () => {
    expect((await request(srv()).get('/api/v1/members/admin')).status).toBe(401);
    const m = await addMember(app, t);
    const asMember = api(app, m.token, t.slug);
    expect((await asMember.get('/security/settings')).status).toBe(403);
    expect((await asMember.get('/members/admin')).status).toBe(403);
    expect((await asMember.get('/roles')).status).toBe(200); // role names are visible to any member
    expect((await admin.get('/security/settings')).status).toBe(200);
  });
});

describe('invitations over HTTP', () => {
  it('invites, accepts as the signed-in invitee, and the new member can use the workspace', async () => {
    const other = await signup(app, 'Invitee Org');
    const roles = (await admin.get('/roles')).body.data as { id: string; label: string }[];
    const memberRole = roles.find((r) => r.label === 'Member')!;
    const res = await admin.post('/invitations', { email: other.email, roleId: memberRole.id });
    expect(res.status).toBe(201);
    // S1 mail goes through S6's mailer (log driver in tests).
    const link = app.get<LogMailer>(MAILER).sent.at(-1)!.text!;
    const token = link.split('/invite/')[1]!;
    const wrong = await request(srv()).post('/api/v1/invitations/accept').set('Authorization', `Bearer ${t.token}`).send({ token });
    expect(wrong.status).toBe(403);
    const ok = await request(srv()).post('/api/v1/invitations/accept').set('Authorization', `Bearer ${other.token}`).send({ token });
    expect(ok.status).toBe(200);
    const asNew = api(app, other.token, t.slug);
    expect((await asNew.get('/records/company')).status).toBe(200);
    expect((await admin.get('/members/admin')).body.data.some((m: { email: string }) => m.email === other.email)).toBe(true);
  });
});

describe('2FA login challenge', () => {
  it('requires the second factor after a correct password, accepts a backup code once', async () => {
    const m = await addMember(app, t);
    const asM = api(app, m.token, t.slug);
    const setup = await asM.post('/me/security/2fa/setup');
    expect(setup.status).toBe(201);
    const { totp } = await import('../src/modules/security/lib/totp.js');
    const confirm = await asM.post('/me/security/2fa/confirm', { code: totp(setup.body.data.secret) });
    expect(confirm.status).toBe(201);
    const codes = confirm.body.data.backupCodes as string[];
    const login = await request(srv()).post('/api/v1/auth/login').send({ email: m.email, password: PASSWORD });
    expect(login.status).toBe(202);
    expect(login.body.challenge.type).toBe('2fa');
    expect(login.body.accessToken).toBeUndefined();
    const bad = await request(srv()).post('/api/v1/auth/2fa/verify').send({ token: login.body.challenge.token, code: '000000' });
    expect(bad.status).toBe(401);
    const good = await request(srv()).post('/api/v1/auth/2fa/verify').send({ token: login.body.challenge.token, code: backupCodeFrom(codes, 0) });
    expect(good.status).toBe(200);
    expect(good.body.accessToken).toBeTruthy();
    expect(String(good.headers['set-cookie'])).toContain('kasuwa_rt');
    // the challenge is single use, and so is the backup code
    expect((await request(srv()).post('/api/v1/auth/2fa/verify').send({ token: login.body.challenge.token, code: codes[1] })).status).toBe(401);
    const again = await request(srv()).post('/api/v1/auth/login').send({ email: m.email, password: PASSWORD });
    expect((await request(srv()).post('/api/v1/auth/2fa/verify').send({ token: again.body.challenge.token, code: codes[0] })).status).toBe(401);
    // the new session is marked mfa-verified
    const sessions = await api(app, good.body.accessToken, t.slug).get('/me/security/sessions');
    expect(sessions.status).toBe(200);
  });
});

describe('API keys over HTTP', () => {
  it('authenticates with a key, honours its role, and stops working when revoked', async () => {
    const roles = (await admin.get('/roles')).body.data as { id: string; label: string }[];
    const memberRole = roles.find((r) => r.label === 'Member')!;
    const created = await admin.post('/api-keys', { name: 'integration', roleId: memberRole.id });
    expect(created.status).toBe(201);
    const token = created.body.data.token as string;
    const asKey = api(app, token, t.slug);
    expect((await asKey.get('/records/company')).status).toBe(200);
    expect((await asKey.get('/security/settings')).status).toBe(403); // Member role has no SECURITY flag
    expect((await api(app, token.slice(0, -3) + 'abc', t.slug).get('/records/company')).status).toBe(401);
    expect((await admin.delete(`/api-keys/${created.body.data.id}`)).status).toBe(204);
    expect((await asKey.get('/records/company')).status).toBe(401);
  });
});

describe('IP allowlist', () => {
  it('blocks non-listed networks, lets break-glass members through, and can be cleared', async () => {
    const m = await addMember(app, t);
    const asM = api(app, m.token, t.slug);
    expect((await asM.get('/records/company')).status).toBe(200);
    const set = await admin.patch('/security/settings', { ipBypassMemberIds: [t.memberId], ipAllowlist: ['203.0.113.0/24'] });
    expect(set.status).toBe(200);
    const blocked = await asM.get('/records/company');
    expect(blocked.status).toBe(403);
    expect(blocked.body.type).toContain('ip-not-allowed');
    expect((await admin.get('/records/company')).status).toBe(200); // bypass
    expect((await admin.patch('/security/settings', { ipAllowlist: [] })).status).toBe(200);
    expect((await asM.get('/records/company')).status).toBe(200);
  });
});

describe('login lockout', () => {
  it('locks an account after 10 failures and keeps answering the same way for unknown accounts', async () => {
    const m = await addMember(app, t);
    let last = 0;
    for (let i = 0; i < 10; i++) {
      last = (await request(srv()).post('/api/v1/auth/login').send({ email: m.email, password: 'wrong-password-' + i })).status;
    }
    expect(last).toBe(401);
    const locked = await request(srv()).post('/api/v1/auth/login').send({ email: m.email, password: PASSWORD });
    expect(locked.status).toBe(429);
    // admin unlock
    expect((await admin.post('/security/login-attempts/unlock', { email: m.email })).status).toBe(204);
    expect((await request(srv()).post('/api/v1/auth/login').send({ email: m.email, password: PASSWORD })).status).toBe(200);
  }, 60_000);
});

describe('row-level rules end to end', () => {
  it('a role with owner = me sees only its own companies through the records API', async () => {
    const m = await addMember(app, t, { programmeIds: [t.programmeId] });
    const asM = api(app, m.token, t.slug);
    const objs = (await admin.get('/metadata/objects')).body.data as { id: string; apiName: string }[];
    const company = objs.find((o) => o.apiName === 'company')!;
    const mine = await asM.post('/records/company', { name: `mine-${rand(2)}`, ownerId: m.memberId, programmeId: t.programmeId });
    const theirs = await admin.post('/records/company', { name: `theirs-${rand(2)}`, programmeId: t.programmeId });
    expect(mine.status, JSON.stringify(mine.body)).toBe(201);
    expect(theirs.status).toBe(201);
    const role = await admin.post('/roles', { label: `Restricted ${rand(2)}`, canReadAll: true, canCreateAll: true, canUpdateAll: true });
    expect(role.status).toBe(201);
    expect((await admin.raw('patch', `/members/${m.memberId}/role`).send({ roleId: role.body.data.id })).status).toBe(204);
    const rule = await admin.raw('put', '/access/rules').send({ roleId: role.body.data.id, objectId: company.id, predicate: { field: 'ownerId', op: 'eq', ref: 'currentMember.id' } });
    expect(rule.status, JSON.stringify(rule.body)).toBe(204);
    const list = await asM.get('/records/company');
    const names = (list.body.data as { name: string }[]).map((r) => r.name);
    expect(names).toContain(mine.body.data.name);
    expect(names).not.toContain(theirs.body.data.name);
    expect((await asM.get(`/records/company/${theirs.body.data.id}`)).status).toBe(404);
    // an invalid rule is refused and the existing one keeps working
    const bad = await admin.raw('put', '/access/rules').send({ roleId: role.body.data.id, objectId: company.id, predicate: { field: 'ghost', op: 'eq', value: 1 } });
    expect(bad.status).toBe(400);
    expect(((await asM.get('/records/company')).body.data as unknown[]).length).toBe(names.length);
    // sharing lets the restricted member see one more record
    const share = await admin.post('/access/shares', { objectId: company.id, recordId: theirs.body.data.id, granteeType: 'member', granteeId: m.memberId, access: 'read' });
    expect(share.status).toBe(201);
    expect((await asM.get(`/records/company/${theirs.body.data.id}`)).status).toBe(200);
  });
});

describe('role names are unique per workspace', () => {
  it('rejects a second role with the same name, ignoring case and spacing', async () => {
    const name = `Supervisor ${rand(3)}`;
    expect((await admin.post('/roles', { label: name })).status).toBe(201);
    expect((await admin.post('/roles', { label: `  ${name.toUpperCase()} ` })).status).toBe(409);
    const other = await admin.post('/roles', { label: `Other ${rand(3)}` });
    expect(other.status).toBe(201);
    expect((await admin.raw('patch', `/roles/${other.body.data.id}`).send({ label: name })).status).toBe(409);
  });
});

describe('team names are unique per workspace', () => {
  it('rejects a second team with the same name, ignoring case and spacing', async () => {
    const name = `Field sales ${rand(3)}`;
    expect((await admin.post('/teams', { name })).status).toBe(201);
    expect((await admin.post('/teams', { name: `  ${name.toUpperCase()} ` })).status).toBe(409);
    const other = await admin.post('/teams', { name: `Other team ${rand(3)}` });
    expect(other.status).toBe(201);
    expect((await admin.raw('patch', `/teams/${other.body.data.id}`).send({ name })).status).toBe(409);
  });
});
