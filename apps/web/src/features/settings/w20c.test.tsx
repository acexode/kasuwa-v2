import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import dataModel from '../../../messages/en/dataModel.json';
import dataSettings from '../../../messages/en/dataSettings.json';
import fr from '../../../messages/fr/dataSettings.json';
import pcm from '../../../messages/pcm/dataSettings.json';
import forecasting from '../../../messages/en/forecasting.json';
import settingsNav from '../../../messages/en/settingsNav.json';
import wsettings from '../../../messages/en/wsettings.json';
import blueprintMsgs from '../../../messages/en/blueprint.json';
import type { AdminObject } from '../data-model/admin-model';
import { areaOf } from '../data-model/data-ui';
import { DataModelOverviewPage, buildLinks, layoutRings, linkLabelKey, reach } from '../data-model/overview-page';
import { ObjectAdminPage } from '../data-model/object-admin-page';
import { apiNameFromLabel, newFieldBody } from '../data-model/new-field-sheet';
import { ObjectsAdminPage, modelFigures, objectMatches } from '../data-model/objects-admin-page';
import { SettingsForecastingPage, reminderMoment, settingsChanges, untilLock, type ForecastSettings } from '../forecasting/settings-forecasting-page';
import { PipelinesAdminPage, changeSummary } from '../sales/pipelines-admin-page';
import { AssignmentAdminPage, conditionsToCriteria, criteriaToConditions } from '../sales/assignment-admin-page';
import { BlueprintSettingsPage } from '../workflows/blueprint-settings-page';
import { cellState, defIndex, openMoves, type DraftTransition } from '../workflows/blueprint-editor-page';
import { TranslationsPage, coverage, translatorCsv } from './translations/translations-page';
import { translationRows } from '../data-model/translations-tab';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/acme/settings/data-model', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, dataModel, dataSettings, forecasting, settingsNav, wsettings, blueprint: blueprintMsgs, sales: { pipelines: {} } };

const field = (apiName: string, label: string, type: string, extra: Record<string, unknown> = {}) => ({ id: `f-${apiName}`, objectId: 'o', apiName, label, type, isActive: true, isCustom: false, isSystem: false, isNullable: true, position: 1, settings: {}, ...extra });
const company: AdminObject = { id: 'o-company', apiName: 'company', labelSingular: 'Account', labelPlural: 'Accounts', isCustom: false, isActive: true, fields: [field('name', 'Name', 'TEXT', { isNullable: false }), field('id', 'ID', 'UUID', { isSystem: true })] } as AdminObject;
const deal: AdminObject = {
  id: 'o-deal', apiName: 'opportunity', labelSingular: 'Deal', labelPlural: 'Deals', isCustom: false, isActive: true,
  fields: [
    field('name', 'Deal name', 'TEXT', { isNullable: false }),
    field('stage', 'Stage', 'SELECT', { options: [{ value: 'NEW', label: 'New', color: 'blue' }, { value: 'WON', label: 'Won', color: 'green' }, { value: 'LOST', label: 'Lost', color: 'red' }] }),
    field('companyId', 'Account', 'RELATION', { relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } }),
    field('amount', 'Amount', 'CURRENCY'),
    field('region', 'Region', 'SELECT', { isCustom: true, options: [] }),
  ],
} as AdminObject;
const fleet: AdminObject = { id: 'o-fleet', apiName: 'fleetVehicle', labelSingular: 'Fleet vehicle', labelPlural: 'Fleet vehicles', isCustom: true, isActive: true, fields: [field('name', 'Name', 'TEXT', { isCustom: true })] } as AdminObject;
const journey: AdminObject = { id: 'o-journey', apiName: 'journey', labelSingular: 'Journey', labelPlural: 'Journeys', isCustom: false, isActive: true, fields: [field('name', 'Name', 'TEXT')] } as AdminObject;
const OBJECTS = [company, deal, fleet, journey];

