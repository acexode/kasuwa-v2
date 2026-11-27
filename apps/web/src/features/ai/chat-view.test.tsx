import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ai from '../../../messages/en/ai.json';
import { messages, renderApp } from '@/test/render';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const streamSse = vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined);
vi.mock('./sse', () => ({ streamSse: (...a: unknown[]) => streamSse(...a) }));
vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return {
    ...real,
    api: {
      ...real.api,
      get: vi.fn(async (path: string) => {
        if (path.endsWith('/messages'))
          return {
            data: [
              { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'change the name' }] },
              { id: 'm2', role: 'assistant', parts: [{ type: 'tool-call', id: 'c1', name: 'update_record', args: { object: 'person', id: 'p1', data: { name: 'New' } } }] },
            ],
            pendingApprovals: [{ id: 'a1', tool: 'update_record', kind: 'write', summary: 'Update person p1', args: { object: 'person', id: 'p1', data: { name: 'New' } } }],
          };
        return { data: [] };
      }),
    },
  };
});

import { ChatView } from './chat-view';

describe('ChatView approvals', () => {
  beforeEach(() => streamSse.mockClear());

  it('approves a pending write', async () => {
    const user = userEvent.setup();
    renderApp(<ChatView threadId="t1" />, { msgs: { ...messages, ai } });
    expect(await screen.findByText('Update person p1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(streamSse).toHaveBeenCalledWith('/ai/approvals/a1/decision', expect.objectContaining({ body: { decision: 'approve' } })));
  });

  it('rejects a pending write', async () => {
    const user = userEvent.setup();
    renderApp(<ChatView threadId="t1" />, { msgs: { ...messages, ai } });
    await screen.findByText('Update person p1');
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(streamSse).toHaveBeenCalledWith('/ai/approvals/a1/decision', expect.objectContaining({ body: { decision: 'reject' } })));
  });
});
