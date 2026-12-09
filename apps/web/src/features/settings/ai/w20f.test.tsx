import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import settingsNav from '../../../../messages/en/settingsNav.json';
import w20f from '../../../../messages/en/w20f.json';
import w23d from '../../../../messages/en/w23d.json';
import wsettings from '../../../../messages/en/wsettings.json';
import frW from '../../../../messages/fr/w20f.json';
import pcmW from '../../../../messages/pcm/w20f.json';
import type { Agent, AgentRun, AiSettings, AiUsage, ModelInfo, Skill, ToolRow } from '@/features/ai/api';
import { buildCron, describeTrigger, parseCron, type TriggerWords } from './agent-schedule';
import { AgentsPage, changedAgentParts, outputText, runStats, toAgentDraft } from './agents-page';
import { clientConfig, McpPage, serverState } from './mcp-page';
import { changedParts, ModelsPage, toDraft, toPatch } from './models-page';
import { insertVariable, PromptsPage, promptKey } from './prompts-page';
import { changedSkillParts, duplicate, SkillsPage, slugify } from './skills-page';
import { filterTools, narrow, ToolsPage } from './tools-page';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/ai', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, settingsNav, w20f, w23d, wsettings };
const ok = (data: unknown) => HttpResponse.json({ data });
const DAY = 86_400_000;

beforeEach(() => {
  setAccessToken(null);
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/admin/access', () => ok({ isInstanceAdmin: false })),
  );
});

describe('translations', () => {
  const keys = (o: unknown, p = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p]);
  it('has the same keys in en, fr and pcm', () => {
    expect(keys(frW).sort()).toEqual(keys(w20f).sort());
    expect(keys(pcmW).sort()).toEqual(keys(w20f).sort());
  });
});

const settings = (over: Partial<AiSettings> = {}): AiSettings => ({
  enabledModels: null, allowedProviders: null, allowedRegions: ['us'], redactionEnabled: true, sensitiveFields: ['card_number'], cacheEnabled: true,
  auditRetentionDays: 90, mcpClientEnabled: false, defaultSmartModel: null, defaultFastModel: null, monthlyCreditLimit: null, ...over,
});
const model = (over: Partial<ModelInfo>): ModelInfo => ({ id: 'claude-sonnet-5-5', provider: 'anthropic', region: 'us', tier: 'smart', label: 'Claude Sonnet 5.5', contextWindow: 1, creditsPer1kInput: 1, creditsPer1kOutput: 1, eligible: true, available: true, ...over });
const catalogue = [
  model({}),
  model({ id: 'claude-haiku-5-5', tier: 'fast', label: 'Claude Haiku 5.5' }),
  model({ id: 'gpt-4.1', provider: 'openai', label: 'GPT-4.1', available: false, eligible: false }),
  model({ id: 'mock-smart', provider: 'mock', region: 'local', label: 'Mock (smart)' }),
];
const usage: AiUsage = {
  month: '2026-11-01T00:00:00.000Z',
  credits: { used: 26_000, balance: 74_000, currency: 'NGN', costMinor: 4_808_000, limit: null, percentUsed: null, limitState: 'none' },
  counts: { chats: 12, summaries: 4, agentRuns: 3 },
  models: [{ model: 'claude-sonnet-5-5', credits: 20_000, calls: 10, costMinor: 3_000_000 }, { model: 'claude-haiku-5-5', credits: 6_000, calls: 5, costMinor: 1_000_000 }],
  tools: { get_record: 4210, delete_record: 3 },
};

