import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp } from '../helpers/app';
import { buildFixture, type IsolationFixture } from './fixture';
import { ISOLATION_CASES, type IsolationCase } from './routes';

let app: NestExpressApplication;
let fx: IsolationFixture;

beforeAll(async () => {
  app = await startApp();
  fx = await buildFixture(app);
});
afterAll(async () => {
  await app.close();
});

type Attacker = 'foreignTenantOwnHeader' | 'foreignTenantVictimHeader' | 'otherProgramme';

function attack(c: IsolationCase, who: Attacker) {
  const server = app.getHttpServer();
  const path = `/api/v1${c.path(fx)}`;
  const [token, slug] =
    who === 'foreignTenantOwnHeader' ? [fx.tokens.t2Admin, fx.t2.slug]
    : who === 'foreignTenantVictimHeader' ? [fx.tokens.t2Admin, fx.t1.slug]
    : [fx.tokens.t1P2Member, fx.t1.slug];
  const r = request(server)[c.method](path).set('Authorization', `Bearer ${token}`).set('X-Kasuwa-Tenant', slug);
  return c.body ? r.send(c.body(fx)) : r.send();
}

const attackers: Attacker[] = ['foreignTenantOwnHeader', 'foreignTenantVictimHeader', 'otherProgramme'];

describe('isolation: 2 tenants x 2 programmes', () => {
  for (const c of ISOLATION_CASES) {
    for (const who of attackers) {
      if (c.skip?.includes(who)) continue;
      it(`${c.name} as ${who}`, async () => {
        const res = await attack(c, who);
        if (who === 'foreignTenantVictimHeader') {
          expect(res.status).toBe(403);
        } else if (c.list) {
          expect(res.status, JSON.stringify(res.body)).toBeLessThan(500);
          const text = JSON.stringify(res.body);
          for (const id of fx.victimIds) expect(text, `leaked ${id}`).not.toContain(id);
          expect(text).not.toContain('T1P1');
        } else {
          expect([403, 404], `${res.status} ${JSON.stringify(res.body)}`).toContain(res.status);
        }
      });
    }
  }

  it('victim data is unchanged after all attacks', async () => {
    const a = fx.clients.t1Admin;
    expect((await a.get(`/records/company/${fx.victim.companyId}`)).body.data.name).toBe('T1P1 company');
    expect((await a.get(`/records/person/${fx.victim.personId}`)).body.data.city).toBeNull();
    expect((await a.get(`/records/isoThing/${fx.victim.customId}`)).body.data.name).toBe('T1P1 thing');
    const objs = (await a.get('/metadata/objects')).body.data;
    const iso = objs.find((o: { apiName: string }) => o.apiName === 'isoThing');
    expect(iso.labelSingular).toBe('Iso thing');
    expect(iso.fields.some((f: { apiName: string }) => f.apiName === 'evil')).toBe(false);
  });

  it('control: the legitimate owner and the in-programme member do see the data', async () => {
    const owner = await fx.clients.t1Admin.get(`/records/company/${fx.victim.companyId}`);
    expect(owner.status).toBe(200);
    const list = await fx.clients.t1P2Member.get('/records/company');
    expect(list.status).toBe(200);
    expect(list.body.data.map((c: { name: string }) => c.name)).toEqual(['T1P2 company']);
  });

  it('every route is either public or guarded: unauthenticated requests never reach a handler', async () => {
    const PUBLIC = ['/api/v1/health', '/api/v1/auth/signup', '/api/v1/auth/login', '/api/v1/auth/refresh', '/api/v1/auth/logout', '/api/v1/docs', '/api/v1/openapi.json',
      // S8: public marketplace listing
      '/api/v1/apps/marketplace', '/api/v1/apps/marketplace/featured', '/api/v1/apps/marketplace/{slug}',
      // S4: signed-token download (the HMAC token is the authorisation; <a href> cannot send headers)
      '/api/v1/files/download/{token}',
      // W17: stable public URL for images inside knowledge articles (random file ids, article images only)
      '/api/v1/knowledge-images/{tenantId}/{fileId}',
      // W4-10: e-signature signer routes. No session by design: the HMAC signing token in the path is the credential and
      // every handler re-validates it (tenant and signer come from the token). Covered by esign.int.test.ts.
      '/api/v1/public/sign/{token}', '/api/v1/public/sign/{token}/document', '/api/v1/public/sign/{token}/otp', '/api/v1/public/sign/{token}/otp/verify',
      '/api/v1/public/sign/{token}/track', '/api/v1/public/sign/{token}/sign', '/api/v1/public/sign/{token}/decline',
      // S1: pre-session login flows (second factor, passkeys, SSO)
      '/api/v1/auth/2fa/verify', '/api/v1/auth/2fa/sms', '/api/v1/auth/passkeys/options', '/api/v1/auth/passkeys/login', '/api/v1/auth/sso/discover', '/api/v1/auth/sso/{id}/start', '/api/v1/auth/sso/{id}/callback',
      // W6-C: the single-use token mailed to the new address is the credential for confirming an email change
      '/api/v1/auth/email-change/confirm',
      // W4-4 public marketing routes (forms, landing pages, tracking beacon). They are ApiExcludeController, so they never appear in this document;
      // listed here so the intent is explicit. All are rate-limited per IP and serve/accept published content only:
      // /public/forms/{tenant}/{slug}[/submit|/embed.js|/page], /public/pages/{tenant}/{slug}, /public/track/{siteKey}/k.js, /public/track/{siteKey}/pv
      '/api/v1/public/forms/{tenant}/{slug}', '/api/v1/public/forms/{tenant}/{slug}/submit', '/api/v1/public/forms/{tenant}/{slug}/embed.js', '/api/v1/public/forms/{tenant}/{slug}/page',
      '/api/v1/public/pages/{tenant}/{slug}', '/api/v1/public/track/{siteKey}/k.js', '/api/v1/public/track/{siteKey}/pv',
      // W4-5: public by design. Provider webhooks (URL token + signature), USSD callbacks, and the web chat widget API (per-visitor session token, rate limited).
      '/api/v1/public/channels/{token}', '/api/v1/public/ussd/{token}', '/api/v1/public/webchat/{token}/config', '/api/v1/public/webchat/{token}/sessions',
      '/api/v1/public/webchat/{token}/offline', '/api/v1/public/webchat/messages', '/api/v1/public/webchat/files'];
    const doc = (await request(app.getHttpServer()).get('/api/v1/openapi.json')).body as { paths: Record<string, Record<string, unknown>> };
    for (const [path, methods] of Object.entries(doc.paths)) {
      // W4-8: portal sign-in, public KB and public forum reads are anonymous by design; every other portal route needs a portal token
      if (PUBLIC.includes(path) || path.startsWith('/api/v1/portal/public/')) continue;
      for (const method of Object.keys(methods)) {
        const url = path.replace(/\{[^}]+\}/g, '00000000-0000-0000-0000-000000000000');
        const res = await (request(app.getHttpServer()) as unknown as Record<string, (u: string) => request.Test>)[method]!(url);
        expect(res.status, `${method.toUpperCase()} ${path} must require auth`).toBe(401);
      }
    }
  });
});
