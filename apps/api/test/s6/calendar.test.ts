import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { row, rows } from '../../src/core/db/db.service';
import { createHarness, type TenantFixture } from '../support/harness';
import { BookingService, SlotUnavailableError } from '../../src/modules/calendar/booking.service';
import { CalendarDriverFactory, CalendarService } from '../../src/modules/calendar/calendar.service';
import { CalDavDriver, GoogleCalendarDriver, GraphCalendarDriver, buildIcs, parseIcs } from '../../src/modules/calendar/drivers';
import { LogMailer } from '../../src/modules/messaging/mailer/mailer';
import type { FetchFn } from '../../src/modules/messaging/sync/http';

const h = createHarness();
const mailer = new LogMailer();
const calFactory = new CalendarDriverFactory(h.accounts);
const cal = new CalendarService(h.db, h.accounts, calFactory, h.participants, mailer);
const booking = new BookingService(h.db, h.participants, mailer);
let t: TenantFixture;

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const fetchWith = (routes: [string, string, (body?: string) => Response][]): { fn: FetchFn; calls: { method: string; url: string; body?: string }[] } => {
  const calls: { method: string; url: string; body?: string }[] = [];
  return {
    calls,
    fn: async (url, init) => {
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? init.body : undefined;
      calls.push({ method, url, body });
      const hit = routes.find(([m, u]) => m === method && url.includes(u));
      if (!hit) throw new Error(`Unmocked ${method} ${url}`);
      return hit[2](body);
    },
  };
};

beforeAll(async () => {
  t = await h.tenant('cal');
});
afterAll(() => h.db.onApplicationShutdown());

