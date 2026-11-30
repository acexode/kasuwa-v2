import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import knowledge from '../../../messages/en/knowledge.json';
import service from '../../../messages/en/service.json';
import surveys from '../../../messages/en/surveys.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { KnowledgePage, helpfulTone, updatedLabel } from '../knowledge/knowledge-page';
import { SurveysPage, bandOf, queueTone } from '../surveys/surveys-page';
import { clock, remaining, dayLabel } from '../inbox/parts';
import { windowState } from '../inbox/thread';
import { TicketWorkspace } from './ticket-workspace';
import { TicketsPage, filterFor, slaCell } from './tickets-page';
import type { Ticket } from './hooks';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, service, knowledge, surveys };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const now = Date.parse('2026-12-01T10:00:00Z');
const tk = (over: Partial<Ticket> = {}): Ticket => ({
  id: 't1', number: 20433, subject: 'No network in Surulere', description: null, status: 'open', priority: 'urgent', channel: 'whatsapp', ticketType: 'incident',
  contactId: null, accountId: null, assigneeId: null, queueId: null, parentTicketId: null, mergedIntoId: null, firstResponseDueAt: null,
  resolutionDueAt: '2026-12-01T10:40:00Z', slaBreached: false, csatScore: null, createdAt: '2026-12-01T08:00:00Z', updatedAt: '2026-12-01T09:58:00Z', ...over,
});

describe('conversation helpers', () => {
  it('formats waiting clocks and window time', () => {
    expect(clock(188_000)).toBe('03:08');
    expect(clock(3_725_000)).toBe('1:02:05');
    expect(remaining(6 * 3600_000 + 12 * 60_000)).toBe('6h 12m');
    expect(remaining(42 * 60_000)).toBe('42m');
  });
  it('groups messages by day', () => {
    const n = Date.parse('2026-12-01T12:00:00');
    expect(dayLabel('2026-12-01T01:00:00', n)).toBe('today');
    expect(dayLabel('2026-11-30T23:00:00', n)).toBe('yesterday');
    expect(dayLabel('2026-11-20T10:00:00', n)).toBe('earlier');
  });
  it('closes the WhatsApp window 24h after the last customer message', () => {
    const conv = { channel: 'WHATSAPP', windowOpen: undefined } as never;
    const msg = (iso: string) => [{ direction: 'IN', createdAt: iso }] as never;
    expect(windowState(conv, msg('2026-12-01T08:00:00Z'), now)?.open).toBe(true);
    expect(windowState(conv, msg('2026-11-29T08:00:00Z'), now)?.open).toBe(false);
    expect(windowState({ channel: 'SMS' } as never, [], now)).toBeNull();
  });
});

describe('ticket list helpers', () => {
  it('builds the breaching-soon and awaiting-customer filters', () => {
    expect(JSON.stringify(filterFor('soon', null, now))).toContain('"resolutionDueAt":{"lte":"2026-12-01T12:00:00.000Z"}');
    expect(filterFor('awaiting', null)).toEqual({ status: { eq: 'pending' } });
  });
  it('classifies the SLA cell', () => {
    expect(slaCell(tk(), now)?.tone).toBe('risk');
    expect(slaCell(tk({ resolutionDueAt: '2026-12-01T09:42:00Z' }), now)?.tone).toBe('breached');
    expect(slaCell(tk({ resolutionDueAt: '2026-12-01T20:00:00Z' }), now)?.tone).toBe('ok');
    expect(slaCell(tk({ status: 'solved' }), now)).toBeNull();
  });
});

