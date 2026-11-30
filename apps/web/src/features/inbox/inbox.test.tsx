import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import channels from '../../../messages/en/channels.json';
import chatbots from '../../../messages/en/chatbots.json';
import inbox from '../../../messages/en/inbox.json';
import routing from '../../../messages/en/routing.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { chainLinear, newNode } from '../chatbots/chatbots-page';
import { InboxPage } from './inbox-page';
import { cannedQuery, minutesUntil, moveSelection, selectionAfterRemoval, snoozePresets } from './keyboard';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, inbox, channels, routing, chatbots };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const conv = (over: Record<string, unknown> = {}) => ({
  id: 'c1', subject: 'Ada', channel: 'WHATSAPP', contactAddress: '+2348031234567', personId: null, personName: 'Ada Obi', status: 'OPEN', assigneeId: null, assigneeName: null, queueId: null, queueName: null,
  handledBy: 'HUMAN', priority: 'NORMAL', lastMessageAt: new Date().toISOString(), lastMessagePreview: 'Hello there', unreadCount: 2, slaBreached: false, firstResponseDueAt: null, nextResponseDueAt: null, snoozedUntil: null, ...over,
});

describe('keyboard triage helpers', () => {
  const ids = ['a', 'b', 'c'];
  it('moves and clamps the selection', () => {
    expect(moveSelection(ids, null, 1)).toBe('a');
    expect(moveSelection(ids, null, -1)).toBe('c');
    expect(moveSelection(ids, 'a', -1)).toBe('a');
    expect(moveSelection(ids, 'b', 1)).toBe('c');
    expect(moveSelection(ids, 'c', 1)).toBe('c');
    expect(moveSelection([], 'a', 1)).toBeNull();
  });
  it('picks the next row after removal, or the previous at the end', () => {
    expect(selectionAfterRemoval(ids, 'a')).toBe('b');
    expect(selectionAfterRemoval(ids, 'c')).toBe('b');
    expect(selectionAfterRemoval(['a'], 'a')).toBeNull();
    expect(selectionAfterRemoval(ids, 'zzz')).toBe('a');
  });
  it('offers future snooze presets', () => {
    const now = new Date('2026-11-30T19:30:00');
    const [hour, evening, tomorrow] = snoozePresets(now);
    expect(new Date(hour!.at).getTime() - now.getTime()).toBe(3600_000);
    expect(new Date(evening!.at).getTime()).toBeGreaterThan(now.getTime());
    expect(new Date(evening!.at).getDate()).toBe(1);
    expect(new Date(tomorrow!.at).getHours()).toBe(9);
  });
  it('detects canned-response lookups and SLA minutes', () => {
    expect(cannedQuery('/hi')).toBe('hi');
    expect(cannedQuery('/')).toBe('');
    expect(cannedQuery('hello /hi')).toBeNull();
    expect(minutesUntil(null, new Date())).toBeNull();
    expect(minutesUntil(new Date(Date.now() - 5 * 60_000).toISOString(), new Date())).toBe(-5);
  });
});

describe('chatbot builder helpers', () => {
  it('chains linear nodes but leaves terminal and branching nodes alone', () => {
    const nodes = chainLinear([newNode('message', 'a'), newNode('question', 'b'), newNode('handoff', 'c'), newNode('end', 'd')]);
    expect(nodes[0]!.next).toBe('b');
    expect(nodes[1]!.next).toBe('c');
    expect(nodes[2]!.next).toBeUndefined();
    expect(chainLinear([newNode('buttons', 'x'), newNode('end', 'y')])[0]!.next).toBeUndefined();
  });
});