const PROFILE = { id: 'u1', email: 'a@acme.test', emailVerifiedAt: null, name: 'Ada', givenNames: ['Ada'], familyName: 'L', avatarUrl: null, locale: 'en', timeZone: 'Africa/Lagos', phone: null, preferences: {}, passwordChangedAt: null, permissionFlags: ['DATA_MODEL', 'SALES_ADMIN', 'REVENUE_ADMIN'] };
const base = [
  http.post('/api/v1/auth/refresh', () => HttpResponse.json({ accessToken: 'jwt' })),
  http.get('/api/v1/auth/me', () => HttpResponse.json({ data: { user: { id: 'u1', email: 'a@acme.test', name: 'Ada' }, memberships: [{ memberId: 'm1', status: 'active', tenant: { id: 't1', slug: 'acme', name: 'Acme' } }] } })),
  http.get('/api/v1/me/profile', () => HttpResponse.json({ data: PROFILE })),
  http.get('/api/v1/admin/access', () => HttpResponse.json({ data: { isInstanceAdmin: false } })),
  http.get('/api/v1/metadata/objects', () => HttpResponse.json({ data: OBJECTS })),
  http.get('/api/v1/metadata/objects-stats', () => HttpResponse.json({ data: { 'o-company': 30, 'o-deal': 41, 'o-fleet': 0, 'o-journey': 5 } })),
  http.get('/api/v1/metadata/many-to-many', () => HttpResponse.json({ data: [] })),
];
beforeEach(() => { setAccessToken(null); server.use(...base); });
const render = (ui: React.ReactElement) => renderApp(ui, { msgs });

describe('translations', () => {
  const keys = (o: unknown, p = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p]);
  it('has the same keys in en, fr and pcm', () => {
    expect(keys(fr).sort()).toEqual(keys(dataSettings).sort());
    expect(keys(pcm).sort()).toEqual(keys(dataSettings).sort());
  });
});

describe('data model helpers', () => {
  it('groups standard objects by area and every custom object apart', () => {
    expect(areaOf(deal)).toBe('sales');
    expect(areaOf({ apiName: 'unknownThing', isCustom: false })).toBe('system');
    expect(areaOf({ apiName: 'lead', isCustom: false })).toBe('sales');
    expect(areaOf({ apiName: 'invoice', isCustom: false })).toBe('money');
    expect(areaOf(fleet)).toBe('custom');
  });
  it('adds up the cards: custom fields, records, largest and unused custom objects', () => {
    const f = modelFigures(OBJECTS, { 'o-company': 30, 'o-deal': 41, 'o-fleet': 0, 'o-journey': 5 });
    expect(f).toMatchObject({ objects: 4, custom: 1, customFields: 2, customFieldObjects: 2, records: 76, unused: 1, inactiveFields: 0 });
    expect(f.largest).toEqual(['Deals', 'Accounts']);
  });
  it('finds an object by its own name or by one of its fields', () => {
    expect(objectMatches(deal, 'opportunity')).toBe(true);
    expect(objectMatches(deal, 'region')).toBe(true);
    expect(objectMatches(company, 'region')).toBe(false);
  });
  it('makes a camelCase API name from a label', () => {
    expect(apiNameFromLabel('Lost reason')).toBe('lostReason');
    expect(apiNameFromLabel('Région du client')).toBe('regionDuClient');
    expect(apiNameFromLabel('3rd party')).toBe('f3rdParty');
    expect(apiNameFromLabel('   ')).toBe('');
  });
  it('builds the new field body for a picklist, a lookup and a formula', () => {
    const d = { label: 'Region', options: ['Lagos', ' ', 'Kano'], target: 'company', expression: 'amount * 2', resultType: 'number', required: true };
    const value = (l: string) => l.toUpperCase();
    expect(newFieldBody('SELECT', d, value)).toEqual({ apiName: 'region', label: 'Region', type: 'SELECT', isNullable: false, options: [{ value: 'LAGOS', label: 'Lagos', color: 'gray' }, { value: 'KANO', label: 'Kano', color: 'green' }] });
    expect(newFieldBody('RELATION', { ...d, required: false }, value)).toMatchObject({ type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } });
    expect(newFieldBody('FORMULA', { ...d, required: false }, value).settings).toEqual({ expression: 'amount * 2', resultType: 'number' });
  });
});

