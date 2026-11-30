import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '@/test/msw';
import type { TimelineEntry } from '@/features/activities/api';
import { ContactAside, openDeals, openTickets } from './contact-aside';
import { ContactDetails, formatMobile } from './contact-details';
import { buildFeed, dayKeyIn, entryCategory, feedCounts, groupByDayIn, inFilter, slaLeft, windowClock, zoneLabel } from './contact-feed';
import { ContactTimelineCard, methodLabel } from './contact-timeline';
import { agoLabel, modesFor, NextActionCard } from './next-action-card';
import { Composer, MAIN_TABS, OVERFLOW_MODES, visibleTabs } from './composer';
import { summaryFields } from './record-header';
import { renderS4 } from './test-utils';
import type { ConversationThread, ReceivedPayment } from './contact360-api';
import type { FieldMetadata } from '@/lib/contracts';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const ok = (data: unknown) => HttpResponse.json({ data });

const entry = (id: string, name: string, happenedAt: string, extra: Partial<TimelineEntry> = {}): TimelineEntry => ({ id, name, happenedAt, properties: null, linkedObject: null, linkedId: null, linkedName: null, actor: { name: 'Tunde Bello' }, ...extra });
const thread = (over: Partial<ConversationThread> = {}): ConversationThread => ({
  conversationId: 'c1', channel: 'WHATSAPP', startedAt: '2026-11-29T09:31:00Z', endedAt: '2026-11-29T09:42:00Z', counterpart: 'Tunde',
  messages: [
    { id: 'm1', direction: 'IN', speaker: 'Ọláyínká', body: 'Good morning. Can you resend the price list?', at: '2026-11-29T09:31:00Z' },
    { id: 'm2', direction: 'OUT', speaker: 'Tunde', body: 'Sending it now.', at: '2026-11-29T09:38:00Z' },
  ], ...over,
});
const payment = (over: Partial<ReceivedPayment> = {}): ReceivedPayment => ({ id: 'p1', amountMinor: '45000000', currency: 'NGN', method: 'bank_transfer', provider: 'paystack', bank: 'GTBank', reference: 'PAY-98213', paidAt: '2026-11-28T15:05:00Z', invoiceNumber: 'INV-7720', viaLink: true, ...over });

describe('timeline feed', () => {
  it('sorts entries into the designed chips', () => {
    expect(entryCategory('call.ended')).toBe('calls');
    expect(entryCategory('linked-email.created')).toBe('email');
    expect(entryCategory('linked-note.created')).toBe('notes');
    expect(entryCategory('person.updated')).toBe('other');
  });

  it('merges threads and payments, drops the rows they replace, and counts per chip', () => {
    const entries = [entry('1', 'call.ended', '2026-11-29T09:30:00Z'), entry('2', 'message.received', '2026-11-29T09:31:00Z'), entry('3', 'linked-note.created', '2026-11-28T11:20:00Z'), entry('4', 'person.updated', '2026-11-27T10:00:00Z')];
    const items = buildFeed({ entries, threads: [thread()], payments: [payment()] });
    expect(items.map((i) => i.id)).toEqual(['t:c1:2026-11-29T09:31:00Z', 'e:1', 'p:p1', 'e:3', 'e:4']);
    expect(feedCounts(items)).toEqual({ all: 5, calls: 1, whatsapp: 1, sms: 0, email: 0, payments: 1, notes: 1 });
    expect(items.filter((i) => inFilter(i, 'whatsapp'))).toHaveLength(1);
    // Without the other endpoints the plain rows stay.
    expect(buildFeed({ entries }).map((i) => i.id)).toContain('e:2');
  });

  it('groups by calendar day in the workspace time zone, not the browser one', () => {
    const items = [{ at: '2026-11-30T05:00:00Z' }, { at: '2026-11-29T23:30:00Z' }, { at: '2026-11-28T10:00:00Z' }];
    expect(groupByDayIn(items, 'Africa/Lagos').map((g) => g.items.length)).toEqual([2, 1]);
    expect(groupByDayIn(items, 'UTC').map((g) => g.items.length)).toEqual([1, 1, 1]);
    expect(dayKeyIn('2026-11-29T23:30:00Z', 'Africa/Lagos')).toBe('2026-11-30');
  });

  it('names the workspace zone and the SLA and window clocks', () => {
    expect(zoneLabel('Africa/Lagos')).toBe('WAT');
    expect(windowClock(23 * 60 + 8)).toBe('23h 08m');
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(slaLeft('2026-11-29T15:00:30Z', now)).toMatchObject({ overdue: false, label: '3h' });
    expect(slaLeft('2026-11-29T10:00:00Z', now)).toMatchObject({ overdue: true, label: '2h' });
    expect(slaLeft(null, now)).toBeNull();
  });
});

