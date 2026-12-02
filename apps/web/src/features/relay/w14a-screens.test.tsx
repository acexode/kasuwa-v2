import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import callCentre from '../../../messages/en/callCentre.json';
import scripting from '../../../messages/en/scripting.json';
import telephony from '../../../messages/en/telephony.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { ageText, CallsPage, mss, prettyNumber } from '../telephony/calls-page';
import { keyAt, longWaitText, QueuesPage, type Ivr } from '../telephony/queues-page';
import { caseLabel, insertAfter, isTerminal, languageCoverage, layoutGraph, newNode, nextId, nodeIssues, removeNode, stepOrder, toGraph, type Graph } from '../scripting/graph-edit';
import { hasUnpublished, ScriptsPage, shortAgo } from '../scripting/scripts-page';
import { summaryOf } from '../scripting/script-editor';
import { CallCentreNav } from './call-centre-nav';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/calls', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, callCentre, scripting, telephony };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('call helpers', () => {
  it('formats durations, ages and Nigerian numbers', () => {
    expect(mss(342)).toBe('5:42');
    expect(mss(null)).toBe('—');
    expect(ageText(134, 'h', 'min')).toBe('2 h 14 min');
    expect(ageText(14, 'h', 'min')).toBe('14 min');
    expect(prettyNumber('+2348111007919')).toBe('+234 811 100 7919');
    expect(prettyNumber('+234901530573')).toBe('+234 901 530 573');
    expect(prettyNumber('0803')).toBe('0803');
    expect(prettyNumber(null)).toBeNull();
  });
  it('says how long ago something happened in short units', () => {
    const w = { now: 'just now', min: 'min', h: 'h', d: 'd', wk: 'wk', ago: '{n} {unit} ago' };
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(shortAgo('2026-11-29T11:59:50Z', now, w)).toBe('just now');
    expect(shortAgo('2026-11-29T11:30:00Z', now, w)).toBe('30 min ago');
    expect(shortAgo('2026-11-29T07:00:00Z', now, w)).toBe('5 h ago');
    expect(shortAgo('2026-11-27T12:00:00Z', now, w)).toBe('2 d ago');
    expect(shortAgo('2026-11-08T12:00:00Z', now, w)).toBe('3 wk ago');
  });
  it('treats a draft-only script as having unpublished changes', () => {
    expect(hasUnpublished({ hasUnpublishedChanges: false, draftOnly: true })).toBe(true);
    expect(hasUnpublished({ hasUnpublishedChanges: false, draftOnly: false })).toBe(false);
  });
  it('words the long-wait rules and finds a key in a second menu', () => {
    const w = { callback: 'Callback {n} min', voicemail: 'voicemail {n} min' };
    expect(longWaitText({ callbackAfterSeconds: 180, voicemailAfterSeconds: 600 }, w)).toBe('Callback 3 min · voicemail 10 min');
    expect(longWaitText({ callbackAfterSeconds: null, voicemailAfterSeconds: 600 }, w)).toBe('voicemail 10 min');
    expect(longWaitText({ callbackAfterSeconds: null, voicemailAfterSeconds: null }, w)).toBe('');
    const cfg = { keys: [{ key: '1', name: 'A', action: 'QUEUE', thenQueue: false }, { key: '2', name: 'B', action: 'MENU', thenQueue: false, submenu: { name: 'B', keys: [{ key: '1', name: 'B1', action: 'QUEUE', thenQueue: false }] } }] } as unknown as Ivr;
    expect(keyAt(cfg, [0])?.name).toBe('A');
    expect(keyAt(cfg, [1, 0])?.name).toBe('B1');
    expect(keyAt(cfg, [3])).toBeUndefined();
  });
});

