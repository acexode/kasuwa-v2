import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { messages, renderApp } from '@/test/render';
import { server } from '@/test/msw';
import contact360 from '../../../messages/en/contact360.json';
import recordPage from '../../../messages/en/recordPage.json';
import ai from '../../../messages/en/ai.json';
import { AiSummaryCard, summaryLines } from './ai-summary-card';
import { waveform, clock } from './call-recording';
import { ConsentHistoryCard, consentKind } from './consent-history-card';
import { ContactChips, languageName, whatsappOptedIn, yearOf } from './contact-chips';
import { FollowButton } from './follow-button';
import { neighbours, viewQuery } from './record-nav';
import { OPEN_INVOICE_FILTER } from './send-payment-link';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const render = (ui: React.ReactElement) => renderApp(ui, { msgs: { ...messages, contact360, recordPage, ai } });
const ok = (data: unknown) => HttpResponse.json({ data });

describe('pure helpers', () => {
  it('reads the position in a view and builds the carried query', () => {
    expect(neighbours(['a', 'b', 'c'], 'b')).toEqual({ prev: 'a', next: 'c', index: 1, total: 3 });
    expect(viewQuery({ id: 'v1' }, 'abc')).toBe('?view=v1&filter=abc');
    expect(viewQuery(null)).toBe('');
  });
  it('knows opt-ins, years and language names', () => {
    expect(whatsappOptedIn([{ channel: 'WHATSAPP', purpose: 'marketing', status: 'GRANTED', since: '' }])).toBe(true);
    expect(whatsappOptedIn([{ channel: 'WHATSAPP', purpose: 'marketing', status: 'WITHDRAWN', since: '' }])).toBe(false);
    expect(yearOf('2019-04-02')).toBe(2019);
    expect(yearOf(null)).toBeNull();
    expect(languageName('yo', 'en')).toBe('Yorùbá');
    expect(languageName('fr', 'en')).toBe('French');
  });
  it('cleans model bullets, classifies consent and formats time', () => {
    expect(summaryLines('- one\n* two\n\n3. three')).toEqual(['one', 'two', 'three']);
    expect(consentKind('GRANTED')).toBe('in');
    expect(consentKind('WITHDRAWN')).toBe('out');
    expect(clock(444.6)).toBe('7:25');
    expect(waveform('abc')).toEqual(waveform('abc'));
    expect(waveform('abc', 10)).toHaveLength(10);
  });
  it('filters a contact open invoices', () => {
    expect(JSON.stringify(OPEN_INVOICE_FILTER('p1'))).toContain('"contactId":{"eq":"p1"}');
  });
});