describe('models and data policy', () => {
  it('turns a draft into the API body and names what changed', () => {
    const base = toDraft(settings());
    expect(base).toMatchObject({ regions: ['us'], providers: [], retention: '90', smart: '' });
    const d = { ...base, regions: [], providers: ['openai'], sensitive: ['card_number', 'dob'], retention: '5000', smart: 'claude-sonnet-5-5' };
    expect(toPatch(d)).toMatchObject({ allowedRegions: null, allowedProviders: ['openai'], sensitiveFields: ['card_number', 'dob'], auditRetentionDays: 1095, defaultSmartModel: 'claude-sonnet-5-5', defaultFastModel: null });
    expect(changedParts(base, d)).toEqual(['defaults', 'regions', 'masking', 'cost']);
    expect(changedParts(base, base)).toEqual([]);
    expect(changedParts(base, { ...base, enabled: ['x'] })).toEqual(['models']);
  });

  const base = () => server.use(
    http.get('/api/v1/ai/models', () => ok(catalogue)),
    http.get('/api/v1/ai/settings', () => ok(settings())),
    http.get('/api/v1/ai/usage', () => ok(usage)),
  );

  it('shows providers, spend by model, the policy and this month’s use, and hides test models', async () => {
    base();
    renderApp(<ModelsPage />, { msgs });
    expect(await screen.findByText('Anthropic')).toBeTruthy();
    expect(screen.getByText('Working')).toBeTruthy();
    expect(screen.getAllByText('Key needed').length).toBeGreaterThan(0);
    expect(screen.getByText('GPT-4.1')).toBeTruthy();
    expect(screen.queryByText('Mock (smart)')).toBeNull();
    expect(screen.getByText(/77% of use/)).toBeTruthy();
    expect(screen.getByText('AI use · November')).toBeTruthy();
    expect(screen.getByText('74,000')).toBeTruthy();
    expect(screen.getByText('card_number')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'GPT-4.1' }).hasAttribute('disabled')).toBe(true);
    // Workspace keys are real now: the button opens the key dialog.
    expect(screen.getAllByRole('button', { name: /Add API key/ })[0]!.hasAttribute('disabled')).toBe(false);
  });

  it('saves a switched-off model, a new field and a default model in one request', async () => {
    base();
    let body: Record<string, unknown> | undefined;
    server.use(http.put('/api/v1/ai/settings', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return ok(settings()); }));
    renderApp(<ModelsPage />, { msgs });
    await userEvent.click(await screen.findByRole('switch', { name: 'Claude Haiku 5.5' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add field' }));
    await userEvent.type(screen.getByLabelText('Add field'), 'dob{Enter}');
    expect(await screen.findByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByText('Models · Masking')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toBeTruthy());
    expect(body).toMatchObject({ enabledModels: ['claude-sonnet-5-5', 'gpt-4.1', 'mock-smart'], sensitiveFields: ['card_number', 'dob'], allowedRegions: ['us'] });
  });

  it('turns the monthly limit into the API body and counts it as a cost change', () => {
    const base = toDraft(settings({ monthlyCreditLimit: 100_000 }));
    expect(base.limit).toBe('100000');
    expect(toPatch(base).monthlyCreditLimit).toBe(100_000);
    expect(toPatch({ ...base, limit: '' }).monthlyCreditLimit).toBeNull();
    expect(changedParts(base, { ...base, limit: '' })).toEqual(['cost']);
  });

  it('saves a monthly limit chosen from the field', async () => {
    base();
    let body: Record<string, unknown> | undefined;
    server.use(http.put('/api/v1/ai/settings', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return ok(settings({ monthlyCreditLimit: 100_000 })); }));
    renderApp(<ModelsPage />, { msgs });
    await userEvent.click(await screen.findByRole('combobox', { name: 'Monthly AI limit' }));
    await userEvent.click(await screen.findByRole('option', { name: '100,000 credits · then stop and notify admins' }));
    expect(await screen.findByText('Unsaved changes')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toBeTruthy());
    expect(body).toMatchObject({ monthlyCreditLimit: 100_000 });
    expect(screen.queryByText(/not available yet/)).toBeNull();
  });

  it('shows used against the limit, with the 80% warning and the reached state', async () => {
    const withLimit = (used: number, percentUsed: number, limitState: AiUsage['credits']['limitState']): AiUsage => ({ ...usage, credits: { ...usage.credits, used, balance: null, limit: 100_000, percentUsed, limitState } });
    base();
    server.use(http.get('/api/v1/ai/settings', () => ok(settings({ monthlyCreditLimit: 100_000 }))), http.get('/api/v1/ai/usage', () => ok(withLimit(74_000, 74, 'ok'))));
    const first = renderApp(<ModelsPage />, { msgs });
    expect(await screen.findByText('of 100,000')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    first.unmount();
    server.use(http.get('/api/v1/ai/usage', () => ok(withLimit(85_000, 85, 'warning'))));
    const second = renderApp(<ModelsPage />, { msgs });
    expect(await screen.findByText('85% of the monthly limit is used. AI stops at 100%.')).toBeTruthy();
    second.unmount();
    server.use(http.get('/api/v1/ai/usage', () => ok(withLimit(100_000, 100, 'reached'))));
    renderApp(<ModelsPage />, { msgs });
    expect(await screen.findByText(/Monthly limit reached/)).toBeTruthy();
  });

  it('discarding puts every control back', async () => {
    base();
    renderApp(<ModelsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Remove US' }));
    expect(screen.getByText('No limit: calls may go to any region.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByText('No limit: calls may go to any region.')).toBeNull();
  });
});

const trig = (over: Partial<Agent['triggers'][number]>) => over as Agent['triggers'][number];
describe('agents', () => {
  it('builds and reads back schedules', () => {
    expect(buildCron('09:00', 'weekdays')).toBe('0 9 * * 1-5');
    expect(buildCron('7:30', 'daily')).toBe('30 7 * * *');
    expect(buildCron('25:00', 'daily')).toBeNull();
    expect(parseCron('0 9 * * 1-5')).toEqual({ days: 'weekdays', time: '09:00' });
    expect(parseCron('*/5 * * * *')).toEqual({ days: 'custom', time: '' });
    const w: TriggerWords = { daily: (x) => `daily ${x}`, weekdays: (x) => `weekdays ${x}`, custom: (x) => `cron ${x}`, event: (a, o) => (o ? `${a} in ${o}` : a), events: { 'record.created': 'created' } };
    expect(describeTrigger(trig({ type: 'cron', cron: '0 9 * * 1-5' }), w)).toBe('weekdays 09:00');
    expect(describeTrigger(trig({ type: 'record_event', event: 'record.created', object: 'deal' }), w)).toBe('created in deal');
    expect(describeTrigger(trig({ type: 'record_event', event: 'x.y' }), w)).toBe('x.y');
  });

  it('counts the last week of runs and shortens output', () => {
    const now = Date.parse('2026-11-30T12:00:00Z');
    const run = (status: string, ago: number): AgentRun => ({ id: `${status}${ago}`, status, trigger: {}, output: null, error: null, created_at: new Date(now - ago).toISOString() });
    expect(runStats([run('completed', DAY), run('failed', 2 * DAY), run('paused', 3 * DAY), run('completed', 9 * DAY)], now)).toEqual({ total: 3, completed: 1, waiting: 1, failed: 1 });
    expect(outputText({ text: 'Hello' })).toBe('Hello');
    expect(outputText(null)).toBe('');
    expect(outputText('x'.repeat(700)).length).toBe(601);
    const a = toAgentDraft({ id: '1', name: 'A', prompt: 'p', modelTier: 'smart', model: null, tools: ['get_record'], responseSchema: null, roleId: null, triggers: [], isActive: true });
    expect(changedAgentParts(a, { ...a, prompt: 'q', tools: [], isActive: false })).toEqual(['instructions', 'tools', 'status']);
  });

  const agent = (over: Partial<Agent>): Agent => ({ id: 'a1', name: 'Collections follow-up', prompt: 'Chase invoices.\nBe polite.', modelTier: 'smart', model: null, tools: ['get_record', 'update_record'], responseSchema: null, roleId: 'r1', triggers: [{ type: 'cron', cron: '0 9 * * 1-5' }], isActive: true, ...over });
  const tools: ToolRow[] = [
    { name: 'get_record', description: 'Get one record', kind: 'read', flag: null, source: 'builtin', needsApproval: false, locked: true, enabled: true },
    { name: 'update_record', description: 'Change fields', kind: 'write', flag: null, source: 'builtin', needsApproval: true, locked: false, enabled: true },
    { name: 'create_task', description: 'Create a task', kind: 'write', flag: null, source: 'builtin', needsApproval: false, locked: false, enabled: true },
  ];
  const runs = [{ id: 'r1', status: 'completed', trigger: {}, output: { text: 'Sent 3 reminders' }, error: null, created_at: new Date(Date.now() - DAY).toISOString() }];
  const base = (list: Agent[] = [agent({}), agent({ id: 'a2', name: 'Ticket triage', prompt: 'Tag tickets', isActive: false, triggers: [] })]) => server.use(
    http.get('/api/v1/ai/agents', () => ok(list)),
    http.get('/api/v1/ai/tools', () => ok(tools)),
    http.get('/api/v1/roles', () => ok([{ id: 'r1', label: 'Finance role' }])),
    http.get('/api/v1/ai/agents/:id/runs', () => ok(runs)),
  );

  it('lists agents as cards and shows the job, tools and triggers of the first one', async () => {
    base();
    renderApp(<AgentsPage />, { msgs });
    expect(await screen.findByDisplayValue('Collections follow-up')).toBeTruthy();
    expect(screen.getByText('Ticket triage')).toBeTruthy();
    expect(screen.getByText('Paused')).toBeTruthy();
    expect(screen.getByText('Every weekday at 09:00 UTC')).toBeTruthy();
    expect(screen.getByText('get_record')).toBeTruthy();
    expect(screen.getByText('A person approves first')).toBeTruthy();
    expect(screen.getByText('Runs on its own')).toBeTruthy();
    expect(await screen.findByText('Sent 3 reminders')).toBeTruthy();
    expect(screen.getByText('Last 7 days')).toBeTruthy();
  });

  it('saves edited instructions, a new tool and a new trigger', async () => {
    base();
    let body: Record<string, unknown> | undefined;
    server.use(http.patch('/api/v1/ai/agents/a1', async ({ request }) => { body = (await request.json()) as Record<string, unknown>; return ok(agent({})); }));
    renderApp(<AgentsPage />, { msgs });
    const text = await screen.findByLabelText('Instructions');
    await userEvent.clear(text);
    await userEvent.type(text, 'Be brief.');
    await userEvent.click(screen.getByRole('button', { name: 'Add a tool' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'create_task' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add a trigger' }));
    await userEvent.click(await screen.findByRole('tab', { name: 'When something happens' }));
    await userEvent.type(screen.getByLabelText('Object (optional)'), 'deal');
    await userEvent.click(screen.getByRole('button', { name: 'Add trigger' }));
    expect(await screen.findByText('Instructions · Tools · Triggers')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toBeTruthy());
    expect(body).toMatchObject({ prompt: 'Be brief.', tools: ['get_record', 'update_record', 'create_task'], roleId: 'r1' });
    expect(body?.triggers).toEqual([{ type: 'cron', cron: '0 9 * * 1-5' }, { type: 'record_event', event: 'record.created', object: 'deal' }]);
  });

  it('starts a run and starts a new agent', async () => {
    base();
    let ran = false;
    server.use(http.post('/api/v1/ai/agents/a1/run', () => { ran = true; return ok({ runId: 'x', status: 'running' }); }));
    renderApp(<AgentsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Run now' }));
    await waitFor(() => expect(ran).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'New agent' }));
    expect(((await screen.findByLabelText('Name')) as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('button', { name: 'Run history' })).toBeNull();
  });

  it('shows an honest empty state with no agents', async () => {
    base([]);
    renderApp(<AgentsPage />, { msgs });
    expect(await screen.findByText('No agents yet. Create one with New agent.')).toBeTruthy();
  });
});

describe('prompts', () => {
  const rows = (v = 1) => [
    { name: 'chat.system', locale: 'en', resolvedLocale: 'en', version: v, body: 'You are Kasuwa AI.', isDefault: v === 1, variables: ['userName', 'language'] },
    { name: 'chat.system', locale: 'fr', resolvedLocale: 'en', version: 1, body: 'You are Kasuwa AI.', isDefault: true, variables: ['userName', 'language'] },
    { name: 'call.summary', locale: 'en', resolvedLocale: 'en', version: 1, body: 'Three bullets from {{transcript}}', isDefault: true, variables: ['transcript'] },
  ];
  const versions = [
    { version: 3, locale: 'en', body: 'Third', builtin: false, createdAt: '2026-11-28T10:00:00Z' },
    { version: 1, locale: 'en', body: 'You are Kasuwa AI.', builtin: true, createdAt: null },
  ];

  it('puts a variable in at the caret', () => {
    expect(insertVariable('Hello , bye', 'userName', 6)).toEqual({ text: 'Hello {{userName}}, bye', caret: 18 });
    expect(insertVariable('Hi', 'x', null).text).toBe('Hi{{x}}');
    expect(promptKey('chat.system')).toBe('chat');
  });

  it('lists the editable prompts, inserts a variable and publishes a new version', async () => {
    let body: unknown;
    server.use(
      http.get('/api/v1/ai/prompts', () => ok(rows())),
      http.get('/api/v1/ai/prompts/:name/versions', () => ok(versions)),
      http.put('/api/v1/ai/prompts/chat.system', async ({ request }) => { body = await request.json(); return ok({}); }),
    );
    renderApp(<PromptsPage />, { msgs });
    const text = (await screen.findByLabelText('Prompt text')) as HTMLTextAreaElement;
    await waitFor(() => expect(text.value).toBe('You are Kasuwa AI.'));
    expect(screen.getByText('Call summary')).toBeTruthy();
    expect(screen.getAllByText(/Built-in/).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'userName' }));
    expect(text.value).toContain('{{userName}}');
    expect(await screen.findByText('Assistant system prompt · English')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toMatchObject({ locale: 'en', body: expect.stringContaining('{{userName}}') }));
  });

  it('restores an older version and says when a language falls back', async () => {
    let body: unknown;
    server.use(
      http.get('/api/v1/ai/prompts', () => ok(rows(3))),
      http.get('/api/v1/ai/prompts/:name/versions', () => ok(versions)),
      http.post('/api/v1/ai/prompts/chat.system/restore', async ({ request }) => { body = await request.json(); return ok({}); }),
    );
    renderApp(<PromptsPage />, { msgs });
    expect(await screen.findByText('Live')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Restore version 3/ })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: /Restore version 1/ }));
    await waitFor(() => expect(body).toEqual({ locale: 'en', version: 1 }));
    await userEvent.click(screen.getByRole('tab', { name: 'Français' }));
    expect(await screen.findByText('No English version exists for this prompt, so this one is used.')).toBeTruthy();
  });
});