describe('script graph editing', () => {
  const g = (): Graph => ({
    start: 'greet',
    nodes: [
      { id: 'greet', type: 'say', text: 'Hello', next: 'check' },
      { id: 'check', type: 'branch', variable: 'ok', cases: [{ equals: 'yes', label: 'Matches', next: 'good' }], default: 'bad', defaultLabel: 'No match' },
      { id: 'good', type: 'say', text: 'Great', next: 'done' },
      { id: 'bad', type: 'transfer', target: 'Fraud desk' },
      { id: 'done', type: 'end', text: 'Bye' },
    ],
    translations: { ha: { greet: 'Sannu' } },
  });

  it('lays out a branch as columns and numbers the steps down then across', () => {
    const items = layoutGraph(g(), 'Otherwise');
    expect(items.map((i) => i.id)).toEqual(['greet', 'check']);
    const cols = items[1]!.columns!;
    expect(cols.map((c) => c.label)).toEqual(['Matches', 'No match']);
    expect(cols[0]!.items.map((i) => i.id)).toEqual(['good', 'done']);
    expect(cols[1]!.items.map((i) => i.id)).toEqual(['bad']);
    expect(stepOrder(items)).toEqual(['greet', 'check', 'good', 'done', 'bad']);
  });

  it('lets outcomes rejoin: the shared step continues the trunk', () => {
    const joined: Graph = { start: 'b', nodes: [{ id: 'b', type: 'branch', variable: 'x', cases: [{ equals: '1', next: 'l' }], default: 'r' }, { id: 'l', type: 'say', text: 'L', next: 'j' }, { id: 'r', type: 'say', text: 'R', next: 'j' }, { id: 'j', type: 'end' }] };
    const items = layoutGraph(joined, 'Otherwise');
    expect(items.map((i) => i.id)).toEqual(['b', 'j']);
    expect(items[0]!.columns!.map((c) => c.items.map((i) => i.id))).toEqual([['l'], ['r']]);
  });

  it('puts unreachable steps last and flags every problem', () => {
    const broken: Graph = { start: 'a', nodes: [{ id: 'a', type: 'say', text: '' }, { id: 'o', type: 'say', text: 'orphan', next: 'zzz' }, { id: 'f', type: 'form', fields: [] }, { id: 't', type: 'transfer', target: '' }, { id: 'q', type: 'question', text: 'Pick', answerType: 'choice', next: 'a' }] };
    expect(layoutGraph(broken, 'Otherwise').at(0)!.id).toBe('a');
    expect(nodeIssues(broken)).toMatchObject({ a: 'empty', o: 'missing', f: 'noFields', t: 'noTarget', q: 'noOptions' });
    expect(nodeIssues(g())).toEqual({});
  });

  it('inserts after a step, before a terminal step, and onto a branch otherwise path', () => {
    const afterSay = insertAfter(g(), 'good', { ...newNode('say', 'say1'), text: 'New' });
    expect(afterSay.nodes.find((n) => n.id === 'good')!.next).toBe('say1');
    expect(afterSay.nodes.find((n) => n.id === 'say1')!.next).toBe('done');
    const beforeEnd = insertAfter(g(), 'done', { ...newNode('callback', 'callback1'), text: 'Call back' });
    expect(beforeEnd.nodes.find((n) => n.id === 'good')!.next).toBe('callback1');
    expect(beforeEnd.nodes.find((n) => n.id === 'callback1')!.next).toBe('done');
    const onBranch = insertAfter(g(), 'check', { ...newNode('say', 'say2'), text: 'x' });
    expect(onBranch.nodes.find((n) => n.id === 'check')!.default).toBe('say2');
    expect(onBranch.nodes.find((n) => n.id === 'say2')!.next).toBe('bad');
    expect(nextId(g().nodes, 'say')).toBe('say1');
    expect(isTerminal('transfer')).toBe(true);
  });

  it('removes a step and joins the gap, including translations and the start', () => {
    const r = removeNode(g(), 'good');
    expect(r.nodes.find((n) => n.id === 'check')!.cases![0]!.next).toBe('done');
    const first = removeNode(g(), 'greet');
    expect(first.start).toBe('check');
    expect(first.translations!.ha).toEqual({});
  });

  it('saves a half-written draft in the API shape', () => {
    const half: Graph = { start: 'a', nodes: [{ id: 'a', type: 'say', text: '', next: 'b' }, { id: 'b', type: 'branch', variable: '', cases: [{ equals: 'x', next: '' }, { equals: 'y', next: 'a', label: '' }] }, { id: 'e', type: 'end', next: 'zz' } as never] , translations: { ha: { a: '  ', b: 'Sannu' } } };
    const out = toGraph(half);
    expect(out.nodes[0]).toMatchObject({ type: 'say', text: '' });
    expect(out.nodes[1]).toMatchObject({ variable: 'value', cases: [{ equals: 'y', next: 'a' }] });
    expect(out.nodes[1]!.cases![0]).not.toHaveProperty('label');
    expect(out.nodes[2]).not.toHaveProperty('next');
    expect(out.translations).toEqual({ ha: { b: 'Sannu' } });
  });

  it('counts how much of a translation is written, and labels cases', () => {
    expect(languageCoverage(g())).toEqual([{ code: 'en', pct: 100 }, { code: 'ha', pct: 33 }]);
    expect(caseLabel({ equals: 'yes', next: 'x' })).toBe('yes');
    expect(caseLabel({ gt: 5, next: 'x' })).toBe('> 5');
    expect(caseLabel({ label: 'ID matches', equals: 'x', next: 'x' })).toBe('ID matches');
  });

  it('summarises a step for the canvas', () => {
    const t = (k: string, v?: Record<string, string>) => `${k}${v ? JSON.stringify(v) : ''}`;
    expect(summaryOf({ id: 'a', type: 'say', text: 'Hi' }, t)).toBe('Hi');
    expect(summaryOf({ id: 'a', type: 'say', text: '' }, t, 'empty')).toBe('canvas.empty');
    expect(summaryOf({ id: 'f', type: 'form', fields: [{ object: 'person', field: 'city', label: 'City', required: true }] }, t)).toContain('City');
    expect(summaryOf({ id: 'b', type: 'branch', variable: 'x', cases: [] }, t)).toContain('x');
  });
});