describe('diagram helpers', () => {
  const links = buildLinks(OBJECTS);
  it('makes one link per pair and reads its cardinality from either end', () => {
    expect(links).toEqual([{ a: 'company', b: 'opportunity', kind: 'one-to-many', count: 1 }]);
    expect(linkLabelKey(links[0]!, 'opportunity')).toBe('manyToOne');
    expect(linkLabelKey(links[0]!, 'company')).toBe('oneToMany');
    expect(buildLinks(OBJECTS, [{ junction: 'j', source: 'company', target: 'fleetVehicle' }]).find((l) => l.b === 'fleetVehicle')?.kind).toBe('many-to-many');
  });
  it('walks outwards from the centre and lays rings without overlap', () => {
    const ring = reach('opportunity', links, 1);
    expect([...ring.entries()]).toEqual([['opportunity', 0], ['company', 1]]);
    expect(reach('fleetVehicle', links, Infinity).size).toBe(1);
    const { nodes } = layoutRings(ring);
    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toMatchObject({ name: 'opportunity', ring: 0 });
  });
  it('spreads a crowded ring over more than one orbit', () => {
    const ring = new Map<string, number>([['c', 0], ...Array.from({ length: 30 }, (_, i) => [`n${i}`, 1] as [string, number])]);
    const { nodes } = layoutRings(ring);
    const radii = new Set(nodes.slice(1).map((n) => Math.round(Math.hypot(n.x - nodes[0]!.x, n.y - nodes[0]!.y) / 20)));
    expect(radii.size).toBeGreaterThan(1);
  });
});

describe('Data model page', () => {
  it('shows the cards, groups objects by area and finds by field name', async () => {
    render(<ObjectsAdminPage />);
    expect(await screen.findByText('Custom objects · 1')).toBeInTheDocument();
    expect(screen.getByText('3 standard · 1 custom')).toBeInTheDocument();
    expect(screen.getByText('76')).toBeInTheDocument();
    expect(screen.getByText('Unused')).toBeInTheDocument();
    expect(screen.getByText('1 unused custom object, 0 inactive fields')).toBeInTheDocument();
    expect(screen.getByText('opportunity')).toBeInTheDocument();
    // Marketing objects sit in a collapsed group until it is opened.
    expect(screen.queryByText('journey')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Marketing/ }));
    expect(screen.getByText('journey')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Find an object or field'), 'region');
    expect(screen.getByText('opportunity')).toBeInTheDocument();
    expect(screen.queryByText('fleetVehicle')).not.toBeInTheDocument();
    expect(screen.queryByText('journey')).not.toBeInTheDocument();
  });

  it('creates an object and goes to it', async () => {
    let body: unknown;
    server.use(http.post('/api/v1/metadata/objects', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: { id: 'new-id' } }, { status: 201 }); }));
    render(<ObjectsAdminPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'New object' }));
    await userEvent.type(screen.getByLabelText('Singular label'), 'Loan');
    await userEvent.type(screen.getByLabelText('Plural label'), 'Loans');
    await userEvent.type(screen.getByLabelText('API name'), 'loan');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(body).toEqual({ apiName: 'loan', labelSingular: 'Loan', labelPlural: 'Loans' }));
    const nav = await import('@/test/navigation-mock');
    await waitFor(() => expect(nav.router.push).toHaveBeenCalledWith('/acme/settings/data-model/new-id'));
  });
});

