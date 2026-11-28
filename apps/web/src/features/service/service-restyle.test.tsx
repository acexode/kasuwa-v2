import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import knowledge from '../../../messages/en/knowledge.json';
import service from '../../../messages/en/service.json';
import surveys from '../../../messages/en/surveys.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { KnowledgePage } from '../knowledge/knowledge-page';
import { SurveysPage } from '../surveys/surveys-page';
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
    expect(JSON.stringify(filterFor('soon', null, now))).toContain('"resolutionDueAt":{"lte":"2026-12-01T11:00:00.000Z"}');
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
  it('shows saved-view tabs with counts and the SLA column', async () => {
    server.use(noRefresh, http.get('/api/v1/records/ticket', () => HttpResponse.json({ data: [tk({ resolutionDueAt: new Date(Date.now() + 20 * 60_000).toISOString() })] })));
    renderApp(<TicketsPage />, { msgs });
    expect(await screen.findByText('No network in Surulere')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^My open/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^Breaching soon/ })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'SLA' })).toBeTruthy();
    expect(screen.getByText('TK-20433')).toBeTruthy();
    expect(screen.getAllByRole('timer').length).toBeGreaterThan(0);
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

describe('knowledge list and survey results', () => {
  it('lists articles with views and helpful share', async () => {
    server.use(noRefresh, http.get('/api/v1/records/knowledgeArticle', () => HttpResponse.json({ data: [{ id: 'a1', title: 'Check your data balance', summary: 'Dial *323#', body: '', status: 'published', visibility: 'public', locale: 'en', version: 1, reviewNote: null, viewCount: 31800, helpfulYes: 94, helpfulNo: 6 }] })));
    renderApp(<KnowledgePage />, { msgs });
    expect(await screen.findByText('Check your data balance')).toBeTruthy();
    expect(screen.getAllByText('31.8k').length).toBeGreaterThan(0);
    expect(screen.getAllByText('94%').length).toBeGreaterThan(0);
  });
  it('shows survey headline figures and customer comments', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/surveys', () => HttpResponse.json({ data: [{ id: 's1', name: 'Post-ticket NPS', kind: 'nps', channel: 'whatsapp', isActive: true }] })),
      http.get('/api/v1/surveys/s1/results', () => HttpResponse.json({ data: { summary: { responses: 100, nps: 32, promoters: 50, passives: 32, detractors: 18 }, responseRate: 22, trend: [], comments: [{ score: 10, comment: 'Very good service', createdAt: new Date().toISOString() }] } })),
    );
    renderApp(<SurveysPage />, { msgs });
    expect(await screen.findByText('+32')).toBeTruthy();
    expect(screen.getByText('Very good service')).toBeTruthy();
    expect(screen.getByRole('img', { name: /Detractors 18%/ })).toBeTruthy();
  });
});
