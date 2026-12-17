import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { getWidget, registeredWidgetTypes } from '@/features/layouts/widget-registry';
import '@/features/layouts/register';
import { ChartWidget } from '@/features/dashboards/record-chart-widget';
import { FrontComponentWidget } from '@/features/front-components/custom-widget';
import { runTouchesRecord, WorkflowRunsWidget } from '@/features/workflows/record-runs-widget';
import type { LayoutWidget, WidgetProps } from '@/features/layouts/types';
import type { FieldMetadata } from '@/lib/contracts';
import { PageChromeProvider } from '@/shell/page-chrome';
import { server } from '@/test/msw';
import { RecordPage } from './record-page';
import { RelatedTableWidget, relatedState } from './related-table-widget';
import { RelationEditor, relationTarget, searchFilterFor } from './relation-field';
import { defaultLayout, objectMeta, renderS4 } from './test-utils';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1200 });
});

const page = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { endCursor: null, hasNextPage: false } });
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

const field = (apiName: string, type: FieldMetadata['type'], extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: `f-${apiName}`, objectId: 'o', apiName, label: apiName[0]!.toUpperCase() + apiName.slice(1), type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0, ...extra,
});

const personMeta = {
  id: 'obj-person', apiName: 'person', labelSingular: 'Person', labelPlural: 'People', icon: 'user', isSystem: true, isCustom: false, isActive: true, labelIdentifierField: 'name',
  fields: [field('name', 'TEXT', { position: 1 }), field('city', 'TEXT', { position: 2 }), field('companyId', 'RELATION', { position: 3, relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } })],
};

const widgetBase = (type: LayoutWidget['type'], config: Record<string, unknown>): LayoutWidget => ({ id: 'w', type, title: '', config, grid: { x: 0, y: 0, w: 12, h: 4 }, position: 0 });
const ctx = (widget: LayoutWidget, over: Partial<WidgetProps> = {}): WidgetProps => ({
  widget, object: 'company', objectMeta: objectMeta as unknown as WidgetProps['objectMeta'], recordId: 'rec-2', record: { id: 'rec-2' }, ...over,
});

describe('widget registry', () => {
  it('registers every integration widget type and resolves app front components for CUSTOM', () => {
    for (const t of ['EMAILS', 'CALENDAR', 'WORKFLOW_RUNS', 'RELATED_TABLE', 'CHART']) expect(registeredWidgetTypes()).toContain(t);
    // Front components load lazily, so the registered component is a wrapper rather than FrontComponentWidget itself.
    expect(getWidget('CUSTOM', { installationId: 'i1', componentId: 'c1' })).toBeDefined();
    expect(getWidget('CUSTOM', { component: 'nope' })).toBeUndefined();
  });
});

describe('relation helpers', () => {
  it('only offers a picker for relations to record objects', () => {
    expect(relationTarget({ type: 'RELATION', relation: { targetObject: 'company' } })).toBe('company');
    expect(relationTarget({ type: 'RELATION', relation: { targetObject: 'tenantMember' } })).toBeNull();
    expect(relationTarget({ type: 'TEXT', relation: null })).toBeNull();
  });
  it('builds a search filter over the label paths', () => {
    expect(searchFilterFor(['name'], ' acme ')).toEqual({ or: [{ name: { contains: 'acme' } }] });
    expect(searchFilterFor(['name'], '  ')).toBeUndefined();
  });
});