describe('Object page and the new field drawer', () => {
  it('lists fields as the design table with the type described', async () => {
    server.use(http.get('/api/v1/metadata/objects/o-deal/validation-rules', () => HttpResponse.json({ data: [] })), http.get('/api/v1/metadata/objects/o-deal/record-types', () => HttpResponse.json({ data: [] })));
    render(<ObjectAdminPage objectId="o-deal" />);
    expect(await screen.findByRole('heading', { name: 'Deals' })).toBeInTheDocument();
    expect(screen.getByText('Picklist · 3 options')).toBeInTheDocument();
    expect(screen.getByText('Lookup → Accounts')).toBeInTheDocument();
    expect(screen.getByText(/41 records/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Find a field'), 'amount');
    expect(screen.queryByText('Deal name')).not.toBeInTheDocument();
    expect(screen.getByText('Amount')).toBeInTheDocument();
  });

  it('creates a picklist from the drawer with the options typed in', async () => {
    let body: unknown;
    server.use(
      http.get('/api/v1/metadata/objects/o-deal/validation-rules', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/metadata/objects/o-deal/record-types', () => HttpResponse.json({ data: [] })),
      http.post('/api/v1/metadata/objects/o-deal/fields', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }, { status: 201 }); }),
    );
    render(<ObjectAdminPage objectId="o-deal" />);
    await userEvent.click(await screen.findByRole('button', { name: 'New field' }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByRole('button', { name: 'Create field' })).toBeDisabled();
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Picklist' }));
    await userEvent.type(within(sheet).getByLabelText('Label'), 'Fleet size');
    expect(within(sheet).getByText('fleetSize')).toBeInTheDocument();
    await userEvent.type(within(sheet).getByLabelText('Option 1'), 'Small');
    await userEvent.type(within(sheet).getByLabelText('Option 2'), 'Large');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Create field' }));
    await waitFor(() => expect(body).toMatchObject({ apiName: 'fleetSize', label: 'Fleet size', type: 'SELECT', options: [{ value: 'SMALL', label: 'Small' }, { value: 'LARGE', label: 'Large' }] }));
  });

  it('refuses an API name that is already taken', async () => {
    server.use(http.get('/api/v1/metadata/objects/o-deal/validation-rules', () => HttpResponse.json({ data: [] })), http.get('/api/v1/metadata/objects/o-deal/record-types', () => HttpResponse.json({ data: [] })));
    render(<ObjectAdminPage objectId="o-deal" />);
    await userEvent.click(await screen.findByRole('button', { name: 'New field' }));
    const sheet = await screen.findByRole('dialog');
    await userEvent.click(within(sheet).getByRole('radio', { name: 'Text' }));
    await userEvent.type(within(sheet).getByLabelText('Label'), 'Stage');
    expect(within(sheet).getByText('A field with this API name already exists.')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Create field' })).toBeDisabled();
  });
});

describe('Data model diagram', () => {
  it('centres on deals, shows its neighbour with the cardinality and re-centres on click', async () => {
    render(<DataModelOverviewPage />);
    const centre = await screen.findByRole('button', { name: /Deals/, pressed: true });
    expect(centre).toHaveTextContent('5 fields · 41 records');
    expect(screen.getByText('many to one')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Accounts/ }));
    expect(await screen.findByRole('button', { name: /Accounts/, pressed: true })).toBeInTheDocument();
    expect(screen.getByText('one to many')).toBeInTheDocument();
  });
});

const stage = (key: string, name: string, type: 'OPEN' | 'WON' | 'LOST', extra: Record<string, unknown> = {}) => ({ id: `s-${key}`, key, name, probability: type === 'WON' ? 100 : type === 'LOST' ? 0 : 50, type, rotAfterDays: type === 'OPEN' ? 14 : null, color: null, checklist: [], tips: null, position: 1, requiredFields: [], ...extra });
const PIPE = { id: 'p1', name: 'Sales pipeline', description: null, isDefault: true, isActive: true, blueprintId: null, stages: [stage('NEW', 'New', 'OPEN', { requiredFields: ['amount'] }), stage('WON', 'Won', 'WON'), stage('LOST', 'Lost', 'LOST')] };

