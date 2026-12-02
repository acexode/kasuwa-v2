import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import callCentre from '../../../messages/en/callCentre.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { CallCentreLeaderboardPage, RankChange, type Board } from '../gamification/call-centre-leaderboard-page';
import { clock, firstName } from '../callcentre/cc-ui';
import { lineAt, QaReviewPage, scoreOutOfFive } from '../qa/qa-review-page';
import { peaksOf } from '../qa/review-audio';
import { Spark, slTone, waitTone, WallboardLivePage, type Live } from '../wallboards/wallboard-live-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/wallboards', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, callCentre };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('helpers', () => {
  it('formats clocks and first names', () => {
    expect(clock(252)).toBe('4:12');
    expect(clock(3725)).toBe('1:02:05');
    expect(clock(null)).toBe('—');
    expect(firstName('Emeka Nwosu')).toBe('Emeka');
  });
  it('grades a queue by how far under target it is and by how long the oldest caller has waited', () => {
    expect(slTone(85, 80)).toBe('ok');
    expect(slTone(74, 80)).toBe('warn');
    expect(slTone(66, 80)).toBe('crit');
    expect(slTone(null, 80)).toBe('ok');
    expect(waitTone(30)).toBe('ok');
    expect(waitTone(108)).toBe('warn');
    expect(waitTone(252)).toBe('crit');
  });
  it('scores out of five from the answered criteria only, weights counted', () => {
    const sections = [{ id: 's', title: 'S', weight: 1, questions: [
      { id: 'a', text: 'A', type: 'scale' as const, max: 5, weight: 1, autoFail: false },
      { id: 'b', text: 'B', type: 'scale' as const, max: 5, weight: 1, autoFail: false },
      { id: 'c', text: 'C', type: 'yesno' as const, max: 5, weight: 2, autoFail: false },
    ] }];
    expect(scoreOutOfFive(sections, {})).toBeNull();
    expect(scoreOutOfFive(sections, { a: 3, b: 1 })).toBe(2);
    expect(scoreOutOfFive(sections, { a: 5, b: null, c: false })).toBeCloseTo(5 / 3, 5);
  });
  it('finds the transcript line a time falls on', () => {
    const lines = [{ speaker: 'agent' as const, text: 'a', atMs: 1000 }, { speaker: 'customer' as const, text: 'b', atMs: 5000 }];
    expect(lineAt(lines, 500)).toBe(-1);
    expect(lineAt(lines, 5000)).toBe(1);
  });
  it('scales waveform peaks to the loudest bucket', () => {
    const p = peaksOf([0, 0.5, 0, 1], 4);
    expect(p).toEqual([0, 0.5, 0, 1]);
    expect(peaksOf([0, 0, 0, 0], 4)).toEqual([0, 0, 0, 0]);
  });
  it('draws a sparkline only with two known points', () => {
    const { container, rerender } = render(<Spark points={[null, 50, null, null, null, null]} tone="ok" label="trend" />);
    expect(container.querySelector('svg')).toBeNull();
    rerender(<Spark points={[40, 60, null, 80, null, 100]} tone="crit" label="trend" />);
    expect(container.querySelector('polyline')).not.toBeNull();
  });
});