async function googleChannel(policy = 'as_participant_and_organizer', excludePrivate = true) {
  const acct = await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into connected_account (tenant_id, owner_member_id, provider, handle, access_token_enc, token_expires_at) values (${t.tenantId}, ${t.memberId}, 'google', ${`g${Math.random().toString(36).slice(2)}@my.io`}, ${h.box.encrypt('tok')}, now() + interval '1 hour') returning id`));
  const ch = await h.q(t, (tx) => row<{ id: string; handle: string }>(tx, sql`insert into calendar_channel (tenant_id, connected_account_id, handle, contact_auto_creation, exclude_private) select ${t.tenantId}, id, handle, ${policy}, ${excludePrivate} from connected_account where id = ${acct!.id} returning id, handle`));
  return ch!;
}

describe('calendar drivers (fixtures)', () => {
  it('maps Google events: RSVP, conference link, private, recurrence, cancelled; resets on 410', async () => {
    const items = [
      { id: 'e1', iCalUID: 'u1@g', summary: 'Kickoff', start: { dateTime: '2026-12-01T10:00:00Z' }, end: { dateTime: '2026-12-01T11:00:00Z' }, hangoutLink: 'https://meet.google.com/abc', recurrence: ['RRULE:FREQ=WEEKLY;COUNT=4'], organizer: { email: 'Boss@x.com' },
        attendees: [{ email: 'Ada@acme.com', displayName: 'Ada', responseStatus: 'tentative' }, { email: 'me@my.io', responseStatus: 'accepted' }] },
      { id: 'e2', summary: 'Dentist', visibility: 'private', start: { date: '2026-12-02' }, end: { date: '2026-12-03' } },
      { id: 'e3', status: 'cancelled' },
    ];
    const { fn } = fetchWith([['GET', '/events?', () => json({ items, nextSyncToken: 'S2' })]]);
    const r = await new GoogleCalendarDriver(async () => 't', fn).list(null, 100);
    expect(r.cursor).toBe('S2');
    expect(r.events[0]).toMatchObject({ title: 'Kickoff', conferenceUrl: 'https://meet.google.com/abc', recurrence: 'FREQ=WEEKLY;COUNT=4', organizerEmail: 'boss@x.com' });
    expect(r.events[0]!.participants.find((p) => p.email === 'ada@acme.com')).toMatchObject({ response: 'tentative', name: 'Ada' });
    expect(r.events[1]).toMatchObject({ isPrivate: true, isAllDay: true });
    expect(r.events[2]).toMatchObject({ isCanceled: true });
    const gone = fetchWith([['GET', '/events?', () => json({}, 410)]]);
    expect(await new GoogleCalendarDriver(async () => 't', gone.fn).list('old', 10)).toMatchObject({ resetRequired: true });
  });

  it('creates Google events with attendees, recurrence and a Meet request', async () => {
    const { fn, calls } = fetchWith([['POST', '/events?', () => json({ id: 'new1', iCalUID: 'n@g', hangoutLink: 'https://meet.google.com/zzz' })]]);
    const c = await new GoogleCalendarDriver(async () => 't', fn).create({ title: 'Sync', startsAt: new Date('2026-12-03T09:00:00Z'), endsAt: new Date('2026-12-03T09:30:00Z'), attendees: [{ email: 'a@b.com' }], recurrence: 'FREQ=DAILY;COUNT=2', conference: true, organizerEmail: 'me@my.io' });
    expect(c.conferenceUrl).toBe('https://meet.google.com/zzz');
    const body = JSON.parse(calls[0]!.body!);
    expect(body.recurrence).toEqual(['RRULE:FREQ=DAILY;COUNT=2']);
    expect(body.conferenceData.createRequest.conferenceSolutionKey.type).toBe('hangoutsMeet');
    expect(calls[0]!.url).toContain('sendUpdates=all');
  });

  it('maps Graph events (delta, UTC, Teams link, response status, private)', async () => {
    const { fn } = fetchWith([['GET', '/me/calendarView/delta', () => json({ value: [
      { id: 'm1', iCalUId: 'u@m', subject: 'Review', start: { dateTime: '2026-12-01T10:00:00.0000000' }, end: { dateTime: '2026-12-01T11:00:00.0000000' }, onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/x' }, organizer: { emailAddress: { address: 'host@corp.com' } },
        attendees: [{ emailAddress: { address: 'ada@acme.com', name: 'Ada' }, status: { response: 'declined' } }], recurrence: { pattern: { type: 'weekly', interval: 2 }, range: { type: 'numbered', numberOfOccurrences: 5 } } },
      { id: 'm2', subject: 'Private', sensitivity: 'private', start: { dateTime: '2026-12-01T12:00:00' }, end: { dateTime: '2026-12-01T13:00:00' } },
      { id: 'm3', '@removed': { reason: 'deleted' } },
    ], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=D2' })]]);
    const r = await new GraphCalendarDriver(async () => 't', fn).list(null, 100);
    expect(r.cursor).toContain('D2');
    expect(r.events[0]).toMatchObject({ conferenceUrl: 'https://teams.microsoft.com/l/x', recurrence: 'FREQ=WEEKLY;INTERVAL=2;COUNT=5' });
    expect(r.events[0]!.startsAt.toISOString()).toBe('2026-12-01T10:00:00.000Z');
    expect(r.events[0]!.participants.map((p) => `${p.email}:${p.response}`)).toEqual(['host@corp.com:accepted', 'ada@acme.com:declined']);
    expect(r.events[1]!.isPrivate).toBe(true);
    expect(r.events[2]!.isCanceled).toBe(true);
  });

  it('builds and parses iCalendar round-trip (attendees, rsvp, recurrence, conference)', () => {
    const ics = buildIcs({ uid: 'x1@kasuwa', title: 'Plan; "review", ok', startsAt: new Date('2026-12-05T09:00:00Z'), endsAt: new Date('2026-12-05T10:00:00Z'), attendees: [{ email: 'a@b.com', name: 'A B' }], recurrence: 'FREQ=WEEKLY;COUNT=3', organizerEmail: 'me@my.io', conferenceUrl: 'https://zoom.us/j/1' });
    const [e] = parseIcs(ics, '/cal/x1.ics');
    expect(e).toMatchObject({ icalUid: 'x1@kasuwa', title: 'Plan; "review", ok', recurrence: 'FREQ=WEEKLY;COUNT=3', organizerEmail: 'me@my.io', conferenceUrl: 'https://zoom.us/j/1' });
    expect(e!.startsAt.toISOString()).toBe('2026-12-05T09:00:00.000Z');
    expect(e!.participants.map((p) => `${p.email}:${p.response}:${p.isOrganizer}`)).toEqual(['me@my.io:accepted:true', 'a@b.com:needs_action:false']);
  });
});

describe('CalDAV against an in-process server', () => {
  let server: Server;
  let url: string;
  const store = new Map<string, string>();
  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.headers.authorization !== `Basic ${Buffer.from('u:p').toString('base64')}`) { res.writeHead(401).end(); return; }
        if (req.method === 'PUT') { store.set(req.url!, Buffer.concat(chunks).toString()); res.writeHead(201).end(); return; }
        if (req.method === 'DELETE') { store.delete(req.url!); res.writeHead(204).end(); return; }
        if (req.method === 'REPORT') {
          const body = [...store.entries()].map(([href, ics]) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><c:calendar-data>${ics.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</c:calendar-data></d:prop></d:propstat></d:response>`).join('');
          res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${body}</d:multistatus>`);
          return;
        }
        res.writeHead(405).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/cal/me/`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('creates (PUT), lists (REPORT) and cancels (DELETE) events', async () => {
    const d = new CalDavDriver({ url, user: 'u', pass: 'p' });
    const created = await d.create({ title: 'Lunch', startsAt: new Date(Date.now() + 86400000), endsAt: new Date(Date.now() + 90000000), attendees: [{ email: 'x@y.com' }], organizerEmail: 'me@my.io' });
    expect(created.externalId).toMatch(/^\/cal\/me\/.+\.ics$/);
    const listed = await d.list(null, 100);
    expect(listed.events).toHaveLength(1);
    expect(listed.events[0]).toMatchObject({ title: 'Lunch', externalId: created.externalId });
    await d.cancel(created.externalId);
    expect((await d.list(null, 100)).events).toHaveLength(0);
    await expect(new CalDavDriver({ url, user: 'u', pass: 'bad' }).list(null, 10)).rejects.toMatchObject({ status: 401 });
  });
});