describe('Pipelines page', () => {
  it('summarises what changed per stage for the save bar', () => {
    const saved = [{ key: 'A', name: 'A', probability: '10', type: 'OPEN' as const, rotAfterDays: '', tips: '', checklist: '', requiredFields: [] }];
    expect(changeSummary(saved, [{ ...saved[0]!, probability: '30', checklist: 'x' }], (p) => p)).toBe('A: probability, checklist');
    expect(changeSummary(saved, saved, (p) => p)).toBe('');
    expect(changeSummary(saved, [{ ...saved[0]!, key: 'B', name: 'B' }], (p) => p)).toContain('order');
  });

  it('shows stage cards with the board counts and saves a changed probability and checklist item', async () => {
    let body: { stages: { key: string; probability: number; checklist: { label: string }[]; requiredFields: string[] }[] } | undefined;
    server.use(
      http.get('/api/v1/sales/pipelines', () => HttpResponse.json({ data: [PIPE] })),
      http.get('/api/v1/sales/pipelines/p1/board', () => HttpResponse.json({ data: { pipeline: { id: 'p1', name: 'Sales pipeline', isDefault: true }, stages: PIPE.stages.map((s) => ({ ...s, count: s.key === 'NEW' ? 9 : 0, rottingCount: 0, total: s.key === 'NEW' ? { NGN: '4180000000' } : {}, weighted: {} })) } })),
      http.put('/api/v1/sales/pipelines/p1/stages', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: PIPE }); }),
    );
    render(<PipelinesAdminPage />);
    expect(await screen.findByText('9 deals · ₦41.8m')).toBeInTheDocument();
    expect(screen.getByText('1 required · 0 checklist')).toBeInTheDocument();
    expect(screen.getByText('Default · 9 open · ₦41.8m')).toBeInTheDocument();
    const prob = screen.getByLabelText('Win probability');
    await userEvent.clear(prob);
    await userEvent.type(prob, '65');
    await userEvent.click(screen.getByRole('button', { name: 'Add item' }));
    await userEvent.type(screen.getByLabelText('Checklist item 1'), 'Confirm budget owner');
    expect(await screen.findByText('Unsaved changes')).toBeInTheDocument();
    expect(screen.getByText(/New: probability, checklist/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body!.stages[0]).toMatchObject({ key: 'NEW', probability: 65, requiredFields: ['amount'], checklist: [{ label: 'Confirm budget owner' }] });
  });

  it('creates a pipeline from the dialog', async () => {
    let body: { name: string } | undefined;
    server.use(
      http.get('/api/v1/sales/pipelines', () => HttpResponse.json({ data: [PIPE] })),
      http.get('/api/v1/sales/pipelines/p1/board', () => HttpResponse.json({ data: { pipeline: { id: 'p1', name: 'x', isDefault: true }, stages: [] } })),
      http.post('/api/v1/sales/pipelines', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: { ...PIPE, id: 'p2', name: 'Enterprise' } }, { status: 201 }); }),
    );
    render(<PipelinesAdminPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'New pipeline' }));
    await userEvent.type(screen.getByLabelText('Pipeline name'), 'Enterprise');
    await userEvent.click(screen.getByRole('button', { name: 'Create pipeline' }));
    await waitFor(() => expect(body?.name).toBe('Enterprise'));
  });

  it('renames a pipeline in a dialog (no browser prompt)', async () => {
    let body: { name: string } | undefined;
    server.use(
      http.get('/api/v1/sales/pipelines', () => HttpResponse.json({ data: [PIPE] })),
      http.get('/api/v1/sales/pipelines/p1/board', () => HttpResponse.json({ data: { pipeline: { id: 'p1', name: 'x', isDefault: true }, stages: [] } })),
      http.patch('/api/v1/sales/pipelines/p1', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: { ...PIPE, name: 'Renamed' } }); }),
    );
    render(<PipelinesAdminPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Pipeline actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByLabelText('Pipeline name');
    await userEvent.clear(input);
    await userEvent.type(input, 'Renamed');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ name: 'Renamed' }));
  });
});

describe('Blueprints page', () => {
  const rows = (...r: DraftTransition[]) => r;
  const empty = { requiredFields: [], requiredAttachments: 0, checklist: [] };
  it('reads each move off the transitions: open, blocked, allowed, fields, approval', () => {
    expect(cellState([], 'A', 'B')).toBe('open');
    expect(cellState([], 'A', 'A')).toBe('self');
    const r = rows({ fromOption: 'A', toOption: 'B', requirements: empty }, { fromOption: 'B', toOption: 'C', requirements: { ...empty, requiredFields: ['x'] } }, { fromOption: null, toOption: 'D', requirements: { ...empty, approvalProcessId: 'p' } });
    expect(cellState(r, 'A', 'B')).toBe('allowed');
    expect(cellState(r, 'B', 'C')).toBe('fields');
    expect(cellState(r, 'A', 'D')).toBe('approval');
    expect(cellState(r, 'C', 'A')).toBe('blocked');
    expect(defIndex(r, 'Z', 'D')).toBe(2);
    expect(openMoves([{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }, { value: 'C', label: 'C' }])).toHaveLength(6);
  });

  it('turns a move off by writing the other moves down, and saves them', async () => {
    let body: { transitions: { fromOption: string | null; toOption: string }[] } | undefined;
    server.use(
      http.get('/api/v1/blueprint/transitions', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/approval-processes', () => HttpResponse.json({ data: [] })),
      http.put('/api/v1/blueprint/transitions', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: [] }); }),
    );
    render(<BlueprintSettingsPage />);
    expect(await screen.findByText('No rules yet: every move is allowed. Turn a move off to start restricting them.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New to Won: Allowed' }));
    await userEvent.click(screen.getByRole('switch', { name: 'Allow this move' }));
    expect(screen.getByRole('button', { name: 'New to Won: Not allowed' })).toBeInTheDocument();
    expect(await screen.findByText('Unsaved changes')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body!.transitions).toHaveLength(5);
    expect(body!.transitions.some((t) => t.fromOption === 'NEW' && t.toOption === 'WON')).toBe(false);
  });
});