describe('tickets page', () => {
  it('shows saved-view tabs, queue health cards and SLA pills', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/records/ticket', () => HttpResponse.json({ data: [tk({ queueId: 'q1', resolutionDueAt: new Date(Date.now() + 20 * 60_000).toISOString() }), tk({ id: 't2', number: 20434, subject: 'Late one', queueId: 'q1', resolutionDueAt: new Date(Date.now() - 5400_000).toISOString(), slaBreached: true })] })),
      http.get('/api/v1/service/queue-health', () => HttpResponse.json({ data: { queues: [{ queueId: 'q1', name: 'Billing', waiting: 4, atRisk: 1, breached: 2 }], oldestBreachMinutes: 1500, medianFirstReplyMinutesToday: 42 } })),
    );
    renderApp(<TicketsPage />, { msgs });
    expect(await screen.findByText('No network in Surulere')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^My open/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Breaching soon/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Solved today/ })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'SLA' })).toBeTruthy();
    expect(screen.getByText('TK-20433')).toBeTruthy();
    expect(screen.getAllByRole('timer').length).toBeGreaterThan(0);
    const card = await screen.findByRole('button', { name: /Billing/ });
    expect(card.textContent).toContain('2 breached');
    expect(screen.getAllByRole('timer').map((e) => e.textContent).join('|')).toMatch(/Breached 1h/);
    expect(await screen.findByText(/Oldest breach 1d 1h · median first reply today 42 min/)).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: 'Assignee' })).toBeNull();
  });
});

describe('ticket record', () => {
  it('shows the stage bar, the SLA band and moves the ticket to awaiting customer', async () => {
    const patched: unknown[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/records/ticket/t1', () => HttpResponse.json({ data: tk() })),
      http.get('/api/v1/tickets/t1/thread', () => HttpResponse.json({ data: [{ id: 'm1', kind: 'public', direction: 'inbound', authorName: null, bodyText: 'Still no data', delivery: 'sent', createdAt: new Date().toISOString() }] })),
      http.get('/api/v1/tickets/t1/sla', () => HttpResponse.json({ data: [{ id: 's1', kind: 'first_response', status: 'met', dueAt: '2026-12-01T09:00:00Z', targetMinutes: 60 }, { id: 's2', kind: 'resolution', status: 'running', dueAt: new Date(Date.now() + 3 * 3600_000).toISOString(), targetMinutes: 480 }] })),
      http.get('/api/v1/tickets/t1/children', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/tickets/t1/suggested-articles', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/macros', () => HttpResponse.json({ data: [{ id: 'mc1', name: 'Refund: bundle re-sent' }] })),
      http.patch('/api/v1/records/ticket/t1', async ({ request }) => { patched.push(await request.json()); return HttpResponse.json({ data: tk() }); }),
    );
    renderApp(<TicketWorkspace id="t1" />, { msgs });
    expect(await screen.findByText('Still no data')).toBeTruthy();
    expect(screen.getByText('TICKET · TK-20433')).toBeTruthy();
    expect(await screen.findByLabelText('SLA')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Awaiting customer/ }));
    await waitFor(() => expect(patched).toEqual([{ status: 'pending' }]));
  });
});

