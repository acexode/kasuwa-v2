/* eslint-disable @typescript-eslint/no-explicit-any -- tests read untyped JSON response bodies */
import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, row } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { KnowledgeService } from '../../src/modules/knowledge/knowledge.service';
import { csatBands } from '../../src/modules/service/rules';
import { parseThemes } from '../../src/modules/surveys/survey-themes.service';
import { api, drainEvents, signup, startApp, type TestTenant } from '../helpers/app';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let db: DbService;
let t: TestTenant;
let A: ReturnType<typeof api>;
const q = <T>(fn: (tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0]) => Promise<T>) => db.withTenantTx(systemContext(t.tenantId), fn);

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  t = await signup(app, 'Insights Co');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app.close(); });

const ticket = async (body: Record<string, unknown> = {}) => {
  const r = await A.post('/tickets', { subject: 'Cannot log in', requesterEmail: 'x@example.com', ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data as Record<string, any>;
};

describe('queue health', () => {
  it('counts waiting, at-risk and breached tickets per queue, tenant-scoped', async () => {
    const queue = (await A.post('/records/ticketQueue', { name: 'Health Q' })).body.data;
    const open = await ticket({ queueId: queue.id });
    const soon = await ticket({ queueId: queue.id });
    const late = await ticket({ queueId: queue.id });
    await q((tx) => tx.execute(sql`update ticket set resolution_due_at = now() + interval '30 minutes' where id = ${soon.id}`));
    await q((tx) => tx.execute(sql`update ticket set resolution_due_at = now() - interval '3 hours' where id = ${late.id}`));
    await q((tx) => tx.execute(sql`update ticket set resolution_due_at = now() + interval '3 days' where id = ${open.id}`));
    const h = (await A.get('/service/queue-health')).body.data;
    const mine = h.queues.find((x: any) => x.queueId === queue.id);
    expect(mine).toMatchObject({ name: 'Health Q', waiting: 3, atRisk: 1, breached: 1 });
    expect(h.oldestBreachMinutes).toBeGreaterThanOrEqual(179);

    const other = await signup(app, 'Other Desk');
    const O = api(app, other.token, other.slug);
    const oh = (await O.get('/service/queue-health')).body.data;
    expect(oh.queues.find((x: any) => x.queueId === queue.id)).toBeUndefined();
    expect(oh.oldestBreachMinutes).toBeNull();
  });

  it('reports the median first reply time of today', async () => {
    const tk = await ticket();
    await q((tx) => tx.execute(sql`update ticket set created_at = now() - interval '50 minutes', first_response_at = now() - interval '8 minutes' where id = ${tk.id}`));
    const h = (await A.get('/service/queue-health')).body.data;
    expect(h.medianFirstReplyMinutesToday).toBeGreaterThan(0);
  });
});

describe('knowledge base overview', () => {
  it('rolls translations into one row with languages, daily views, helpfulness and linked tickets', async () => {
    const cat = (await A.post('/knowledge/categories', { name: 'Data and bundles' })).body.data;
    const a = (await A.post('/knowledge/articles', { title: 'Check your balance', body: 'Dial *323#', categoryId: cat.id, visibility: 'public' })).body.data;
    await A.post(`/knowledge/articles/${a.id}/translations`, { locale: 'yo' });
    await A.post(`/knowledge/articles/${a.id}/translations`, { locale: 'ha' });
    await q((tx) => tx.execute(sql`update knowledge_article set status = 'published', helpful_yes = 9, helpful_no = 1 where id = ${a.id}`));
    await q((tx) => tx.execute(sql`insert into kb_article_view_day (tenant_id, article_id, day, views) values (${t.tenantId}, ${a.id}, current_date, 40), (${t.tenantId}, ${a.id}, current_date - 45, 500)`));
    const tk = await ticket();
    expect((await A.post(`/tickets/${tk.id}/articles`, { articleId: a.id })).status).toBe(200);
    expect((await A.post(`/tickets/${tk.id}/articles`, { articleId: a.id })).status).toBe(200); // idempotent
    expect((await A.get(`/tickets/${tk.id}/articles`)).body.data).toEqual([a.id]);

    const o = (await A.get('/knowledge/overview')).body.data;
    expect(o.counts.all).toBe(1);
    expect(o.counts.published).toBe(1);
    expect(o.categories).toEqual([{ id: cat.id, name: 'Data and bundles', count: 1 }]);
    const row0 = o.articles[0];
    expect(row0).toMatchObject({ title: 'Check your balance', status: 'published', categoryName: 'Data and bundles', views30d: 40, helpfulPct: 90, tickets: 1 });
    expect(row0.languages).toEqual(['en', 'ha', 'yo']);

    expect((await A.delete(`/tickets/${tk.id}/articles/${a.id}`)).status).toBe(200);
    expect((await A.get('/knowledge/overview')).body.data.articles[0].tickets).toBe(0);
  });

  it('counts a public read as a view for today', async () => {
    const a = (await A.post('/knowledge/articles', { title: 'Public read', body: 'Hello', visibility: 'public', slug: 'public-read' })).body.data;
    await q((tx) => tx.execute(sql`update knowledge_article set status = 'published' where id = ${a.id}`));
    const kb = app.get(KnowledgeService);
    await kb.readPublic(t.tenantId, a.id);
    await kb.readPublic(t.tenantId, a.id);
    const r = await q((tx) => row<{ views: number }>(tx, sql`select views from kb_article_view_day where article_id = ${a.id} and day = current_date`));
    expect(r?.views).toBe(2);
  });

  it('turns unanswered searches into gaps, grouped by normalised text', async () => {
    for (const s of ['Port in take?', 'port  in take', 'PORT in take!!']) {
      const r = await A.get(`/knowledge/search?q=${encodeURIComponent(s + ' zzqx')}`);
      expect(r.status).toBe(200);
    }
    await A.get('/knowledge/search?q=ab'); // too short to count
    const o = (await A.get('/knowledge/overview')).body.data;
    expect(o.gaps).toHaveLength(1);
    expect(o.gaps[0].searches).toBe(3);
    expect(o.gaps[0].query.toLowerCase()).toContain('port');
  });

  it('suggests replies reused on three solved tickets and drafts an article from them without an AI provider', async () => {
    const reply = 'Please restart your phone, then dial *123# and choose option 2 to re-activate your line.';
    const ids: string[] = [];
    for (const subject of ['Line barred after swap', 'Line barred again', 'Barred line']) {
      const tk = await ticket({ subject });
      await A.post(`/tickets/${tk.id}/reply`, { body: reply });
      await A.patch(`/records/ticket/${tk.id}`, { status: 'solved' });
      ids.push(tk.id);
    }
    const lone = await ticket({ subject: 'Different' });
    await A.post(`/tickets/${lone.id}/reply`, { body: 'A one-off answer that is long enough to count as text.' });
    await A.patch(`/records/ticket/${lone.id}`, { status: 'solved' });
    await drainEvents(app);

    const o = (await A.get('/knowledge/overview')).body.data;
    expect(o.aiAvailable).toBe(false);
    expect(o.reusedReplies).toHaveLength(1);
    expect(o.reusedReplies[0]).toMatchObject({ tickets: 3, topic: 'Barred line' });

    const d = await A.post('/knowledge/drafts/from-reply', { key: o.reusedReplies[0].key });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.data.aiDrafted).toBe(false);
    const art = (await A.get(`/records/knowledgeArticle/${d.body.data.articleId}`)).body.data;
    expect(art).toMatchObject({ status: 'draft', title: 'Barred line' });
    expect(art.body).toContain('dial *123#');
    expect((await A.post('/knowledge/drafts/from-reply', { key: 'f'.repeat(32) })).status).toBe(404);
    expect((await A.post('/knowledge/drafts/from-reply', { key: 'nope' })).status).toBe(400);
  });

  it('keeps one workspace out of another', async () => {
    const other = await signup(app, 'Other KB');
    const O = api(app, other.token, other.slug);
    const o = (await O.get('/knowledge/overview')).body.data;
    expect(o.counts.all).toBe(0);
    expect(o.gaps).toEqual([]);
    expect(o.reusedReplies).toEqual([]);
  });
});

describe('survey results for the CSAT screen', () => {
  let survey: Record<string, any>;
  const respond = async (score: number, comment: string | null, ticketId: string, createdAt = new Date().toISOString()) => {
    await q((tx) => tx.execute(sql`insert into survey_response (tenant_id, survey_id, ticket_id, kind, channel, score, comment, created_at) values (${t.tenantId}, ${survey.id}, ${ticketId}, 'csat', 'email', ${score}, ${comment}, ${createdAt})`));
  };

  it('bands scores, compares with the previous period and breaks results down by queue', async () => {
    survey = (await A.post('/surveys', { name: 'CSAT results', kind: 'csat', sendOnSolve: false })).body.data;
    const queue = (await A.post('/records/ticketQueue', { name: 'Billing Q' })).body.data;
    const tk = await ticket({ queueId: queue.id, subject: 'Refund' });
    const person = (await A.post('/records/person', { name: { firstName: 'Efua', lastName: 'Mensah' } })).body.data;
    await A.patch(`/records/ticket/${tk.id}`, { contactId: person.id });
    for (const s of [5, 5, 4, 4, 3, 1]) await respond(s, s === 1 ? 'Waited too long' : null, tk.id);
    await respond(5, null, tk.id, new Date(Date.now() - 40 * 86_400_000).toISOString()); // previous 30 days
    await respond(2, null, tk.id, new Date(Date.now() - 45 * 86_400_000).toISOString());

    const r = (await A.get(`/surveys/${survey.id}/results?days=30`)).body.data;
    expect(r.csat).toMatchObject({ total: 6, satisfied: 4, neutral: 1, unsatisfied: 1, satisfiedPct: 67, median: 4, previousSatisfiedPct: 50, deltaPoints: 17 });
    expect(r.distribution).toMatchObject({ 5: 2, 4: 2, 3: 1, 1: 1 });
    expect(r.byQueue).toEqual([{ queueId: queue.id, name: 'Billing Q', responses: 6, satisfiedPct: 67 }]);
    expect(r.comments[0]).toMatchObject({ comment: 'Waited too long', score: 1, ticketNumber: tk.number, channel: 'web', person: 'Efua Mensah', theme: null });
    expect(r.themes).toBeNull();
    expect(r.aiAvailable).toBe(false);
    expect(r.window.responded).toBe(6);
    // A longer window picks up the older answers.
    expect((await A.get(`/surveys/${survey.id}/results?days=90`)).body.data.csat.total).toBe(8);
  });

  it('does not group comments when no AI provider is configured, and says so', async () => {
    const r = await A.post(`/surveys/${survey.id}/themes`, { days: 30 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.status).toBe('not_configured');
    expect(await q((tx) => row(tx, sql`select 1 from survey_theme_run where survey_id = ${survey.id}`))).toBeUndefined();
  });

  it('returns a stored theme run with each comment tagged and flags it stale after new comments', async () => {
    const c = await q((tx) => row<{ id: string }>(tx, sql`select id from survey_response where survey_id = ${survey.id} and comment = 'Waited too long'`));
    await q((tx) => tx.execute(sql`insert into survey_theme_run (tenant_id, survey_id, days, comment_count, provider, themes) values (${t.tenantId}, ${survey.id}, 30, 1, 'test', ${JSON.stringify([{ name: 'Wait time', summary: 'Slow replies.', responseIds: [c!.id] }])}::jsonb)`));
    let r = (await A.get(`/surveys/${survey.id}/results?days=30`)).body.data;
    expect(r.themes).toMatchObject({ commentCount: 1, stale: false, items: [{ name: 'Wait time', count: 1 }] });
    expect(r.comments[0].theme).toBe('Wait time');
    const tk = await ticket({ subject: 'Another' });
    await respond(2, 'Second comment', tk.id);
    r = (await A.get(`/surveys/${survey.id}/results?days=30`)).body.data;
    expect(r.themes.stale).toBe(true);
  });

  it('is not visible to another workspace', async () => {
    const other = await signup(app, 'Other Survey Co');
    const O = api(app, other.token, other.slug);
    expect((await O.get(`/surveys/${survey.id}/results`)).status).toBe(404);
    expect((await O.post(`/surveys/${survey.id}/themes`, {})).status).toBe(404);
  });
});

describe('pure helpers', () => {
  it('csatBands handles empty and previous-period input', () => {
    expect(csatBands([])).toMatchObject({ total: 0, satisfiedPct: null, median: null, deltaPoints: null });
    expect(csatBands([5, 4, 3, 2], [5, 5])).toMatchObject({ satisfiedPct: 50, previousSatisfiedPct: 100, deltaPoints: -50, median: 3.5 });
  });
  it('parseThemes keeps each comment in one theme and ignores unknown numbers', () => {
    const ids = ['a', 'b', 'c'];
    const text = 'Here you go: {"themes":[{"name":"Wait","summary":"s","ids":[1,2,9]},{"name":"Polite","summary":"p","ids":[2,3]},{"name":"Empty","ids":[]}]}';
    expect(parseThemes(text, ids)).toEqual([{ name: 'Wait', summary: 's', responseIds: ['a', 'b'] }, { name: 'Polite', summary: 'p', responseIds: ['c'] }]);
    expect(parseThemes('no json', ids)).toBeNull();
    expect(parseThemes('{"themes":[]}', ids)).toBeNull();
  });
});