describe('call centre nav', () => {
  it('lists the six tabs and marks the current one', () => {
    renderApp(<CallCentreNav current="calls" />, { msgs });
    const nav = screen.getByRole('navigation', { name: 'Call centre' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(['Calls', 'Scripts', 'Queues', 'Wallboard', 'QA', 'Leaderboard']);
    expect(within(nav).getByRole('link', { name: 'Calls' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Scripts' }).getAttribute('href')).toMatch(/\/scripts$/);
  });
});

const callsOverview = {
  range: 'today', line: { name: 'Main line', number: '+234 1 700 0550' },
  stats: { total: 214, inbound: 188, outbound: 26, inboundAnswered: 172, answeredPct: 91.5, missedToReturn: 6, oldestMissedAt: new Date(Date.now() - 134 * 60_000).toISOString(), avgTalkSeconds: 298, avgWrapSeconds: 44, avgWaitSeconds: 31, serviceLevelPct: 84, serviceLevelSeconds: 20 },
  tabs: { all: 214, missed: 16, voicemail: 4, outbound: 26, recorded: 198 }, total: 214, queues: ['Billing'], outcomes: ['Resolved'], agents: [{ id: 'm1', name: 'Chidinma Okeke' }],
  rows: [
    { id: 'c1', direction: 'INBOUND', result: 'ANSWERED', startedAt: '2026-11-29T22:56:00Z', number: '+2348111007919', contactName: 'Adaeze Eze', agentId: 'm1', agentName: 'Chidinma Okeke', queue: 'Billing', carrier: 'MTN', talkSeconds: 168, wrapSeconds: 30, waitSeconds: 12, outcome: 'Refund raised', hasRecording: true, qaScore: 86 },
    { id: 'c2', direction: 'INBOUND', result: 'MISSED', startedAt: '2026-11-29T21:14:00Z', number: '+2349011055433', contactName: null, agentId: null, agentName: null, queue: 'Network faults', carrier: null, talkSeconds: null, wrapSeconds: null, waitSeconds: 41, outcome: 'Abandoned in queue', hasRecording: false, qaScore: null },
  ],
};

describe('Calls screen', () => {
  it('shows the period figures, tabs and rows with a call back for the missed call', async () => {
    let placed: unknown;
    let seen = '';
    server.use(
      noRefresh,
      http.get('/api/v1/telephony/calls/overview', ({ request }) => { seen = new URL(request.url).search; return HttpResponse.json({ data: callsOverview }); }),
      http.post('/api/v1/telephony/calls/click-to-call', async ({ request }) => { placed = await request.json(); return HttpResponse.json({ data: { callId: 'x' } }); }),
    );
    renderApp(<CallsPage />, { msgs });
    expect(await screen.findByText('Adaeze Eze')).toBeInTheDocument();
    expect(screen.getAllByText('214').length).toBe(2); // the figure and the All tab
    expect(screen.getByText('188 in · 26 out')).toBeInTheDocument();
    expect(screen.getByText('91.5%')).toBeInTheDocument();
    expect(screen.getByText('172 of 188 inbound')).toBeInTheDocument();
    expect(screen.getByText('Oldest 2 h 14 min ago')).toBeInTheDocument();
    expect(screen.getByText('Service level 84% in 20 s')).toBeInTheDocument();
    expect(screen.getByText('+234 901 105 5433')).toBeInTheDocument();
    expect(screen.getByText('Not a contact')).toBeInTheDocument();
    expect(screen.getByText('+234 811 100 7919 · MTN')).toBeInTheDocument();
    expect(screen.getByText('Talk 4:58 · wrap 0:44')).toBeInTheDocument();
    expect(screen.getByText('5:42')).toBeInTheDocument();
    expect(screen.getByText('QA 86')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Missed/ })).toHaveTextContent('16');
    expect(seen).toContain('range=today');
    await userEvent.click(screen.getByRole('button', { name: 'Call back' }));
    await waitFor(() => expect(placed).toEqual({ to: '+2349011055433' }));
    await userEvent.click(screen.getByRole('tab', { name: /Missed/ }));
    await waitFor(() => expect(seen).toContain('tab=missed'));
  });

  it('shows an honest empty state', async () => {
    server.use(noRefresh, http.get('/api/v1/telephony/calls/overview', () => HttpResponse.json({ data: { ...callsOverview, stats: { ...callsOverview.stats, total: 0, inbound: 0, inboundAnswered: 0, answeredPct: null, missedToReturn: 0, oldestMissedAt: null, avgTalkSeconds: null, avgWaitSeconds: null, serviceLevelPct: null }, tabs: { all: 0, missed: 0, voicemail: 0, outbound: 0, recorded: 0 }, total: 0, rows: [] } })));
    renderApp(<CallsPage />, { msgs });
    expect(await screen.findByText('No calls match.')).toBeInTheDocument();
    expect(screen.getByText('Nothing waiting for a call back')).toBeInTheDocument();
    expect(screen.getAllByText('No calls in this period').length).toBe(2);
  });
});

const script = (over: Record<string, unknown>) => ({
  id: 's', name: 'Script', queue: 'Billing', campaign: null, direction: 'INBOUND', liveVersion: 1, latestVersion: 1, hasUnpublishedChanges: false, draftOnly: false, steps: 9,
  languages: [{ code: 'en', pct: 100 }], calls30d: 0, completedPct: null, editedBy: 'Ngozi Eze', editedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), ...over,
});

describe('Scripts screen', () => {
  it('lists status, languages, figures and who edited last, and counts the header', async () => {
    server.use(noRefresh, http.get('/api/v1/scripts', () => HttpResponse.json({ data: [
      script({ id: 's1', name: 'Billing complaints, inbound', liveVersion: 6, languages: [{ code: 'en', pct: 100 }, { code: 'yo', pct: 82 }], calls30d: 1204, completedPct: 94 }),
      script({ id: 's2', name: 'SIM swap with ID check', liveVersion: 3, latestVersion: 4, hasUnpublishedChanges: true }),
      script({ id: 's3', name: 'Win-back', queue: null, campaign: 'Win-back', liveVersion: null, draftOnly: true, direction: 'OUTBOUND' }),
      script({ id: 's4', name: 'Enterprise onboarding call', queue: null, campaign: null, direction: null }),
    ] })));
    renderApp(<ScriptsPage />, { msgs });
    expect(await screen.findByText('Billing complaints, inbound')).toBeInTheDocument();
    expect(screen.getByText('3 published · 2 with unpublished changes · 1 draft')).toBeInTheDocument();
    expect(screen.getByText('Published v6')).toBeInTheDocument();
    expect(screen.getAllByText('Unpublished changes').length).toBe(2);
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('1,204')).toBeInTheDocument();
    expect(screen.getByText('94%')).toBeInTheDocument();
    expect(screen.getByText('Not assigned to a queue or campaign')).toBeInTheDocument();
    expect(screen.getByText('Campaign · outbound')).toBeInTheDocument();
    expect(screen.getByTitle('YO 82% translated')).toBeInTheDocument();
    expect(screen.getAllByText('2 d ago').length).toBe(4);
    expect(screen.getByText(/Completed/, { selector: 'span.font-semibold' })).toBeInTheDocument();
    // Search narrows the list.
    await userEvent.type(screen.getByPlaceholderText('Search scripts'), 'sim swap');
    await waitFor(() => expect(screen.queryByText('Billing complaints, inbound')).not.toBeInTheDocument());
    expect(screen.getByText('SIM swap with ID check')).toBeInTheDocument();
  });
});

describe('Queues screen', () => {
  const ivr = {
    number: '+234 1 700 0550', lineName: 'Main line', hours: { open: '07:00', close: '22:00', days: 'EVERY_DAY', zone: 'WAT' }, greeting: { languages: ['English', 'Pidgin'], text: 'For billing, press 1. For roaming, press 4.' },
    keys: [{ key: '1', name: 'Billing and recharge', action: 'QUEUE', queueId: 'q1', thenQueue: false }],
    noKey: { afterSeconds: 8, times: 2, then: 'ANY_AGENT' }, hold: { announceEverySeconds: 60, message: '' }, voicemail: { destination: 'Inbox' },
  };
  const queues = {
    line: { name: 'Main line', number: '+234 1 700 0550' }, assignedAgents: 24,
    queues: [
      { id: 'q1', name: 'Billing', skills: ['Billing', 'Pidgin'], routingStrategy: 'LONGEST_IDLE', menuKey: '1', agents: 6, signedIn: 6, free: 2, waiting: 3, oldestWaitSeconds: 48, serviceLevelPct: 83, slTargetPct: 80, slTargetSeconds: 20, callbackAfterSeconds: 180, voicemailAfterSeconds: 600, keyLabel: { key: '1', sub: 'Billing and recharge', via: null } },
      { id: 'q2', name: 'Network faults', skills: ['Network'], routingStrategy: 'SKILLS_FIRST', menuKey: null, agents: 5, signedIn: 5, free: 0, waiting: 4, oldestWaitSeconds: 161, serviceLevelPct: 71, slTargetPct: 80, slTargetSeconds: 30, callbackAfterSeconds: null, voicemailAfterSeconds: null, keyLabel: { key: '2', sub: null, via: '1' } },
    ],
  };
  const handlers = [noRefresh, http.get('/api/v1/telephony/ivr', () => HttpResponse.json({ data: { config: ivr } })), http.get('/api/v1/telephony/queues', () => HttpResponse.json({ data: queues }))];

  it('opens on the caller journey with the first key selected, and saves menu edits', async () => {
    let saved: Ivr | undefined;
    server.use(...handlers, http.put('/api/v1/telephony/ivr', async ({ request }) => { saved = (await request.json()) as Ivr; return HttpResponse.json({ data: { config: saved } }); }));
    renderApp(<QueuesPage />, { msgs });
    expect(await screen.findByText('Greeting and key choices')).toBeInTheDocument();
    expect(screen.getByText('MAIN MENU · KEY 1', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Billing · 6 agents signed in, 2 free')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
    const name = screen.getByDisplayValue('Billing and recharge');
    await userEvent.clear(name);
    await userEvent.type(name, 'Pay a bill');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saved?.keys[0]?.name).toBe('Pay a bill'));
  });

  it('uploads a recording for a key and saves its file with the menu', async () => {
    let saved: Ivr | undefined;
    const chunks: number[] = [];
    server.use(...handlers,
      http.post('/api/v1/uploads', () => HttpResponse.json({ data: { id: 's1', received: 0, totalSize: 5, status: 'open', fileId: null } }, { status: 201 })),
      http.put('/api/v1/uploads/s1', async ({ request }) => { chunks.push((await request.arrayBuffer()).byteLength); return HttpResponse.json({ data: { id: 's1', received: 5, totalSize: 5, status: 'complete', fileId: 'f1' } }); }),
      http.put('/api/v1/telephony/ivr', async ({ request }) => { saved = (await request.json()) as Ivr; return HttpResponse.json({ data: { config: saved } }); }));
    renderApp(<QueuesPage />, { msgs });
    await userEvent.click(await screen.findByRole('tab', { name: 'Recording' }));
    expect(screen.queryByText(/not connected yet/)).not.toBeInTheDocument();
    const file = new File(['hello'], 'welcome.mp3', { type: 'audio/mpeg' });
    await userEvent.upload(screen.getByLabelText('Upload recording', { selector: 'input' }), file);
    expect(await screen.findByText('welcome.mp3', {}, { timeout: 6000 })).toBeInTheDocument();
    expect(chunks).toEqual([5]);
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(saved?.keys[0]?.message?.recording).toMatchObject({ name: 'welcome.mp3', fileId: 'f1' }));
  });

  it('lists each queue with agents, wait and service level against target, and the long-wait rules', async () => {
    server.use(...handlers);
    renderApp(<QueuesPage />, { msgs });
    await userEvent.click(await screen.findByRole('tab', { name: /Queues/ }));
    expect(await screen.findByText('Key 1 · Billing and recharge')).toBeInTheDocument();
    expect(screen.getByText('Key 2 → 1')).toBeInTheDocument();
    expect(screen.getByText('6 · 2 free')).toBeInTheDocument();
    expect(screen.getByText('0:48')).toBeInTheDocument();
    expect(screen.getByText('83%')).toBeInTheDocument();
    expect(screen.getByText('target 80% in 20 s')).toBeInTheDocument();
    expect(screen.getByText('Callback 3 min · voicemail 10 min')).toBeInTheDocument();
    expect(screen.getByText('Skills first')).toBeInTheDocument();
    expect(screen.getByText('Main line +234 1 700 0550 · 2 queues · 24 agents assigned')).toBeInTheDocument();
    // Below target reads in the amber text colour.
    expect(screen.getByText('71%').className).toContain('text-champagne-text');
    expect(screen.getByText('83%').className).toContain('text-ink');
  });
});