describe('RelationEditor', () => {
  it('searches the target object and commits the picked record', async () => {
    const queries: unknown[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/objects', () => page([objectMeta])),
      http.get('/api/v1/records/company/c-1', () => HttpResponse.json({ data: { id: 'c-1', name: 'Initech' } })),
      http.post('/api/v1/records/company/query', async ({ request }) => {
        queries.push(await request.json());
        return page([{ id: 'c-1', name: 'Initech' }, { id: 'c-2', name: 'Globex' }]);
      }),
    );
    const onCommit = vi.fn();
    renderS4(<RelationEditor field={personMeta.fields[2]!} value="c-1" onCommit={onCommit} onCancel={vi.fn()} />);
    await userEvent.click(await screen.findByRole('combobox', { name: 'CompanyId' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Globex' }));
    expect(onCommit).toHaveBeenCalledWith('c-2');
    expect(queries.length).toBeGreaterThan(0);
  });

  it('clears the relation', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/objects', () => page([objectMeta])),
      http.get('/api/v1/records/company/c-1', () => HttpResponse.json({ data: { id: 'c-1', name: 'Initech' } })),
      http.post('/api/v1/records/company/query', () => page([])),
    );
    const onCommit = vi.fn();
    renderS4(<RelationEditor field={personMeta.fields[2]!} value="c-1" onCommit={onCommit} onCancel={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Clear' }));
    expect(onCommit).toHaveBeenCalledWith(null);
  });
});

describe('RelatedTableWidget', () => {
  it('lists the child records bound to this record through the relation field', async () => {
    let body: { filter?: unknown } = {};
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/objects', () => page([personMeta])),
      http.post('/api/v1/records/person/query', async ({ request }) => {
        body = (await request.json()) as typeof body;
        return HttpResponse.json({ data: [{ id: 'p1', name: 'Ada Obi', city: 'Lagos', updatedAt: 'u' }], pageInfo: { endCursor: null, hasNextPage: false }, totalCount: 1 });
      }),
    );
    renderS4(<RelatedTableWidget {...ctx(widgetBase('RELATED_TABLE', { object: 'person', relationField: 'companyId', columns: 'name,city' }))} />);
    expect(await screen.findByText('Ada Obi')).toBeInTheDocument();
    expect(screen.getByText('Lagos')).toBeInTheDocument();
    expect(screen.getByText('1 record')).toBeInTheDocument();
    expect(body.filter).toEqual({ companyId: { eq: 'rec-2' } });
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
  });

  it('asks for configuration when the relation is not set', () => {
    renderS4(<RelatedTableWidget {...ctx(widgetBase('RELATED_TABLE', {}))} />);
    expect(screen.getByText(/Set the object and the relation field/)).toBeInTheDocument();
  });

  it('shows only the configured columns, in order', () => {
    const state = relatedState(personMeta.fields, ['city', 'name']);
    const visible = state.fields.filter((f) => f.isVisible).map((f) => f.fieldId);
    expect(visible).toEqual(['f-city', 'f-name']);
  });
});

describe('ChartWidget', () => {
  it('groups the related records through the native aggregate endpoint', async () => {
    let body: { filter?: unknown; groupBy?: unknown } = {};
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/objects', () => page([objectMeta])),
      http.post('/api/v1/records/company/aggregate', async ({ request }) => {
        body = (await request.json()) as typeof body;
        return HttpResponse.json({ data: [{ group: { tier: 'GOLD' }, values: { a0: 3 } }, { group: { tier: 'SILVER' }, values: { a0: 1 } }] });
      }),
    );
    renderS4(<ChartWidget {...ctx(widgetBase('CHART', { kind: 'FUNNEL', object: 'company', relationField: 'parentId', groupBy: 'tier' }))} />);
    expect(await screen.findByText('Gold')).toBeInTheDocument();
    expect(screen.getByText('Silver')).toBeInTheDocument();
    expect(body.filter).toEqual({ parentId: { eq: 'rec-2' } });
    expect(body.groupBy).toEqual([{ field: 'tier' }]);
  });

  it('renders a KPI without grouping', async () => {
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/objects', () => page([objectMeta])),
      http.post('/api/v1/records/company/aggregate', () => HttpResponse.json({ data: [{ group: {}, values: { a0: 12 } }] })),
    );
    renderS4(<ChartWidget {...ctx(widgetBase('CHART', { kind: 'KPI' }))} />);
    expect(await screen.findByTestId('kpi')).toHaveTextContent('12');
  });
});

describe('WorkflowRunsWidget', () => {
  it('recognises runs by their trigger payload', () => {
    expect(runTouchesRecord({ id: 'r', workflowId: 'w', versionId: 'v', status: 'COMPLETED', triggerType: 't', state: { trigger: { recordId: 'x' }, steps: {} } }, 'x')).toBe(true);
    expect(runTouchesRecord({ id: 'r', workflowId: 'w', versionId: 'v', status: 'COMPLETED', triggerType: 't', state: { trigger: { recordIds: ['a', 'x'] }, steps: {} } }, 'x')).toBe(true);
    expect(runTouchesRecord({ id: 'r', workflowId: 'w', versionId: 'v', status: 'COMPLETED', triggerType: 't' }, 'x')).toBe(false);
  });

  it('lists runs that touched the record', async () => {
    const run = (id: string, recordId: string, status: string) => ({ id, workflowId: 'wf1', versionId: 'v', status, triggerType: 'RECORD_UPDATED', startedAt: '2026-01-02T00:00:00Z', state: { trigger: { recordId }, steps: {} } });
    server.use(
      noRefresh,
      http.get('/api/v1/workflows', () => page([{ id: 'wf1', name: 'Welcome email' }])),
      http.get('/api/v1/workflows/wf1/runs', () => page([run('r1', 'rec-2', 'COMPLETED'), run('r2', 'other', 'FAILED')])),
      http.get('/api/v1/workflow-runs/r1', () => HttpResponse.json({ data: run('r1', 'rec-2', 'COMPLETED') })),
      http.get('/api/v1/workflow-runs/r2', () => HttpResponse.json({ data: run('r2', 'other', 'FAILED') })),
    );
    renderS4(<WorkflowRunsWidget {...ctx(widgetBase('WORKFLOW_RUNS', {}))} />);
    expect(await screen.findByRole('link', { name: 'Welcome email' })).toHaveAttribute('href', '/acme/workflows/wf1/runs');
    expect(screen.getByText('Completed')).toBeInTheDocument();
    expect(screen.queryByText('Failed')).not.toBeInTheDocument();
  });

  it('shows an empty state when nothing ran', async () => {
    server.use(noRefresh, http.get('/api/v1/workflows', () => page([])));
    renderS4(<WorkflowRunsWidget {...ctx(widgetBase('WORKFLOW_RUNS', {}))} />);
    expect(await screen.findByText('No automations have run on this record')).toBeInTheDocument();
  });
});

