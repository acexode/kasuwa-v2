import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import campaigns from '../../../messages/en/campaigns.json';
import emailComposer from '../../../messages/en/emailComposer.json';
import recordPage from '../../../messages/en/recordPage.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { CampaignComposerPage } from './campaign-composer';
import { collectPersonIds, listFromView } from './campaign-editor';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, campaigns, emailComposer, recordPage };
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

describe('CampaignComposerPage', () => {
  const common = [
    noRefresh,
    http.get('/api/v1/campaigns/lists', () => HttpResponse.json({ data: [{ id: 'l1', name: 'Customers', members: 3 }] })),
    http.get('/api/v1/campaigns/topics', () => HttpResponse.json({ data: [] })),
    http.get('/api/v1/records/segment', () => HttpResponse.json({ data: [{ id: 'seg1', name: 'Lagos buyers', objectType: 'person', memberCount: 12 }], pageInfo: { endCursor: null, hasNextPage: false } })),
    http.get('/api/v1/records/marketingEvent', () => HttpResponse.json({ data: [], pageInfo: { endCursor: null, hasNextPage: false } })),
    http.get('/api/v1/views', () => page([view])),
    http.get('/api/v1/marketing/settings', () => HttpResponse.json({ data: { defaultFromEmail: 'hello@acme.ng' } })),
    http.get('/api/v1/email-design/blocks', () => HttpResponse.json({ data: [] })),
  ];

  it('targets a segment and saves the designer document, not hand-made HTML', async () => {
    let created: Record<string, unknown> = {};
    server.use(...common, http.post('/api/v1/campaigns', async ({ request }) => { created = (await request.json()) as typeof created; return HttpResponse.json({ data: { id: 'c1' } }); }));
    renderApp(<CampaignComposerPage />, { msgs });
    const save = screen.getByRole('button', { name: 'Save draft' });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Campaign name'), 'Spring');
    await userEvent.type(screen.getByLabelText('Subject line'), 'Hello');
    await waitFor(() => expect(screen.getByLabelText('From address')).toHaveValue('hello@acme.ng')); // workspace default sender
    expect(save).toBeDisabled(); // no audience yet
    await userEvent.click(screen.getByRole('tab', { name: 'Audience' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Segment' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Segment' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Lagos buyers (12)' }));
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await waitFor(() => expect(created.segmentId).toBe('seg1'));
    expect(created).toMatchObject({ name: 'Spring', subject: 'Hello', fromEmail: 'hello@acme.ng', listId: null, eventAudience: null });
    expect(created.design).toMatchObject({ v: 1 });
    expect(created.bodyHtml).toBeUndefined();
  });

  it('opens the designer with the starter blocks and lets you add one from the palette', async () => {
    server.use(...common);
    renderApp(<CampaignComposerPage />, { msgs });
    await userEvent.click(screen.getByRole('tab', { name: 'Design' }));
    const canvas = await screen.findByRole('region', { name: 'Email canvas' });
    expect(canvas.querySelectorAll('[role="group"]').length).toBeGreaterThan(0);
    const before = canvas.querySelectorAll('[role="group"]').length;
    await userEvent.click(screen.getByRole('button', { name: 'Divider' }));
    expect(canvas.querySelectorAll('[role="group"]').length).toBe(before + 1);
    expect(screen.getByRole('complementary', { name: 'Block settings' })).toHaveTextContent('Divider');
  });

  it('adds new blocks above the closing footer and never follows a link clicked on the canvas', async () => {
    server.use(...common);
    renderApp(<CampaignComposerPage />, { msgs });
    await userEvent.click(screen.getByRole('tab', { name: 'Design' }));
    const canvas = await screen.findByRole('region', { name: 'Email canvas' });
    await userEvent.click(screen.getByRole('button', { name: 'Button' }));
    const groups = [...canvas.querySelectorAll('[role="group"]')].map((g) => g.getAttribute('aria-label'));
    expect(groups.at(-1)).toBe('Footer');
    expect(groups.at(-2)).toBe('Button');
    const link = canvas.querySelector('a[href="https://"]') as HTMLAnchorElement;
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
    fireEvent(link, ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('opens a non-opener follow-up with its audience fixed, and saves without touching it', async () => {
    let patched: Record<string, unknown> = {};
    const saved = { id: 'r1', name: 'Spring (resend)', subject: 'Did you miss it?', body_html: '<p>Hi</p>', design: null, preheader: null, plain_text: null, utm: null, from_email: 'hello@acme.ng', from_name: null, reply_to: null,
      topic_id: null, list_id: null, segment_id: null, event_audience: null, status: 'draft', parent_campaign_id: 'p1', resend_kind: 'non_openers' };
    server.use(...common, http.get('/api/v1/campaigns/r1', () => HttpResponse.json({ data: saved })),
      http.patch('/api/v1/campaigns/r1', async ({ request }) => { patched = (await request.json()) as typeof patched; return HttpResponse.json({ data: { id: 'r1' } }); }));
    renderApp(<CampaignComposerPage id="r1" />, { msgs });
    await userEvent.click(await screen.findByRole('tab', { name: 'Audience' }));
    expect(await screen.findByText(/This is a follow-up/)).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Segment' })).toBeNull();
    const save = screen.getByRole('button', { name: 'Save draft' });
    await waitFor(() => expect(save).toBeEnabled());
    await userEvent.click(save);
    await waitFor(() => expect(patched.subject).toBe('Did you miss it?'));
    expect(patched).not.toHaveProperty('listId');
    expect(patched).not.toHaveProperty('segmentId');
    expect(patched).not.toHaveProperty('eventAudience');
  });
});