describe('knowledge base', () => {
  const overview = {
    counts: { all: 3, published: 1, in_review: 1, draft: 1, archived: 0 }, answeredThisMonth: 412,
    categories: [{ id: 'c1', name: 'Data and bundles', count: 2 }],
    articles: [
      { id: 'a1', title: 'Check your data balance', summary: null, status: 'published', visibility: 'public', locale: 'en', categoryId: 'c1', categoryName: 'Data and bundles', updatedAt: '2026-11-03T10:00:00Z', languages: ['en', 'yo'], views30d: 4812, helpfulPct: 92, helpfulVotes: 50, tickets: 31, owner: 'Qudus Adeyemi' },
      { id: 'a2', title: 'Porting your number in', summary: null, status: 'in_review', visibility: 'public', locale: 'en', categoryId: null, categoryName: null, updatedAt: '2026-11-28T10:00:00Z', languages: ['en'], views30d: 0, helpfulPct: null, helpfulVotes: 0, tickets: 0, owner: 'Kemi Ade' },
    ],
    gaps: [{ query: 'how long does port in take', searches: 37 }],
    reusedReplies: [{ key: 'k'.repeat(32), topic: 'Line barred after SIM swap', tickets: 9 }],
    aiAvailable: false,
  };
  it('opens on All with the work in progress, the gaps and the reused replies', async () => {
    server.use(noRefresh, http.get('/api/v1/knowledge/overview', () => HttpResponse.json({ data: overview })));
    renderApp(<KnowledgePage />, { msgs });
    expect(await screen.findByText('Check your data balance')).toBeTruthy();
    expect(screen.getByText('Porting your number in')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^All/ })).toBeTruthy();
    expect(screen.getByText(/1 published · 1 draft · 1 in review/)).toBeTruthy();
    expect(screen.getByText(/answered 412 conversations before they became tickets/).getAttribute('title')).toMatch(/answer bot gave to customers/);
    expect(screen.getByText('EN · YO')).toBeTruthy();
    expect(screen.getByText('4,812')).toBeTruthy();
    expect(screen.getByText('92%')).toBeTruthy();
    expect(screen.getByText(/how long does port in take/)).toBeTruthy();
    expect(screen.getByText('37 searches')).toBeTruthy();
    expect(screen.getByText('Line barred after SIM swap')).toBeTruthy();
    // No AI provider: the action says what it really does.
    expect(screen.getByRole('button', { name: 'Draft from reply' })).toBeTruthy();
  });
  it('filters by tab', async () => {
    server.use(noRefresh, http.get('/api/v1/knowledge/overview', () => HttpResponse.json({ data: overview })));
    renderApp(<KnowledgePage />, { msgs });
    await screen.findByText('Check your data balance');
    await userEvent.click(screen.getByRole('tab', { name: /^In review/ }));
    expect(screen.queryByText('Check your data balance')).toBeNull();
    expect(screen.getByText('Porting your number in')).toBeTruthy();
  });
  it('creates a draft from a reused reply and opens it', async () => {
    const posted: unknown[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/knowledge/overview', () => HttpResponse.json({ data: overview })),
      http.post('/api/v1/knowledge/drafts/from-reply', async ({ request }) => { posted.push(await request.json()); return HttpResponse.json({ data: { articleId: 'a9', aiDrafted: false } }); }),
      http.get('/api/v1/records/knowledgeArticle/a9', () => HttpResponse.json({ data: { id: 'a9', title: 'Line barred after SIM swap', summary: null, body: 'x', status: 'draft', visibility: 'internal', locale: 'en', version: 1, reviewNote: null, viewCount: 0, helpfulYes: 0, helpfulNo: 0 } })),
    );
    renderApp(<KnowledgePage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Draft from reply' }));
    await waitFor(() => expect(posted).toEqual([{ key: 'k'.repeat(32) }]));
    expect(await screen.findByLabelText('Title')).toBeTruthy();
  });
});

describe('knowledge helpers', () => {
  it('colours helpfulness by band', () => {
    expect(helpfulTone(92)).toBe('bg-jade');
    expect(helpfulTone(71)).toBe('bg-champagne');
    expect(helpfulTone(64)).toBe('bg-status-critical');
  });
  it('labels the update date like the design', () => {
    const now = new Date('2026-12-01T12:00:00');
    expect(updatedLabel('2026-12-01T01:00:00', 'en', now)).toEqual({ key: 'today', date: '' });
    expect(updatedLabel('2026-11-30T23:00:00', 'en', now)).toEqual({ key: 'yesterday', date: '' });
    expect(updatedLabel('2026-11-03T10:00:00', 'en', now).date).toBe('3 Nov');
  });
});

