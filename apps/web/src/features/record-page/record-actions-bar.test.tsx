import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecordRow } from '@/lib/contracts';
import { renderS4 } from './test-utils';
import { RecordActionsBar } from './record-actions-bar';

const open = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});
vi.mock('@/shell/registry/side-panels', () => ({ openSidePanel: open, closeSidePanel: vi.fn() }));
vi.mock('@/shell/use-min-width', () => ({ useMinWidth: () => true }));
vi.mock('@/features/actions/access', () => ({ useAccess: () => ({ has: () => false }) }));
vi.mock('@/features/ai/ask-ai-button', () => ({ AskAiButton: () => null }));
vi.mock('./record-header-actions', () => ({ RecordHeaderActions: () => null }));
vi.mock('@/features/settings/lab/use-lab-flag', () => ({ useLabFlag: () => false }));
vi.mock('@/shell/shortcuts', () => ({ useShortcut: () => undefined }));

const bar = (object: string, deleted = false) =>
  renderS4(<RecordActionsBar object={object} id="rec-1" label="Acme" record={{ id: 'rec-1' } as RecordRow} fields={[]} deleted={deleted} />);

describe('RecordActionsBar New ticket', () => {
  beforeEach(() => open.mockClear());

  it('on an account opens the ticket form with the account pre-linked', async () => {
    bar('company');
    await userEvent.click(screen.getByRole('button', { name: 'New ticket' }));
    expect(open).toHaveBeenCalledWith('record.create', { object: 'ticket', defaults: { accountId: 'rec-1' } });
  });

  it('is offered on contacts, but not on other objects or deleted accounts', () => {
    const { unmount } = bar('person');
    expect(screen.getByRole('button', { name: 'New ticket' })).toBeTruthy();
    unmount();
    const o = bar('opportunity');
    expect(screen.queryByRole('button', { name: 'New ticket' })).toBeNull();
    o.unmount();
    bar('company', true);
    expect(screen.queryByRole('button', { name: 'New ticket' })).toBeNull();
  });
});
