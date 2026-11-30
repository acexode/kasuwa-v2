import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { Toaster } from '@kasuwa/ui';
import { server } from '@/test/msw';
import { renderApp } from '@/test/render';
import { TodayPage } from './today-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const empty = [
  http.get('/api/v1/tenant', () => HttpResponse.json({ data: {} })),
  http.get('/api/v1/tenant/object-access', () => HttpResponse.json({ data: {} })),
  http.get('/api/v1/wallboards', () => HttpResponse.json({ data: [] })),
  http.post('/api/v1/records/:object/query', () => HttpResponse.json({ data: [], pageInfo: { endCursor: null, hasNextPage: false }, totalCount: 0 })),
];
const due = new Date(Date.now() - 3_600_000).toISOString();
const conv = { id: 'c1', subject: 'Line barred', channel: 'WHATSAPP', contactAddress: '+234', personId: null, personName: 'Ọláyínká Adébáyọ̀', status: 'OPEN', assigneeId: null, assigneeName: null, queueId: null, queueName: null, handledBy: 'HUMAN', priority: 'NORMAL', lastMessageAt: due, lastMessagePreview: 'Please help', unreadCount: 1, slaBreached: true, firstResponseDueAt: null, nextResponseDueAt: null, snoozedUntil: null };

describe('TodayPage', () => {
  it('leads with what is broken and lets you finish a task in place, with undo', async () => {
    const patches: unknown[] = [];
    server.use(
      noRefresh, ...empty,
      http.get('/api/v1/tasks/mine', () => HttpResponse.json({ data: [{ id: 't1', title: 'Send Ƙasimu the revised price', body: null, dueAt: due, status: 'TODO', assigneeId: null, targets: [], reminders: [], createdAt: due }] })),
      http.get('/api/v1/inbox/conversations', () => HttpResponse.json({ data: [conv] })),
      http.patch('/api/v1/tasks/t1', async ({ request }) => { patches.push(await request.json()); return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<><TodayPage /><Toaster /></>);
    const h1 = await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(h1.textContent).toMatch(/1 thing is past the deadline\./));
    // The breach sorts above the overdue task.
    const rows = await screen.findAllByTestId('need-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Ọláyínká Adébáyọ̀');
    expect(rows[1]!.textContent).toContain('Send Ƙasimu the revised price');

    await userEvent.click(screen.getAllByRole('button', { name: 'Done' })[1]!);
    await waitFor(() => expect(patches).toEqual([{ status: 'DONE' }]), { timeout: 3000 });
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(patches).toEqual([{ status: 'DONE' }, { status: 'TODO' }]));
  });

  it('shows the setup list for an empty workspace', async () => {
    server.use(noRefresh, ...empty, http.get('/api/v1/tasks/mine', () => HttpResponse.json({ data: [] })), http.get('/api/v1/inbox/conversations', () => HttpResponse.json({ data: [] })));
    renderApp(<TodayPage />);
    expect(await screen.findByText(/Let’s get .* ready/)).toBeTruthy();
    expect(screen.getByText('Connect WhatsApp')).toBeTruthy();
  });

  it('shows the sales dashboard on desktop: next best actions, agenda and deals needing attention', async () => {
    localStorage.setItem('kasuwa.today.layout', 'sales');
    server.use(
      noRefresh, ...empty,
      http.get('/api/v1/tasks/mine', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/inbox/conversations', () => HttpResponse.json({ data: [conv] })),
      http.get('/api/v1/fiscal/current', () => HttpResponse.json({ data: null })),
    );
    try {
      renderApp(<TodayPage />);
      expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
      expect(await screen.findByRole('region', { name: 'Next best actions' })).toBeTruthy();
      expect(screen.getByRole('region', { name: 'Today’s agenda' })).toBeTruthy();
      const deals = await screen.findByRole('region', { name: 'Deals needing attention' });
      // No signed-in member in this fixture, so "my deals" is empty and the widget says so.
      await waitFor(() => expect(deals.textContent).toContain('None of your deals need attention.'));
      // The ranked list stays reachable as a card.
      expect(screen.getByRole('region', { name: 'Needs you' })).toBeTruthy();
    } finally {
      localStorage.removeItem('kasuwa.today.layout');
    }
  });
});
