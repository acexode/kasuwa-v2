import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { otherTargets } from '@/features/activities/linked-chips';
import { entryCategory } from '@/features/activities/timeline-widget';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { server } from '@/test/msw';
import { Composer, toDoc, windowMinutesLeft } from './composer';
import { splitEvents } from './calendar-view';
import { groupThreads } from './email-view';
import { groupFacts, parseSectionConfig, readOnlyReason, sectionKeyOf } from './facts';
import { primaryActionFor } from './record-actions-bar';
import { summaryFields } from './record-header';
import { renderS4 } from './test-utils';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const fld = (apiName: string, type: FieldMetadata['type'], position = 0, extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: apiName, objectId: 'o', apiName, label: apiName, type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position, ...extra,
});

describe('facts grouping', () => {
  const titles = { about: 'About', contact: 'Contact', commercial: 'Commercial' };
  it('sorts fields into About, Contact and Commercial and drops empty sections', () => {
    const fields = [fld('jobTitle', 'TEXT'), fld('phones', 'PHONES'), fld('ltv', 'CURRENCY'), fld('city', 'TEXT')];
    expect(groupFacts(fields, titles).map((g) => [g.title, g.fields.map((f) => f.apiName)])).toEqual([
      ['About', ['jobTitle', 'city']], ['Contact', ['phones']], ['Commercial', ['ltv']],
    ]);
    expect(groupFacts([fld('a', 'TEXT')], titles).map((g) => g.title)).toEqual(['About']);
  });
  it('lets the admin config set order and names', () => {
    const fields = [fld('a', 'TEXT'), fld('b', 'TEXT'), fld('c', 'PHONES')];
    const cfg = parseSectionConfig([{ title: 'Deal', fields: ['c', 'zzz'] }, { title: 'Rest', fields: ['b', 'a'] }]);
    expect(groupFacts(fields, titles, cfg).map((g) => [g.title, g.fields.map((f) => f.apiName)])).toEqual([['Deal', ['c']], ['Rest', ['b', 'a']]]);
    expect(parseSectionConfig('nope')).toBeNull();
  });
  it('classifies money-named numbers and read-only reasons', () => {
    expect(sectionKeyOf({ type: 'NUMBER', apiName: 'creditLimit' })).toBe('commercial');
    expect(sectionKeyOf({ type: 'NUMBER', apiName: 'employees' })).toBe('about');
    expect(readOnlyReason({ type: 'FORMULA', isSystem: false, apiName: 'x' })).toBe('calculated');
    expect(readOnlyReason({ type: 'TEXT', isSystem: true, apiName: 'x' })).toBe('system');
    expect(readOnlyReason({ type: 'TEXT', isSystem: false, apiName: 'x' })).toBeNull();
  });
});

