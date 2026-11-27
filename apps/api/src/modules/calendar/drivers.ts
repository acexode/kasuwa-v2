import ICAL from 'ical.js';
import { HttpError, RestClient, type FetchFn } from '../messaging/sync/http';

export type Rsvp = 'needs_action' | 'accepted' | 'declined' | 'tentative';

export type RemoteParticipant = { email: string; name: string | null; response: Rsvp; isOrganizer: boolean };

export type RemoteEvent = {
  externalId: string;
  icalUid: string | null;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: Date;
  endsAt: Date;
  isAllDay: boolean;
  isPrivate: boolean;
  isCanceled: boolean;
  recurrence: string | null;
  conferenceUrl: string | null;
  organizerEmail: string | null;
  participants: RemoteParticipant[];
};

export type NewEvent = {
  title: string;
  description?: string;
  location?: string;
  startsAt: Date;
  endsAt: Date;
  timeZone?: string;
  attendees: { email: string; name?: string }[];
  /** RRULE body, e.g. `FREQ=WEEKLY;COUNT=4`. */
  recurrence?: string;
  conference?: boolean;
  organizerEmail: string;
};

export type CreatedEvent = { externalId: string; icalUid: string | null; conferenceUrl: string | null };

export type CalendarListResult = { events: RemoteEvent[]; cursor: string | null; resetRequired?: boolean };

export type CalendarDriver = {
  /** True when the provider emails invitations itself; otherwise the CRM sends iTIP mail. */
  readonly sendsInvitations: boolean;
  list(cursor: string | null, limit: number): Promise<CalendarListResult>;
  create(e: NewEvent): Promise<CreatedEvent>;
  cancel(externalId: string): Promise<void>;
};

const rsvp = (s: string | undefined): Rsvp => {
  switch ((s ?? '').toLowerCase()) {
    case 'accepted': case 'accept': return 'accepted';
    case 'declined': case 'decline': return 'declined';
    case 'tentative': case 'tentativelyaccepted': case 'tentatively_accepted': return 'tentative';
    default: return 'needs_action';
  }
};

// Google -------------------------------------------------------------------
type GEvent = {
  id: string; iCalUID?: string; status?: string; summary?: string; description?: string; location?: string; visibility?: string; recurrence?: string[];
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType: string; uri: string }[] }; organizer?: { email?: string };
  attendees?: { email: string; displayName?: string; responseStatus?: string; organizer?: boolean }[];
};

export class GoogleCalendarDriver implements CalendarDriver {
  readonly sendsInvitations = true;
  private readonly api: RestClient;

  constructor(getToken: () => Promise<string>, fetchFn?: FetchFn) {
    this.api = new RestClient('https://www.googleapis.com/calendar/v3/calendars/primary', getToken, fetchFn);
  }

  static map(e: GEvent): RemoteEvent | null {
    const start = e.start?.dateTime ?? e.start?.date;
    const end = e.end?.dateTime ?? e.end?.date;
    if (!start || !end) return e.status === 'cancelled' ? { externalId: e.id, icalUid: e.iCalUID ?? null, title: '', description: null, location: null, startsAt: new Date(0), endsAt: new Date(0), isAllDay: false, isPrivate: false, isCanceled: true, recurrence: null, conferenceUrl: null, organizerEmail: null, participants: [] } : null;
    return {
      externalId: e.id, icalUid: e.iCalUID ?? null, title: e.summary ?? '', description: e.description ?? null, location: e.location ?? null,
      startsAt: new Date(start), endsAt: new Date(end), isAllDay: !e.start?.dateTime, isPrivate: e.visibility === 'private' || e.visibility === 'confidential',
      isCanceled: e.status === 'cancelled', recurrence: e.recurrence?.find((r) => r.startsWith('RRULE:'))?.slice(6) ?? null,
      conferenceUrl: e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ?? null, organizerEmail: e.organizer?.email?.toLowerCase() ?? null,
      participants: (e.attendees ?? []).map((a) => ({ email: a.email.toLowerCase(), name: a.displayName ?? null, response: rsvp(a.responseStatus), isOrganizer: !!a.organizer })),
    };
  }

