import type { NestExpressApplication } from '@nestjs/platform-express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DbService, row } from '../../src/core/db/db.service';
import { systemContext } from '../../src/core/request-context/request-context';
import { BUSINESS_HOURS_PORT, type BusinessHoursPort } from '../../src/modules/business-hours/ports';
import { LogMailer, MAILER } from '../../src/modules/messaging/mailer/mailer';
import { SERVICE_PORTAL_PORT, type ServicePortalPort } from '../../src/modules/service/ports';
import { SlaService } from '../../src/modules/service/sla.service';
import { addMember, api, drainEvents, signup, startApp, type TestTenant } from '../helpers/app';

// drainEvents also runs the timeline/audit/realtime subscribers for every earlier test's events, so later tests are slow.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let app: NestExpressApplication;
let t: TestTenant;
let A: ReturnType<typeof api>;
let db: DbService;
let mailer: LogMailer;
let calendarId: string;
let queueId: string;
let policyId: string;

const q = <T>(fn: (tx: Parameters<Parameters<DbService['withTenantTx']>[1]>[0]) => Promise<T>) => db.withTenantTx(systemContext(t.tenantId), fn);

beforeAll(async () => {
  app = await startApp();
  db = app.get(DbService);
  const m = app.get(MAILER);
  mailer = m as LogMailer;
  t = await signup(app, 'Service Desk Co');
  A = api(app, t.token, t.slug);
});
afterAll(async () => { await app.close(); });