describe('ContactTimelineCard', () => {
  const serve = (over: { threads?: ConversationThread[]; payments?: ReceivedPayment[]; entries?: TimelineEntry[]; notes?: unknown[] } = {}) => {
    server.use(
      http.get('*/timeline', () => ok(over.entries ?? [entry('n1', 'linked-note.created', '2026-11-29T10:20:00Z', { linkedObject: 'note', linkedId: 'note-1', linkedName: 'Finance' })])),
      http.get('*/notes', () => ok(over.notes ?? [{ id: 'note-1', title: 'Finance', body: null, bodyText: 'Finance approved Thursday.', targets: [], createdAt: '', updatedAt: '', createdBy: { name: 'Kẹ́mi Adéyínká' } }])),
      http.get('*/contacts/p1/conversations', () => ok(over.threads ?? [thread()])),
      http.get('*/contacts/p1/payments', () => ok(over.payments ?? [payment()])),
      http.get('*/ai/status', () => ok({ configured: false, isAdmin: false, creditsExhausted: false, credits: null })),
      http.get('*/telephony/history/person/p1', () => ok([])),
    );
  };

  it('shows the chips with counts, a conversation as one entry, the payment card and the champagne note', async () => {
    serve();
    renderS4(<ContactTimelineCard personId="p1" extraViews={[]} />);
    await screen.findByTestId('thread-entry');
    expect(screen.getAllByRole('button', { pressed: true }).map((b) => b.textContent)).toEqual(['All3']);
    for (const f of ['Calls', 'WhatsApp', 'SMS', 'Email', 'Payments', 'Notes']) expect(screen.getByRole('button', { name: new RegExp(`^${f}`) })).toBeInTheDocument();
    expect(screen.getByTestId('count-whatsapp')).toHaveTextContent('1');
    expect(screen.getByTestId('count-sms')).toHaveTextContent('0');
    // One entry for the whole conversation, with a speaker line per message.
    const conv = within(screen.getByTestId('thread-entry'));
    expect(conv.getByText('WhatsApp conversation')).toBeInTheDocument();
    expect(conv.getByText(/with Tunde/)).toBeInTheDocument();
    expect(conv.getByText('Good morning. Can you resend the price list?')).toBeInTheDocument();
    expect(conv.getByText('Sending it now.')).toBeInTheDocument();
    // Payment card.
    const pay = within(screen.getByTestId('payment-entry'));
    expect(pay.getByText('Payment received')).toBeInTheDocument();
    expect(pay.getByText('Paid')).toBeInTheDocument();
    expect(pay.getByText(/450,000/)).toBeInTheDocument();
    expect(pay.getByText('Bank transfer · GTBank · PAY-98213')).toBeInTheDocument();
    // Internal note.
    const note = within(screen.getByTestId('note-entry'));
    expect(note.getByText(/Internal note · Kẹ́mi Adéyínká/)).toBeInTheDocument();
    expect(note.getByText('Not visible to customer')).toBeInTheDocument();
    expect(note.getByText(/Finance approved Thursday/)).toBeInTheDocument();
  });

  it('filters by chip', async () => {
    serve();
    renderS4(<ContactTimelineCard personId="p1" extraViews={[]} />);
    await screen.findByTestId('thread-entry');
    await userEvent.click(screen.getByRole('button', { name: /^Payments/ }));
    expect(screen.queryByTestId('thread-entry')).toBeNull();
    expect(screen.getByTestId('payment-entry')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^SMS/ }));
    expect(screen.queryByTestId('payment-entry')).toBeNull();
    expect(screen.getByText('Nothing has happened yet')).toBeInTheDocument();
  });

  it('pages older activity behind "Load older activity"', async () => {
    const entries = Array.from({ length: 25 }, (_, i) => entry(`e${i}`, 'person.updated', new Date(Date.UTC(2026, 10, 29) - i * 3_600_000).toISOString()));
    serve({ entries, threads: [], payments: [] });
    renderS4(<ContactTimelineCard personId="p1" extraViews={[]} />);
    await waitFor(() => expect(screen.getAllByTestId('plain-entry')).toHaveLength(20));
    await userEvent.click(screen.getByRole('button', { name: 'Load older activity' }));
    await waitFor(() => expect(screen.getAllByTestId('plain-entry')).toHaveLength(25));
    expect(screen.queryByRole('button', { name: 'Load older activity' })).toBeNull();
  });

  it('keeps the other views behind the overflow menu', async () => {
    serve({ entries: [], threads: [], payments: [] });
    renderS4(<ContactTimelineCard personId="p1" extraViews={[{ id: 'tasks', label: 'Tasks', render: () => <p>TASKS VIEW</p> }]} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More views' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tasks' }));
    expect(screen.getByText('TASKS VIEW')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back to timeline' }));
    expect(screen.queryByText('TASKS VIEW')).toBeNull();
  });

  const callEntries = [entry('c1', 'call.ended', '2026-11-29T09:30:00Z', { properties: { callId: 'call-1', direction: 'OUTBOUND', durationSeconds: 444 } })];
  const serveCall = (summary: string[] | null, configured = true) => {
    serve({ entries: callEntries, threads: [], payments: [], notes: [] });
    server.use(
      http.get('*/ai/status', () => ok({ configured, isAdmin: false, creditsExhausted: false, credits: null })),
      http.get('*/telephony/history/person/p1', () => ok([{ id: 'call-1', direction: 'OUTBOUND', status: 'COMPLETED', startedAt: null, durationSeconds: 444, hasRecording: false }])),
      http.post('*/contacts/p1/calls/call-1/summary', () => ok({ summary })),
      http.get('*/telephony/calls/call-1/transcript', () => ok([{ speaker: 'customer', text: 'Please hold the list.' }, { speaker: 'agent', text: 'I will send it by 17:00.' }])),
    );
  };

  it('puts an AI summary inside the call entry when the call has a transcript and AI is set up', async () => {
    serveCall(['Wants the price list held until Friday.', 'Agreed: Tunde sends the revised list by 17:00.']);
    renderS4(<ContactTimelineCard personId="p1" extraViews={[]} />);
    const box = within(await screen.findByTestId('call-summary'));
    expect(box.getByText('AI call summary')).toBeInTheDocument();
    expect(box.getByText(/Wants the price list held until Friday/)).toBeInTheDocument();
    expect(box.getByText(/From the transcript · check before sharing/)).toBeInTheDocument();
    await userEvent.click(box.getByRole('button', { name: 'Transcript' }));
    expect(await box.findByText('I will send it by 17:00.')).toBeInTheDocument();
  });

  it('leaves the summary out when there is no transcript or no AI provider', async () => {
    serveCall(null);
    const { unmount } = renderS4(<ContactTimelineCard personId="p1" extraViews={[]} />);
    await screen.findByTestId('call-entry');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('call-summary')).toBeNull();
    unmount();
    let asked = false;
    serveCall(['x'], false);
    server.use(http.post('*/contacts/p1/calls/call-1/summary', () => { asked = true; return ok({ summary: ['x'] }); }));
    renderS4(<ContactTimelineCard personId="p1" extraViews={[]} />);
    await screen.findByTestId('call-entry');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('call-summary')).toBeNull();
    expect(asked).toBe(false);
  });

  it('labels payment methods', () => {
    expect(methodLabel('bank_transfer', { bank_transfer: 'Bank transfer' })).toBe('Bank transfer');
    expect(methodLabel('pos_terminal', {})).toBe('Pos terminal');
    expect(methodLabel(null, {})).toBeNull();
  });
});

