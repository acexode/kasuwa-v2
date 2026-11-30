import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp } from '../helpers/app';

let app: NestExpressApplication;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  const t = await signup(app, 'Phone Co');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app.close(); });

describe('profile phone number (W16-C)', () => {
  it('is empty at first, can be set in international format, and cleared', async () => {
    expect((await A.get('/me/profile')).body.data.phone).toBeNull();
    const ok = await A.patch('/me/profile', { phone: '+2348012345678' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.phone).toBe('+2348012345678');
    expect((await A.patch('/me/profile', { name: 'Same Person' })).body.data.phone).toBe('+2348012345678');
    expect((await A.patch('/me/profile', { phone: null })).body.data.phone).toBeNull();
  });

  it('refuses a number that is not international', async () => {
    expect((await A.patch('/me/profile', { phone: '08012345678' })).status).toBe(400);
    expect((await A.patch('/me/profile', { phone: '+12' })).status).toBe(400);
  });
});