describe('Lead assignment page', () => {
  it('turns conditions into the stored filter and back', () => {
    const c = [{ field: 'source', op: 'in' as const, value: 'WEB, FORM' }, { field: 'fleetSize', op: 'gte' as const, value: '50' }, { field: '', op: 'eq' as const, value: 'x' }];
    expect(conditionsToCriteria(c, (f) => f === 'fleetSize')).toEqual({ source: { in: ['WEB', 'FORM'] }, fleetSize: { gte: 50 } });
    expect(conditionsToCriteria([])).toBeNull();
    expect(criteriaToConditions({ source: { in: ['WEB', 'FORM'] } })).toEqual([{ field: 'source', op: 'in', value: 'WEB, FORM' }]);
    expect(criteriaToConditions({ or: [] })).toBeNull();
    expect(criteriaToConditions({ x: { between: [1, 2] } })).toBeNull();
    expect(criteriaToConditions(null)).toEqual([]);
  });

  const lead = { id: 'o-lead', apiName: 'lead', labelSingular: 'Lead', labelPlural: 'Leads', isCustom: false, isActive: true, fields: [field('source', 'Source', 'SELECT', { options: [{ value: 'WEB', label: 'Website form' }, { value: 'EVENT', label: 'Event' }] })] };
  const RULE = { id: 'r1', name: 'Website leads', isActive: true, method: 'ROUND_ROBIN', criteria: { source: { eq: 'WEB' } }, config: { memberIds: ['m1'] }, position: 0 };
  const setup = (extra: Parameters<typeof server.use> = []) => server.use(
    http.get('/api/v1/metadata/objects', () => HttpResponse.json({ data: [...OBJECTS, lead] })),
    http.get('/api/v1/members/directory', () => HttpResponse.json({ data: [{ id: 'm1', name: 'Adaobi Nweke', email: 'a@x.test' }] })),
    http.get('/api/v1/records/leadAssignmentRule', () => HttpResponse.json({ data: [RULE] })),
    http.get('/api/v1/records/leadFieldMapping', () => HttpResponse.json({ data: [{ id: 'mp1', sourceField: 'source', targetObject: 'opportunity', targetField: 'region' }] })),
    http.get('/api/v1/leads/assign/summary', () => HttpResponse.json({ data: { unassigned: 7, unassignedSince: '2026-11-26T09:00:00Z', owners: [{ memberId: 'm1', open: 14 }] } })),
    ...extra,
  );

  it('writes each rule as a sentence, warns about unowned leads and assigns them on request', async () => {
    let reran = false;
    setup([http.post('/api/v1/leads/assign/rerun', () => { reran = true; return HttpResponse.json({ data: { considered: 7, assigned: 7, unchanged: 0 } }); })]);
    render(<AssignmentAdminPage />);
    expect(await screen.findByText('7 leads have no owner.')).toBeInTheDocument();
    expect(await screen.findByText(/When Source is Website form →/)).toBeInTheDocument();
    expect(screen.getByText('Adaobi Nweke', { selector: 'b' })).toBeInTheDocument();
    expect(screen.getByText('Everyone else')).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument();
    expect(screen.getByText(/· Region/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Assign them now' }));
    await waitFor(() => expect(reran).toBe(true));
  });

  it('does a dry run and names the matching rule and owner', async () => {
    let sent: unknown;
    setup([http.post('/api/v1/leads/assign/preview', async ({ request }) => { sent = await request.json(); return HttpResponse.json({ data: { matched: true, ruleId: 'r1', ruleName: 'Website leads', position: 1, ownerId: 'm1' } }); })]);
    render(<AssignmentAdminPage />);
    const source = await screen.findByRole('combobox', { name: 'Source' });
    await userEvent.click(source);
    await userEvent.click(await screen.findByRole('option', { name: 'Website form' }));
    expect(await screen.findByText('Matches rule 1 · Website leads', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(sent).toEqual({ values: { source: 'WEB' } });
    expect(screen.getByText('Goes to Adaobi Nweke.')).toBeInTheDocument();
  });

  it('creates a rule from the condition builder', async () => {
    let body: unknown;
    setup([http.post('/api/v1/records/leadAssignmentRule', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }, { status: 201 }); })]);
    render(<AssignmentAdminPage />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'New rule' }))[0]!);
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Rule name'), 'Events');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add condition' }));
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Field' }));
    await userEvent.click(await screen.findByRole('option', { name: /source/i }));
    await userEvent.type(within(dialog).getByLabelText('Value'), 'EVENT');
    await userEvent.type(within(dialog).getByRole('combobox', { name: 'Members' }), 'Adaobi{Enter}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add rule' }));
    await waitFor(() => expect(body).toEqual({ name: 'Events', method: 'ROUND_ROBIN', criteria: { source: { eq: 'EVENT' } }, config: { memberIds: ['m1'] } }));
  });
});

