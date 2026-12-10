import { http, HttpResponse } from 'msw';
import { server } from '@/test/msw';

export type Variant = 'populated' | 'empty';

const at = (d: number, h = 9) => new Date(Date.UTC(2026, 11, 9 - d, h, 0)).toISOString();
const page = <T>(data: T[]) => ({ data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length });
const ok = (data: unknown) => HttpResponse.json({ data });

const PEOPLE = [
  { id: 'p-1', name: { firstName: 'Chiamaka', lastName: 'Eze' }, companyId: 'c-1' },
  { id: 'p-2', name: { firstName: 'Tunde', lastName: 'Bakare' }, companyId: null },
];

/** Answers every route the W24-C screens call, as the API would, for a workspace that has data or none. */
export function serve(v: Variant): void {
  const full = v === 'populated';
  server.use(
    http.post('/api/v1/records/person/query', () => HttpResponse.json(page(full ? PEOPLE : []))),
    http.post('/api/v1/records/company/query', () => HttpResponse.json(page(full ? [{ id: 'c-1', name: 'Eze Provisions Ltd' }] : []))),
    http.get('/api/v1/segments/:id/history', () => ok(full ? [
      { recordId: 'p-1', kind: 'join', reason: 'rules', occurredAt: at(0, 7) },
      { recordId: 'p-2', kind: 'leave', reason: 'opted_out', occurredAt: at(1, 18) },
    ] : [])),
    http.get('/api/v1/sequences/:id/enrolments', () => ok(full ? [
      { id: 'en-1', personId: 'p-1', status: 'active', stepIndex: 1, nextDueAt: at(-1), stopReason: null, enrolledAt: at(3), finishedAt: null },
      { id: 'en-2', personId: 'p-2', status: 'stopped', stepIndex: 2, nextDueAt: null, stopReason: 'manual', enrolledAt: at(9), finishedAt: at(5) },
    ] : [])),
    http.get('/api/v1/sequences/:id/stats', () => ok(full ? { enrolled: 42, active: 19, replied: 9, completed: 8, stopped: 6 } : { enrolled: 0, active: 0, replied: 0, completed: 0, stopped: 0 })),
    http.post('/api/v1/sequences/enrolments/:id/stop', () => ok({ ok: true })),
    http.get('/api/v1/campaigns/topic-unsubscribes', () => ok(full ? [{ email: 'adaeze@nwosu.ng', topic_id: 't-1', topic_name: 'Weekly price list', created_at: at(0, 8) }] : [])),
    http.get('/api/v1/marketing/broadcasts/:id/stats', () => ok(full ? { recipients: 1840, queued: 1126, sent: 702, failed: 4, skipped: 8, optedOut: 3 } : { recipients: 0, queued: 0, sent: 0, failed: 0, skipped: 0, optedOut: 0 })),
    http.post('/api/v1/marketing/broadcasts/:id/cancel', () => ok({ ok: true })),
    http.get('/api/v1/marketing/events/:id/stats', () => ok(full ? { registered: 64, attended: 41, noShow: 0, cancelled: 3, capacity: 80, attendanceRate: 64 } : { registered: 0, attended: 0, noShow: 0, cancelled: 0, capacity: null, attendanceRate: 0 })),
    http.post('/api/v1/marketing/events/:id/close-out', () => ok({ noShows: 23 })),
    http.get('/api/v1/records/journey/:id', () => ok({ id: 'j1', definition: { start: 's1', steps: [{ id: 's1', type: 'send_email', settings: {} }] } })),
    http.get('/api/v1/marketing/journeys/:id/enrolments', () => ok(full ? [
      { id: 'je-1', personId: 'p-1', status: 'active', currentStep: 's1', nextRunAt: at(-1), exitReason: null, enteredAt: at(4), finishedAt: null, version: 1, history: [] },
      { id: 'je-2', personId: 'p-2', status: 'goal_reached', currentStep: null, nextRunAt: null, exitReason: 'goal', enteredAt: at(12), finishedAt: at(7), version: 1, history: [] },
    ] : [])),
    http.post('/api/v1/marketing/journeys/enrolments/:id/exit', () => ok({ ok: true })),
    http.get('/api/v1/marketing/scoring/people/:id', () => ok({ rule: full ? { score: 74, grade: 'B', computedAt: at(0, 6), breakdown: [{ rule: 'Opened 3 or more emails', kind: 'engagement', points: 24 }] } : null, ai: null })),
    http.get('/api/v1/marketing/attribution/people/:id/touches', () => ok(full ? [{ id: 'tc-1', source: 'whatsapp', medium: 'broadcast', campaign: 'Harmattan restock offer', term: null, content: null, channel: 'whatsapp', refType: 'broadcast', refId: 'b-1', touchedAt: at(2, 10) }] : [])),
    http.post('/api/v1/marketing/tracking/link', async ({ request }) => {
      const b = (await request.json()) as { url: string };
      return ok({ url: `${b.url}?kct=abc123` });
    }),
    http.get('/api/v1/consent/people/:id', () => ok(consent(full))),
    http.get('/api/v1/consent/leads/:id', () => ok(consent(full))),
    http.get('/api/v1/consent/contact-points', () => ok({ contactPoint: 'a@b.ng', ...consent(full) })),
    http.post('/api/v1/consent/:kind/:id/:verb', () => ok({ id: 'new', created: true })),
    http.post('/api/v1/leads/:id/assign', () => ok({ ownerId: 'm2', ruleName: 'Northern region, round robin', changed: true })),
    http.get('/api/v1/sales/opportunities/:id/splits', () => ok(full
      ? { splits: [{ id: 's1', memberId: 'm1', percent: 70, splitType: 'REVENUE' }, { id: 's2', memberId: 'm2', percent: 30, splitType: 'REVENUE' }], total: 100, valid: true }
      : { splits: [], total: 0, valid: true })),
    http.put('/api/v1/sales/opportunities/:id/splits', () => ok({ splits: [], total: 100, valid: true })),
    http.get('/api/v1/sales/households/:id/members', () => ok({
      household: { id: 'h1', name: 'Okonkwo household', primaryContactId: full ? 'p-1' : null },
      members: full ? [{ id: 'p-1', name: { firstName: 'Ngozi', lastName: 'Okonkwo' }, emails: { primaryEmail: 'ngozi@okonkwo.ng' }, phones: {} }] : [],
    })),
    http.get('/api/v1/leads/capture-config', () => ok(full ? { configured: true, secretHint: '…9c41', source: 'Missed call' } : { configured: false })),
    http.post('/api/v1/leads/capture-config/rotate-secret', () => ok({ secret: 'f00dfeedcafe' })),
    http.put('/api/v1/forecast/periods/:id/lock', async ({ request }) => ok({ lockAt: ((await request.json()) as { lockAt: string | null }).lockAt, custom: true, locked: false, reopenedUntil: null, reopenedBy: null, reopenReason: null })),
    http.post('/api/v1/forecast/periods/:id/remind', () => ok({ reminded: 3 })),
    http.get('/api/v1/records/tag', () => HttpResponse.json(page(full ? [{ id: 'tag-vip', name: 'VIP' }, { id: 'tag-lagos', name: 'Lagos' }] : []))),
    http.post('/api/v1/sales/tags/apply', () => ok({ updated: 2 })),
    http.post('/api/v1/partners/leads/distribute', () => ok({
      id: 'o1', ruleId: 'r1', partnerId: 'p1', leadId: null, lead: { companyName: 'Dangote Foods' }, status: 'OFFERED', attempt: 1, offeredAt: at(0), dueAt: at(-2), rejectReason: null,
    })),
  );
}

function consent(full: boolean) {
  return full
    ? {
        standing: [{ purpose: 'marketing', channel: 'EMAIL', status: 'GRANTED', lawfulBasis: 'CONSENT', since: at(32), expiresAt: null }],
        ledger: [{ id: 'l-1', purpose: 'marketing', channel: 'EMAIL', status: 'GRANTED', source: 'web form', textVersion: 'v3', ipAddress: null, createdAt: at(32) }],
        processing: [{ id: 'pb-1', purpose: 'marketing', lawfulBasis: 'CONSENT', noticeVersion: 'v3', source: 'web form', recordedAt: at(32) }],
      }
    : { standing: [], ledger: [], processing: [] };
}