const live = (over: Partial<Live> = {}): Live => ({
  at: '2026-11-29T10:00:00Z', updateEverySeconds: 5, queueOptions: [{ id: 'q1', name: 'Billing' }, { id: 'q2', name: 'Network faults' }],
  waiting: { count: 23, oldestSeconds: 252, oldestQueue: 'Network faults' },
  serviceLevel: { pct: 81, targetPct: 80, targetSeconds: 20 }, answered: { answered: 1284, offered: 1326 }, abandoned: { pct: 3.1, count: 42, targetPct: 4 },
  avgHandle: { seconds: 402, lastWeekSeconds: 384 },
  queues: [
    { id: 'q1', name: 'Billing', waiting: 9, oldestSeconds: 108, free: 2, onCall: 6, wrap: 1, serviceLevelPct: 74, slTargetPct: 80, spark: [60, 70, 65, 80, 75, 74] },
    { id: 'q2', name: 'Network faults', waiting: 8, oldestSeconds: 252, free: 1, onCall: 4, wrap: 1, serviceLevelPct: 66, slTargetPct: 80, spark: [80, 70, 60, 55, 60, 66] },
  ],
  agents: { signedIn: 31, rostered: 41, byState: { AVAILABLE: 6, ON_CALL: 18, WRAP_UP: 4, BREAK: 3, OFFLINE: 10 } },
  floor: [
    { memberId: 'm1', name: 'Chidinma Okeke', state: 'ON_CALL', sinceSeconds: 1120, queue: 'Billing', callsToday: 31, ahtSeconds: 358, contact: 'Adaeze Eze' },
    { memberId: 'm2', name: 'Emeka Nwosu', state: 'BREAK', sinceSeconds: 1330, queue: 'Billing', callsToday: 19, ahtSeconds: 391, contact: null },
    { memberId: 'm3', name: 'Off Duty', state: 'OFFLINE', sinceSeconds: 0, queue: null, callsToday: 0, ahtSeconds: null, contact: null },
  ],
  attention: [
    { kind: 'queue_under_target', severity: 'critical', data: { queue: 'Network faults', sl: 66, target: 80, oldestSeconds: 252, free: 1 }, action: { kind: 'move_agents', count: 2 } },
    { kind: 'break_over', severity: 'critical', data: { name: 'Emeka Nwosu', overMinutes: 7, startedAt: '2026-11-29T09:00:00Z', allowed: 15 }, action: { kind: 'message', memberId: 'm2' } },
    { kind: 'long_call', severity: 'warning', data: { name: 'Chidinma Okeke', seconds: 1120, queue: 'Billing', contact: 'Adaeze Eze' }, action: { kind: 'listen_in' } },
  ],
  ...over,
});

describe('Wallboard', () => {
  const handlers = (l: Live, nudged?: { body?: unknown }) => [
    noRefresh,
    http.get('/api/v1/wallboards/live', () => HttpResponse.json({ data: l })),
    http.get('/api/v1/wallboards', () => HttpResponse.json({ data: [{ id: 'b1', name: 'Floor wall', source: 'computed', campaign: null, slaSeconds: 20 }] })),
    http.get('/api/v1/telephony/console', () => HttpResponse.json({ data: { configured: true, url: 'https://dialler.example/console', mode: 'link' } })),
    http.post('/api/v1/wallboards/live/nudge', async ({ request }) => { if (nudged) nudged.body = await request.json(); return HttpResponse.json({ data: { sent: true } }); }),
  ];

  it('shows the headline figures, the queue table, agent states and what needs attention', async () => {
    server.use(...handlers(live()));
    renderApp(<WallboardLivePage />, { msgs });
    expect(await screen.findByText('Oldest 4:12 · Network faults')).toBeInTheDocument();
    expect(screen.getByText('81%')).toBeInTheDocument();
    expect(screen.getByText('Target 80% in 20 s')).toBeInTheDocument();
    expect(screen.getByText('1,284')).toBeInTheDocument();
    expect(screen.getByText('of 1,326 offered')).toBeInTheDocument();
    expect(screen.getByText('42 calls · target under 4%')).toBeInTheDocument();
    expect(screen.getByText('6:42')).toBeInTheDocument();
    expect(screen.getByText(/Up 0:18 on last/)).toBeInTheDocument();
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]!).getByText('Billing')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('74%')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('66%')).toBeInTheDocument();
    expect(screen.getByText('31 signed in of 41 rostered')).toBeInTheDocument();
    // Floor shows signed-in agents only, with their queue, calls and AHT.
    expect(screen.getByText('Billing · 31 calls · AHT 5:58')).toBeInTheDocument();
    expect(screen.queryByText('Off Duty')).toBeNull();
    expect(screen.getByText('Network faults is under target')).toBeInTheDocument();
    expect(screen.getByText('SL 66% against 80%. Oldest caller has waited 4:12. 1 agent free.')).toBeInTheDocument();
    expect(screen.getByText('Move 2 agents')).toBeInTheDocument();
    expect(screen.getByText('Emeka’s break is over by 7 min')).toBeInTheDocument();
    expect(screen.getByText('Chidinma has been on one call for 18:40')).toBeInTheDocument();
    expect(screen.getByText('Billing · Adaeze Eze')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Listen in' })).toHaveAttribute('href', 'https://dialler.example/console');
  });

  it('sends a nudge from the wallboard', async () => {
    const nudged: { body?: unknown } = {};
    server.use(...handlers(live(), nudged));
    renderApp(<WallboardLivePage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Message Emeka' }));
    await waitFor(() => expect(nudged.body).toEqual({ memberId: 'm2', kind: 'break_over' }));
  });

  it('says so when nothing needs attention, nobody waits and no queue exists', async () => {
    server.use(...handlers(live({ attention: [], queues: [], floor: [], waiting: { count: 0, oldestSeconds: 0, oldestQueue: null } })));
    renderApp(<WallboardLivePage />, { msgs });
    expect(await screen.findByText('No callers waiting')).toBeInTheDocument();
    expect(screen.getByText('Nothing needs attention right now.')).toBeInTheDocument();
    expect(screen.getByText('No voice queues yet')).toBeInTheDocument();
    expect(screen.getByText('Nobody is signed in to the queues.')).toBeInTheDocument();
  });

  it('flags an under-target service level and a slower handle time with the champagne edge text', async () => {
    server.use(...handlers(live({ serviceLevel: { pct: 70, targetPct: 80, targetSeconds: 20 } })));
    renderApp(<WallboardLivePage />, { msgs });
    expect((await screen.findByText('Target 80% in 20 s')).className).toContain('text-champagne-text');
    expect(screen.getByText(/Up 0:18/).className).toContain('text-champagne-text');
  });
});

