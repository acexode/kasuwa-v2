import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp } from '../helpers/app';

let app: NestExpressApplication;
let A: ReturnType<typeof api>;

beforeAll(async () => {
  app = await startApp();
  const t = await signup(app, 'You Co');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app.close(); });

describe('You settings (W20-A)', () => {
  it('stores profile extras and merges them field by field', async () => {
    const a = await A.patch('/me/profile', { preferences: { profile: { jobTitle: 'Head of operations', languages: ['en', 'yo'] } } });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const b = await A.patch('/me/profile', { preferences: { profile: { pronunciation: 'DEH-moh', workingHours: { days: 'weekdays', from: '08:00', to: '17:00' } } } });
    expect(b.body.data.preferences.profile).toEqual({ jobTitle: 'Head of operations', languages: ['en', 'yo'], pronunciation: 'DEH-moh', workingHours: { days: 'weekdays', from: '08:00', to: '17:00' } });
  });

  it('stores app preferences and quiet hours, and refuses unknown values', async () => {
    const ok = await A.patch('/me/profile', { preferences: { openRecordsIn: 'split', rowsPerPage: 100, startPage: 'inbox', reduceMotion: true, notifications: { quiet: { on: true, from: '21:00', to: '07:00' } } } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.preferences).toMatchObject({ openRecordsIn: 'split', rowsPerPage: 100, startPage: 'inbox', reduceMotion: true });
    const later = await A.patch('/me/profile', { preferences: { notifications: { quiet: { weekends: true } } } });
    expect(later.body.data.preferences.notifications.quiet).toEqual({ on: true, from: '21:00', to: '07:00', weekends: true });
    expect((await A.patch('/me/profile', { preferences: { rowsPerPage: 30 } })).status).toBe(400);
    expect((await A.patch('/me/profile', { preferences: { profile: { languages: ['xx'] } } })).status).toBe(400);
    expect((await A.patch('/me/profile', { preferences: { notifications: { quiet: { from: '9pm' } } } })).status).toBe(400);
  });

  it('lists recent sign-in activity for the signed-in user', async () => {
    const r = await A.get('/me/security/activity');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(Array.isArray(r.body.data)).toBe(true);
  });
});
