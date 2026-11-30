import { act, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { renderApp, messages } from '@/test/render';
import { server } from '@/test/msw';
import { setAccessToken } from '@/lib/api';
import { getCommands } from '@/shell/registry/commands';
import ai from '../../../../messages/en/ai.json';
import w20b from '../../../../messages/en/w20b.json';
import wsettings from '../../../../messages/en/wsettings.json';
import { AiRecordActions } from '@/features/ai/record-actions';
import '@/features/ai/register';
import { LabPage } from './lab-page';
import { isLabOn, setLabFlags } from './use-lab-flag';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

beforeEach(() => { setAccessToken('t'); setLabFlags([]); });

describe('lab flags change what the app shows', () => {
  it('keeps the Ask AI command and the record summary entries hidden until the flags are on', () => {
    const find = (id: string) => getCommands().find((c) => c.id === id)!;
    expect(find('ai.ask').when!()).toBe(false);
    setLabFlags([{ key: 'command-menu-ask-ai', enabled: true }]);
    expect(isLabOn('command-menu-ask-ai')).toBe(true);
    expect(find('ai.ask').when!()).toBe(true);
    setLabFlags([]);
    expect(find('ai.ask').when!()).toBe(false);
  });

  it('shows the Summarise button on records only with ai-record-summaries on, and updates live', () => {
    renderApp(<AiRecordActions object="person" id="p1" />, { msgs: { ...messages, ai } });
    expect(screen.queryByRole('button', { name: /summarise/i })).toBeNull();
    act(() => setLabFlags([{ key: 'ai-record-summaries', enabled: true }]));
    expect(screen.getByRole('button', { name: /summarise/i })).toBeTruthy();
  });

  it('shows the two features nothing reads as "Not available yet" with no switch', async () => {
    server.use(http.get('/api/v1/workspace/lab', () => HttpResponse.json({ data: [
      { key: 'kanban-wip-limits', label: 'Kanban WIP limits', description: 'Limits', enabled: false, available: false },
      { key: 'timeline-grouping', label: 'Group timeline by day', description: 'Days', enabled: false, available: true },
    ] })));
    renderApp(<LabPage />, { msgs: { ...messages, wsettings, w20b } });
    expect(await screen.findByText('Not available yet')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Kanban WIP limits' })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Group timeline by day' })).toBeTruthy();
  });
});