  async list(cursor: string | null, limit: number): Promise<CalendarListResult> {
    const events: RemoteEvent[] = [];
    let pageToken: string | undefined;
    let next: string | null = cursor;
    try {
      do {
        const qs = new URLSearchParams({ maxResults: String(Math.min(250, limit)), singleEvents: 'false', showDeleted: 'true' });
        if (cursor) qs.set('syncToken', cursor);
        else qs.set('timeMin', new Date(Date.now() - 30 * 86400000).toISOString());
        if (pageToken) qs.set('pageToken', pageToken);
        const page = await this.api.request<{ items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string }>('GET', `/events?${qs}`);
        for (const i of page.items ?? []) {
          const m = GoogleCalendarDriver.map(i);
          if (m) events.push(m);
        }
        pageToken = page.nextPageToken;
        if (page.nextSyncToken) next = page.nextSyncToken;
      } while (pageToken);
    } catch (e) {
      if (e instanceof HttpError && e.status === 410) return { events: [], cursor: null, resetRequired: true };
      throw e;
    }
    return { events, cursor: next };
  }

  async create(e: NewEvent): Promise<CreatedEvent> {
    const body = {
      summary: e.title, description: e.description, location: e.location,
      start: { dateTime: e.startsAt.toISOString(), timeZone: e.timeZone ?? 'UTC' }, end: { dateTime: e.endsAt.toISOString(), timeZone: e.timeZone ?? 'UTC' },
      attendees: e.attendees.map((a) => ({ email: a.email, displayName: a.name })),
      ...(e.recurrence ? { recurrence: [`RRULE:${e.recurrence}`] } : {}),
      ...(e.conference ? { conferenceData: { createRequest: { requestId: `kasuwa-${Date.now()}`, conferenceSolutionKey: { type: 'hangoutsMeet' } } } } : {}),
    };
    const r = await this.api.request<GEvent>('POST', `/events?conferenceDataVersion=1&sendUpdates=all`, body);
    return { externalId: r.id, icalUid: r.iCalUID ?? null, conferenceUrl: r.hangoutLink ?? r.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ?? null };
  }

  async cancel(externalId: string): Promise<void> {
    await this.api.request('DELETE', `/events/${externalId}?sendUpdates=all`);
  }
}

// Microsoft Graph ----------------------------------------------------------
type MEvent = {
  id: string; iCalUId?: string; subject?: string; bodyPreview?: string; body?: { content?: string }; location?: { displayName?: string }; sensitivity?: string; isCancelled?: boolean; isAllDay?: boolean;
  start?: { dateTime: string; timeZone?: string }; end?: { dateTime: string; timeZone?: string }; isOnlineMeeting?: boolean; onlineMeeting?: { joinUrl?: string }; onlineMeetingUrl?: string;
  organizer?: { emailAddress?: { address?: string } }; attendees?: { emailAddress: { address: string; name?: string }; status?: { response?: string } }[];
  recurrence?: { pattern?: { type: string; interval: number; daysOfWeek?: string[] }; range?: { type: string; numberOfOccurrences?: number; endDate?: string } } | null; '@removed'?: unknown;
};

const GRAPH_FREQ: Record<string, string> = { daily: 'DAILY', weekly: 'WEEKLY', absoluteMonthly: 'MONTHLY', absoluteYearly: 'YEARLY' };

export class GraphCalendarDriver implements CalendarDriver {
  readonly sendsInvitations = true;
  private readonly api: RestClient;

  constructor(getToken: () => Promise<string>, fetchFn?: FetchFn) {
    this.api = new RestClient('https://graph.microsoft.com/v1.0', getToken, fetchFn);
  }

  static map(e: MEvent): RemoteEvent | null {
    if (e['@removed']) return { externalId: e.id, icalUid: null, title: '', description: null, location: null, startsAt: new Date(0), endsAt: new Date(0), isAllDay: false, isPrivate: false, isCanceled: true, recurrence: null, conferenceUrl: null, organizerEmail: null, participants: [] };
    if (!e.start || !e.end) return null;
    // Graph returns zone-less local datetimes; we request UTC via the Prefer header.
    const utc = (s: string) => new Date(s.endsWith('Z') ? s : `${s}Z`);
    const p = e.recurrence?.pattern;
    const org = e.organizer?.emailAddress?.address?.toLowerCase() ?? null;
    return {
      externalId: e.id, icalUid: e.iCalUId ?? null, title: e.subject ?? '', description: e.bodyPreview ?? null, location: e.location?.displayName || null,
      startsAt: utc(e.start.dateTime), endsAt: utc(e.end.dateTime), isAllDay: !!e.isAllDay, isPrivate: e.sensitivity === 'private' || e.sensitivity === 'confidential', isCanceled: !!e.isCancelled,
      recurrence: p ? `FREQ=${GRAPH_FREQ[p.type] ?? 'WEEKLY'};INTERVAL=${p.interval}${e.recurrence?.range?.numberOfOccurrences ? `;COUNT=${e.recurrence.range.numberOfOccurrences}` : ''}` : null,
      conferenceUrl: e.onlineMeeting?.joinUrl ?? e.onlineMeetingUrl ?? null, organizerEmail: org,
      participants: [
        ...(org ? [{ email: org, name: null, response: 'accepted' as Rsvp, isOrganizer: true }] : []),
        ...(e.attendees ?? []).map((a) => ({ email: a.emailAddress.address.toLowerCase(), name: a.emailAddress.name ?? null, response: rsvp(a.status?.response), isOrganizer: false })),
      ].filter((x, i, all) => all.findIndex((y) => y.email === x.email) === i),
    };
  }