const review = (over: Record<string, unknown> = {}) => ({
  id: 'e1', callId: 'c1', status: 'DRAFT', agentId: 'a1', evaluatorId: 'me', answers: { q1: 3, q2: 1, q3: 5, q4: 3 }, notes: { q1: 'Asked for the number again after a transfer' },
  scorecard: { id: 's', name: 'Customer care v3', passMark: 80, sections: [{ id: 's1', title: 'Care', weight: 1, questions: ['Greeting and ID check', 'Compliance', 'Issue resolution', 'Communication', 'Close and survey offer'].map((text, i) => ({ id: `q${i + 1}`, text, type: 'scale', max: 5, weight: 1, autoFail: false })) }] },
  call: { id: 'c1', ref: 'CL-8F2A', queue: 'Billing', direction: 'INBOUND', startedAt: '2026-11-28T08:14:00Z', durationSeconds: 392, hasRecording: false, mos: 4.3, jitterMs: 12, packetLossPct: 0.4, agentName: 'Chidinma Okeke', contactName: 'Adaeze Eze' },
  flags: [{ kind: 'notice_not_played', severity: 'critical', atMs: 31000, value: null }],
  coaching: [{ id: 'n1', atMs: 141000, body: 'Read the transfer note before asking for details again.', shared: true, author: 'Ngozi' }], complianceRisk: null, ...over,
});
const queue = {
  counts: { toReview: 50, reviewed: 12, all: 62 }, scorecard: 'Customer care v3',
  items: [
    { evaluationId: 'e1', callId: 'c1', ref: 'CL-8F2A', status: 'DRAFT', score: null, agentName: 'Chidinma Okeke', queue: 'Billing', startedAt: new Date().toISOString(), durationSeconds: 392, flags: [{ kind: 'notice_not_played', severity: 'critical', atMs: 31000, value: null }, { kind: 'low_csat', severity: 'critical', atMs: null, value: 1 }] },
    { evaluationId: 'e2', callId: 'c2', ref: 'CL-8E91', status: 'DRAFT', score: null, agentName: 'Emeka Nwosu', queue: 'Billing', startedAt: new Date(Date.now() - 86_400_000 * 5).toISOString(), durationSeconds: 485, flags: [{ kind: 'long_silence', severity: 'warning', atMs: 32000, value: 48 }] },
  ],
};

