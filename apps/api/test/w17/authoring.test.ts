/* eslint-disable @typescript-eslint/no-explicit-any -- tests read untyped JSON response bodies */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { markdownToPlain } from '../../src/modules/knowledge/markdown-plain';
import { api, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let db: DbService;
let t: TestTenant;
let A: ReturnType<typeof api>;
let other: ReturnType<typeof api>;
const q = <T>(fn: (tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0]) => Promise<T>) => db.withTenantTx(systemContext(t.tenantId), fn);

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app, 'Authoring Co');
  A = api(app, t.token, t.slug);
  const t2 = await signup(app, 'Authoring Rival');
  other = api(app, t2.token, t2.slug);
});
afterAll(async () => { await app.close(); });

const article = async (body: Record<string, unknown> = {}) => {
  const r = await A.post('/knowledge/articles', { title: 'Porting a number in', body: '## Steps\n\nText PORT to 777.', ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data as Record<string, any>;
};

describe('markdownToPlain', () => {
  it('reads callouts, images, video lines and tables as text', () => {
    const md = ['> [!WARNING] Keep the old SIM active.', '', '![Photo of a SIM](https://x.test/a.png)', '', '[video: How to port](https://youtu.be/abc)', '', '| a | b |', '| --- | --- |', '| 1 | 2 |'].join('\n');
    expect(markdownToPlain(md)).toBe('Warning: Keep the old SIM active.\n\nPhoto of a SIM\n\nVideo: How to port\n\na | b\n1 | 2');
  });
});

describe('article meta', () => {
  it('stores search terms, the facts tick and the reviewer, and cleans the terms', async () => {
    const a = await article();
    const empty = (await A.get(`/knowledge/articles/${a.id}/meta`)).body.data;
    expect(empty).toMatchObject({ searchTerms: [], factsChecked: false, reviewerId: null, aiAvailable: false });
    const r = await A.patch(`/knowledge/articles/${a.id}/meta`, { searchTerms: ['port in', ' port in ', 'MNP', ''], factsChecked: true });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ searchTerms: ['port in', 'MNP'], factsChecked: true });
  });

  it('refuses another workspace\'s article', async () => {
    const a = await article();
    expect((await other.get(`/knowledge/articles/${a.id}/meta`)).status).toBe(404);
    expect((await other.patch(`/knowledge/articles/${a.id}/meta`, { factsChecked: true })).status).toBe(404);
  });

  it('counts empty searches that match a term, today and over 30 days', async () => {
    const a = await article({ title: 'Switch network' });
    await A.patch(`/knowledge/articles/${a.id}/meta`, { searchTerms: ['keep my number'] });
    await q((tx) => tx.execute(sql`
      insert into kb_search_log (tenant_id, query, query_key, source, result_count, created_at) values
        (${t.tenantId}, 'keep my number please', 'keep my number please', 'portal', 0, now()),
        (${t.tenantId}, 'Keep my number', 'keep my number', 'portal', 0, now() - interval '10 days'),
        (${t.tenantId}, 'keep my number', 'keep my number', 'portal', 0, now() - interval '45 days'),
        (${t.tenantId}, 'keep my number', 'keep my number', 'portal', 2, now()),
        (${t.tenantId}, 'unrelated', 'unrelated', 'portal', 0, now())`));
    const s = (await A.get(`/knowledge/articles/${a.id}/term-stats`)).body.data;
    expect(s).toEqual({ today: 1, last30: 2 });
  });

  it('finds a published article through a search term the text never uses', async () => {
    const a = await article({ title: 'Switching provider', body: 'Move your line to us.' });
    await q((tx) => tx.execute(sql`update knowledge_article set status = 'published', visibility = 'public' where id = ${a.id}`));
    expect(((await A.get('/knowledge/search?q=wanderlust%20bundle')).body.data as unknown[]).length).toBe(0);
    await A.patch(`/knowledge/articles/${a.id}/meta`, { searchTerms: ['wanderlust bundle'] });
    const hits = (await A.get('/knowledge/search?q=wanderlust%20bundle')).body.data as { articleId: string }[];
    expect(hits[0]?.articleId).toBe(a.id);
  });
});

