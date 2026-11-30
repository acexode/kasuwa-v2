import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
beforeAll(async () => {
  app = await startApp();
  t = await signup(app, 'W22B Lab');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app?.close(); });

describe('lab flags only offer what the app reads', () => {
  it('marks the two switches nothing reads as unavailable and refuses to turn them on', async () => {
    const list = (await A.get('/workspace/lab')).body.data as { key: string; available: boolean; enabled: boolean }[];
    expect(list.filter((f) => !f.available).map((f) => f.key).sort()).toEqual(['kanban-wip-limits', 'workflow-versions-diff']);
    const r = await A.put('/workspace/lab/kanban-wip-limits', { enabled: true });
    expect(r.status).toBe(400);
    const after = (await A.get('/workspace/lab')).body.data as { key: string; enabled: boolean }[];
    expect(after.find((f) => f.key === 'kanban-wip-limits')!.enabled).toBe(false);
  });

  it('keeps already-shipped features on until a workspace opts out', async () => {
    const list = (await A.get('/workspace/lab')).body.data as { key: string; enabled: boolean }[];
    expect(list.filter((f) => f.enabled).map((f) => f.key).sort()).toEqual(['ai-record-summaries', 'command-menu-ask-ai', 'timeline-grouping']);
  });

  it('still switches the wired ones off and on', async () => {
    expect((await A.put('/workspace/lab/timeline-grouping', { enabled: false })).status).toBe(200);
    const off = (await A.get('/workspace/lab')).body.data as { key: string; enabled: boolean }[];
    expect(off.find((f) => f.key === 'timeline-grouping')!.enabled).toBe(false);
    expect((await A.put('/workspace/lab/timeline-grouping', { enabled: true })).status).toBe(200);
    const on = (await A.get('/workspace/lab')).body.data as { key: string; enabled: boolean }[];
    expect(on.find((f) => f.key === 'timeline-grouping')!.enabled).toBe(true);
  });
});
