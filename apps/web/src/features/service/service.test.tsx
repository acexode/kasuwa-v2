import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import knowledge from '../../../messages/en/knowledge.json';
import service from '../../../messages/en/service.json';
import surveys from '../../../messages/en/surveys.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { actionsFor } from '../knowledge/knowledge-page';
import { SurveyResponsePage } from '../surveys/survey-response-page';
import { countdown } from './hooks';
import { toMinutes } from './service-admin-page';
import { filterFor } from './tickets-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => new URLSearchParams('score=4'), usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, service, knowledge, surveys };

describe('ticket helpers', () => {
  it('formats SLA countdowns and overdue state', () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    expect(countdown('2026-12-01T12:15:00Z', now)).toEqual({ label: '2h 15m', overdue: false });
    expect(countdown('2026-12-01T09:48:00Z', now)).toEqual({ label: '12m', overdue: true });
    expect(countdown('2026-12-04T11:00:00Z', now)).toEqual({ label: '3d 1h', overdue: false });
    expect(countdown(null, now)).toBeNull();
  });
  it('builds the tab filters', () => {
    expect(filterFor('all', 'm1')).toEqual({});
    expect(JSON.stringify(filterFor('mine', 'm1'))).toContain('"assigneeId":{"eq":"m1"}');
    expect(JSON.stringify(filterFor('unassigned', null))).toContain('isEmpty');
    expect(JSON.stringify(filterFor('breached', null))).toContain('slaBreached');
  });
  it('parses SLA minutes strictly', () => {
    expect(toMinutes('60')).toBe(60);
    expect(toMinutes('0')).toBeNull();
    expect(toMinutes('1.5')).toBeNull();
    expect(toMinutes('abc')).toBeNull();
  });
  it('offers the review actions that match the article status', () => {
    expect(actionsFor('draft')).toEqual(['submit', 'archive']);
    expect(actionsFor('in_review')).toEqual(['approve', 'reject']);
    expect(actionsFor('archived')).toEqual(['restore']);
  });
});

describe('public survey page', () => {
  const view = { question: 'How satisfied are you?', kind: 'csat', min: 1, max: 5, thankYou: 'Thanks a lot', ticketNumber: 12, state: 'open' };

  it('preselects the emailed score and only saves when the person confirms', async () => {
    const posted: unknown[] = [];
    server.use(
      http.get('/api/v1/public/surveys/tok', () => HttpResponse.json({ data: view })),
      http.post('/api/v1/public/surveys/tok', async ({ request }) => { posted.push(await request.json()); return HttpResponse.json({ data: { thankYou: 'Thanks a lot' } }); }),
    );
    renderApp(<SurveyResponsePage token="tok" />, { msgs });
    await screen.findByText('You chose');
    expect(posted).toEqual([]); // visiting the link records nothing
    // the emailed score skips the scale and lands on the comment step
    expect(await screen.findByText('You chose')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/anything you would like to add/i), 'Quick fix');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Thanks a lot');
    expect(posted).toEqual([{ score: 4, comment: 'Quick fix' }]);
  });

  it('shows a friendly message for expired and invalid links', async () => {
    server.use(http.get('/api/v1/public/surveys/old', () => HttpResponse.json({ data: { ...view, state: 'expired' } })), http.get('/api/v1/public/surveys/bad', () => new HttpResponse(null, { status: 404 })));
    const a = renderApp(<SurveyResponsePage token="old" />, { msgs });
    await screen.findByText('This survey has expired.');
    a.unmount();
    renderApp(<SurveyResponsePage token="bad" />, { msgs });
    await waitFor(() => expect(screen.getByText('This survey link is not valid.')).toBeInTheDocument());
  });
});