describe('survey results', () => {
  const results = (over: Record<string, unknown> = {}) => ({
    summary: { responses: 24, average: 3.79, satisfiedPct: 75 },
    distribution: { 1: 3, 2: 1, 3: 2, 4: 10, 5: 8 },
    csat: { total: 24, satisfied: 18, neutral: 2, unsatisfied: 4, satisfiedPct: 75, average: 3.79, median: 4, previousSatisfiedPct: 69, deltaPoints: 6 },
    window: { sent: 63, responded: 24 },
    byQueue: [{ queueId: 'q1', name: 'Billing', responses: 8, satisfiedPct: 63 }],
    comments: [
      { id: 'r1', score: 1, comment: 'Waited too long for a reply.', ticketId: 't1', ticketNumber: 22, channel: 'whatsapp', person: 'Efua Mensah', createdAt: new Date().toISOString(), theme: 'Wait time' },
      { id: 'r2', score: 3, comment: 'Fixed in the end.', ticketId: 't2', ticketNumber: 19, channel: 'voice', person: 'Halima Chukwu', createdAt: new Date().toISOString(), theme: null },
      { id: 'r3', score: 5, comment: 'Fast and polite.', ticketId: 't3', ticketNumber: 17, channel: 'email', person: 'Adaeze Eze', createdAt: new Date().toISOString(), theme: 'Fast and polite' },
    ],
    commentCount: 3, themes: { generatedAt: new Date().toISOString(), commentCount: 3, provider: 'x', stale: false, items: [{ name: 'Wait time', summary: 'Customers waited.', count: 1 }] }, aiAvailable: true, ...over,
  });
  const survey = { id: 's1', name: 'After-resolution CSAT', kind: 'csat', channel: 'whatsapp', question: 'How?', sendOnSolve: true, isActive: true };
  it('shows CSAT bands, the rating distribution, queues, comments and themes', async () => {
    server.use(noRefresh, http.get('/api/v1/surveys', () => HttpResponse.json({ data: [survey] })), http.get('/api/v1/surveys/s1/results', () => HttpResponse.json({ data: results() })));
    renderApp(<SurveysPage />, { msgs });
    expect(await screen.findByText('75%')).toBeTruthy();
    expect(screen.getByText('18 of 24 rated 4 or 5 · up 6 points')).toBeTruthy();
    expect(screen.getByText('3.79 / 5')).toBeTruthy();
    expect(screen.getByText('38% of 63 surveys sent')).toBeTruthy();
    expect(screen.getByText('Live')).toBeTruthy();
    expect(screen.getByText('How people rated')).toBeTruthy();
    expect(screen.getByText('8 resp.')).toBeTruthy();
    expect(screen.getAllByText('Wait time').length).toBe(2);
    expect(screen.getByText('Grouped by Kasuwa AI from 3 comments · check before sharing')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Unsatisfied 1' })).toBeTruthy();
    expect(screen.queryByText(/Detractors|Promoters|Passives/)).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Satisfied 1' }));
    expect(screen.queryByText('Waited too long for a reply.')).toBeNull();
    expect(screen.getByText('Fast and polite.')).toBeTruthy();
  });
  it('says so when no AI provider is set up instead of faking themes', async () => {
    server.use(noRefresh, http.get('/api/v1/surveys', () => HttpResponse.json({ data: [survey] })), http.get('/api/v1/surveys/s1/results', () => HttpResponse.json({ data: results({ themes: null, aiAvailable: false }) })));
    renderApp(<SurveysPage />, { msgs });
    expect(await screen.findByText(/No AI provider is set up, so comments are not grouped/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Group comments with AI/ })).toBeNull();
  });
  it('groups comments on request when AI is set up', async () => {
    const posted: unknown[] = [];
    server.use(
      noRefresh, http.get('/api/v1/surveys', () => HttpResponse.json({ data: [survey] })), http.get('/api/v1/surveys/s1/results', () => HttpResponse.json({ data: results({ themes: null }) })),
      http.post('/api/v1/surveys/s1/themes', async ({ request }) => { posted.push(await request.json()); return HttpResponse.json({ data: { status: 'ok', themes: 2 } }); }),
    );
    renderApp(<SurveysPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Group comments with AI' }));
    await waitFor(() => expect(posted).toEqual([{ days: 30 }]));
  });
  it('keeps NPS wording for NPS surveys', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/surveys', () => HttpResponse.json({ data: [{ ...survey, kind: 'nps' }] })),
      http.get('/api/v1/surveys/s1/results', () => HttpResponse.json({ data: results({ summary: { responses: 100, nps: 32, promoters: 50, passives: 32, detractors: 18 }, comments: [{ id: 'r1', score: 10, comment: 'Very good service', ticketId: null, ticketNumber: null, channel: null, person: null, createdAt: new Date().toISOString(), theme: null }], commentCount: 1 }) })),
    );
    renderApp(<SurveysPage />, { msgs });
    expect(await screen.findByText('+32')).toBeTruthy();
    expect(screen.getByText('Very good service')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Detractors 18%/ })).toBeTruthy();
  });
  it('bands scores', () => {
    expect([1, 2, 3, 4, 5].map((n) => bandOf(n, false))).toEqual(['low', 'low', 'mid', 'high', 'high']);
    expect([0, 6, 7, 8, 9, 10].map((n) => bandOf(n, true))).toEqual(['low', 'low', 'mid', 'mid', 'high', 'high']);
    expect(queueTone(75)).toBe('bg-jade');
    expect(queueTone(63)).toBe('bg-champagne');
    expect(queueTone(40)).toBe('bg-status-critical');
  });
});
