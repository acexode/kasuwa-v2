import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RAIL_DESTINATIONS, RAIL_LIMIT, RAIL_PRESETS, type BusinessKind } from '@kasuwa/shared';
import { PASSWORD, rand, startApp } from './helpers/app';

let app: NestExpressApplication;
beforeAll(async () => { app = await startApp(); });
afterAll(async () => { await app.close(); });

type Node = { label: string; type: string; target: Record<string, string>; position: number };
async function workspaceOf(kind?: BusinessKind) {
  const email = `k-${rand()}@test.kasuwa.dev`;
  const res = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({ email, password: PASSWORD, name: 'Kind Test', acceptTerms: true, tenant: { name: `Kind ${rand(3)}`, ...(kind ? { businessKind: kind } : {}) } });
  expect(res.status).toBe(201);
  const get = (path: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', `Bearer ${res.body.accessToken}`).set('X-Kasuwa-Tenant', res.body.tenant.slug);
  const post = (path: string, body?: object) => request(app.getHttpServer()).post(`/api/v1${path}`).set('Authorization', `Bearer ${res.body.accessToken}`).set('X-Kasuwa-Tenant', res.body.tenant.slug).send(body);
  return { get, post, rail: async () => ((await get('/navigation')).body.data.tenant as Node[]).slice(0, RAIL_LIMIT).map((n) => n.target.rail) };
}

describe('the business type chosen at workspace creation', () => {
  it('sets the sidebar order, and each type is different', async () => {
    const orders: Record<string, (string | undefined)[]> = {};
    for (const kind of ['bpo', 'b2b', 'service', 'small'] as const) {
      const w = await workspaceOf(kind);
      orders[kind] = await w.rail();
      expect(orders[kind]).toEqual(RAIL_PRESETS[kind].slice(0, RAIL_LIMIT));
    }
    expect(new Set(Object.values(orders).map((o) => o.join())).size).toBe(4);
  });

  it('keeps every other object in the menu so "More" loses nothing', async () => {
    const w = await workspaceOf('b2b');
    const items = (await w.get('/navigation')).body.data.tenant as Node[];
    const objects = items.filter((n) => n.type === 'OBJECT').map((n) => n.target.objectApiName);
    expect(new Set(objects).size).toBe(objects.length); // no object listed twice
    expect(objects.length).toBeGreaterThan(3);
    expect(items.some((n) => n.label === RAIL_DESTINATIONS.home.label)).toBe(true);
  });

  it('leaves the menu empty when no type is given, and the editor seed then uses b2b or the stored type', async () => {
    const none = await workspaceOf();
    expect((await none.get('/navigation')).body.data.tenant).toEqual([]);
    expect((await none.post('/navigation/seed')).body.data.created).toBeGreaterThan(1);
    expect(await none.rail()).toEqual(RAIL_PRESETS.b2b.slice(0, RAIL_LIMIT));
    expect((await none.post('/navigation/seed')).body.data.created).toBe(0); // only when empty

    const chosen = await workspaceOf('service');
    expect(await chosen.rail()).toEqual(RAIL_PRESETS.service.slice(0, RAIL_LIMIT));
  });

  it('lets an admin swap an old menu for another type\'s layout', async () => {
    const w = await workspaceOf('b2b');
    expect(await w.rail()).toEqual(RAIL_PRESETS.b2b.slice(0, RAIL_LIMIT));
    await w.post('/navigation/seed', { kind: 'bpo' }); // without replace nothing changes
    expect(await w.rail()).toEqual(RAIL_PRESETS.b2b.slice(0, RAIL_LIMIT));
    expect((await w.post('/navigation/seed', { kind: 'bpo', replace: true })).body.data.created).toBeGreaterThan(1);
    expect(await w.rail()).toEqual(RAIL_PRESETS.bpo.slice(0, RAIL_LIMIT));
  });

  it('rejects an unknown type', async () => {
    const res = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({ email: `k-${rand()}@test.kasuwa.dev`, password: PASSWORD, name: 'x', acceptTerms: true, tenant: { name: 'Bad Kind', businessKind: 'nope' } });
    expect(res.status).toBe(400);
  });
});

describe('setup progress', () => {
  it('lists the contact-centre steps in order, with only the workspace done at the start', async () => {
    const w = await workspaceOf('bpo');
    const { kind, steps } = (await w.get('/setup/progress')).body.data as { kind: string; steps: { id: string; done: boolean }[] };
    expect(kind).toBe('bpo');
    expect(steps.map((s) => s.id)).toEqual(['workspace', 'clients', 'people', 'channels', 'queues', 'skills', 'teams', 'wrapUp', 'scripts', 'leads']);
    expect(steps.filter((s) => s.done).map((s) => s.id)).toEqual(['workspace']);
  });

  it('has no steps for other business types', async () => {
    const w = await workspaceOf('b2b');
    expect((await w.get('/setup/progress')).body.data).toEqual({ kind: 'b2b', steps: [] });
  });

  it('ticks a step once the work exists', async () => {
    const w = await workspaceOf('bpo');
    expect((await w.post('/programmes', { name: 'Acme Telecom' })).status).toBeLessThan(300);
    const steps = (await w.get('/setup/progress')).body.data.steps as { id: string; done: boolean }[];
    expect(steps.find((s) => s.id === 'clients')?.done).toBe(true);
    expect(steps.find((s) => s.id === 'queues')?.done).toBe(false);
  });
});