  async list(cursor: string | null, _limit: number): Promise<CalendarListResult> {
    const events: RemoteEvent[] = [];
    let url: string | undefined = cursor ?? `/me/calendarView/delta?startDateTime=${encodeURIComponent(new Date(Date.now() - 30 * 86400000).toISOString())}&endDateTime=${encodeURIComponent(new Date(Date.now() + 180 * 86400000).toISOString())}`;
    let next: string | null = cursor;
    try {
      while (url) {
        const page: { value: MEvent[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string } = await this.api.request('GET', url, undefined, { prefer: 'outlook.timezone="UTC"' });
        for (const i of page.value) {
          const m = GraphCalendarDriver.map(i);
          if (m) events.push(m);
        }
        if (page['@odata.deltaLink']) next = page['@odata.deltaLink'];
        url = page['@odata.nextLink'];
      }
    } catch (e) {
      if (e instanceof HttpError && e.status === 410) return { events: [], cursor: null, resetRequired: true };
      throw e;
    }
    return { events, cursor: next };
  }

  async create(e: NewEvent): Promise<CreatedEvent> {
    const body = {
      subject: e.title, body: { contentType: 'text', content: e.description ?? '' }, location: e.location ? { displayName: e.location } : undefined,
      start: { dateTime: e.startsAt.toISOString().replace('Z', ''), timeZone: 'UTC' }, end: { dateTime: e.endsAt.toISOString().replace('Z', ''), timeZone: 'UTC' },
      attendees: e.attendees.map((a) => ({ type: 'required', emailAddress: { address: a.email, name: a.name } })),
      ...(e.conference ? { isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness' } : {}),
    };
    const r = await this.api.request<MEvent>('POST', '/me/events', body);
    return { externalId: r.id, icalUid: r.iCalUId ?? null, conferenceUrl: r.onlineMeeting?.joinUrl ?? null };
  }

  async cancel(externalId: string): Promise<void> {
    await this.api.request('POST', `/me/events/${externalId}/cancel`, { comment: 'Cancelled' });
  }
}

// CalDAV -------------------------------------------------------------------
export type CalDavParams = { url: string; user: string; pass: string };

/** Parses VEVENTs out of an iCalendar document. Exported for tests. */
export function parseIcs(ics: string, externalId: string): RemoteEvent[] {
  const comp = new ICAL.Component(ICAL.parse(ics));
  const out: RemoteEvent[] = [];
  for (const v of comp.getAllSubcomponents('vevent')) {
    const ev = new ICAL.Event(v);
    if (ev.isRecurrenceException()) continue;
    const mail = (s: string | null | undefined) => (s ?? '').replace(/^mailto:/i, '').toLowerCase();
    const org = mail(ev.organizer);
    const cls = String(v.getFirstPropertyValue('class') ?? '').toUpperCase();
    const rr = v.getFirstProperty('rrule');
    const parts = ev.attendees.map((a) => ({
      email: mail(a.getFirstValue() as string), name: (a.getParameter('cn') as string | undefined) ?? null, response: rsvp(a.getParameter('partstat') as string | undefined), isOrganizer: false,
    }));
    if (org && !parts.some((p) => p.email === org)) parts.unshift({ email: org, name: null, response: 'accepted', isOrganizer: true });
    out.push({
      externalId: `${externalId}`, icalUid: ev.uid, title: ev.summary ?? '', description: ev.description ?? null, location: ev.location ?? null,
      startsAt: ev.startDate.toJSDate(), endsAt: ev.endDate.toJSDate(), isAllDay: ev.startDate.isDate, isPrivate: cls === 'PRIVATE' || cls === 'CONFIDENTIAL',
      isCanceled: String(v.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED', recurrence: rr ? String(rr.getFirstValue()) : null,
      conferenceUrl: (v.getFirstPropertyValue('conference') as string | null) ?? (/https?:\/\/\S*(zoom|meet\.google|teams\.microsoft)\S*/i.exec(`${ev.location ?? ''} ${ev.description ?? ''}`)?.[0] ?? null), organizerEmail: org || null, participants: parts,
    });
  }
  return out;
}

export function buildIcs(e: NewEvent & { uid: string; method?: 'REQUEST' | 'CANCEL'; conferenceUrl?: string | null }): string {
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kasuwa//Calendar//EN', 'CALSCALE:GREGORIAN', `METHOD:${e.method ?? 'REQUEST'}`, 'BEGIN:VEVENT',
    `UID:${e.uid}`, `DTSTAMP:${fmt(new Date())}`, `DTSTART:${fmt(e.startsAt)}`, `DTEND:${fmt(e.endsAt)}`, `SUMMARY:${esc(e.title)}`,
    ...(e.description ? [`DESCRIPTION:${esc(e.description + (e.conferenceUrl ? `\n\nJoin: ${e.conferenceUrl}` : ''))}`] : e.conferenceUrl ? [`DESCRIPTION:${esc(`Join: ${e.conferenceUrl}`)}`] : []),
    ...(e.location ? [`LOCATION:${esc(e.location)}`] : []), ...(e.conferenceUrl ? [`CONFERENCE;VALUE=URI:${e.conferenceUrl}`] : []),
    ...(e.recurrence ? [`RRULE:${e.recurrence}`] : []), `ORGANIZER:mailto:${e.organizerEmail}`,
    ...e.attendees.map((a) => `ATTENDEE;CN=${esc(a.name ?? a.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${a.email}`),
    `STATUS:${e.method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`, 'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.join('\r\n') + '\r\n';
}

export class CalDavDriver implements CalendarDriver {
  readonly sendsInvitations = false;

  constructor(private readonly p: CalDavParams, private readonly fetchFn: FetchFn = fetch) {}

  private headers(extra: Record<string, string> = {}) {
    return { authorization: `Basic ${Buffer.from(`${this.p.user}:${this.p.pass}`).toString('base64')}`, ...extra };
  }

  async list(_cursor: string | null, _limit: number): Promise<CalendarListResult> {
    const range = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const body = `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${range(new Date(Date.now() - 30 * 86400000))}" end="${range(new Date(Date.now() + 180 * 86400000))}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
    const res = await this.fetchFn(this.p.url, { method: 'REPORT', headers: this.headers({ 'content-type': 'application/xml', depth: '1' }), body });
    if (res.status === 401) throw new HttpError(401, 'CalDAV authentication failed');
    if (!res.ok) throw new HttpError(res.status, `CalDAV REPORT failed: ${res.status}`);
    const xml = await res.text();
    const events: RemoteEvent[] = [];
    for (const m of xml.matchAll(/<(?:\w+:)?response>([\s\S]*?)<\/(?:\w+:)?response>/g)) {
      const href = /<(?:\w+:)?href>([^<]+)</.exec(m[1]!)?.[1] ?? '';
      const data = /<(?:\w+:)?calendar-data[^>]*>([\s\S]*?)<\/(?:\w+:)?calendar-data>/.exec(m[1]!)?.[1];
      if (!data) continue;
      const ics = data.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      events.push(...parseIcs(ics, href));
    }
    // No change token in this simple scheme: each run re-reads the window; the importer upserts by href.
    return { events, cursor: String(Date.now()) };
  }

  async create(e: NewEvent): Promise<CreatedEvent> {
    const uid = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}@kasuwa`;
    const href = `${this.p.url.replace(/\/$/, '')}/${uid}.ics`;
    const res = await this.fetchFn(href, { method: 'PUT', headers: this.headers({ 'content-type': 'text/calendar', 'if-none-match': '*' }), body: buildIcs({ ...e, uid, method: 'REQUEST' }) });
    if (!res.ok) throw new HttpError(res.status, `CalDAV PUT failed: ${res.status}`);
    return { externalId: new URL(href).pathname, icalUid: uid, conferenceUrl: null };
  }

  async cancel(externalId: string): Promise<void> {
    const res = await this.fetchFn(new URL(externalId, this.p.url).toString(), { method: 'DELETE', headers: this.headers() });
    if (!res.ok && res.status !== 404) throw new HttpError(res.status, `CalDAV DELETE failed: ${res.status}`);
  }
}