describe('calendar sync and CRM events', () => {
  it('syncs events, matches participants, applies contact policy and excludes private events', async () => {
    const ch = await googleChannel('as_participant_and_organizer', true);
    const person = await h.q(t, (tx) => row<{ id: string }>(tx, sql`insert into person (tenant_id, name, emails) values (${t.tenantId}, '{"firstName":"Known"}', '{"primaryEmail":"known@acme.com","additionalEmails":[]}') returning id`));
    const { fn } = fetchWith([['GET', '/events?', () => json({ items: [
      { id: 's1', summary: 'Board', start: { dateTime: '2026-12-10T10:00:00Z' }, end: { dateTime: '2026-12-10T11:00:00Z' }, organizer: { email: ch.handle }, attendees: [{ email: 'known@acme.com', responseStatus: 'accepted' }, { email: 'new.person@fresh.io', displayName: 'New Person', responseStatus: 'needs_action' }] },
      { id: 's2', summary: 'Secret', visibility: 'private', start: { dateTime: '2026-12-10T12:00:00Z' }, end: { dateTime: '2026-12-10T13:00:00Z' } },
    ], nextSyncToken: 'T1' })]]);
    calFactory.fetchFn = fn;
    const r = await cal.syncChannel(t.ctx, ch.id);
    expect(r).toMatchObject({ status: 'synced', upserted: 1, skippedPrivate: 1 });
    expect(await h.q(t, (tx) => rows(tx, sql`select 1 from calendar_event where title = 'Secret'`))).toHaveLength(0);
    const created = await h.q(t, (tx) => row<{ company: string }>(tx, sql`select c.name as company from person p join company c on c.id = p.company_id where p.emails->>'primaryEmail' = 'new.person@fresh.io'`));
    expect(created!.company).toBe('Fresh');
    const evs = await cal.forRecord(t.ctx, 'person', person!.id);
    expect(evs).toHaveLength(1);
    expect(evs[0]!.participants.find((p) => p.email === 'known@acme.com')).toMatchObject({ response: 'accepted', personId: person!.id });
    const tl = await h.q(t, (tx) => rows(tx, sql`select 1 from timeline_activity where name = 'calendar_event.linked' and target_id = ${person!.id}`));
    expect(tl).toHaveLength(1);
    // re-sync is idempotent (cursor stored)
    expect((await cal.syncChannel(t.ctx, ch.id)).status).toBe('synced');
    expect(await h.q(t, (tx) => rows(tx, sql`select 1 from calendar_event where external_id = 's1'`))).toHaveLength(1);
    // policy "none" creates no contacts
    const ch2 = await googleChannel('none');
    const { fn: fn2 } = fetchWith([['GET', '/events?', () => json({ items: [{ id: 'n1', summary: 'X', start: { dateTime: '2026-12-11T10:00:00Z' }, end: { dateTime: '2026-12-11T11:00:00Z' }, attendees: [{ email: 'nobody@nowhere.io' }] }], nextSyncToken: 'T' })]]);
    calFactory.fetchFn = fn2;
    await cal.syncChannel(t.ctx, ch2.id);
    expect(await h.q(t, (tx) => rows(tx, sql`select 1 from person where emails->>'primaryEmail' = 'nobody@nowhere.io'`))).toHaveLength(0);
    const mine = await cal.mine(t.ctx, new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'));
    expect(mine.map((e) => e.title)).toEqual(expect.arrayContaining(['Board', 'X']));
  });

  it('creates an event through Google (provider sends invites) and through no calendar (iTIP mail)', async () => {
    const ch = await googleChannel();
    const { fn, calls } = fetchWith([['POST', '/events?', () => json({ id: 'crm1', iCalUID: 'crm1@g', hangoutLink: 'https://meet.google.com/q' })]]);
    calFactory.fetchFn = fn;
    const a = await cal.createEvent(t.ctx, { calendarChannelId: ch.id, title: 'Demo', startsAt: new Date('2026-12-15T10:00:00Z'), endsAt: new Date('2026-12-15T10:30:00Z'), attendees: [{ email: 'lead@prospect.com', name: 'Lead' }], conference: true, recurrence: 'FREQ=WEEKLY;COUNT=2' });
    expect(a).toMatchObject({ invitations: 'provider', conferenceUrl: 'https://meet.google.com/q' });
    expect(calls).toHaveLength(1);
    mailer.sent.length = 0;
    const b = await cal.createEvent(t.ctx, { title: 'Local', startsAt: new Date('2026-12-16T10:00:00Z'), endsAt: new Date('2026-12-16T11:00:00Z'), attendees: [{ email: 'a@b.com' }], organizerEmail: 'me@my.io' });
    expect(b.invitations).toBe('sent');
    expect(mailer.sent).toHaveLength(1);
    expect(String(mailer.sent[0]!.attachments![0]!.content)).toContain('METHOD:REQUEST');
    await cal.cancelEvent(t.ctx, b.id);
    expect(String(mailer.sent[1]!.attachments![0]!.content)).toContain('METHOD:CANCEL');
    // Without an explicit organiser the creator is the organiser (not the first attendee).
    const mine2 = await cal.createEvent(t.ctx, { title: 'Own', startsAt: new Date('2026-12-17T10:00:00Z'), endsAt: new Date('2026-12-17T11:00:00Z'), attendees: [{ email: 'someone@else.com' }] });
    const own = (await cal.mine(t.ctx, new Date('2026-12-17T00:00:00Z'), new Date('2026-12-18T00:00:00Z'))).find((e) => e.id === mine2.id)!;
    expect(own.participants.find((p) => p.isOrganizer)?.email).not.toBe('someone@else.com');
    await expect(cal.createEvent(t.ctx, { title: 'Bad', startsAt: new Date('2026-12-16T11:00:00Z'), endsAt: new Date('2026-12-16T10:00:00Z'), attendees: [] })).rejects.toThrow(/end after/);
  });
});

describe('booking pages', () => {
  const rules = [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '12:00' }));
  let slug: string;
  let tenantSlug: string;

  beforeAll(async () => {
    tenantSlug = t.slug;
    slug = `intro-${Math.random().toString(36).slice(2, 7)}`;
    await booking.createPage(t.ctx, { slug, title: 'Intro call', durationMinutes: 30, bufferAfterMinutes: 15, minNoticeMinutes: 0, timeZone: 'Africa/Lagos', availability: rules, hostEmail: 'host@my.io' });
  });

  const nextMonday = () => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7) + 7);
    d.setUTCHours(0, 0, 0, 0);
    return d;
  };

  it('validates page configuration', async () => {
    await expect(booking.createPage(t.ctx, { slug: 'Bad Slug', title: 'x', availability: [], hostEmail: 'h@x.com' })).rejects.toThrow(/Slug/);
    await expect(booking.createPage(t.ctx, { slug: 'okay', title: 'x', availability: [{ day: 9, start: '09:00', end: '10:00' }], hostEmail: 'h@x.com' })).rejects.toThrow(/day/);
  });

  it('serves public page + slots, books, confirms by email, emits onBooked and blocks the slot', async () => {
    const monday = nextMonday();
    const to = new Date(monday.getTime() + 86400000);
    expect(await booking.publicPage(tenantSlug, slug)).toMatchObject({ title: 'Intro call', durationMinutes: 30 });
    expect(await booking.publicPage(tenantSlug, 'nope')).toBeUndefined();
    const slots = (await booking.slots(tenantSlug, slug, monday, to))!;
    expect(slots.length).toBeGreaterThan(0);
    expect(slots[0]!.start.slice(11, 16)).toBe('08:00'); // 09:00 Lagos
    mailer.sent.length = 0;
    const res = await booking.book(tenantSlug, slug, { name: 'Grace Hopper', email: 'Grace@navy.org', startsAt: new Date(slots[0]!.start) });
    expect(res.bookingId).toBeTruthy();
    expect(mailer.sent[0]).toMatchObject({ cc: 'host@my.io' });
    expect(String(mailer.sent[0]!.attachments![0]!.content)).toContain('ATTENDEE');
    const after = (await booking.slots(tenantSlug, slug, monday, to))!;
    expect(after.some((s) => s.start === slots[0]!.start)).toBe(false);
    // 15-minute buffer after: the next 30-minute slot starting right after is blocked too
    expect(after.some((s) => s.start === slots[1]!.start)).toBe(false);
    const ev = await h.q(t, (tx) => row<{ n: string }>(tx, sql`select count(*)::text n from outbox_event where tenant_id = ${t.tenantId} and type = 'calendar.booked'`));
    expect(Number(ev!.n)).toBeGreaterThanOrEqual(1);
    const person = await h.q(t, (tx) => row<{ id: string }>(tx, sql`select id from person where emails->>'primaryEmail' = 'grace@navy.org'`));
    expect(person).toBeDefined();
    expect((await cal.forRecord(t.ctx, 'person', person!.id)).map((e) => e.source)).toEqual(['booking']);
    const pageId = (await booking.listPages(t.ctx)).find((p) => p.slug === slug)!.id;
    expect(await booking.listBookings(t.ctx, pageId)).toHaveLength(1);
    // The host cancelling the calendar event cancels the booking and offers the slot again.
    await cal.cancelEvent(t.ctx, res.eventId);
    expect((await booking.listBookings(t.ctx, pageId))[0]).toMatchObject({ status: 'cancelled' });
    expect((await booking.slots(tenantSlug, slug, monday, to))!.some((s) => s.start === slots[0]!.start)).toBe(true);
  });

  it('never double-books: concurrent requests for one slot yield exactly one booking', async () => {
    const monday = new Date(nextMonday().getTime() + 7 * 86400000);
    const slots = (await booking.slots(tenantSlug, slug, monday, new Date(monday.getTime() + 86400000)))!;
    const target = new Date(slots[2]!.start);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) => booking.book(tenantSlug, slug, { name: `Guest ${i}`, email: `guest${i}@race.io`, startsAt: target })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(failures).toHaveLength(4);
    expect(failures.every((f) => f.reason instanceof SlotUnavailableError)).toBe(true);
  });

  it('rejects times outside availability, invalid guests and inactive pages', async () => {
    const monday = nextMonday();
    await expect(booking.book(tenantSlug, slug, { name: 'X', email: 'x@y.com', startsAt: new Date(monday.getTime() + 3 * 3600_000 + 7 * 60_000) })).rejects.toBeInstanceOf(SlotUnavailableError);
    await expect(booking.book(tenantSlug, slug, { name: '', email: 'x@y.com', startsAt: monday })).rejects.toThrow(/required/);
    const pageId = (await booking.listPages(t.ctx)).find((p) => p.slug === slug)!.id;
    await booking.updatePage(t.ctx, pageId, { isActive: false });
    expect(await booking.publicPage(tenantSlug, slug)).toBeUndefined();
    await booking.updatePage(t.ctx, pageId, { isActive: true });
  });

  it('does not leak pages across tenants', async () => {
    const other = await h.tenant('cal-other');
    expect(await booking.listPages(other.ctx)).toHaveLength(0);
    expect(await booking.publicPage(other.slug, slug)).toBeUndefined();
  });
});
