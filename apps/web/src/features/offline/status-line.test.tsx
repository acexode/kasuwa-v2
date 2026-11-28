import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, messages } from '@/test/render';
import offline from '../../../messages/en/offline.json';
import { OPEN_CONNECTION_EVENT } from './indicator';
import { OfflineStatusLine } from './status-line';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});
const state = { online: true, pending: 0, conflicts: 0 };
vi.mock('./offline-api', () => ({
  useOnline: () => state.online,
  useQueueStatus: () => ({ pending: state.pending, conflicts: state.conflicts, jobs: [], refresh: () => undefined }),
}));

const msgs = { ...messages, offline };
const show = () => renderApp(<OfflineStatusLine />, { msgs });

beforeEach(() => Object.assign(state, { online: true, pending: 0, conflicts: 0 }));

describe('OfflineStatusLine', () => {
  it('renders nothing while online with an empty queue', () => {
    show();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says Offline, as a normal state, when the connection is gone', () => {
    state.online = false;
    show();
    expect(screen.getByRole('status').textContent).toContain('Offline');
    expect(screen.getByRole('status').textContent).not.toContain('waiting');
  });

  it('adds the number of changes waiting while offline', () => {
    Object.assign(state, { online: false, pending: 2 });
    show();
    expect(screen.getByRole('status').textContent).toContain('Offline · 2 changes waiting to sync');
  });

  it('shows queued changes while online, singular for one', () => {
    state.pending = 1;
    show();
    expect(screen.getByRole('status').textContent).toContain('1 change waiting to sync');
  });

  it('counts conflicts as waiting changes and marks the dot critical', () => {
    Object.assign(state, { pending: 1, conflicts: 2 });
    show();
    expect(screen.getByRole('status').textContent).toContain('3 changes waiting to sync');
    expect(screen.getByRole('status').querySelector('span[aria-hidden]')!.className).toContain('bg-status-critical');
  });

  it('opens the connection panel from Details', async () => {
    state.online = false;
    const opened = vi.fn();
    window.addEventListener(OPEN_CONNECTION_EVENT, opened);
    show();
    await act(async () => { await userEvent.click(screen.getByRole('button', { name: 'Details' })); });
    expect(opened).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_CONNECTION_EVENT, opened);
  });
});
