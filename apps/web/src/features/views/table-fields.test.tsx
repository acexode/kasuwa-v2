import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import views from '../../../messages/en/views.json';
import type { FieldMetadata, RecordRow } from '@/lib/contracts';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import type { ViewDto } from './model';
import { TableView } from './table-view';
import { initialState } from './view-state';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 1200 });
});

const msgs = { ...messages, views };
const f = (apiName: string, type: FieldMetadata['type'], position: number, extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: `id-${apiName}`, objectId: 'o', apiName, label: apiName[0]!.toUpperCase() + apiName.slice(1), type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position, ...extra,
});
const fields: FieldMetadata[] = [
  f('name', 'TEXT', 0),
  f('companyId', 'RELATION', 1, { label: 'Company', relation: { targetObject: 'company' } }),
  f('ownerId', 'RELATION', 2, { label: 'Owner', relation: { targetObject: 'tenantMember' } }),
  f('createdBy', 'ACTOR', 3, { label: 'Created by', isSystem: true }),
];
const rows: RecordRow[] = [
  { id: 'r1', name: 'Ada', companyId: 'c-1', ownerId: 'm-1', createdBy: { id: 'm-1', name: 'Bo Eze', source: 'MANUAL' }, updatedAt: 'u1' },
  { id: 'r2', name: 'Chi', companyId: 'c-1', ownerId: 'm-1', createdBy: { source: 'IMPORT', name: '' }, updatedAt: 'u2' },
];
const view = { id: 'v', objectId: 'o', name: 'All', type: 'TABLE', icon: null, position: 0, visibility: 'SHARED', ownerMemberId: null, sharedWith: { roles: [], teams: [], programmes: [] }, filter: {}, sorts: [], groupBy: [], settings: {}, isDefault: true, fields: [] } as ViewDto;

const allVisible = () => {
  const s = initialState(view, fields, null);
  return { ...s, fields: s.fields.map((v) => ({ ...v, isVisible: true })) };
};

const setup = (over: Partial<Parameters<typeof TableView>[0]> = {}) => {
  const props = {
    fields, state: allVisible(), setState: vi.fn(), rows, selection: new Set<string>(), onSelectionChange: vi.fn(),
    onOpenRecord: vi.fn(), onPatch: vi.fn(), ariaLabel: 'People', ...over,
  };
  renderApp(<TableView {...props} />, { msgs });
  return props;
};

describe('TableView cells', () => {
  it('resolves relation, member and actor cells to titles with one request per target', async () => {
    let companyCalls = 0;
    let memberCalls = 0;
    server.use(
      http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
      http.get('/api/v1/metadata/objects', () => HttpResponse.json({ data: [{ id: 'o-c', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', labelIdentifierField: 'name', isActive: true, isSystem: true, isCustom: false, fields: [] }] })),
      http.post('/api/v1/records/company/query', () => { companyCalls += 1; return HttpResponse.json({ data: [{ id: 'c-1', name: 'Initech' }], pageInfo: { endCursor: null, hasNextPage: false } }); }),
      http.get('/api/v1/members/directory', () => { memberCalls += 1; return HttpResponse.json({ data: [{ id: 'm-1', name: 'Ngozi Eze', email: 'n@x.co' }] }); }),
    );
    setup();
    expect(await screen.findAllByText('Initech')).toHaveLength(2);
    expect(await screen.findAllByText('Ngozi Eze')).toHaveLength(2);
    expect(screen.getByText('Bo Eze')).toBeInTheDocument();
    expect(screen.getByText('Import')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/c-1|m-1|"source"/);
    expect(companyCalls).toBe(1);
    expect(memberCalls).toBe(1);
  });

  it('renders the first column as a title chip that opens the record, and type icons in headers', async () => {
    const p = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Ada' }));
    expect(p.onOpenRecord).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }));
    const header = screen.getByRole('button', { name: 'Column options for Company' }).closest('div')!;
    expect(header.querySelector('svg')).not.toBeNull();
  });

  it('offers a call to action in the empty state', async () => {
    const onCreate = vi.fn();
    setup({ rows: [], onCreate });
    await userEvent.click(screen.getByRole('button', { name: '+ Add record' }));
    expect(onCreate).toHaveBeenCalled();
  });
});
