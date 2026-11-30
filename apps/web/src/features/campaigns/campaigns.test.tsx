import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import campaigns from '../../../messages/en/campaigns.json';
import recordPage from '../../../messages/en/recordPage.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { CampaignEditor, collectPersonIds, listFromView } from './campaign-editor';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, campaigns, recordPage };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const page = (data: unknown[], more?: string) => HttpResponse.json({ data, pageInfo: { endCursor: more ?? null, hasNextPage: !!more } });
const view = { id: 'v1', objectId: 'o', name: 'Lagos leads', type: 'TABLE', filter: { city: { eq: 'Lagos' } }, sorts: [], groupBy: [], settings: {}, fields: [], sharedWith: { roles: [], teams: [], programmes: [] } };

describe('audience from a saved view', () => {
  it('pages through every matching person', async () => {
    const cursors: (string | undefined)[] = [];
    server.use(
      noRefresh,
      http.post('/api/v1/records/person/query', async ({ request }) => {
        const b = (await request.json()) as { cursor?: string; filter: unknown };
        cursors.push(b.cursor);
        expect(b.filter).toEqual({ city: { eq: 'Lagos' } });
        return b.cursor ? page([{ id: 'p3' }]) : page([{ id: 'p1' }, { id: 'p2' }], 'c1');
      }),
    );
    expect(await collectPersonIds({ city: { eq: 'Lagos' } })).toEqual(['p1', 'p2', 'p3']);
    expect(cursors).toEqual([undefined, 'c1']);
  });

  it('creates a list and adds the people to it', async () => {
    const added: unknown[] = [];
    server.use(
      noRefresh,
      http.post('/api/v1/records/person/query', () => page([{ id: 'p1' }, { id: 'p2' }])),
      http.post('/api/v1/campaigns/lists', () => HttpResponse.json({ data: { id: 'l9' } })),
      http.post('/api/v1/campaigns/lists/l9/members', async ({ request }) => { added.push(await request.json()); return HttpResponse.json({ data: { added: 2 } }); }),
    );
    expect(await listFromView('Spring · Lagos leads', undefined)).toEqual({ listId: 'l9', count: 2 });
    expect(added).toEqual([{ personIds: ['p1', 'p2'] }]);
  });
});

describe('CampaignEditor', () => {
  it('writes the message in the rich editor and mails a saved view', async () => {
    let created: Record<string, unknown> = {};
    server.use(
      noRefresh,
      http.get('/api/v1/campaigns/lists', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/campaigns/topics', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/views', () => page([view])),
      http.post('/api/v1/records/person/query', () => page([{ id: 'p1' }])),
      http.post('/api/v1/campaigns/lists', () => HttpResponse.json({ data: { id: 'l9' } })),
      http.post('/api/v1/campaigns/lists/l9/members', () => HttpResponse.json({ data: { added: 1 } })),
      http.post('/api/v1/campaigns', async ({ request }) => { created = (await request.json()) as typeof created; return HttpResponse.json({ data: { id: 'c1' } }); }),
    );
    renderApp(<CampaignEditor />, { msgs });
    await userEvent.type(screen.getByLabelText('Name'), 'Spring');
    await userEvent.type(screen.getByLabelText('From address'), 'hello@acme.ng');
    await userEvent.type(screen.getByLabelText('Subject'), 'Hi {{firstName|there}}');
    const body = await screen.findByRole('textbox', { name: 'Message' });
    // jsdom cannot drive ProseMirror with real typing; tiptap exposes its instance on the editable element.
    act(() => void (body as unknown as { editor: { commands: { insertContent: (t: string) => void } } }).editor.commands.insertContent('Big news'));
    const send = screen.getByRole('button', { name: 'Create draft' });
    await waitFor(() => expect(send).toBeEnabled());

    await userEvent.click(screen.getByRole('combobox', { name: 'Audience from' }));
    await userEvent.click(await screen.findByRole('option', { name: 'A saved view of people' }));
    expect(send).toBeDisabled();
    await userEvent.click(screen.getByRole('combobox', { name: 'Saved view' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Lagos leads' }));
    await userEvent.click(send);

    await waitFor(() => expect(created.listId).toBe('l9'));
    expect(String(created.bodyHtml)).toContain('Big news');
    expect(created).toMatchObject({ name: 'Spring', fromEmail: 'hello@acme.ng' });
    expect(await screen.findByText(/1 person from "Lagos leads" added to a new list/)).toBeInTheDocument();
  });

  it('keeps the draft disabled until there is a message', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/campaigns/lists', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/campaigns/topics', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/views', () => page([])),
    );
    renderApp(<CampaignEditor />, { msgs });
    await userEvent.type(screen.getByLabelText('Name'), 'X');
    await userEvent.type(screen.getByLabelText('From address'), 'a@b.ng');
    await userEvent.type(screen.getByLabelText('Subject'), 'S');
    expect(screen.getByRole('button', { name: 'Create draft' })).toBeDisabled();
  });
});