describe('QA review', () => {
  const handlers = (seen: { calls: { m: string; url: string; body?: unknown }[] }) => [
    noRefresh,
    http.get('/api/v1/qa/review-queue', ({ request }) => { seen.calls.push({ m: 'GET', url: request.url }); return HttpResponse.json({ data: queue }); }),
    http.get('/api/v1/qa/evaluations/e1/review', () => HttpResponse.json({ data: review() })),
    http.get('/api/v1/qa/evaluations/e2/review', () => HttpResponse.json({ data: review({ id: 'e2', callId: 'c2', call: { ...review().call, id: 'c2', ref: 'CL-8E91', agentName: 'Emeka Nwosu' }, flags: [], coaching: [] }) })),
    http.get('/api/v1/telephony/calls/:id/transcript', () => HttpResponse.json({ data: [
      { speaker: 'agent', text: 'Good morning, this is Chidinma from Crestline.', atMs: 31000 }, { speaker: 'customer', text: 'I recharged ₦2,000 yesterday.', atMs: 36000 }, { speaker: 'customer', text: 'I already gave it to the last person.', atMs: 141000 },
    ] })),
    http.patch('/api/v1/qa/evaluations/:id', async ({ request }) => { seen.calls.push({ m: 'PATCH', url: request.url, body: await request.json() }); return HttpResponse.json({ data: {} }); }),
    http.post('/api/v1/qa/evaluations/:id/coaching-notes', async ({ request }) => { seen.calls.push({ m: 'POST', url: request.url, body: await request.json() }); return HttpResponse.json({ data: { id: 'n2' } }); }),
    http.post('/api/v1/qa/evaluations/:id/submit', ({ request }) => { seen.calls.push({ m: 'POST', url: request.url }); return HttpResponse.json({ data: {} }); }),
    http.post('/api/v1/qa/evaluations/:id/compliance-risk', ({ request }) => { seen.calls.push({ m: 'POST', url: request.url }); return HttpResponse.json({ data: { id: 'r1', created: true } }); }),
  ];

  it('lists flagged calls, opens the first, and shows the call, transcript, score and coaching notes', async () => {
    const seen = { calls: [] as { m: string; url: string }[] };
    server.use(...handlers(seen));
    renderApp(<QaReviewPage />, { msgs });
    expect(await screen.findByText('Chidinma Okeke and Adaeze Eze')).toBeInTheDocument();
    expect(screen.getByText('50 to review')).toBeInTheDocument();
    expect(screen.getByText(/scorecard: Customer care v3/)).toBeInTheDocument();
    expect(screen.getAllByText('Notice not played').length).toBeGreaterThan(0);
    expect(screen.getByText('CSAT 1')).toBeInTheDocument();
    expect(screen.getByText('Long silence 0:48')).toBeInTheDocument();
    expect(screen.getByText('CL-8F2A · Billing · inbound', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('4.3')).toBeInTheDocument();
    expect(screen.getByText('12 ms')).toBeInTheDocument();
    expect(screen.getByText('0.4%')).toBeInTheDocument();
    expect(screen.getByText(/The recording notice was not played\. The call reached the agent at 0:31 without it\./)).toBeInTheDocument();
    expect(screen.getByText('Jump to 0:31')).toBeInTheDocument();
    expect(await screen.findByText('Good morning, this is Chidinma from Crestline.')).toBeInTheDocument();
    expect(screen.getByText('This call has no recording.')).toBeInTheDocument();
    expect(screen.getByText('3.0')).toBeInTheDocument();
    expect(screen.getByText('Not scored')).toBeInTheDocument();
    expect(screen.getByText('Asked for the number again after a transfer')).toBeInTheDocument();
    expect(screen.getByText('Read the transfer note before asking for details again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Coaching notes')).toHaveAttribute('placeholder', 'Add a note at 0:00…');
    expect(screen.getByRole('checkbox', { name: /Share with Chidinma when saved/ })).toBeInTheDocument();
  });

  it('will not submit until every criterion is scored, then saves answers, the note and the review', async () => {
    const seen = { calls: [] as { m: string; url: string; body?: unknown }[] };
    server.use(...handlers(seen));
    renderApp(<QaReviewPage />, { msgs });
    await screen.findByText('Chidinma Okeke and Adaeze Eze');
    await userEvent.click(screen.getByRole('button', { name: 'Save review' }));
    expect(await screen.findByText('Score every criterion first, or mark it not applicable.')).toBeInTheDocument();
    expect(seen.calls.some((c) => c.m === 'PATCH')).toBe(false);
    // Mark the last criterion not applicable, add a note and save.
    await userEvent.click(screen.getByRole('button', { name: 'Not scored' }));
    expect(screen.getByRole('button', { name: 'Not applicable' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Coaching notes'), 'Offer the survey.');
    await userEvent.click(screen.getByRole('button', { name: 'Save review' }));
    await waitFor(() => expect(seen.calls.some((c) => c.url.endsWith('/submit'))).toBe(true));
    const patch = seen.calls.find((c) => c.m === 'PATCH')!;
    expect(patch.body).toEqual({ answers: { q1: 3, q2: 1, q3: 5, q4: 3, q5: null } });
    expect(seen.calls.find((c) => c.url.endsWith('/coaching-notes'))!.body).toEqual({ atMs: 0, body: 'Offer the survey.', shared: true });
  });

  it('changes a score, and raises a compliance risk once', async () => {
    const seen = { calls: [] as { m: string; url: string; body?: unknown }[] };
    server.use(...handlers(seen));
    renderApp(<QaReviewPage />, { msgs });
    await screen.findByText('Chidinma Okeke and Adaeze Eze');
    const group = screen.getByRole('radiogroup', { name: 'Compliance' });
    await userEvent.click(within(group).getByRole('radio', { name: '4' }));
    expect(within(group).getByRole('radio', { name: '4' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('4 / 5')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Raise compliance risk' }));
    await waitFor(() => expect(seen.calls.some((c) => c.url.endsWith('/compliance-risk'))).toBe(true));
    expect(await screen.findByRole('button', { name: 'Compliance risk raised' })).toBeDisabled();
  });

  it('lists a flagged call nobody has scored as "Not scored", and opening it starts an evaluation and shows the check evidence', async () => {
    const seen = { calls: [] as { m: string; url: string }[] };
    const evidence = { expected: 'This call may be recorded for quality and training purposes.', closest: { text: 'Hello, how can I help?', atMs: 1000 }, score: 0 };
    const pending = { evaluationId: null, callId: 'c9', ref: 'CL-9A01', status: 'NOT_SCORED', score: null, agentName: 'Zainab Bello', queue: 'Billing', startedAt: new Date().toISOString(), durationSeconds: 200, flags: [{ kind: 'notice_not_played', severity: 'critical', atMs: 1000, value: null, evidence }] };
    server.use(
      http.get('/api/v1/qa/review-queue', () => HttpResponse.json({ data: { ...queue, items: [...queue.items, pending] } })),
      http.post('/api/v1/qa/calls/c9/start-review', ({ request }) => { seen.calls.push({ m: 'POST', url: request.url }); return HttpResponse.json({ data: { evaluationId: 'e9', created: true } }); }),
      http.get('/api/v1/qa/evaluations/e9/review', () => HttpResponse.json({ data: review({ id: 'e9', callId: 'c9', call: { ...review().call, id: 'c9', ref: 'CL-9A01', agentName: 'Zainab Bello' }, flags: [{ kind: 'notice_not_played', severity: 'critical', atMs: 1000, value: null, evidence }], coaching: [] }) })),
      ...handlers(seen),
    );
    renderApp(<QaReviewPage />, { msgs });
    await screen.findByText('Chidinma Okeke and Adaeze Eze');
    expect(seen.calls.some((c) => c.url.includes('start-review'))).toBe(false); // listing does not start anything
    await userEvent.click(screen.getByRole('button', { name: /Zainab Bello/ }));
    await waitFor(() => expect(seen.calls.some((c) => c.url.endsWith('/c9/start-review'))).toBe(true));
    expect(await screen.findByText('Zainab Bello and Adaeze Eze')).toBeInTheDocument();
    expect(screen.getByText('Script: “This call may be recorded for quality and training purposes.”')).toBeInTheDocument();
    expect(screen.getByText('Closest heard: “Hello, how can I help?”')).toBeInTheDocument();
  });

  it('filters the queue by tab and search, and opens another call', async () => {
    const seen = { calls: [] as { m: string; url: string }[] };
    server.use(...handlers(seen));
    renderApp(<QaReviewPage />, { msgs });
    await screen.findByText('Chidinma Okeke and Adaeze Eze');
    await userEvent.click(screen.getByRole('tab', { name: 'Reviewed' }));
    await waitFor(() => expect(seen.calls.some((c) => c.url.includes('tab=reviewed'))).toBe(true));
    await userEvent.type(screen.getByLabelText('Flag, agent, queue'), 'emeka');
    await waitFor(() => expect(seen.calls.some((c) => c.url.includes('q=emeka'))).toBe(true));
    await userEvent.click(screen.getAllByRole('button', { name: /Emeka Nwosu/ })[0]!);
    expect(await screen.findByText('Emeka Nwosu and Adaeze Eze')).toBeInTheDocument();
  });

  it('shows an honest empty queue', async () => {
    server.use(noRefresh, http.get('/api/v1/qa/review-queue', () => HttpResponse.json({ data: { counts: { toReview: 0, reviewed: 0, all: 0 }, scorecard: null, items: [] } })));
    renderApp(<QaReviewPage />, { msgs });
    expect(await screen.findByText('Nothing to review')).toBeInTheDocument();
    expect(screen.getByText('0 to review')).toBeInTheDocument();
  });
});

const row = (rank: number, name: string, team: string, over: Record<string, unknown> = {}) => ({ rank, rankChange: null, memberId: `m${rank}`, name, team, calls: 400 - rank, ahtSeconds: 370, qa: 90 - rank, csat: 4.5, adherence: null, overall: 95 - rank, ...over });
const board = (over: Partial<Board> = {}): Board => ({
  period: 'month', from: '2026-10-31T23:00:00Z', to: '2026-11-29T10:00:00Z', agentCount: 24, weights: { qa: 40, csat: 30, calls: 20, adherence: 10 }, callsPerDay: 20, coverage: { adherence: 'unavailable' },
  supervisor: true, teams: ['Billing', 'Roaming'], viewerMemberId: 'm2',
  rows: [row(1, 'Ngozi Eze', 'Roaming', { rankChange: 2 }), row(2, 'Chidinma Okeke', 'Billing'), row(3, 'Kwame Owusu', 'SIM and line', { rankChange: -1 })],
  shown: 3, recentBadges: [{ memberId: 'm5', name: 'Zainab Bello', badge: 'Quality star', awardedAt: '2026-11-28T10:00:00Z' }],
  team: { callsTopTen: 3815, csat: { avg: 4.2, responses: 1284 }, serviceLevel: { pct: 81, targetPct: 80, targetSeconds: 20 } },
  improved: [{ memberId: 'm9', name: 'Seun Adeyemi', rankChange: 4, move: { metric: 'qa', from: 68, to: 81, change: 13 }, afterCoaching: true }],
  support: [{ memberId: 'm8', name: 'Emeka Nwosu', queue: 'Billing', move: { metric: 'qa', from: 81, to: 72, change: 9 }, longSilenceCalls: 3 }],
  ...over,
});

describe('Leaderboard', () => {
  const handlers = (b: Board, seen?: { urls: string[]; weights?: unknown }) => [
    noRefresh,
    http.get('/api/v1/call-centre/leaderboard', ({ request }) => { seen?.urls.push(request.url); return HttpResponse.json({ data: b }); }),
    http.put('/api/v1/call-centre/scoring', async ({ request }) => { if (seen) seen.weights = await request.json(); return HttpResponse.json({ data: {} }); }),
  ];

  it('shows the podium, the ranked table, the weights line and both side lists', async () => {
    server.use(...handlers(board()));
    renderApp(<CallCentreLeaderboardPage />, { msgs });
    expect(await screen.findByText('November · 24 agents · ranked by overall score')).toBeInTheDocument();
    expect(screen.getByText(/QA 40% · CSAT 30% · calls handled against target 20% · schedule adherence 10%/)).toBeInTheDocument();
    expect(screen.getAllByText('Ngozi Eze').length).toBe(2); // podium and row
    expect(screen.getByText('Roaming · QA 89 · CSAT 4.5')).toBeInTheDocument();
    expect(screen.getByTitle('Up 2')).toBeInTheDocument();
    expect(screen.getByTitle('Down 1')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(2); // no rank change for 2nd, and no adherence anywhere
    expect(screen.getByText('Showing top 3 of 24', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('QA 68 → 81 after coaching')).toBeInTheDocument();
    expect(screen.getByText('QA down 9 points; 3 calls with long silences.')).toBeInTheDocument();
    expect(screen.getByText('Supervisors only')).toBeInTheDocument();
    expect(screen.getByText('Book a coaching session')).toBeInTheDocument();
  });

  it('hides the support list from people who are not supervisors and does not offer show all', async () => {
    server.use(...handlers(board({ supervisor: false, support: [] })));
    renderApp(<CallCentreLeaderboardPage />, { msgs });
    await screen.findByText('Most improved');
    expect(screen.queryByText('Could use support')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  });

  it('asks for another period, a team and everyone', async () => {
    const seen = { urls: [] as string[] };
    server.use(...handlers(board(), seen));
    renderApp(<CallCentreLeaderboardPage />, { msgs });
    await screen.findByText('Most improved');
    await userEvent.click(screen.getByRole('tab', { name: 'This week' }));
    await waitFor(() => expect(seen.urls.some((u) => u.includes('period=week'))).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    await waitFor(() => expect(seen.urls.some((u) => u.includes('all=true'))).toBe(true));
  });

  it('edits the weights and refuses a total other than 100', async () => {
    const seen = { urls: [] as string[], weights: undefined as unknown };
    server.use(...handlers(board(), seen));
    renderApp(<CallCentreLeaderboardPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Change weights' }));
    expect(await screen.findByText('Schedule adherence is not connected', { exact: false })).toBeInTheDocument();
    const qa = screen.getByLabelText('QA weight, percent');
    await userEvent.clear(qa);
    await userEvent.type(qa, '50');
    expect(screen.getByText('Total 110%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save weights' })).toBeDisabled();
    const csat = screen.getByLabelText('CSAT weight, percent');
    await userEvent.clear(csat);
    await userEvent.type(csat, '20');
    expect(screen.getByText('Total 100%')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save weights' }));
    await waitFor(() => expect(seen.weights).toEqual({ weights: { qa: 50, csat: 20, calls: 20, adherence: 10 }, callsPerDay: 20 }));
  });

  it('shows an honest empty state', async () => {
    server.use(...handlers(board({ rows: [], shown: 0, agentCount: 0, improved: [], support: [] })));
    renderApp(<CallCentreLeaderboardPage />, { msgs });
    expect(await screen.findByText('No calls handled in this period yet.')).toBeInTheDocument();
  });
});

describe('RankChange', () => {
  it('shows a dash when nothing moved', () => {
    renderApp(<RankChange change={0} />, { msgs });
    expect(screen.getByTitle('No change')).toBeInTheDocument();
  });
});
