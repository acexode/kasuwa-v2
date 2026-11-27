import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebhooksPage } from '@/features/settings/developers/webhooks-page';
import { server } from '@/test/msw';
import { ApprovalsInboxPage } from './approvals-pages';
import { RunsPage } from './runs-page';
import { renderWithApp, useAbsoluteFetch } from './test-utils';

vi.mock('@/shell/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));
const list = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { hasNextPage: false }, totalCount: data.length });

describe('pages against the route contract', () => {
  beforeEach(() => useAbsoluteFetch());
  afterEach(() => vi.unstubAllGlobals());

  it('approvals inbox: reject needs a comment, then posts the decision', async () => {
    let body: unknown;
    server.use(
      http.get('*/api/v1/approvals/inbox', () => list([{ id: 'a1', processName: 'Discount', object: 'opportunity', recordId: 'o1', recordLabel: 'Big deal', submittedAt: '2026-03-01T00:00:00Z', stepIndex: 0 }])),
      http.post('*/api/v1/approvals/a1/reject', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    renderWithApp(<ApprovalsInboxPage />);
    expect(await screen.findByText('Big deal')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Reject' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Comment'), 'Too much');
    await userEvent.click(confirm);
    await waitFor(() => expect(body).toEqual({ comment: 'Too much' }));
  });

  it('runs page: lists runs, shows step state and retries a failed run', async () => {
    let retried = false;
    server.use(
      http.get('*/api/v1/workflows/w1/runs', () => list([{ id: 'r1', workflowId: 'w1', versionId: 'v1', status: 'FAILED', triggerType: 'manual', startedAt: '2026-03-01T10:00:00Z' }])),
      http.get('*/api/v1/workflow-runs/r1', () => HttpResponse.json({ data: { id: 'r1', workflowId: 'w1', versionId: 'v1', status: 'FAILED', triggerType: 'manual', error: 'step a failed', state: { trigger: {}, steps: { a: { status: 'FAILED', attempts: 3, error: 'smtp down', logs: ['attempt 3 failed'] } } } } })),
      http.post('*/api/v1/workflow-runs/r1/retry', () => { retried = true; return HttpResponse.json({ data: {} }); }),
    );
    renderWithApp(<RunsPage workflowId="w1" />);
    await userEvent.click(await screen.findByRole('button', { name: /Failed/, hidden: false }).then(async () => (await screen.findAllByRole('listitem'))[0]!.querySelector('button')!));
    expect(await screen.findByText('smtp down')).toBeInTheDocument();
    expect(screen.getByText('3 attempts')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(retried).toBe(true));
  });

  it('webhooks: shows deliveries with attempts and replays one', async () => {
    let replayed = false;
    server.use(
      http.get('*/api/v1/webhooks', () => list([{ id: 'h1', url: 'https://x.test/hook', eventPatterns: ['record.*'], isActive: true }])),
      http.get('*/api/v1/webhooks/h1/deliveries', () => list([{ id: 'd1', eventType: 'record.created', status: 'DEAD', attempts: 8, createdAt: '2026-03-01T00:00:00Z', log: [{ at: '2026-03-01T00:00:00Z', attempt: 8, status: 500, durationMs: 12 }] }])),
      http.post('*/api/v1/webhook-deliveries/d1/replay', () => { replayed = true; return HttpResponse.json({ data: {} }); }),
    );
    renderWithApp(<WebhooksPage />);
    await userEvent.click(await screen.findByText('https://x.test/hook'));
    expect(await screen.findByText(/8 attempts/)).toBeInTheDocument();
    expect(screen.getByText('Failed (dead letter)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Replay' }));
    await waitFor(() => expect(replayed).toBe(true));
  });
});
