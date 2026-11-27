import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ai from '../../../messages/en/ai.json';
import { messages, renderApp } from '@/test/render';
import type { Filter } from '@/lib/contracts';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({}) };
});

const streamSse = vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined);
vi.mock('./sse', () => ({ streamSse: (...a: unknown[]) => streamSse(...a) }));

const toastFn = vi.fn();
vi.mock('@kasuwa/ui', async (orig) => ({ ...(await orig<typeof import('@kasuwa/ui')>()), toast: (...a: unknown[]) => toastFn(...a) }));

let status: Record<string, unknown> = { configured: true, isAdmin: true, creditsExhausted: false, credits: null };
let stored: unknown[] = [];
vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return {
    ...real,
    getTenant: () => 'acme',
    api: {
      ...real.api,
      get: vi.fn(async (path: string) => {
        if (path === '/ai/status') return { data: status };
        if (path.endsWith('/messages')) return { data: stored, pendingApprovals: [] };
        return { data: [] };
      }),
      post: vi.fn(async (path: string) => {
        if (path === '/ai/threads') return { data: { id: 't9' } };
        if (path.startsWith('/records/person/query')) return { data: [{ id: 'p1', name: { firstName: 'Ada', lastName: 'Obi' } }] };
        return { data: [] };
      }),
    },
  };
});

import { AskAiButton } from './ask-ai-button';
import { ChatView } from './chat-view';
import { publishAiContext, registerFilterApplier } from './context';
import { groupThreads } from './history';
import { suggestionsFor } from './suggestions';
import { closeSidePanel, getSidePanelStack, openSidePanel } from '@/shell/registry/side-panels';

const render = (ui: React.ReactElement) => renderApp(ui, { msgs: { ...messages, ai } });

beforeEach(() => {
  streamSse.mockReset();
  streamSse.mockResolvedValue(undefined);
  toastFn.mockClear();
  status = { configured: true, isAdmin: true, creditsExhausted: false, credits: null };
  stored = [];
  closeSidePanel();
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
});

describe('header button', () => {
  it('toggles the ai.chat panel and shows the pressed state', async () => {
    const user = userEvent.setup();
    render(<AskAiButton />);
    const btn = screen.getByRole('button', { name: 'Ask AI (G then A)' });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await user.click(btn);
    expect(getSidePanelStack().at(-1)?.pageId).toBe('ai.chat');
    expect(btn).toHaveAttribute('aria-pressed', 'true');
    await user.click(btn);
    expect(getSidePanelStack()).toHaveLength(0);
    expect(btn).toHaveAttribute('aria-pressed', 'false');
  });

  it('opens over the record panel and returns to it, instead of closing everything', async () => {
    const user = userEvent.setup();
    openSidePanel('record', { object: 'person', id: 'p1' });
    render(<AskAiButton />);
    await user.click(screen.getByRole('button', { name: 'Ask AI (G then A)' }));
    expect(getSidePanelStack().map((e) => e.pageId)).toEqual(['record', 'ai.chat']);
    await user.click(screen.getByRole('button', { name: 'Ask AI (G then A)' }));
    expect(getSidePanelStack().map((e) => e.pageId)).toEqual(['record']);
  });
});