describe('inbox page', () => {
  it('lists conversations, filters by status, and shows unread and channel', async () => {
    const seen: string[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/inbox/conversations', ({ request }) => { seen.push(new URL(request.url).search); return HttpResponse.json({ data: [conv()] }); }),
    );
    renderApp(<InboxPage />, { msgs });
    expect(await screen.findByText('Ada Obi')).toBeTruthy();
    expect(screen.getByText('Hello there')).toBeTruthy();
    expect(screen.getAllByTitle('WhatsApp').length).toBe(2);
    expect(screen.getByRole('timer').getAttribute('aria-label')).toMatch(/^Waiting \d{2}:\d{2}$/);
    // The queue loads each tab's open conversations so the tab counts are real.
    await waitFor(() => expect(seen.some((s) => s.includes('filter=mine') && s.includes('status=OPEN'))).toBe(true));
    expect(seen.some((s) => s.includes('filter=unassigned'))).toBe(true);
    expect(screen.getByRole('tab', { name: /^Mine/ }).getAttribute('aria-selected')).toBe('true');
    await userEvent.click(screen.getByRole('tab', { name: /^All/ }));
    expect(screen.getByRole('tab', { name: /^All/ }).getAttribute('aria-selected')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'WhatsApp' }));
    expect(screen.queryByText('Ada Obi')).toBeNull();
  });

  it('keeps search, bulk actions and the Done/Snoozed/Mentions filters', async () => {
    const seen: string[] = [];
    const bulk: unknown[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/inbox/conversations', ({ request }) => { seen.push(new URL(request.url).search); return HttpResponse.json({ data: [conv()] }); }),
      http.post('/api/v1/inbox/bulk', async ({ request }) => { bulk.push(await request.json()); return HttpResponse.json({ data: {} }); }),
    );
    renderApp(<InboxPage />, { msgs });
    await screen.findByText('Ada Obi');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Ada Obi' }));
    expect(screen.getByRole('toolbar', { name: 'Bulk actions' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(bulk).toEqual([{ ids: ['c1'], action: 'status', status: 'DONE' }]));
    await userEvent.click(screen.getByRole('button', { name: /search$/ }));
    await userEvent.type(screen.getByLabelText('Search conversations'), 'ada');
    await waitFor(() => expect(seen.some((q) => q.includes('q=ada'))).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'More filters' }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Done' }));
    await waitFor(() => expect(seen.some((q) => q.includes('status=DONE'))).toBe(true));
  });

  it('opens a thread, shows messages and sends a reply', async () => {
    const replies: unknown[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/inbox/conversations', () => HttpResponse.json({ data: [conv()] })),
      http.get('/api/v1/inbox/conversations/c1', () => HttpResponse.json({ data: { ...conv(), windowOpen: true } })),
      http.get('/api/v1/inbox/conversations/c1/messages', () => HttpResponse.json({ data: [{ id: 'm1', direction: 'IN', senderType: 'CONTACT', kind: 'TEXT', body: 'Where is my order?', status: 'RECEIVED', error: null, media: null, senderMemberId: null, createdAt: new Date().toISOString(), templateName: null }] })),
      http.get('/api/v1/inbox/conversations/c1/panel', () => HttpResponse.json({ data: { person: null, address: '+2348031234567', openDeals: [], otherConversations: [] } })),
      http.get('/api/v1/inbox/canned', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/inbox/conversations/c1/presence', () => HttpResponse.json({ data: { viewers: [] } })),
      http.post('/api/v1/inbox/conversations/c1/read', () => new HttpResponse(null, { status: 204 })),
      http.post('/api/v1/inbox/conversations/c1/reply', async ({ request }) => { replies.push(await request.json()); return HttpResponse.json({ data: { status: 'SENT' } }); }),
    );
    renderApp(<InboxPage />, { msgs });
    await userEvent.click(await screen.findByText('Ada Obi'));
    expect(await screen.findByText('Where is my order?')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Reply'), 'It ships today');
    await userEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(replies).toEqual([{ text: 'It ships today' }]));
  });

  it('starts on the tab chosen in "Default inbox view"', async () => {
    localStorage.setItem('kasuwa.prefs.v2', JSON.stringify({ inboxView: 'unassigned' }));
    server.use(noRefresh, http.get('/api/v1/inbox/conversations', () => HttpResponse.json({ data: [conv()] })));
    renderApp(<InboxPage />, { msgs });
    await screen.findByText('Ada Obi');
    expect(screen.getByRole('tab', { name: /^Unassigned/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: /^Mine/ }).getAttribute('aria-selected')).toBe('false');
    localStorage.clear();
  });

  describe.each([[true, 1], [false, 0]])('template send with "Confirm before sending a template" = %s', (confirmTemplate, asks) => {
    it(asks ? 'asks first, then sends' : 'sends at once', async () => {
      localStorage.setItem('kasuwa.prefs.v2', JSON.stringify({ confirmTemplate }));
      const replies: unknown[] = [];
      server.use(
        noRefresh,
        http.get('/api/v1/inbox/conversations', () => HttpResponse.json({ data: [conv()] })),
        http.get('/api/v1/inbox/conversations/c1', () => HttpResponse.json({ data: { ...conv(), windowOpen: true } })),
        http.get('/api/v1/inbox/conversations/c1/messages', () => HttpResponse.json({ data: [] })),
        http.get('/api/v1/inbox/conversations/c1/panel', () => HttpResponse.json({ data: { person: null, address: null, openDeals: [], otherConversations: [] } })),
        http.get('/api/v1/inbox/canned', () => HttpResponse.json({ data: [] })),
        http.get('/api/v1/channels/templates', () => HttpResponse.json({ data: [{ id: 't1', channelAccountId: 'a', name: 'order_update', language: 'en', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'Your order shipped.' }] }] })),
        http.post('/api/v1/inbox/conversations/c1/presence', () => HttpResponse.json({ data: { viewers: [] } })),
        http.post('/api/v1/inbox/conversations/c1/read', () => new HttpResponse(null, { status: 204 })),
        http.post('/api/v1/inbox/conversations/c1/reply', async ({ request }) => { replies.push(await request.json()); return HttpResponse.json({ data: { status: 'SENT' } }); }),
      );
      renderApp(<InboxPage />, { msgs });
      await userEvent.click(await screen.findByText('Ada Obi'));
      await userEvent.click(await screen.findByRole('button', { name: /^Templates/ }));
      await userEvent.click(await screen.findByRole('button', { name: 'Send template' }));
      if (asks) {
        const dialog = await screen.findByRole('alertdialog');
        expect(replies).toHaveLength(0);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Send template' }));
      } else {
        expect(screen.queryByRole('alertdialog')).toBeNull();
      }
      await waitFor(() => expect(replies).toEqual([{ template: { name: 'order_update', language: 'en', variables: [] } }]));
      localStorage.clear();
    });
  });

  it('warns when the reply window is closed', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/inbox/conversations', () => HttpResponse.json({ data: [conv()] })),
      http.get('/api/v1/inbox/conversations/c1', () => HttpResponse.json({ data: { ...conv(), windowOpen: false } })),
      http.get('/api/v1/inbox/conversations/c1/messages', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/inbox/conversations/c1/panel', () => HttpResponse.json({ data: { person: null, address: null, openDeals: [], otherConversations: [] } })),
      http.get('/api/v1/inbox/canned', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/inbox/conversations/c1/presence', () => HttpResponse.json({ data: { viewers: [] } })),
      http.post('/api/v1/inbox/conversations/c1/read', () => new HttpResponse(null, { status: 204 })),
    );
    renderApp(<InboxPage />, { msgs });
    await userEvent.click(await screen.findByText('Ada Obi'));
    expect((await screen.findByRole('alert')).textContent).toContain('24-hour');
  });
});

describe.each(['fr', 'pcm'])('%s catalogs (inbox, channels, routing, chatbots)', (loc) => {
  type Json = { [k: string]: string | Json };
  const load = (l: string, ns: string): Json => JSON.parse(readFileSync(join(__dirname, '../../../messages', l, `${ns}.json`), 'utf8')) as Json;
  const flat = (o: Json, p = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v] as [string, string]]));
  const args = (s: string) => [...s.matchAll(/\{\s*([A-Za-z_]\w*)\s*[,}]/g)].map((m) => m[1]!).filter((a) => !['one', 'other', 'plural'].includes(a)).sort().join(',');
  it.each(['inbox', 'channels', 'routing', 'chatbots'])('%s has every English key with the same ICU arguments', (ns) => {
    const en = Object.fromEntries(flat(load('en', ns)));
    const tr = Object.fromEntries(flat(load(loc, ns)));
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(en)) {
      expect(args(tr[k]!), k).toBe(args(v));
      expect(tr[k]!.trim(), k).not.toBe('');
    }
  });
});