describe('pure helpers', () => {
  it('computes the WhatsApp window left', () => {
    const now = Date.parse('2026-06-01T12:00:00Z');
    expect(windowMinutesLeft('2026-06-01T11:00:00Z', now)).toBe(23 * 60);
    expect(windowMinutesLeft('2026-05-30T11:00:00Z', now)).toBe(0);
    expect(windowMinutesLeft(null, now)).toBe(0);
  });
  it('builds a rich doc from lines', () => {
    expect(toDoc('a\n\nb').content).toHaveLength(3);
  });
  it('splits events into upcoming and past', () => {
    const now = Date.parse('2026-06-01T12:00:00Z');
    const ev = (id: string, s: string, e: string) => ({ id, starts_at: s, ends_at: e });
    const r = splitEvents([ev('p', '2026-05-01T10:00:00Z', '2026-05-01T11:00:00Z'), ev('u2', '2026-06-09T10:00:00Z', '2026-06-09T11:00:00Z'), ev('u1', '2026-06-02T10:00:00Z', '2026-06-02T11:00:00Z')], now);
    expect(r.upcoming.map((e) => e.id)).toEqual(['u1', 'u2']);
    expect(r.past.map((e) => e.id)).toEqual(['p']);
  });
  it('groups messages into threads, newest first', () => {
    const m = (id: string, threadId: string, sentAt: string, isRead = true) => ({ id, threadId, sentAt, from: 'a@x', isRead, hasAttachments: false, direction: 'incoming', visibility: 'share_everything', subject: threadId, participants: [] }) as never;
    const t = groupThreads([m('1', 'A', '2026-01-01T00:00:00Z'), m('2', 'B', '2026-01-03T00:00:00Z', false), m('3', 'A', '2026-01-02T00:00:00Z')]);
    expect(t.map((x) => [x.id, x.messages.length, x.unread])).toEqual([['B', 1, true], ['A', 2, false]]);
  });
  it('files timeline entries under the filter chips', () => {
    expect(entryCategory('company.updated')).toBe('changes');
    expect(entryCategory('email.received')).toBe('conversations');
    expect(entryCategory('call.updated')).toBe('calls');
    expect(entryCategory('linked-note.created')).toBe('notes');
    expect(entryCategory('comment.added')).toBe('comments');
  });
  it('lists the other records a note is linked to', () => {
    const here = { object: 'company', id: 'c1' };
    expect(otherTargets([here, { object: 'person', id: 'p1' }], here)).toEqual([{ object: 'person', id: 'p1' }]);
  });
  it('picks summary fields and the primary action', () => {
    const meta = { labelIdentifierField: 'name', fields: [fld('name', 'FULL_NAME'), fld('jobTitle', 'TEXT', 1), fld('notes', 'RICH_TEXT', 2), fld('city', 'TEXT', 3), fld('sys', 'TEXT', 4, { isSystem: true })] };
    const rec = { id: 'x', name: 'A', jobTitle: 'Head', notes: 'long', city: '', sys: 'y' } as RecordRow;
    expect(summaryFields(meta, rec).map((f) => f.apiName)).toEqual(['jobTitle']);
    expect(primaryActionFor('person')?.key).toBe('whatsapp');
    expect(primaryActionFor('widget')).toBeNull();
  });
  it('leaves phones and emails out of the page header summary (they live in Details)', () => {
    const meta = { labelIdentifierField: 'name', fields: [fld('name', 'FULL_NAME'), fld('emails', 'EMAILS', 1), fld('phones', 'PHONES', 2), fld('jobTitle', 'TEXT', 3)] };
    const rec = { id: 'x', name: 'A', emails: { primaryEmail: 'a@b.ng', additionalEmails: [] }, phones: { primaryPhoneNumber: '+234', additionalPhones: [] }, jobTitle: 'Head' } as unknown as RecordRow;
    expect(summaryFields(meta, rec, 5).map((f) => f.apiName)).toEqual(['emails', 'phones', 'jobTitle']);
    expect(summaryFields(meta, rec, 5, true).map((f) => f.apiName)).toEqual(['jobTitle']);
  });
});

describe('Composer', () => {
  const fields = [fld('emails', 'EMAILS')];
  const mount = (object = 'company') => {
    const posted: { url: string; body: unknown }[] = [];
    server.use(
      http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
      http.get('/api/v1/connected-accounts', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/inbox/contacts/rec-1/thread', () => HttpResponse.json({ data: { conversations: [] } })),
      http.get('/api/v1/metadata/objects', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/notes', async ({ request }) => { posted.push({ url: 'notes', body: await request.json() }); return HttpResponse.json({ data: { id: 'n1' } }, { status: 201 }); }),
      http.post('/api/v1/tasks', async ({ request }) => { posted.push({ url: 'tasks', body: await request.json() }); return HttpResponse.json({ data: { id: 't1' } }, { status: 201 }); }),
    );
    renderS4(<Composer object={object} recordId="rec-1" record={{ id: 'rec-1' }} fields={fields} recordLabel="Acme" />);
    return posted;
  };

  it('saves a note linked to the record it was written on', async () => {
    const posted = mount();
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Budget sign-off is with the MD');
    await userEvent.click(screen.getByRole('button', { name: /^Save note/ }));
    await waitFor(() => expect(posted).toHaveLength(1));
    const body = posted[0]!.body as { targets: unknown[]; body: { content: unknown[] } };
    expect(body.targets).toEqual([{ object: 'company', id: 'rec-1' }]);
    expect(body.body.content).toHaveLength(1);
  });

  it('adds a task from the Task mode', async () => {
    const posted = mount();
    await userEvent.click(screen.getByRole('tab', { name: 'Task' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Task' }), 'Call back Friday');
    await userEvent.click(screen.getByRole('button', { name: /^Add task/ }));
    await waitFor(() => expect(posted.map((p) => p.url)).toEqual(['tasks']));
    expect((posted[0]!.body as { title: string }).title).toBe('Call back Friday');
  });

  it('disables channels it cannot send on, with the reason', async () => {
    mount('company');
    const tabs = screen.getAllByRole('tab');
    // The designed order: WhatsApp, SMS, Email, Note first, then the rest.
    expect(tabs.map((t) => t.textContent)).toEqual(['WhatsApp', 'SMS', 'Email', 'Note', 'Log call', 'Task']);
    for (const name of ['WhatsApp', 'SMS', 'Log call']) expect(within(screen.getByRole('tablist')).getByRole('tab', { name })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('tab', { name: 'Note' })).not.toHaveAttribute('aria-disabled');
  });
});