describe('FrontComponentWidget', () => {
  it('asks for an installation and component when unset', () => {
    renderS4(<FrontComponentWidget {...ctx(widgetBase('CUSTOM', {}))} />);
    expect(screen.getByText(/Set the installation and component/)).toBeInTheDocument();
  });
  it('does not run app code while the layout is being edited', () => {
    renderS4(<FrontComponentWidget {...ctx(widgetBase('CUSTOM', { installationId: 'i', componentId: 'c-1' }), { editing: true })} />);
    expect(screen.getByText('App component c-1 runs here.')).toBeInTheDocument();
  });
});

describe('RecordPage header integrations', () => {
  const mount = () =>
    renderS4(
      <PageChromeProvider>
        <RecordPage object="company" id="rec-2" />
      </PageChromeProvider>,
    );
  const base = () => server.use(
    noRefresh,
    http.get('/api/v1/metadata/objects', () => page([objectMeta])),
    http.get('/api/v1/records/company/rec-2', () => HttpResponse.json({ data: { id: 'rec-2', name: 'Acme Ltd', tier: 'GOLD', updatedAt: 'u' } })),
    http.get('/api/v1/layouts/resolve', () => HttpResponse.json({ data: defaultLayout })),
    http.get('/api/v1/navigation', () => HttpResponse.json({ data: { tenant: [], personal: [] } })),
    http.get('/api/v1/notes', () => page([])),
    http.get('/api/v1/members/directory', () => page([])),
  );

  it('mounts the AI actions and the blueprint bar for a gated field', async () => {
    base();
    server.use(
      http.get('/api/v1/blueprint/transitions', () => page([{ id: 't1', object: 'company', field: 'tier', fromOption: 'SILVER', toOption: 'GOLD', requirements: { requiredFields: [], requiredAttachments: 0, checklist: [] } }])),
      http.get('/api/v1/records/company/rec-2/transitions', ({ request }) => {
        expect(new URL(request.url).searchParams.get('field')).toBe('tier');
        return page([{ transition: { id: 't2', object: 'company', field: 'tier', fromOption: 'GOLD', toOption: 'SILVER', requirements: { requiredFields: [], requiredAttachments: 0, checklist: [] } }, missing: [], allowed: true }]);
      }),
    );
    mount();
    const bars = await screen.findByTestId('blueprint-bars');
    expect(await within(bars).findByRole('button', { name: 'Silver' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask AI (G then A)' })).toBeInTheDocument();
  });

  it('renders no blueprint bar when the object has none', async () => {
    base();
    server.use(http.get('/api/v1/blueprint/transitions', () => page([])));
    mount();
    await screen.findByRole('heading', { name: 'Acme Ltd' });
    await waitFor(() => expect(screen.queryByTestId('blueprint-bars')).not.toBeInTheDocument());
  });
});

describe('RecordPage layout resolution by record type', () => {
  it('asks for the layout assigned to the record type', async () => {
    let asked: string | null = 'unset';
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/objects', () => page([objectMeta])),
      http.get('/api/v1/records/company/rec-2', () => HttpResponse.json({ data: { id: 'rec-2', name: 'Acme Ltd', recordType: 'enterprise', updatedAt: 'u' } })),
      http.get('/api/v1/metadata/objects/obj-company/record-types', () => HttpResponse.json({ data: [{ id: 'rt-1', apiName: 'enterprise', label: 'Enterprise' }] })),
      http.get('/api/v1/layouts/resolve', ({ request }) => { asked = new URL(request.url).searchParams.get('recordTypeId'); return HttpResponse.json({ data: defaultLayout }); }),
      http.get('/api/v1/blueprint/transitions', () => page([])),
      http.get('/api/v1/navigation', () => HttpResponse.json({ data: { tenant: [], personal: [] } })),
      http.get('/api/v1/notes', () => page([])),
      http.get('/api/v1/members/directory', () => page([])),
    );
    renderS4(<PageChromeProvider><RecordPage object="company" id="rec-2" /></PageChromeProvider>);
    await screen.findByRole('heading', { name: 'Acme Ltd' });
    expect(asked).toBe('rt-1');
  });
});
