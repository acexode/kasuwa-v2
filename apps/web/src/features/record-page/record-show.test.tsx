import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/features/layouts/register';
import type { FieldMetadata } from '@/lib/contracts';
import { server } from '@/test/msw';
import { RecordPreviewPanel } from './record-panels';
import { renderS4 } from './test-utils';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const f = (apiName: string, type: FieldMetadata['type'], position: number, extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: `f-${apiName}`, objectId: 'o', apiName, label: apiName === 'ownerId' ? 'Owner' : apiName === 'companyId' ? 'Company' : apiName[0]!.toUpperCase() + apiName.slice(1), type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position, ...extra,
});
const sys = (apiName: string, type: FieldMetadata['type'], label: string, position: number) => f(apiName, type, position, { isSystem: true, label });

const personMeta = {
  id: 'obj-person', apiName: 'person', labelSingular: 'Person', labelPlural: 'People', icon: 'user', isSystem: true, isCustom: false, isActive: true, labelIdentifierField: 'name',
  fields: [
    sys('id', 'UUID', 'Id', 0), sys('programmeId', 'UUID', 'Programme', 1), sys('position', 'POSITION', 'Position', 2),
    sys('createdBy', 'ACTOR', 'Created by', 3), sys('createdAt', 'DATE_TIME', 'Created at', 4), sys('deletedAt', 'DATE_TIME', 'Deleted at', 5),
    f('name', 'FULL_NAME', 10), f('phone', 'PHONES', 11), f('companyId', 'RELATION', 12, { relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } }),
    f('ownerId', 'RELATION', 13, { relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } }),
  ],
};
const companyMeta = {
  id: 'obj-company', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', icon: 'building', isSystem: true, isCustom: false, isActive: true, labelIdentifierField: 'name',
  fields: [sys('id', 'UUID', 'Id', 0), f('name', 'TEXT', 1)],
};

const person = {
  id: 'p-1', name: { firstName: 'Ada', lastName: 'Obi' }, phone: null, companyId: 'c-1', ownerId: 'm-1', programmeId: 'prog-1', position: 3, deletedAt: null,
  createdBy: { id: 'm-9', name: 'Ngozi Eze', source: 'MANUAL' }, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z',
};
const page = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { endCursor: null, hasNextPage: false }, totalCount: data.length });
let patched: { url: string; body: unknown }[] = [];

function mockApi() {
  patched = [];
  server.use(
    http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 })),
    http.get('/api/v1/metadata/objects', () => page([personMeta, companyMeta])),
    http.get('/api/v1/layouts/resolve', () => HttpResponse.json({ data: null })),
    http.get('/api/v1/records/person/p-1', () => HttpResponse.json({ data: person })),
    http.get('/api/v1/records/company/c-1', () => HttpResponse.json({ data: { id: 'c-1', name: 'Initech' } })),
    http.get('/api/v1/programmes', () => HttpResponse.json({ data: [{ id: 'prog-1', name: 'Lagos Sales' }] })),
    http.get('/api/v1/members/directory', () => HttpResponse.json({ data: [{ id: 'm-1', name: 'Bo Eze', email: 'bo@x.co' }] })),
    http.post('/api/v1/records/company/query', () => page([{ id: 'c-1', name: 'Initech' }])),
    http.post('/api/v1/records/person/query', () => page([{ id: 'p-1', name: { firstName: 'Ada', lastName: 'Obi' }, companyId: 'c-1' }])),
    http.patch('/api/v1/records/:object/:id', async ({ request, params }) => {
      const body = (await request.json()) as Record<string, unknown>;
      patched.push({ url: `${String(params.object)}/${String(params.id)}`, body });
      return HttpResponse.json({ data: { ...person, ...body, updatedAt: '2026-01-03T00:00:00Z' } });
    }),
  );
}

describe('RecordPreviewPanel', () => {
  beforeEach(mockApi);

  it('shows the title, creator and standard tabs, with system fields hidden', async () => {
    renderS4(<RecordPreviewPanel object="person" id="p-1" />);
    expect(await screen.findByRole('heading', { name: 'Ada Obi' })).toBeInTheDocument();
    expect(screen.getByText('Ngozi Eze')).toBeInTheDocument(); // created by actor chip, not JSON
    for (const mode of ['Note', 'WhatsApp', 'Email', 'SMS', 'Log call', 'Task']) expect(screen.getByRole('tab', { name: mode })).toBeInTheDocument();
    for (const view of ['Timeline', 'Tasks', 'Notes', 'Files', 'Emails', 'Calendar']) expect(within(screen.getByRole('group', { name: 'Activity view' })).getByRole('button', { name: new RegExp(`^${view}`) })).toBeInTheDocument();
    const card = await screen.findByRole('group', { name: 'Facts' });
    for (const hidden of ['Id', 'Programme', 'Position', 'Created at', 'Created by', 'Deleted at', 'Name']) expect(within(card).queryByText(hidden)).not.toBeInTheDocument();
    expect(within(card).getByText('Phone')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/"source"|"firstName"|prog-1/);
  });

  it('resolves relation and member values to chips, and shows empty fields as an editable placeholder', async () => {
    renderS4(<RecordPreviewPanel object="person" id="p-1" />);
    const card = await screen.findByRole('group', { name: 'Facts' });
    expect(await within(card).findByRole('link', { name: 'Initech' })).toHaveAttribute('href', '/acme/objects/company/c-1');
    expect(await within(card).findByText('Bo Eze')).toBeInTheDocument();
    expect(within(card).getByText('Add phone')).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/c-1|m-1/);
  });

  it('renames the record from the header title and PATCHes only the label field', async () => {
    renderS4(<RecordPreviewPanel object="person" id="p-1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Name' }));
    const first = screen.getByRole('textbox', { name: 'Name: First name' });
    await userEvent.clear(first);
    await userEvent.type(first, 'Adaeze{Enter}');
    await waitFor(() => expect(patched).toEqual([{ url: 'person/p-1', body: { name: { firstName: 'Adaeze', lastName: 'Obi' } } }]));
    expect(await screen.findByRole('heading', { name: 'Adaeze Obi' })).toBeInTheDocument();
  });

  it('detaches a related record from its section', async () => {
    renderS4(<RecordPreviewPanel object="company" id="c-1" />);
    const section = await screen.findByRole('region', { name: 'People' });
    expect(await within(section).findByRole('link', { name: 'Ada Obi' })).toBeInTheDocument();
    await userEvent.click(within(section).getByRole('button', { name: 'Detach Person' }));
    await waitFor(() => expect(patched).toEqual([{ url: 'person/p-1', body: { companyId: null } }]));
  });
});