describe('Forecasting settings page', () => {
  const S: ForecastSettings = { stageMap: { NEW: 'PIPELINE', WON: 'CLOSED' }, amountField: 'amount', dateField: 'closeDate', ownerField: 'ownerId', periodKind: 'QUARTER', lockWeekday: 5, lockTime: '17:00', lockWeeksBeforeEnd: 4, lockTimeZone: 'Africa/Lagos', reminderHours: 48, allowOwnSubmission: true, allowAdjustments: true, showQuotas: true };
  it('works out the reminder moment, the countdown and what changed', () => {
    expect(reminderMoment(5, '17:00', 48)).toEqual({ weekday: 3, time: '17:00' });
    expect(reminderMoment(1, '09:00', 48)).toEqual({ weekday: 6, time: '09:00' });
    expect(reminderMoment(4, '16:00', 72)).toEqual({ weekday: 1, time: '16:00' });
    expect(untilLock('2026-12-03T16:00:00Z', new Date('2026-12-01T10:00:00Z'))).toEqual({ days: 2, hours: 6 });
    expect(untilLock('2026-11-01T00:00:00Z', new Date('2026-12-01T10:00:00Z'))).toBeNull();
    expect(settingsChanges(S, { ...S, lockWeekday: 4, reminderHours: 24, periodKind: 'PERIOD' })).toEqual(['period', 'lock', 'reminder']);
    expect(settingsChanges(S, S)).toEqual([]);
  });

  it('saves a changed lock day with the whole settings object', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/v1/forecast/settings', () => HttpResponse.json({ data: S })),
      http.get('/api/v1/sales/pipelines', () => HttpResponse.json({ data: [PIPE] })),
      http.get('/api/v1/fiscal/current', () => HttpResponse.json({ data: { id: 'per1', name: 'FY2026 Q4', startsOn: '2026-10-01', endsOn: '2026-12-31' } })),
      http.get('/api/v1/forecast', () => HttpResponse.json({ data: { rows: [{}, {}], submissions: [{ memberId: 'm1' }], lock: { lockAt: '2099-01-01T00:00:00Z', locked: false }, totals: { quota: 58000000000 } } })),
      http.get('/api/v1/forecast/quotas/per1', () => HttpResponse.json({ data: [{ memberId: 'm1', name: 'Tunde Bello', quota: 12000000000 }] })),
      http.put('/api/v1/forecast/settings', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: S }); }),
    );
    render(<SettingsForecastingPage />);
    expect(await screen.findByText('1 of 2 reps')).toBeInTheDocument();
    expect(screen.getByText('Tunde Bello')).toBeInTheDocument();
    expect(screen.getByText('Stages: New')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Lock day' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Thursday' }));
    expect(await screen.findByText('Unsaved changes')).toBeInTheDocument();
    expect(screen.getByText('Lock day and time')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ lockWeekday: 4, lockTime: '17:00', reminderHours: 48, periodKind: 'QUARTER', amountField: 'amount', stageMap: S.stageMap });
  });

  it('turns a forecast option off per workspace and shows last week accuracy', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/v1/forecast/settings', () => HttpResponse.json({ data: S })),
      http.get('/api/v1/sales/pipelines', () => HttpResponse.json({ data: [PIPE] })),
      http.get('/api/v1/fiscal/current', () => HttpResponse.json({ data: { id: 'per1', name: 'FY2026 Q4', startsOn: '2026-10-01', endsOn: '2026-12-31' } })),
      http.get('/api/v1/forecast', () => HttpResponse.json({ data: { rows: [], submissions: [], lock: { lockAt: '2099-01-01T00:00:00Z', locked: false }, totals: { quota: 0 } } })),
      http.get('/api/v1/forecast/quotas/per1', () => HttpResponse.json({ data: [] })),
      http.get('/api/v1/forecast/accuracy', () => HttpResponse.json({ data: { expectedMinor: 100, actualMinor: 80, pct: 80, members: 2 } })),
      http.put('/api/v1/forecast/settings', async ({ request }) => { body = (await request.json()) as typeof body; return HttpResponse.json({ data: S }); }),
    );
    render(<SettingsForecastingPage />);
    expect(await screen.findByText('80%')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('switch', { name: 'Show quota attainment to reps' }));
    expect(screen.getAllByText('Who submits').length).toBeGreaterThan(1);
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ showQuotas: false, allowOwnSubmission: true, allowAdjustments: true });
  });

  it('is for revenue admins only', async () => {
    server.use(http.get('/api/v1/me/profile', () => HttpResponse.json({ data: { ...PROFILE, permissionFlags: [] } })));
    render(<SettingsForecastingPage />);
    expect(await screen.findByText('Only revenue admins can change forecast settings.')).toBeInTheDocument();
  });
});