describe('AI actions without a provider', () => {
  it('answers 409 for assist and Translate with AI instead of faking it', async () => {
    const a = await article();
    expect((await A.post('/knowledge/assist', { mode: 'improve', text: 'hello' })).status).toBe(409);
    expect((await A.post(`/knowledge/articles/${a.id}/translations/ai`, { locale: 'pcm' })).status).toBe(409);
  });

  it('accepts three-letter locales on the translations API', async () => {
    const a = await article({ title: 'Pidgin source' });
    const r = await A.post(`/knowledge/articles/${a.id}/translations`, { locale: 'pcm', title: 'Pidgin version' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data.locale).toBe('pcm');
    expect((await A.post(`/knowledge/articles/${a.id}/translations`, { locale: 'toolong' })).status).toBe(400);
  });
});

describe('drafts from searches', () => {
  it('creates a draft with the matching solved tickets and the search as sources', async () => {
    for (const n of [1, 2]) {
      const r = await A.post('/tickets', { subject: `Port in from another network ${n}`, requesterEmail: `p${n}@example.com` });
      expect(r.status).toBe(201);
      await q((tx) => tx.execute(sql`update ticket set status = 'solved' where id = ${r.body.data.id}`));
    }
    await q((tx) => tx.execute(sql`insert into kb_search_log (tenant_id, query, query_key, source, result_count) values (${t.tenantId}, 'port in another network', 'port in another network', 'portal', 0)`));
    const r = await A.post('/knowledge/drafts/from-search', { query: 'port in another network' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.aiDrafted).toBe(false);
    const meta = (await A.get(`/knowledge/articles/${r.body.data.articleId}/meta`)).body.data;
    expect(meta.sources.tickets.length).toBe(2);
    expect(meta.sources.searches).toEqual([{ query: 'port in another network', searches: 1 }]);
    expect(meta.searchTerms).toEqual(['port in another network']);
  });

  it('lists the workspace languages including Pidgin', async () => {
    const langs = (await A.get('/knowledge/languages')).body.data as { code: string }[];
    expect(langs.map((l) => l.code)).toEqual(expect.arrayContaining(['en', 'pcm', 'yo', 'ha']));
  });
});

describe('article images', () => {
  // 1x1 transparent PNG.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const upload = async (name: string, mimeType: string, data: Buffer, targetId: string, object = 'knowledgeArticle') => {
    const s = (await A.post('/uploads', { name, mimeType, size: data.length, target: { object, id: targetId } })).body.data;
    const done = await request(app.getHttpServer()).put(`/api/v1/uploads/${s.id}`).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).set('Upload-Offset', '0').set('Content-Type', 'application/octet-stream').send(data);
    expect(done.status, JSON.stringify(done.body)).toBeLessThan(300);
    return done.body.data.fileId as string;
  };

  it('serves an article image at a stable public URL, and nothing else', async () => {
    const a = await article({ title: 'With a picture' });
    const id = await upload('step.png', 'image/png', png, a.id);
    await q((tx) => tx.execute(sql`update knowledge_article set status = 'published', visibility = 'public' where id = ${a.id}`));
    const ok = await request(app.getHttpServer()).get(`/api/v1/knowledge-images/${t.tenantId}/${id}`);
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toMatch(/image\/png/);
    const pdf = await upload('guide.pdf', 'application/pdf', Buffer.from('%PDF-1.4 test'), a.id);
    expect((await request(app.getHttpServer()).get(`/api/v1/knowledge-images/${t.tenantId}/${pdf}`)).status).toBe(404);
    const task = await A.post('/records/task', { title: 'x' });
    const onTask = await upload('t.png', 'image/png', png, task.body.data.id, 'task');
    expect((await request(app.getHttpServer()).get(`/api/v1/knowledge-images/${t.tenantId}/${onTask}`)).status).toBe(404);
  });
});