describe('context chip and suggestions', () => {
  const view = { object: 'opportunity', objectLabel: 'Opportunities', name: 'My open deals', count: 24 };

  it('shows the view chip and sends the context with the message', async () => {
    const user = userEvent.setup();
    render(<ChatView view={{ ...view, filter: { stage: { eq: 'open' } } }} />);
    const chip = await screen.findByTestId('context-chip');
    expect(chip).toHaveTextContent('Looking at: Opportunities · My open deals (24)');
    await user.click(screen.getByRole('button', { name: 'Summarise this view' }));
    await waitFor(() => expect(streamSse).toHaveBeenCalled());
    const body = (streamSse.mock.calls[0]![1] as { body: { context: { view: Record<string, unknown> } } }).body;
    expect(body.context.view).toMatchObject({ object: 'opportunity', filter: { stage: { eq: 'open' } }, count: 24 });
  });

  it('drops the context from the request once the chip is removed', async () => {
    const user = userEvent.setup();
    render(<ChatView view={view} />);
    await user.click(within(await screen.findByTestId('context-chip')).getByRole('button', { name: 'Stop using this context' }));
    expect(screen.queryByTestId('context-chip')).toBeNull();
    await user.type(screen.getByLabelText('Message'), 'hello{Enter}');
    await waitFor(() => expect(streamSse).toHaveBeenCalled());
    expect((streamSse.mock.calls[0]![1] as { body: { context?: unknown } }).body.context).toBeUndefined();
  });

  it('shows a selection chip and selection suggestions', async () => {
    render(<ChatView selection={{ object: 'opportunity', ids: Array.from({ length: 12 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`) }} />);
    expect(await screen.findByTestId('context-chip')).toHaveTextContent('12 selected');
    expect(screen.getByRole('button', { name: 'Summarise these 12' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update them in bulk' })).toBeInTheDocument();
  });

  it('offers record, index and selection suggestions', () => {
    expect(suggestionsFor({}, true).map((s) => s.key)).toEqual(['summariseRecord', 'draftWhatsapp', 'whatChanged', 'createTask']);
    expect(suggestionsFor({ view }, false).map((s) => s.key)).toEqual(['summariseView', 'filterView', 'createRecord', 'findDuplicates']);
    expect(suggestionsFor({ view, selection: { object: 'x', ids: ['a'] } }, false).map((s) => s.key)).toEqual(['summariseSelected', 'updateBulk']);
  });

  it('renders record-page suggestions and the record chip', async () => {
    render(<ChatView record={{ object: 'company', id: 'c1', label: 'Adebayo & Sons' }} />);
    expect(await screen.findByTestId('record-chip')).toHaveTextContent('Looking at: Adebayo & Sons');
    expect(screen.getByRole('button', { name: 'Draft a WhatsApp follow-up' })).toBeInTheDocument();
  });
});

describe('apply filter', () => {
  const proposal: Filter = { amount: { gt: 5_000_000 } };
  const result = JSON.stringify({ kind: 'view_filter', object: 'opportunity', filter: proposal, summary: 'Deals over 5m' });
  const thread = [
    { id: 'm2', role: 'assistant', parts: [{ type: 'tool-call', id: 'c1', name: 'suggest_filter', args: {} }] },
    { id: 'm3', role: 'tool', parts: [{ type: 'tool-result', id: 'c1', name: 'suggest_filter', content: result, state: 'done' }] },
  ];

  it('changes the current view filter in place and Undo restores it', async () => {
    const user = userEvent.setup();
    stored = thread;
    let current: Filter = { stage: { eq: 'open' } };
    const unregister = registerFilterApplier({
      object: 'opportunity',
      apply: (f) => {
        const prev = current;
        current = f;
        return () => void (current = prev);
      },
    });
    render(<ChatView threadId="t1" />);
    await screen.findByTestId('filter-card');
    await user.click(screen.getByRole('button', { name: 'Apply filter' }));
    expect(current).toEqual(proposal);
    const action = (toastFn.mock.calls[0]![0] as { action: { label: string; onClick: () => void } }).action;
    expect(action.label).toBe('Undo');
    act(() => action.onClick());
    expect(current).toEqual({ stage: { eq: 'open' } });
    unregister();
  });

  it('cannot apply when no matching view is open', async () => {
    stored = thread;
    render(<ChatView threadId="t1" />);
    await screen.findByTestId('filter-card');
    expect(screen.getByRole('button', { name: 'Apply filter' })).toBeDisabled();
  });
});

describe('provider states', () => {
  it('tells admins to set AI up, with a link to Settings', async () => {
    status = { configured: false, isAdmin: true, creditsExhausted: false, credits: null };
    render(<ChatView />);
    expect(await screen.findByText("AI isn't set up for this workspace")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set up in Settings › AI' })).toHaveAttribute('href', '/acme/settings/ai');
  });

  it('tells members to ask their admin, without a link', async () => {
    status = { configured: false, isAdmin: false, creditsExhausted: false, credits: null };
    render(<ChatView />);
    expect(await screen.findByText('Ask your admin to turn on AI')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Settings/ })).toBeNull();
  });

  it('shows the remaining balance when credits are used up', async () => {
    status = { configured: true, isAdmin: false, creditsExhausted: true, credits: { balance: 0, valueMinor: 125000, currency: 'NGN' } };
    render(<ChatView />);
    expect(await screen.findByText('AI credits are used up')).toBeInTheDocument();
    expect(screen.getByText(/Remaining balance: .*1,250/)).toBeInTheDocument();
  });

  it('offers Retry after a network error and resends the message', async () => {
    const user = userEvent.setup();
    streamSse.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<ChatView />);
    await user.type(await screen.findByLabelText('Message'), 'hello{Enter}');
    expect(await screen.findByText('Could not reach the server.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(streamSse).toHaveBeenCalledTimes(2));
    expect((streamSse.mock.calls[1]![1] as { body: { text: string } }).body.text).toBe('hello');
  });
});

describe('composer', () => {
  it('Stop aborts the stream', async () => {
    const user = userEvent.setup();
    let signal: AbortSignal | undefined;
    streamSse.mockImplementation(
      (_p, o) =>
        new Promise((_res, rej) => {
          signal = (o as { signal: AbortSignal }).signal;
          signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        }),
    );
    render(<ChatView />);
    await user.type(await screen.findByLabelText('Message'), 'long answer{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Stop' }));
    expect(signal?.aborted).toBe(true);
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('Shift+Enter does not send', async () => {
    const user = userEvent.setup();
    render(<ChatView />);
    await user.type(await screen.findByLabelText('Message'), 'a{Shift>}{Enter}{/Shift}b');
    expect(streamSse).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Message')).toHaveValue('a\nb');
  });

  it('hides the microphone when speech recognition is unsupported', async () => {
    render(<ChatView />);
    await screen.findByLabelText('Message');
    expect(screen.queryByRole('button', { name: 'Voice input' })).toBeNull();
  });

  it('fills the input from speech and never sends it', async () => {
    const user = userEvent.setup();
    class FakeRec {
      lang = '';
      interimResults = false;
      continuous = false;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start() {
        this.onresult?.({ results: [[{ transcript: 'show my deals' }]] });
        this.onend?.();
      }
      stop() {}
    }
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRec;
    render(<ChatView />);
    await user.click(await screen.findByRole('button', { name: 'Voice input' }));
    await waitFor(() => expect(screen.getByLabelText('Message')).toHaveValue('show my deals'));
    expect(streamSse).not.toHaveBeenCalled();
  });

  it('attaches a record from the picker', async () => {
    const user = userEvent.setup();
    render(<ChatView />);
    await user.click(await screen.findByRole('button', { name: 'Attach' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Attach a record' }));
    fireEvent.change(screen.getByLabelText('Search records'), { target: { value: 'Ada' } });
    await user.click(await screen.findByRole('button', { name: /Ada Obi/ }));
    expect(screen.getByText('@Ada Obi')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Message'), 'who{Enter}');
    await waitFor(() => expect(streamSse).toHaveBeenCalled());
    expect((streamSse.mock.calls[0]![1] as { body: { mentions: unknown[] } }).body.mentions).toEqual([{ object: 'person', id: 'p1' }]);
  });

  it('uses the live published view over the opening snapshot', async () => {
    const stop = publishAiContext({ view: { object: 'company', objectLabel: 'Companies', name: 'All', count: 3 } });
    render(<ChatView view={{ object: 'person', name: 'Old' }} />);
    expect(await screen.findByTestId('context-chip')).toHaveTextContent('Companies · All (3)');
    stop();
  });
});

describe('history grouping', () => {
  const now = new Date('2026-11-27T15:00:00');
  const th = (id: string, title: string, at: string) => ({ id, title, ownerMemberId: 'm', updatedAt: new Date(at).toISOString() });
  it('groups by Today, Yesterday and Earlier and filters by title', () => {
    const list = [th('1', 'Deals today', '2026-11-27T09:00:00'), th('2', 'Yesterday chat', '2026-11-26T20:00:00'), th('3', 'Old deals', '2026-11-01T10:00:00')];
    expect(groupThreads(list, '', now).map((g) => [g.key, g.threads.map((x) => x.id)])).toEqual([['today', ['1']], ['yesterday', ['2']], ['earlier', ['3']]]);
    expect(groupThreads(list, 'deals', now).map((g) => g.key)).toEqual(['today', 'earlier']);
    expect(groupThreads(list, 'zzz', now)).toEqual([]);
  });
});