describe('next best action', () => {
  const suggestion = { key: 'promise:c1', rule: 'promise', channel: null, params: { quote: 'I will send the revised list by 17:00.', at: '2026-11-29T09:30:00Z' } };

  it('shows the rule-based suggestion with the real quote and offers a draft or "Not now"', async () => {
    let dismissed: unknown = null;
    server.use(
      http.get('*/contacts/p1/next-best-action', () => ok({ suggestion, ai: false })),
      http.post('*/contacts/p1/next-best-action/dismiss', async ({ request }) => { dismissed = await request.json(); return ok({ dismissed: true }); }),
    );
    renderS4(<NextActionCard personId="p1" name="Ọláyínká Adébáyọ̀" />);
    const card = await screen.findByTestId('next-best-action');
    expect(within(card).getByText('Next best action')).toBeInTheDocument();
    expect(within(card).getByText('Keep your promise from the call')).toBeInTheDocument();
    expect(within(card).getByText(/I will send the revised list by 17:00\./)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Draft the message' })).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(dismissed).toEqual({ key: 'promise:c1' }));
    await waitFor(() => expect(screen.queryByTestId('next-best-action')).toBeNull());
  });

  it('words an overdue invoice and a reply owed from their facts', async () => {
    server.use(http.get('*/contacts/p1/next-best-action', () => ok({ ai: false, suggestion: { key: 'invoice_overdue:i1', rule: 'invoice_overdue', channel: null, params: { number: 'INV-7741', dueDate: '2026-12-05', amountMinor: '125000000', currency: 'NGN' } } })));
    const { unmount } = renderS4(<NextActionCard personId="p1" name="Ola Ade" />);
    expect(await screen.findByText('Chase invoice INV-7741')).toBeInTheDocument();
    expect(screen.getByText(/1,250,000.*was due on 5 Dec|1,250,000.*was due on Dec 5/)).toBeInTheDocument();
    unmount();
    server.use(http.get('*/contacts/p1/next-best-action', () => ok({ ai: false, suggestion: { key: 'reply_owed:v1:x', rule: 'reply_owed', channel: 'WHATSAPP', params: { channel: 'WHATSAPP', at: new Date(Date.now() - 3_600_000).toISOString(), preview: null, minutesLeft: 23 * 60 } } })));
    renderS4(<NextActionCard personId="p1" name="Ola Ade" />);
    expect(await screen.findByText('Reply to Ola on WhatsApp')).toBeInTheDocument();
    expect(screen.getByText(/window is open for 23h 00m/)).toBeInTheDocument();
  });

  it('is absent when there is nothing to suggest', async () => {
    server.use(http.get('*/contacts/p1/next-best-action', () => ok({ suggestion: null, ai: false })));
    renderS4(<NextActionCard personId="p1" name="Ola" />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('next-best-action')).toBeNull();
  });

  it('tries the suggested channel first and formats elapsed time', () => {
    expect(modesFor({ channel: 'SMS' })).toEqual(['sms', 'whatsapp', 'sms', 'email', 'note']);
    expect(modesFor({ channel: null })[0]).toBe('whatsapp');
    expect(agoLabel('2026-11-29T08:20:00Z', Date.parse('2026-11-29T12:00:00Z'))).toBe('3h 40m');
    expect(agoLabel('2026-11-29T11:59:30Z', Date.parse('2026-11-29T12:00:00Z'))).toBe('1m');
  });
});

describe('ContactAside', () => {
  const meta = (apiName: string, label: string, fields: object[]) => ({ id: `o-${apiName}`, apiName, labelSingular: label, labelPlural: `${label}s`, icon: null, isActive: true, isSystem: true, isCustom: false, labelIdentifierField: 'name', fields });
  const serve = (rows: { deals: object[]; tickets: object[]; invoices: object[] }) => {
    server.use(
      http.get('*/metadata/objects', () => ok([
        meta('opportunity', 'Deal', [{ id: 'f1', objectId: 'o', apiName: 'stage', label: 'Stage', type: 'SELECT', isActive: true, position: 1, options: [{ value: 'PROPOSAL', label: 'Proposal' }] }]),
        meta('ticket', 'Ticket', [{ id: 'f2', objectId: 'o', apiName: 'status', label: 'Status', type: 'SELECT', isActive: true, position: 1, options: [{ value: 'open', label: 'Open' }] }]),
      ])),
      http.post('*/records/opportunity/query', () => ok(rows.deals)),
      http.post('*/records/ticket/query', () => ok(rows.tickets)),
      http.post('*/records/invoice/query', () => ok(rows.invoices)),
      http.get('*/members/directory', () => ok([{ id: 'mem-1', name: 'Ngozi Eze', email: 'n@x.ng' }])),
      http.get('*/contacts/p1/payments', () => ok([payment()])),
      http.get('*/contacts/p1/next-best-action', () => ok({ suggestion: null, ai: false })),
      http.get('*/ai/status', () => ok({ configured: false, isAdmin: false, creditsExhausted: false, credits: null })),
      http.get('*/consent/people/p1', () => ok({ standing: [], ledger: [] })),
    );
  };

  it('shows deals, tickets and invoices in the designed row format', async () => {
    serve({
      deals: [{ id: 'd1', name: 'Outlet ordering', stage: 'PROPOSAL', closeDate: '2026-12-19', amount: { amountMinor: '1850000000', currencyCode: 'NGN' } }, { id: 'd2', name: 'Won deal', stage: 'WON' }],
      tickets: [{ id: 't1', number: 20377, subject: 'invoice query', status: 'open', assigneeId: 'mem-1', resolutionDueAt: new Date(Date.now() + 3 * 3_600_000 + 60_000).toISOString() }],
      invoices: [{ id: 'i1', invoiceNumber: 'INV-7720', status: 'PAID', total: { amountMinor: '45000000', currencyCode: 'NGN' } }, { id: 'i2', invoiceNumber: 'INV-7741', status: 'ISSUED', dueDate: '2099-12-05', balanceDue: { amountMinor: '125000000', currencyCode: 'NGN' } }],
    });
    renderS4(<ContactAside personId="p1" name="Ola" />);
    const deals = within(await screen.findByTestId('block-Deals'));
    expect(deals.getByText('Outlet ordering')).toBeInTheDocument();
    expect(deals.queryByText('Won deal')).toBeNull();
    expect(deals.getByText(/Proposal · closes/)).toBeInTheDocument();
    expect(deals.getByText('₦18,500,000')).toBeInTheDocument();
    const tickets = within(await screen.findByTestId('block-Tickets'));
    expect(tickets.getByText('TK-20377 · invoice query')).toBeInTheDocument();
    expect(tickets.getByText('Open · Ngozi Eze')).toBeInTheDocument();
    expect(tickets.getByText('3h left')).toBeInTheDocument();
    const invoices = within(await screen.findByTestId('block-Invoices'));
    expect(invoices.getByText('INV-7720')).toBeInTheDocument();
    expect(invoices.getByText(/Paid .*(Nov 28|28 Nov)/)).toBeInTheDocument();
    expect(invoices.getByText('₦450,000.00')).toBeInTheDocument();
    expect(invoices.getByText('₦1,250,000.00')).toBeInTheDocument();
    for (const b of [deals, tickets, invoices]) expect(b.getByRole('link', { name: 'View all' })).toBeInTheDocument();
    expect(screen.queryByText('Show empty sections')).toBeNull();
  });

  it('hides empty relations until "Show empty sections"', async () => {
    serve({ deals: [], tickets: [], invoices: [{ id: 'i1', invoiceNumber: 'INV-1', status: 'PAID', total: { amountMinor: '100', currencyCode: 'NGN' } }] });
    renderS4(<ContactAside personId="p1" name="Ola" />);
    await screen.findByTestId('block-Invoices');
    expect(screen.queryByTestId('block-Deals')).toBeNull();
    expect(screen.queryByTestId('block-Tickets')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show empty sections' }));
    expect(screen.getByTestId('block-Deals')).toBeInTheDocument();
    expect(screen.getByTestId('block-Tickets')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hide empty sections' }));
    expect(screen.queryByTestId('block-Deals')).toBeNull();
  });

  it('keeps only open deals and tickets, tightest first', () => {
    expect(openDeals([{ id: 'a', stage: 'WON' }, { id: 'b', stage: 'PROPOSAL', closeDate: '2026-12-19' }, { id: 'c', stage: 'NEGOTIATION', closeDate: '2026-12-12' }]).map((d) => d.id)).toEqual(['c', 'b']);
    expect(openTickets([{ id: 'a', status: 'closed' }, { id: 'b', status: 'open', resolutionDueAt: '2026-12-02' }, { id: 'c', status: 'new', resolutionDueAt: '2026-12-01' }]).map((d) => d.id)).toEqual(['c', 'b']);
  });
});

describe('ContactDetails', () => {
  const fld = (apiName: string, type: string, label: string, position: number): FieldMetadata => ({ id: apiName, objectId: 'o', apiName, label, type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position } as FieldMetadata);
  const objectMeta = { id: 'o', apiName: 'person', labelSingular: 'Contact', labelPlural: 'Contacts', icon: null, isActive: true, isSystem: true, isCustom: false, labelIdentifierField: 'name', fields: [fld('name', 'FULL_NAME', 'Name', 1), fld('jobTitle', 'TEXT', 'Job title', 2), fld('phones', 'PHONES', 'Phones', 3), fld('address', 'ADDRESS', 'Address', 4)] };
  const record = {
    id: 'p1', name: { firstName: 'Ola', lastName: 'Ade' }, jobTitle: 'Head of Procurement', phones: { primaryPhoneNumber: '+2348065550190', primaryPhoneCountryCode: 'NG' }, emails: { primaryEmail: 'olayinka@adebayosons.ng', additionalEmails: [] },
    address: { street1: '14 Allen Avenue, Ikeja', city: 'Lagos', lga: 'Ikeja LGA', landmark: 'opposite the Mobil filling station' }, createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-02T10:00:00Z',
  };

  it('has Contact, Addresses, Commercial and System but no Identity section, with locks on calculated values', async () => {
    server.use(http.get('*/contacts/p1/profile', () => ok({ vip: true, customerSince: '2019-01-01', dnd: false, language: 'yo', languageSource: 'field', carrier: 'MTN', preferredChannel: { channel: 'WHATSAPP', hour: 14 }, lifetimeValue: [{ currency: 'NGN', amountMinor: '6240000000' }], paymentTermsDays: 30 })));
    renderS4(<ContactDetails objectMeta={objectMeta as never} recordId="p1" record={record as never} layoutName="Contact, Sales" />);
    await screen.findByText('Lifetime value');
    const headings = screen.getAllByRole('button', { expanded: true }).concat(screen.getAllByRole('button', { expanded: false })).map((b) => b.textContent?.trim()).filter(Boolean);
    expect(headings).toEqual(expect.arrayContaining(['Contact', 'Addresses', 'Commercial', 'System']));
    expect(screen.queryByText(/identity/i)).toBeNull();
    expect(screen.queryByText(/NIN|BVN/)).toBeNull();
    expect(screen.getByText(/\+234 806 555 0190/)).toBeInTheDocument();
    expect(screen.getByText('MTN')).toBeInTheDocument();
    expect(screen.getByText('olayinka@adebayosons.ng')).toBeInTheDocument();
    expect(screen.getByText(/WhatsApp, usually around 14:00/)).toBeInTheDocument();
    expect(screen.getByText('Yorùbá')).toBeInTheDocument();
    expect(screen.getByText('Primary')).toBeInTheDocument();
    expect(screen.getByText(/opposite the Mobil filling station/)).toBeInTheDocument();
    expect(screen.getByText('₦62,400,000.00')).toBeInTheDocument();
    expect(screen.getByText('30 days')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: /Calculated from paid invoices|Taken from the latest invoice/ })).toHaveLength(2);
    expect(screen.getByTestId('layout-chip')).toHaveTextContent('Layout · Contact, Sales');
  });

  it('leaves out Commercial and the rows it has nothing for', async () => {
    server.use(http.get('*/contacts/p1/profile', () => ok({ vip: false, customerSince: null, dnd: false, language: null, languageSource: null, carrier: null, preferredChannel: null, lifetimeValue: [], paymentTermsDays: null })));
    renderS4(<ContactDetails objectMeta={objectMeta as never} recordId="p1" record={{ ...record, address: null } as never} layoutName={null} />);
    await screen.findByText('Mobile');
    expect(screen.queryByText('Commercial')).toBeNull();
    expect(screen.queryByText('Preferred channel')).toBeNull();
    expect(screen.queryByText('Language')).toBeNull();
    expect(screen.getByText('No address yet.')).toBeInTheDocument();
    expect(screen.getByTestId('layout-chip')).toHaveTextContent('Layout · Default');
  });

  it('formats Nigerian numbers and keeps others as typed', () => {
    expect(formatMobile({ primaryPhoneNumber: '08065550190', primaryPhoneCountryCode: 'NG' })).toBe('+234 806 555 0190');
    expect(formatMobile({ primaryPhoneNumber: '+2348065550190' })).toBe('+234 806 555 0190');
    expect(formatMobile({ primaryPhoneNumber: '+233 24 123 4567' })).toBe('+233 24 123 4567');
    expect(formatMobile(null)).toBeNull();
  });
});

describe('composer on the contact page', () => {
  const fields = [{ id: 'e', objectId: 'o', apiName: 'emails', label: 'Emails', type: 'EMAILS', isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 1 }] as FieldMetadata[];
  const mount = () => {
    server.use(
      http.get('*/connected-accounts', () => ok([])),
      http.get('*/inbox/contacts/p1/thread', () => ok({ conversations: [{ id: 'c1', channel: 'WHATSAPP', status: 'OPEN', lastInboundAt: new Date(Date.now() - 3_600_000).toISOString() }] })),
      http.get('*/contacts/p1/conversations', () => ok([])),
      http.get('*/inbox/canned', () => ok([])),
      http.get('*/ai/status', () => ok({ configured: false, isAdmin: false, creditsExhausted: false, credits: null })),
      http.get('*/metadata/objects', () => ok([])),
    );
    renderS4(<Composer object="person" recordId="p1" record={{ id: 'p1' }} fields={fields} recordLabel="Ola" />);
  };

  it('draws the four designed tabs, the window pill and the toolbar, starting on WhatsApp', async () => {
    mount();
    await screen.findByTestId('wa-window');
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['WhatsApp', 'SMS', 'Email', 'Note']);
    expect(screen.getByRole('tab', { name: 'WhatsApp' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('wa-window')).toHaveTextContent(/Window open · 22h 5\dm|Window open · 23h 0\dm/);
    for (const name of ['Attach a file', 'Templates', 'Payment link']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Draft reply/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Send/ })).toBeInTheDocument();
  });

  it('puts Log call and Task behind the overflow', async () => {
    mount();
    await screen.findByTestId('wa-window');
    await userEvent.click(screen.getByRole('button', { name: 'More ways to log' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Task' }));
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['WhatsApp', 'SMS', 'Email', 'Note', 'Task']);
    expect(screen.getByRole('tab', { name: 'Task' })).toHaveAttribute('aria-selected', 'true');
  });

  it('knows which tabs to draw', () => {
    expect(MAIN_TABS).toEqual(['whatsapp', 'sms', 'email', 'note']);
    expect(OVERFLOW_MODES).toEqual(['call', 'task']);
    expect(visibleTabs('note')).toEqual(MAIN_TABS);
    expect(visibleTabs('call')).toEqual([...MAIN_TABS, 'call']);
  });
});

describe('contact header summary', () => {
  const f = (apiName: string, type: string, position: number) => ({ id: apiName, objectId: 'o', apiName, label: apiName, type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position } as FieldMetadata);
  it('leaves the language and address out of the one-line summary on the contact page', () => {
    const meta = { labelIdentifierField: 'name', fields: [f('name', 'FULL_NAME', 0), f('jobTitle', 'TEXT', 1), f('preferredLanguage', 'SELECT', 2), f('address', 'ADDRESS', 3), f('city', 'TEXT', 4)] };
    const rec = { id: 'p1', jobTitle: 'Head', preferredLanguage: 'yo', address: { street1: 'x' }, city: 'Lagos' };
    expect(summaryFields(meta, rec, 5, true).map((x) => x.apiName)).toEqual(['jobTitle', 'city']);
    expect(summaryFields(meta, rec, 5, false).map((x) => x.apiName)).toContain('preferredLanguage');
  });
});