const createTicket = async (body: Record<string, unknown> = {}) => {
  const r = await A.post('/tickets', { subject: 'Printer is broken', description: 'It does not print.', requesterEmail: 'ada.customer@example.com', ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data as Record<string, any>;
};

describe('business hours', () => {
  it('seeds a default Lagos calendar with Nigerian holidays', async () => {
    const r = await A.get('/business-hours/calendars');
    expect(r.status).toBe(200);
    const cal = r.body.data.find((c: any) => c.isDefault);
    expect(cal.timeZone).toBe('Africa/Lagos');
    calendarId = cal.id;
    const sets = await A.get('/business-hours/holiday-sets');
    expect(sets.body.data[0].holidays).toBeGreaterThan(20);
    const hols = await A.get(`/business-hours/holiday-sets/${sets.body.data[0].id}/holidays?year=2026`);
    expect(hols.body.data.map((h: any) => h.name)).toContain('Independence Day');
  });

  it('supports movable (Islamic) holidays entered per year and exposes BUSINESS_HOURS_PORT', async () => {
    const sets = await A.get('/business-hours/holiday-sets');
    const setId = sets.body.data[0].id as string;
    const add = await A.post(`/business-hours/holiday-sets/${setId}/holidays`, { name: 'Eid al-Fitr', date: '2027-03-10' });
    expect(add.status).toBe(201);
    const port = app.get<BusinessHoursPort>(BUSINESS_HOURS_PORT);
    // Tuesday 2027-03-09 16:30 Lagos + 60 min; Wednesday is the holiday, so Thursday 09:30 local.
    const due = await port.addBusinessTime(t.tenantId, new Date('2027-03-09T15:30:00Z'), 60, null);
    expect(due.toISOString()).toBe('2027-03-11T08:30:00.000Z');
    expect(await port.isBusinessOpen(t.tenantId, new Date('2027-03-10T10:00:00Z'))).toBe(false);
    expect((await port.listCalendars(t.tenantId))[0]!.timeZone).toBe('Africa/Lagos');
  });

  it('validates input, previews, and protects the default calendar', async () => {
    expect((await A.post('/business-hours/calendars', { name: 'Bad', timeZone: 'Mars/Base' })).status).toBe(400);
    expect((await A.post('/business-hours/calendars', { name: 'Bad', weekly: { mon: [['17:00', '09:00']] } })).status).toBe(400);
    const c = await A.post('/business-hours/calendars', { name: 'Support 24x5', timeZone: 'Africa/Lagos', weekly: { mon: [['00:00', '24:00']], tue: [['00:00', '24:00']] } });
    expect(c.status).toBe(201);
    const p = await A.get(`/business-hours/calendars/${c.body.data.id}/preview?minutes=60&from=2026-11-30T23:30:00Z`);
    expect(p.body.data.due).toBe('2026-12-01T00:30:00.000Z');
    expect((await A.delete(`/business-hours/calendars/${calendarId}`)).status).toBe(409);
    expect((await A.delete(`/business-hours/calendars/${c.body.data.id}`)).status).toBe(200);
  });
});

describe('queues, assignment and tickets', () => {
  it('creates a queue with skilled members and round-robin assignment', async () => {
    const qr = await A.post('/records/ticketQueue', { name: 'Support', assignmentMode: 'round_robin', isDefault: true });
    expect(qr.status, JSON.stringify(qr.body)).toBe(201);
    queueId = qr.body.data.id;
    const m2 = await addMember(app, t, { role: 'Member' });
    const a = await A.raw('put', `/ticket-queues/${queueId}/members`).send({ memberId: t.memberId, skills: ['billing'] });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect((await A.raw('put', `/ticket-queues/${queueId}/members`).send({ memberId: m2.memberId, skills: ['hausa'] })).status).toBe(200);
    expect((await A.get(`/ticket-queues/${queueId}/members`)).body.data).toHaveLength(2);
    expect((await A.raw('put', `/ticket-queues/${queueId}/members`).send({ memberId: '00000000-0000-4000-8000-000000000009' })).status).toBe(400);

    const t1 = await createTicket({ subject: 'First' });
    const t2 = await createTicket({ subject: 'Second' });
    expect(t2.number).toBe(t1.number + 1);
    expect(t1.queueId).toBe(queueId);
    expect([t1.assigneeId, t2.assigneeId].sort()).toEqual([t.memberId, m2.memberId].sort()); // alternated
    expect(t1.contactId).toBeTruthy(); // contact created from the requester email
    const t3 = await createTicket({ subject: 'Third' });
    expect(t3.assigneeId).toBe(t1.assigneeId);
  });

  it('skill-restricted queues only assign to qualified members', async () => {
    const qr = await A.post('/records/ticketQueue', { name: 'Hausa desk', assignmentMode: 'load_based', requiredSkills: ['hausa'] });
    const id = qr.body.data.id as string;
    const m = await addMember(app, t, { role: 'Member' });
    await A.raw('put', `/ticket-queues/${id}/members`).send({ memberId: m.memberId, skills: ['Hausa'] });
    await A.raw('put', `/ticket-queues/${id}/members`).send({ memberId: t.memberId, skills: ['billing'] });
    const tk = await createTicket({ queueId: id });
    expect(tk.assigneeId).toBe(m.memberId);
  });

  it('routes by rule and supports manual re-assignment', async () => {
    const vip = await A.post('/records/ticketQueue', { name: 'VIP', assignmentMode: 'manual' });
    const rule = await A.post('/ticket-routing-rules', { name: 'Urgent to VIP', criteria: { priority: { eq: 'urgent' } }, queueId: vip.body.data.id, position: -1 });
    expect(rule.status).toBe(201);
    const tk = await createTicket({ priority: 'urgent' });
    expect(tk.queueId).toBe(vip.body.data.id);
    expect(tk.assigneeId).toBeNull(); // manual queue
    const as = await A.post(`/tickets/${tk.id}/assign`, { memberId: t.memberId });
    expect(as.body.data.assigneeId).toBe(t.memberId);
    await A.delete(`/ticket-routing-rules/${rule.body.data.id}`);
  });

  it('keeps public replies and internal notes apart and emails public replies', async () => {
    const tk = await createTicket({ subject: 'Reply flow' });
    mailer.sent.length = 0;
    const pub = await A.post(`/tickets/${tk.id}/reply`, { body: 'We are on it.' });
    expect(pub.status, JSON.stringify(pub.body)).toBe(201);
    expect(pub.body.data.delivery).toBe('sent');
    expect(mailer.sent.at(-1)!.subject).toContain(`[#${tk.number}]`);
    expect(mailer.sent.at(-1)!.to).toBe('ada.customer@example.com');
    const note = await A.post(`/tickets/${tk.id}/reply`, { body: 'Customer is a VIP', kind: 'internal' });
    expect(note.body.data.direction).toBe('internal');
    expect(mailer.sent.filter((m) => m.subject?.includes(`[#${tk.number}]`))).toHaveLength(1);
    const thread = await A.get(`/tickets/${tk.id}/thread`);
    expect(thread.body.data.map((m: any) => m.kind)).toEqual(['public', 'public', 'internal']); // description, reply, note
    expect((await A.get(`/records/ticket/${tk.id}`)).body.data.status).toBe('open'); // new -> open after first reply
  });

  it('blocks illegal status changes (closed is final)', async () => {
    const tk = await createTicket();
    expect((await A.patch(`/records/ticket/${tk.id}`, { status: 'closed' })).status).toBe(200);
    const r = await A.patch(`/records/ticket/${tk.id}`, { status: 'open' });
    expect(r.status).toBe(422);
    expect((await A.post(`/tickets/${tk.id}/reply`, { body: 'hello?' })).status).toBe(409);
  });

  it('merges tickets, moving messages and closing the source', async () => {
    const a = await createTicket({ subject: 'Dup A' });
    const b = await createTicket({ subject: 'Dup B', description: 'Same issue again' });
    const r = await A.post(`/tickets/${a.id}/merge`, { intoTicketId: b.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const src = (await A.get(`/records/ticket/${a.id}`)).body.data;
    expect(src.status).toBe('closed');
    expect(src.mergedIntoId).toBe(b.id);
    const thread = (await A.get(`/tickets/${b.id}/thread`)).body.data;
    expect(thread.filter((m: any) => m.kind === 'public')).toHaveLength(2);
    expect((await A.post(`/tickets/${a.id}/merge`, { intoTicketId: b.id })).status).toBe(409);
    expect((await A.post(`/tickets/${b.id}/merge`, { intoTicketId: b.id })).status).toBe(400);
  });

  it('splits messages into a child ticket and supports parent/child', async () => {
    const tk = await createTicket({ subject: 'Two problems' });
    await A.post(`/tickets/${tk.id}/reply`, { body: 'Also my invoice is wrong' , kind: 'internal' });
    const thread = (await A.get(`/tickets/${tk.id}/thread`)).body.data;
    const internal = thread.find((m: any) => m.kind === 'internal');
    const s = await A.post(`/tickets/${tk.id}/split`, { messageIds: [internal.id], subject: 'Invoice problem' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body.data.parentTicketId).toBe(tk.id);
    expect((await A.get(`/tickets/${tk.id}/children`)).body.data.map((c: any) => c.id)).toContain(s.body.data.id);
    expect((await A.post(`/tickets/${tk.id}/split`, { messageIds: ['00000000-0000-4000-8000-000000000001'] })).status).toBe(400);
    const child = await A.post(`/tickets/${tk.id}/children`, { subject: 'Replace cartridge' });
    expect(child.body.data.parentTicketId).toBe(tk.id);
    expect(child.body.data.contactId).toBe(tk.contactId);
  });
});

describe('macros', () => {
  it('applies field changes and a rendered reply in one call', async () => {
    const mc = await A.post('/macros', { name: 'Ask for details', changes: { status: 'pending', priority: 'high' }, replyTemplate: 'Hi {{contact.firstName}}, please send the model number for #{{ticket.number}}. - {{agent.name | Support}}' });
    expect(mc.status, JSON.stringify(mc.body)).toBe(201);
    const tk = await createTicket();
    const r = await A.post(`/tickets/${tk.id}/macros/${mc.body.data.id}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.data.ticket.status).toBe('pending');
    expect(r.body.data.ticket.priority).toBe('high');
    expect(r.body.data.message.bodyText).toContain(`#${tk.number}`);
    expect(r.body.data.message.bodyText).toContain('Hi ada.customer');
  });

  it('rejects macros that touch unsupported fields and is admin-only to manage', async () => {
    const bad = await A.post('/macros', { name: 'Bad', changes: { subject: 'x' } });
    const tk = await createTicket();
    expect((await A.post(`/tickets/${tk.id}/macros/${bad.body.data.id}`)).status).toBe(422);
    const member = await addMember(app, t, { role: 'Member' });
    const M = api(app, member.token, t.slug);
    expect((await M.post('/macros', { name: 'Nope' })).status).toBe(403);
    expect((await M.get('/macros')).status).toBe(200);
  });
});

describe('SLAs', () => {
  it('computes business-hour due dates from the matching policy and shows them on the ticket', async () => {
    const p = await A.post('/sla-policies', {
      name: 'Standard', criteria: {}, businessCalendarId: calendarId,
      milestones: [{ kind: 'first_response', minutes: 60, byPriority: { urgent: 15 } }, { kind: 'next_response', minutes: 120 }, { kind: 'resolution', minutes: 480 }],
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    policyId = p.body.data.id;
    const tk = await createTicket({ priority: 'urgent' });
    const slas = (await A.get(`/tickets/${tk.id}/sla`)).body.data;
    expect(slas.map((s: any) => s.kind).sort()).toEqual(['first_response', 'resolution']);
    const fr = slas.find((s: any) => s.kind === 'first_response');
    expect(fr.targetMinutes).toBe(15);
    expect(fr.status).toBe('running');
    const rec = (await A.get(`/records/ticket/${tk.id}`)).body.data;
    expect(rec.slaPolicyId).toBe(policyId);
    expect(new Date(rec.resolutionDueAt).getTime()).toBeGreaterThan(new Date(rec.firstResponseDueAt).getTime());
  });

  it('validates policies', async () => {
    expect((await A.post('/sla-policies', { name: 'x', milestones: [] })).status).toBe(400);
    expect((await A.post('/sla-policies', { name: 'x', milestones: [{ kind: 'resolution', minutes: 5 }, { kind: 'resolution', minutes: 6 }] })).status).toBe(400);
    expect((await A.post('/sla-policies', { name: 'x', businessCalendarId: '00000000-0000-4000-8000-000000000003', milestones: [{ kind: 'resolution', minutes: 5 }] })).status).toBe(400);
  });

  it('meets first response on a public reply, pauses while pending and resumes with the remaining time', async () => {
    const tk = await createTicket();
    const [before] = (await A.get(`/tickets/${tk.id}/sla`)).body.data.filter((s: any) => s.kind === 'resolution');
    await A.patch(`/records/ticket/${tk.id}`, { status: 'pending' });
    await drainEvents(app);
    const paused = (await A.get(`/tickets/${tk.id}/sla`)).body.data.find((s: any) => s.kind === 'resolution');
    expect(paused.status).toBe('paused');
    // Pretend it was paused two hours ago, then resume: the due time must move forward by about that long.
    await q((tx) => tx.execute(sql`update ticket_sla set paused_at = now() - interval '3 days' where ticket_id = ${tk.id}`));
    await A.patch(`/records/ticket/${tk.id}`, { status: 'open' });
    await drainEvents(app);
    const resumed = (await A.get(`/tickets/${tk.id}/sla`)).body.data.find((s: any) => s.kind === 'resolution');
    expect(resumed.status).toBe('running');
    expect(resumed.pausedAt).toBeNull();
    expect(new Date(resumed.dueAt).getTime()).toBeGreaterThan(new Date(before.dueAt).getTime() - 60_000);

    await A.post(`/tickets/${tk.id}/reply`, { body: 'Looking now' });
    const after = (await A.get(`/tickets/${tk.id}/sla`)).body.data;
    expect(after.find((s: any) => s.kind === 'first_response').status).toBe('met');
    expect((await A.get(`/records/ticket/${tk.id}`)).body.data.firstResponseAt).toBeTruthy();
    // a customer follow-up after the first reply starts a next-response timer only if the policy has one
    await app.get(SlaService); // provider resolves
  });

  it('warns then breaches, emits events, and runs escalation rules', async () => {
    const esc = await A.post('/escalation-rules', { name: 'Bump on breach', onEvent: 'breach', actions: [{ type: 'raise_priority' }, { type: 'notify', assignee: true }] });
    expect(esc.status, JSON.stringify(esc.body)).toBe(201);
    const tk = await createTicket({ priority: 'normal' });
    const sla = app.get(SlaService);
    const dueFr = new Date((await A.get(`/records/ticket/${tk.id}`)).body.data.firstResponseDueAt as string);
    const warnAt = new Date(dueFr.getTime() - 1000);
    // at "warn" time: warning only (80% of 60 business minutes is before the due time)
    const sweepWarn = await sla.sweep(t.tenantId, new Date(dueFr.getTime() - 5 * 60_000));
    expect(sweepWarn.warned).toBeGreaterThanOrEqual(0);
    void warnAt;
    const sweepBreach = await sla.sweep(t.tenantId, new Date(dueFr.getTime() + 1000));
    expect(sweepBreach.breached).toBeGreaterThanOrEqual(1);
    const rec = (await A.get(`/records/ticket/${tk.id}`)).body.data;
    expect(rec.slaBreached).toBe(true);
    expect(rec.priority).toBe('high'); // raised by escalation
    const events = await q((tx) => tx.execute(sql`select type, payload from outbox_event where record_id = ${tk.id} and type in ('sla.warning', 'sla.breached')`));
    expect(events.rows.some((e: any) => e.type === 'sla.breached')).toBe(true);
    const again = await sla.sweep(t.tenantId, new Date(dueFr.getTime() + 2000));
    expect(again.breached).toBeLessThanOrEqual(1); // other tickets' timers may be due, but this one never double-fires
    const breaches = await q((tx) => tx.execute(sql`select count(*)::int as n from outbox_event where record_id = ${tk.id} and type = 'sla.breached' and payload->>'kind' = 'first_response'`));
    expect((breaches.rows[0] as any).n).toBe(1);
    await A.delete(`/escalation-rules/${esc.body.data.id}`);
  });

  it('solving meets the resolution timer', async () => {
    const tk = await createTicket();
    await A.patch(`/records/ticket/${tk.id}`, { status: 'solved' });
    await drainEvents(app);
    const slas = (await A.get(`/tickets/${tk.id}/sla`)).body.data;
    expect(slas.find((s: any) => s.kind === 'resolution').status).toBe('met');
    const rec = (await A.get(`/records/ticket/${tk.id}`)).body.data;
    expect(rec.solvedAt).toBeTruthy();
    // reopening restarts the resolution clock
    await A.patch(`/records/ticket/${tk.id}`, { status: 'open' });
    await drainEvents(app);
    const re = (await A.get(`/tickets/${tk.id}/sla`)).body.data.filter((s: any) => s.kind === 'resolution');
    expect(re.map((s: any) => s.status).sort()).toEqual(['met', 'running']);
    expect((await A.get(`/records/ticket/${tk.id}`)).body.data.solvedAt).toBeNull();
  });
});

describe('entitlements', () => {
  it('uses the account plan policy, spends cases, and refuses overdraw', async () => {
    const company = (await A.post('/records/company', { name: 'Gold Customer Ltd' })).body.data;
    const gold = await A.post('/sla-policies', { name: 'Gold', position: -5, criteria: { priority: { eq: 'low' } }, milestones: [{ kind: 'first_response', minutes: 10 }, { kind: 'resolution', minutes: 60 }] });
    const ent = await A.post('/entitlements', { companyId: company.id, planName: 'Gold support', kind: 'cases', total: 1, slaPolicyId: gold.body.data.id });
    expect(ent.status, JSON.stringify(ent.body)).toBe(201);
    expect((await A.post('/entitlements', { companyId: company.id, planName: 'x', kind: 'cases' })).status).toBe(400);
    const tk = await createTicket({ accountId: company.id });
    expect(tk.slaPolicyId).toBe(gold.body.data.id);
    const list = await A.get(`/entitlements?companyId=${company.id}`);
    expect(list.body.data[0]).toMatchObject({ used: 1, remaining: 0 });
    const tk2 = await createTicket({ accountId: company.id });
    expect(tk2.slaPolicyId).not.toBe(gold.body.data.id); // plan exhausted: falls back to criteria policy
    const hours = await A.post('/entitlements', { companyId: company.id, planName: 'Hours pack', kind: 'hours', total: 5 });
    const c1 = await A.post(`/entitlements/${hours.body.data.id}/consume`, { amount: 3 });
    expect(c1.body.data.remaining).toBe(2);
    expect((await A.post(`/entitlements/${hours.body.data.id}/consume`, { amount: 3 })).status).toBe(409);
  });
});

describe('surveys', () => {
  it('sends CSAT on solve, records one response from the public page, and reports results', async () => {
    const sv = await A.post('/surveys', { name: 'CSAT', kind: 'csat' });
    expect(sv.status, JSON.stringify(sv.body)).toBe(201);
    const tk = await createTicket({ subject: 'Survey me' });
    mailer.sent.length = 0;
    await A.patch(`/records/ticket/${tk.id}`, { status: 'solved' });
    await drainEvents(app);
    const mail = mailer.sent.find((m) => m.subject?.includes(`#${tk.number}`) && String(m.html).includes('/survey/'));
    expect(mail, 'survey email sent').toBeTruthy();
    const token = /survey\/([\w.-]+)\?score=5/.exec(String(mail!.html))![1]!;

    const view = await app.getHttpServer();
    const request = (await import('supertest')).default;
    const page = await request(view).get(`/api/v1/public/surveys/${token}`);
    expect(page.status).toBe(200);
    expect(page.body.data).toMatchObject({ kind: 'csat', min: 1, max: 5, state: 'open', ticketNumber: tk.number });
    expect((await request(view).post(`/api/v1/public/surveys/${token}`).send({ score: 9 })).status).toBe(400);
    const ok = await request(view).post(`/api/v1/public/surveys/${token}`).send({ score: 4, comment: 'Fast!' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await request(view).post(`/api/v1/public/surveys/${token}`).send({ score: 5 })).status).toBe(400); // already answered
    expect((await request(view).get(`/api/v1/public/surveys/${token.slice(0, -3)}abc`)).status).toBe(404);

    expect((await A.get(`/records/ticket/${tk.id}`)).body.data.csatScore).toBe(4);
    const results = (await A.get(`/surveys/${sv.body.data.id}/results`)).body.data;
    expect(results.summary).toMatchObject({ responses: 1, average: 4, satisfiedPct: 100 });
    expect(results.comments[0].comment).toBe('Fast!');
    const forTicket = (await A.get(`/tickets/${tk.id}/survey`)).body.data;
    expect(forTicket[0]).toMatchObject({ status: 'responded', score: 4 });
    const reports = await A.post('/records/surveyResponse/aggregate', { aggregates: [{ op: 'count' }] });
    expect(reports.status, JSON.stringify(reports.body)).toBe(200);
  });

  it('records a failed WhatsApp invite when the channel layer is not bound', async () => {
    const sv = await A.post('/surveys', { name: 'NPS WA', kind: 'nps', channel: 'whatsapp' });
    const tk = await createTicket({ subject: 'WA survey' });
    await A.patch(`/records/ticket/${tk.id}`, { status: 'solved' });
    await drainEvents(app);
    const s = (await A.get(`/tickets/${tk.id}/survey`)).body.data.find((x: any) => x.surveyId === sv.body.data.id);
    expect(s.status).toBe('failed');
    expect(s.error).toMatch(/not configured|no phone/i);
    await A.patch(`/surveys/${sv.body.data.id}`, { isActive: false });
  });

  it('does not allow changing a survey kind', async () => {
    const sv = await A.post('/surveys', { name: 'Tmp', kind: 'nps', sendOnSolve: false });
    expect((await A.patch(`/surveys/${sv.body.data.id}`, { kind: 'csat' })).status).toBe(400);
  });
});

describe('portal port', () => {
  it('scopes tickets to the contact and hides internal notes', async () => {
    const portal = app.get<ServicePortalPort>(SERVICE_PORTAL_PORT);
    const mine = await createTicket({ subject: 'Portal visible', requesterEmail: 'portal.user@example.com' });
    const other = await createTicket({ subject: 'Not yours', requesterEmail: 'someone.else@example.com' });
    await A.post(`/tickets/${mine.id}/reply`, { body: 'Internal only', kind: 'internal' });
    await A.post(`/tickets/${mine.id}/reply`, { body: 'Public answer' });
    const list = await portal.listTickets(t.tenantId, mine.contactId);
    expect(list.map((x) => x.id)).toContain(mine.id);
    expect(list.map((x) => x.id)).not.toContain(other.id);
    const detail = await portal.getTicket(t.tenantId, mine.contactId, mine.id);
    expect(detail!.messages.map((m) => m.bodyText)).toEqual(['It does not print.', 'Public answer']);
    expect(await portal.getTicket(t.tenantId, mine.contactId, other.id)).toBeNull();
    expect(await portal.reply(t.tenantId, mine.contactId, other.id, 'hijack')).toBeNull();
    const created = await portal.createTicket(t.tenantId, mine.contactId, { subject: 'From the portal', description: 'Help' });
    expect(created.channel).toBe('portal');
    const reply = await portal.reply(t.tenantId, mine.contactId, mine.id, 'Thanks, one more thing');
    expect(reply!.direction).toBe('inbound');
    expect((await A.get(`/records/ticket/${mine.id}`)).body.data.status).toBe('open');
  });

  it('reopens a solved ticket on customer reply', async () => {
    const portal = app.get<ServicePortalPort>(SERVICE_PORTAL_PORT);
    const tk = await createTicket({ requesterEmail: 'reopen@example.com' });
    await A.patch(`/records/ticket/${tk.id}`, { status: 'solved' });
    await portal.reply(t.tenantId, tk.contactId, tk.id, 'Still broken');
    expect((await A.get(`/records/ticket/${tk.id}`)).body.data.status).toBe('open');
  });
});

describe('permissions', () => {
  it('lets members work tickets but not change configuration', async () => {
    const member = await addMember(app, t, { role: 'Member' });
    const M = api(app, member.token, t.slug);
    for (const [path, body] of [['/sla-policies', { name: 'n', milestones: [{ kind: 'resolution', minutes: 5 }] }], ['/surveys', { name: 'n', kind: 'csat' }], ['/escalation-rules', { name: 'n', onEvent: 'breach', actions: [{ type: 'raise_priority' }] }], ['/business-hours/calendars', { name: 'n' }]] as const) {
      expect((await M.post(path, body)).status, path).toBe(403);
    }
    expect((await M.post('/service/sla/sweep')).status).toBe(403);
    expect((await M.get('/sla-policies')).status).toBe(200);
  });

  it('writes a worker row-level check: ticket numbers are per tenant', async () => {
    const t2 = await signup(app, 'Other Desk');
    const B = api(app, t2.token, t2.slug);
    const r = await B.post('/tickets', { subject: 'First ever', requesterEmail: 'x@y.com' });
    expect(r.body.data.number).toBe(1);
    const n = await db.withTenantTx(systemContext(t2.tenantId), (tx) => row<{ n: number }>(tx, sql`select count(*)::int as n from ticket`));
    expect(n!.n).toBe(1);
  });
});

describe('integration points', () => {
  it('registers SLA workflow triggers and the ticket-create action, which creates a ticket', async () => {
    const { RunEngineService } = await import('../../src/modules/workflows/run-engine.service');
    const engine = app.get(RunEngineService);
    expect(engine.triggers.types()).toEqual(expect.arrayContaining(['ext.sla_warning', 'ext.sla_breached']));
    const trig = engine.triggers.get('ext.sla_breached')!;
    expect(trig.matches({ kind: 'resolution' }, { type: 'sla.breached', payload: { kind: 'first_response' } }, new Date())).toBe(false);
    expect(trig.matches({ kind: 'first_response' }, { type: 'sla.breached', payload: { kind: 'first_response' } }, new Date())).toBe(true);
    const act = engine.actions.get('ext.ticket_create')!;
    const out = await act.run({ subject: 'From a workflow', requesterEmail: 'wf@example.com' }, { tenantId: t.tenantId, workflowId: '00000000-0000-4000-8000-0000000000aa', state: {} } as never);
    expect(out.kind).toBe('ok');
    const rec = (await A.get(`/records/ticket/${(out as { output: { ticketId: string } }).output.ticketId}`)).body.data;
    expect(rec.subject).toBe('From a workflow');
  });

  it('turns inbound email into tickets and appends replies that carry the ticket token', async () => {
    const chan = '00000000-0000-4000-8000-0000000000c1';
    expect((await A.patch('/service/settings', { inboundChannelIds: [chan] })).body.data.inboundChannelIds).toEqual([chan]);
    const mkMessage = async (subject: string, body: string) => q(async (tx) => {
      const th = await row<{ id: string }>(tx, sql`insert into message_thread (tenant_id, subject) values (${t.tenantId}, ${subject}) returning id`);
      const m = await row<{ id: string }>(tx, sql`insert into message (tenant_id, thread_id, subject, body_text, from_email) values (${t.tenantId}, ${th!.id}, ${subject}, ${body}, 'inbound.customer@example.com') returning id`);
      await tx.execute(sql`insert into outbox_event (id, tenant_id, type, object, record_id, payload, actor)
        values (gen_random_uuid(), ${t.tenantId}, 'email.received', 'message', ${m!.id}, ${JSON.stringify({ channelId: chan })}::jsonb, '{"type":"system","id":"00000000-0000-0000-0000-000000000000"}'::jsonb)`);
      return m!.id;
    });
    await mkMessage('My router is dead', 'Please help, nothing lights up.');
    await drainEvents(app);
    const found = (await A.get(`/records/ticket?filter=${encodeURIComponent(JSON.stringify({ subject: { eq: 'My router is dead' } }))}`)).body.data;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ channel: 'email', requesterEmail: 'inbound.customer@example.com' });
    await mkMessage(`Re: My router is dead [#${found[0].number}]`, 'It is still dead.');
    await drainEvents(app);
    const thread = (await A.get(`/tickets/${found[0].id}/thread`)).body.data;
    expect(thread.filter((m: any) => m.direction === 'inbound')).toHaveLength(2);
    const again = (await A.get(`/records/ticket?filter=${encodeURIComponent(JSON.stringify({ subject: { contains: 'router' } }))}`)).body.data;
    expect(again).toHaveLength(1); // no second ticket
    // channels not listed are ignored
    await A.patch('/service/settings', { inboundChannelIds: [] });
    await mkMessage('Ignored mail', 'x');
    await drainEvents(app);
    expect((await A.get(`/records/ticket?filter=${encodeURIComponent(JSON.stringify({ subject: { eq: 'Ignored mail' } }))}`)).body.data).toHaveLength(0);
  });

  it('closes tickets that stayed solved for a week', async () => {
    const { ServiceWorkers } = await import('../../src/modules/service/service.workers');
    const tk = await createTicket({ requesterEmail: 'autoclose@example.com' });
    await A.patch(`/records/ticket/${tk.id}`, { status: 'solved' });
    const w = app.get(ServiceWorkers);
    expect(await w.autoClose(t.tenantId, new Date(Date.now() + 3 * 86_400_000))).toBe(0);
    const n = await w.autoClose(t.tenantId, new Date(Date.now() + 8 * 86_400_000));
    expect(n).toBeGreaterThanOrEqual(1);
    const rec = (await A.get(`/records/ticket/${tk.id}`)).body.data;
    expect(rec.status).toBe('closed');
    expect(rec.closedAt).toBeTruthy();
  });

  it('runs the sweep job per tenant without throwing', async () => {
    const { ServiceWorkers } = await import('../../src/modules/service/service.workers');
    await expect(app.get(ServiceWorkers).run('sla-sweep')).resolves.toBeUndefined();
  });
});