describe('version coalescing (W16-C)', () => {
  const versions = async (id: string) => (await A.get(`/knowledge/articles/${id}/versions`)).body.data as { version: number; body: string }[];

  it('folds autosaves by one author into the current draft version', async () => {
    const a = await article({ title: 'Autosaved' });
    for (const body of ['one', 'two', 'three']) expect((await A.patch(`/knowledge/articles/${a.id}`, { body })).status).toBe(200);
    const v = await versions(a.id);
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ version: 1, body: 'three' });
    expect((await A.get(`/records/knowledgeArticle/${a.id}`)).body.data.version).toBe(1);
  });

  it('starts a new version after review, a restore, another author, or 30 idle minutes', async () => {
    const a = await article({ title: 'Boundaries' });
    await A.patch(`/knowledge/articles/${a.id}`, { body: 'draft text' });
    // submit closes the session; rejecting back to draft and editing starts version 2
    await A.post(`/knowledge/articles/${a.id}/submit`, {});
    await A.post(`/knowledge/articles/${a.id}/reject`, { note: 'needs work' });
    await A.patch(`/knowledge/articles/${a.id}`, { body: 'after review' });
    await A.patch(`/knowledge/articles/${a.id}`, { body: 'after review, again' });
    expect((await versions(a.id)).map((x) => x.version)).toEqual([2, 1]);
    // restore never coalesces
    expect((await A.post(`/knowledge/articles/${a.id}/versions/1/restore`)).status).toBeLessThan(300);
    expect((await versions(a.id)).map((x) => x.version)).toEqual([3, 2, 1]);
    // an edit right after a restore does not rewrite the restored version either
    await A.patch(`/knowledge/articles/${a.id}`, { body: 'post-restore' });
    expect((await versions(a.id)).map((x) => x.version)).toEqual([4, 3, 2, 1]);
    // idle: the session lapses after 30 minutes
    await q((tx) => tx.execute(sql`update kb_article_version set touched_at = now() - interval '31 minutes' where article_id = ${a.id}`));
    await A.patch(`/knowledge/articles/${a.id}`, { body: 'next morning' });
    expect((await versions(a.id)).map((x) => x.version)).toEqual([5, 4, 3, 2, 1]);
    // a different author starts their own version
    await q((tx) => tx.execute(sql`update kb_article_version set created_by = gen_random_uuid() where article_id = ${a.id} and version = 5`));
    await A.patch(`/knowledge/articles/${a.id}`, { body: 'me again' });
    expect((await versions(a.id))[0]!.version).toBe(6);
  });
});

describe('article image visibility (W16-C)', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const uploadPng = async (articleId: string) => {
    const s = (await A.post('/uploads', { name: 'a.png', mimeType: 'image/png', size: png.length, target: { object: 'knowledgeArticle', id: articleId } })).body.data;
    const done = await request(app.getHttpServer()).put(`/api/v1/uploads/${s.id}`).set('Authorization', `Bearer ${t.token}`).set('X-Kasuwa-Tenant', t.slug).set('Upload-Offset', '0').set('Content-Type', 'application/octet-stream').send(png);
    return done.body.data.fileId as string;
  };
  const get = (tenantId: string, fileId: string) => request(app.getHttpServer()).get(`/api/v1/knowledge-images/${tenantId}/${fileId}`).then((r) => r.status);

  it('serves only published, Everyone-visible articles in the right workspace', async () => {
    const a = await article({ title: 'Image visibility' });
    const f = await uploadPng(a.id);
    expect(await get(t.tenantId, f)).toBe(404); // draft
    await q((tx) => tx.execute(sql`update knowledge_article set status = 'published' where id = ${a.id}`));
    expect(await get(t.tenantId, f)).toBe(404); // published but Agents only
    await q((tx) => tx.execute(sql`update knowledge_article set visibility = 'public' where id = ${a.id}`));
    expect(await get(t.tenantId, f)).toBe(200);
    const t2 = await signup(app, 'Image Rival');
    expect(await get(t2.tenantId, f)).toBe(404); // another workspace's id in the path
    await q((tx) => tx.execute(sql`update knowledge_article set deleted_at = now() where id = ${a.id}`));
    expect(await get(t.tenantId, f)).toBe(404);
  });
});

describe('workspace languages (W16-C)', () => {
  it('defaults to the four languages and follows the workspace setting', async () => {
    expect((await A.get('/knowledge/languages')).body.data.map((l: { code: string }) => l.code)).toEqual(['en', 'pcm', 'yo', 'ha']);
    const r = await A.patch('/workspace', { languages: [{ code: 'en', name: 'English' }, { code: 'fr', name: 'Français' }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await A.get('/knowledge/languages')).body.data).toEqual([{ code: 'en', name: 'English' }, { code: 'fr', name: 'Français' }]);
    expect((await A.patch('/workspace', { languages: [{ code: 'en', name: 'A' }, { code: 'en', name: 'B' }] })).status).toBe(400);
    expect((await other.get('/knowledge/languages')).body.data).toHaveLength(4);
  });
});