describe('Translations page', () => {
  it('counts coverage and writes the translator file with quoted cells', () => {
    const rows = translationRows(deal);
    const stored = new Set([`object|o-deal|labelSingular`, `field|f-name|label`]);
    expect(coverage(rows, stored)).toBe(Math.round((2 / rows.length) * 100));
    expect(coverage([], stored)).toBe(0);
    expect(translatorCsv([{ object: 'Deals', kind: 'Field', english: 'Say "hi", ok', translated: '' }])).toBe('object,kind,english,translation\r\n"Deals","Field","Say ""hi"", ok",""');
  });

  it('shows coverage per language and object, and saves a typed translation', async () => {
    let put: { locale: string; entries: unknown[] } | undefined;
    server.use(
      http.get('/api/v1/metadata/translations', ({ request }) => HttpResponse.json({ data: new URL(request.url).searchParams.get('locale') === 'fr' ? [{ entityType: 'object', entityId: 'o-company', locale: 'fr', key: 'labelSingular', value: 'Compte' }] : [] })),
      http.put('/api/v1/metadata/translations', async ({ request }) => { put = (await request.json()) as typeof put; return HttpResponse.json({ data: { saved: 1 } }); }),
    );
    render(<TranslationsPage />);
    expect(await screen.findByText(/1 of \d+ labels translated/)).toBeInTheDocument();
    // System fields (ID) are left out of the labels to translate.
    expect(screen.queryByText('ID')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Deals/ }));
    const input = screen.getByLabelText('Translation of Deal');
    expect(input).toHaveAttribute('placeholder', 'Keep “Deal”');
    await userEvent.type(input, 'Affaire');
    expect(await screen.findByText('1 label in French')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(put).toBeDefined());
    expect(put).toEqual({ locale: 'fr', entries: [{ entityType: 'object', entityId: 'o-deal', key: 'labelSingular', value: 'Affaire' }] });
  });

  it('filters to the labels still missing', async () => {
    server.use(http.get('/api/v1/metadata/translations', () => HttpResponse.json({ data: [{ entityType: 'object', entityId: 'o-company', locale: 'fr', key: 'labelSingular', value: 'Compte' }] })));
    render(<TranslationsPage />);
    await screen.findByLabelText('Translation of Account');
    await userEvent.click(screen.getByRole('button', { name: 'All labels' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Missing only' }));
    expect(screen.queryByLabelText('Translation of Account')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Translation of Accounts')).toBeInTheDocument();
  });
});