describe('FollowButton', () => {
  it('toggles following and shows the new state', async () => {
    let following = false;
    server.use(
      http.get('*/records/person/p1/follow', () => ok({ following, followers: following ? 1 : 0 })),
      http.put('*/records/person/p1/follow', () => { following = true; return ok({ following, followers: 1 }); }),
      http.delete('*/records/person/p1/follow', () => { following = false; return ok({ following, followers: 0 }); }),
    );
    render(<FollowButton object="person" id="p1" />);
    const btn = await screen.findByRole('button', { name: 'Follow this record' });
    await userEvent.click(btn);
    expect(await screen.findByRole('button', { name: 'Unfollow this record' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Unfollow this record' }));
    expect(await screen.findByRole('button', { name: 'Follow this record' })).toHaveAttribute('aria-pressed', 'false');
  });
  it('shows nothing when the record cannot be read', async () => {
    server.use(http.get('*/records/person/p2/follow', () => HttpResponse.json({ title: 'Forbidden', status: 403 }, { status: 403 })));
    const { container } = render(<FollowButton object="person" id="p2" />);
    await new Promise((r) => setTimeout(r, 100));
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ContactChips', () => {
  it('shows only the chips whose data exists', async () => {
    server.use(
      http.get('*/contacts/p1/profile', () => ok({ vip: true, customerSince: '2019-04-02', dnd: false, language: null })),
      http.get('*/consent/people/p1', () => ok({ standing: [{ channel: 'WHATSAPP', purpose: 'marketing', status: 'GRANTED', since: '' }], ledger: [] })),
    );
    render(<ContactChips personId="p1" />);
    expect(await screen.findByText('Customer since 2019')).toBeInTheDocument();
    expect(await screen.findByText('WhatsApp opt-in')).toBeInTheDocument();
    expect(screen.queryByText('DND')).toBeNull();
    expect(screen.queryByText(/Prefers/)).toBeNull();
  });
  it('shows DND and language', async () => {
    server.use(
      http.get('*/contacts/p3/profile', () => ok({ vip: false, customerSince: null, dnd: true, language: 'yo' })),
      http.get('*/consent/people/p3', () => HttpResponse.json({ title: 'Forbidden', status: 403 }, { status: 403 })),
    );
    render(<ContactChips personId="p3" />);
    expect(await screen.findByText('DND')).toBeInTheDocument();
    expect(screen.getByText('Prefers Yorùbá')).toBeInTheDocument();
    expect(screen.queryByText('WhatsApp opt-in')).toBeNull();
  });
});

describe('ConsentHistoryCard', () => {
  it('lists opt-ins and opt-outs, newest first', async () => {
    server.use(http.get('*/consent/people/p1', () => ok({
      standing: [],
      ledger: [
        { id: '1', channel: 'SMS', purpose: 'marketing', status: 'WITHDRAWN', source: 'Asked to stop', createdAt: '2026-03-14T10:00:00Z', grantedAt: null, withdrawnAt: null, expiresAt: null },
        { id: '2', channel: 'WHATSAPP', purpose: 'marketing', status: 'GRANTED', source: null, createdAt: '2026-03-01T10:00:00Z', grantedAt: null, withdrawnAt: null, expiresAt: null },
      ],
    })));
    render(<ConsentHistoryCard personId="p1" />);
    expect(await screen.findByText('SMS · opted out')).toBeInTheDocument();
    expect(screen.getByText('WhatsApp · opted in')).toBeInTheDocument();
    expect(screen.getByText(/Marketing ·/)).toBeInTheDocument();
  });
  it('stays out of the page without access', async () => {
    server.use(http.get('*/consent/people/p9', () => HttpResponse.json({ title: 'Forbidden', status: 403 }, { status: 403 })));
    const { container } = render(<ConsentHistoryCard personId="p9" />);
    await new Promise((r) => setTimeout(r, 100));
    expect(container).toBeEmptyDOMElement();
  });
});

describe('AiSummaryCard', () => {
  it('says AI is not set up and never calls the model', async () => {
    const calls: string[] = [];
    server.use(
      http.get('*/ai/status', () => ok({ configured: false, isAdmin: true, creditsExhausted: false, credits: null })),
      http.post('*/ai/summarise', () => { calls.push('summarise'); return ok({ summary: 'x' }); }),
      http.post('*/ai/sentiment', () => { calls.push('sentiment'); return ok({ items: [], note: null }); }),
    );
    render(<AiSummaryCard object="person" id="p1" />);
    expect(await screen.findByText('AI is not set up')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set up in Settings › AI' })).toBeInTheDocument();
    expect(calls).toEqual([]);
  });
  it('shows the summary and the sentiment bars', async () => {
    server.use(
      http.get('*/ai/status', () => ok({ configured: true, isAdmin: false, creditsExhausted: false, credits: null })),
      http.post('*/ai/summarise', () => ok({ summary: '- Wants the price list\n- Asked for Abuja' })),
      http.post('*/ai/sentiment', () => ok({ items: [{ at: '2026-11-01T00:00:00Z', kind: 'Call', label: 'negative' }, { at: '2026-11-05T00:00:00Z', kind: 'Message', label: 'positive' }], note: 'Improving.' })),
    );
    render(<AiSummaryCard object="person" id="p1" />);
    expect(await screen.findByText(/Wants the price list/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('sentiment-bars').children).toHaveLength(2));
    expect(screen.getByText('Improving.')).toBeInTheDocument();
  });
  it('does not invent sentiment when none could be read', async () => {
    server.use(
      http.get('*/ai/status', () => ok({ configured: true, isAdmin: false, creditsExhausted: false, credits: null })),
      http.post('*/ai/summarise', () => ok({ summary: '- A point' })),
      http.post('*/ai/sentiment', () => ok({ items: [], note: null })),
    );
    render(<AiSummaryCard object="person" id="p1" />);
    expect(await screen.findByText('Sentiment could not be read for these interactions.')).toBeInTheDocument();
    expect(screen.queryByTestId('sentiment-bars')).toBeNull();
  });
});