describe('tools', () => {
  const tool = (over: Partial<ToolRow>): ToolRow => ({ name: 'get_record', description: 'Get one record', kind: 'read', flag: null, source: 'builtin', needsApproval: false, locked: false, enabled: true, ...over });
  const tools = [
    tool({ locked: true }),
    tool({ name: 'delete_record', description: 'Move a record to the bin', kind: 'write', needsApproval: true }),
    tool({ name: 'ask_question', description: 'Ask the user and wait', kind: 'pause', locked: true, needsApproval: true }),
    tool({ name: 'old_tool', description: 'Switched off earlier', enabled: false }),
  ];

  it('filters by words, status and kind', () => {
    const on = (x: ToolRow) => x.enabled;
    expect(filterTools(tools, 'BIN').map((x) => x.name)).toEqual(['delete_record']);
    expect(narrow(tools, '', 'off', '', on).map((x) => x.name)).toEqual(['old_tool']);
    expect(narrow(tools, '', '', 'write', on).map((x) => x.name)).toEqual(['delete_record']);
    expect(narrow(tools, '', 'on', 'read', on).map((x) => x.name)).toEqual(['get_record']);
  });

  const base = () => server.use(http.get('/api/v1/ai/tools', () => ok(tools)), http.get('/api/v1/ai/usage', () => ok(usage)));

  it('groups tools by kind with uses, locks core tools and shows the ask-first rule', async () => {
    base();
    renderApp(<ToolsPage />, { msgs });
    expect(await screen.findByText('Look things up')).toBeTruthy();
    expect(screen.getByText('Change data')).toBeTruthy();
    expect(screen.getByText('Ask a person')).toBeTruthy();
    expect(await screen.findByText('4,210')).toBeTruthy();
    expect(screen.getAllByText('Always on')).toHaveLength(2);
    // Each tool that is not locked has an approval choice that starts on the tool's own rule.
    expect(screen.getAllByText(/(tool default)/)).toHaveLength(2);
    expect(screen.getByText('4 of 4 tools shown')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'get_record' }).hasAttribute('disabled')).toBe(true);
  });

  it('keeps switch changes until saved, then saves each one', async () => {
    base();
    const sent: Array<[string, unknown]> = [];
    server.use(http.put('/api/v1/ai/tools/:name', async ({ request, params }) => { sent.push([String(params.name), await request.json()]); return ok({}); }));
    renderApp(<ToolsPage />, { msgs });
    await userEvent.click(await screen.findByRole('switch', { name: 'delete_record' }));
    expect(await screen.findByText('delete_record turned off')).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: 'old_tool' }));
    expect(screen.getByText('2 tools changed')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toContainEqual(['delete_record', { enabled: false }]);
    expect(sent).toContainEqual(['old_tool', { enabled: true }]);
  });

  it('searches by name', async () => {
    base();
    renderApp(<ToolsPage />, { msgs });
    await userEvent.type(await screen.findByLabelText('Find a tool'), 'bin');
    expect(screen.getByText('1 of 4 tools shown')).toBeTruthy();
    expect(screen.queryByText('get_record')).toBeNull();
  });
});

