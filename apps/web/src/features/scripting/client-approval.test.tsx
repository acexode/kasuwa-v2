import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import scripting from '../../../messages/en/scripting.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { ApprovalTag, ClientApprovalCard, type ClientApproval } from './client-approval';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, scripting };
const approval = (over: Partial<ClientApproval> = {}): ClientApproval => ({ required: true, status: 'pending', version: 2, submittedAt: null, decidedAt: null, comment: null, ...over });

describe('client approval on the scripts settings page', () => {
  it('shows the client decision and comment to internal users', () => {
    renderApp(<ClientApprovalCard scriptId="s1" programmeId="p1" approval={approval({ status: 'rejected', comment: 'Too pushy' })} />, { msgs });
    expect(screen.getByText(scripting.approval.rejected)).toBeTruthy();
    expect(screen.getByText('Version 2')).toBeTruthy();
    expect(screen.getByText('Client comment: Too pushy')).toBeTruthy();
  });

  it('asks for approval, and stops asking while a request is already pending', async () => {
    const posted: string[] = [];
    server.use(http.post('/api/v1/scripts/s1/client-approval', () => { posted.push('post'); return HttpResponse.json({ data: { id: 's1', status: 'pending', version: 1 } }); }));
    const { unmount } = renderApp(<ClientApprovalCard scriptId="s1" programmeId="p1" approval={approval({ required: false, status: 'none', version: null })} />, { msgs });
    expect(screen.getByText(scripting.approval.none)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: scripting.approval.send }));
    await waitFor(() => expect(posted).toEqual(['post']));
    unmount();

    renderApp(<ClientApprovalCard scriptId="s1" programmeId="p1" approval={approval()} />, { msgs });
    expect((screen.getByRole('button', { name: scripting.approval.sendLatest }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: scripting.approval.clear })).toBeTruthy();
  });

  it('removes the requirement', async () => {
    const deleted: string[] = [];
    server.use(http.delete('/api/v1/scripts/s1/client-approval', () => { deleted.push('delete'); return HttpResponse.json({ data: { id: 's1', status: 'none' } }); }));
    renderApp(<ClientApprovalCard scriptId="s1" programmeId="p1" approval={approval({ status: 'approved' })} />, { msgs });
    await userEvent.click(screen.getByRole('button', { name: scripting.approval.clear }));
    await waitFor(() => expect(deleted).toEqual(['delete']));
  });

  it('explains that a script without a programme cannot be sent', () => {
    renderApp(<ClientApprovalCard scriptId="s1" programmeId={null} approval={approval({ required: false, status: 'none', version: null })} />, { msgs });
    expect(screen.getByText(scripting.approval.needsProgramme)).toBeTruthy();
    expect(screen.queryByRole('button', { name: scripting.approval.send })).toBeNull();
  });

  it('the list tag appears only for scripts that need approval', () => {
    const first = renderApp(<ApprovalTag approval={approval({ status: 'approved' })} />, { msgs });
    expect(screen.getByText(scripting.approval.approved)).toBeTruthy();
    first.unmount();
    const second = renderApp(<ApprovalTag approval={approval({ required: false, status: 'none' })} />, { msgs });
    expect(second.container.textContent).toBe('');
  });
});