describe('skills', () => {
  it('makes short names and copies', () => {
    expect(slugify('Collections call prep')).toBe('collections-call-prep');
    expect(slugify('  Café & Crème!  ')).toBe('cafe-creme');
    const s = { name: 'deal-review', label: 'Deal review', description: 'd', body: 'b', isActive: false };
    expect(duplicate(s)).toEqual({ name: 'deal-review-copy', label: 'Deal review (copy)', description: 'd', body: 'b', isActive: true });
    expect(changedSkillParts(s, { ...s, body: 'c', label: 'x' })).toEqual(['about', 'playbook']);
  });

  const skill = (over: Partial<Skill>): Skill => ({ id: 's1', name: 'collections-call-prep', label: 'Collections call prep', description: 'Before a collections call', body: '## Before the call\n1. Get the account', isSystem: false, isActive: true, ...over });
  const list = [skill({}), skill({ id: 's2', name: 'deal-review', label: 'Deal review', description: 'Risks and next steps', isSystem: true, body: '- Risks' })];
  const base = () => server.use(
    http.get('/api/v1/ai/skills', () => ok(list)),
    http.get('/api/v1/roles', () => ok([{ id: 'r-sales', label: 'Sales rep' }])),
    http.get('/api/v1/teams', () => ok([{ id: 't-collect', name: 'Collections' }])),
  );

  it('limits a skill to a role and saves the limit', async () => {
    base();
    let body: unknown;
    server.use(http.put('/api/v1/ai/skills/:name', async ({ request }) => { body = await request.json(); return ok({}); }));
    renderApp(<SkillsPage />, { msgs });
    expect(await screen.findByDisplayValue('Collections call prep')).toBeTruthy();
    expect(screen.getByText('Everyone in the workspace can use this skill.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Add a role/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Sales rep' }));
    expect(screen.getByText('Only the roles and teams below can use this skill.')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toMatchObject({ allowedRoleIds: ['r-sales'], allowedTeamIds: [] }));
  });

  it('lists skills with their kind and renders the playbook preview', async () => {
    base();
    renderApp(<SkillsPage />, { msgs });
    expect(await screen.findByDisplayValue('Collections call prep')).toBeTruthy();
    expect(screen.getByText('Custom')).toBeTruthy();
    expect(screen.getByText('Built-in')).toBeTruthy();
    const preview = screen.getByLabelText('Preview');
    expect(within(preview).getByText('Before the call')).toBeTruthy();
    expect(screen.getByText('Everyone in the workspace can use this skill.')).toBeTruthy();
  });

  it('saves an edited playbook', async () => {
    base();
    let body: unknown;
    server.use(http.put('/api/v1/ai/skills/collections-call-prep', async ({ request }) => { body = await request.json(); return ok({}); }));
    renderApp(<SkillsPage />, { msgs });
    const area = await screen.findByLabelText('Playbook');
    await userEvent.clear(area);
    await userEvent.type(area, 'New steps');
    expect(await screen.findByText('Unsaved changes')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toMatchObject({ body: 'New steps', label: 'Collections call prep', isActive: true }));
  });

  it('duplicates a skill into a new one with a fresh short name', async () => {
    base();
    let url = '';
    server.use(http.put('/api/v1/ai/skills/:name', async ({ params }) => { url = String(params.name); return ok({}); }));
    renderApp(<SkillsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));
    expect(((await screen.findByLabelText('Short name')) as HTMLInputElement).value).toBe('collections-call-prep-copy');
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(url).toBe('collections-call-prep-copy'));
  });

  it('refuses a bad short name', async () => {
    base();
    let sent = false;
    server.use(http.put('/api/v1/ai/skills/:name', () => { sent = true; return ok({}); }));
    renderApp(<SkillsPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'New skill' }));
    await userEvent.type(await screen.findByLabelText('Label'), 'Hello');
    expect(((await screen.findByLabelText('Short name')) as HTMLInputElement).value).toBe('hello');
    await userEvent.clear(screen.getByLabelText('Short name'));
    await userEvent.type(screen.getByLabelText('Short name'), 'Bad Name');
    await userEvent.type(screen.getByLabelText('Playbook'), 'x');
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await new Promise((r) => setTimeout(r, 100));
    expect(sent).toBe(false);
  });
});

describe('mcp', () => {
  it('writes the client config and reads server state', () => {
    expect(JSON.parse(clientConfig('https://x.test/api/mcp', 'k1'))).toEqual({ mcpServers: { kasuwa: { url: 'https://x.test/api/mcp', headers: { Authorization: 'Bearer k1' } } } });
    expect(clientConfig('u')).toContain('kmcp_••••');
    expect(serverState({ isActive: false, lastSyncedAt: null })).toBe('off');
    expect(serverState({ isActive: true, lastSyncedAt: null })).toBe('unsynced');
    expect(serverState({ isActive: true, lastSyncedAt: '2026-11-01T00:00:00Z' })).toBe('working');
  });

  const server1 = { id: 'm1', name: 'Google Drive', url: 'https://drive.test/mcp', isActive: true, authType: 'bearer', tools: [{ name: 'a', description: '' }, { name: 'b', description: '' }], lastSyncedAt: '2026-11-20T00:00:00Z' };
  const keys = [{ id: 'k1', label: 'Claude Desktop · laptop', createdAt: new Date(Date.now() - 3 * DAY).toISOString(), revoked: false }, { id: 'k2', label: 'Old key', createdAt: null, revoked: true }];
  const base = (enabled: boolean) => server.use(
    http.get('/api/v1/ai/settings', () => ok(settings({ mcpClientEnabled: enabled }))),
    http.get('/api/v1/mcp/servers', () => ok([server1, { ...server1, id: 'm2', name: 'Jira', lastSyncedAt: null }])),
    http.get('/api/v1/mcp/api-keys', () => ok(keys)),
  );

  it('shows the address, the config, my keys (not revoked ones) and the connected servers', async () => {
    base(true);
    renderApp(<McpPage />, { msgs });
    expect(await screen.findByText('Claude Desktop · laptop')).toBeTruthy();
    expect(screen.queryByText('Old key')).toBeNull();
    expect(screen.getByText('Same as me')).toBeTruthy();
    expect(screen.getByText(/\/api\/mcp$/)).toBeTruthy();
    expect(await screen.findByText('Google Drive')).toBeTruthy();
    expect(screen.getAllByText('2 tools')).toHaveLength(2);
    expect(screen.getByText('Working')).toBeTruthy();
    expect(screen.getByText('Not synced yet')).toBeTruthy();
  });

  it('turns the client on and off, and hides servers while it is off', async () => {
    base(false);
    let body: unknown;
    server.use(http.put('/api/v1/ai/settings', async ({ request }) => { body = await request.json(); return ok(settings({ mcpClientEnabled: true })); }));
    renderApp(<McpPage />, { msgs });
    expect(await screen.findByText('Turn this on to connect MCP servers.')).toBeTruthy();
    expect(screen.queryByText('Google Drive')).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: 'Bring other tools into Kasuwa AI' }));
    await waitFor(() => expect(body).toEqual({ mcpClientEnabled: true }));
  });

  it('creates a key and shows it once', async () => {
    base(false);
    let body: unknown;
    server.use(http.post('/api/v1/mcp/api-keys', async ({ request }) => { body = await request.json(); return ok({ id: 'k9', key: 'kmcp_secret' }); }));
    renderApp(<McpPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Cursor');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }));
    await waitFor(() => expect(body).toEqual({ label: 'Cursor' }));
    expect((await within(dialog).findAllByText(/kmcp_secret/)).length).toBeGreaterThan(0);
    expect(within(dialog).getByText('Copy this key now. It will not be shown again.')).toBeTruthy();
  });

  it('adds a server with a bearer token', async () => {
    base(true);
    let body: unknown;
    server.use(http.post('/api/v1/mcp/servers', async ({ request }) => { body = await request.json(); return ok(server1); }));
    renderApp(<McpPage />, { msgs });
    await userEvent.click(await screen.findByRole('button', { name: 'Add server' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Notion');
    await userEvent.type(within(dialog).getByLabelText('Server address'), 'https://notion.test/mcp');
    await userEvent.type(within(dialog).getByLabelText('Bearer token (optional)'), 'tok');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add server' }));
    await waitFor(() => expect(body).toEqual({ name: 'Notion', url: 'https://notion.test/mcp', auth: { type: 'bearer', token: 'tok' } }));
  });
});
