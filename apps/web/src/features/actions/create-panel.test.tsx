import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import actions from '../../../messages/en/actions.json';
import recordPage from '../../../messages/en/recordPage.json';
import { closeSidePanel, getSidePanelStack } from '@/shell/registry/side-panels';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import CreateRecordPanel from './create-panel';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const field = (apiName: string, type: string, extra: Record<string, unknown> = {}) => ({
  id: `f-${apiName}`, objectId: 'o', apiName, label: apiName[0]!.toUpperCase() + apiName.slice(1), type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0, ...extra,
});
const company = {
  id: 'o', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', isSystem: false, isCustom: false, isActive: true, labelIdentifierField: 'name',
  fields: [field('name', 'TEXT', { isNullable: false, position: 1 }), field('employees', 'NUMBER', { position: 2 })],
};
const refresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const objects = http.get('/api/v1/metadata/objects', () => HttpResponse.json({ data: [company], pageInfo: { endCursor: null, hasNextPage: false } }));
const render = (props: Parameters<typeof CreateRecordPanel>[0]) => renderApp(<CreateRecordPanel {...props} />, { msgs: { ...messages, actions, recordPage } });

afterEach(() => closeSidePanel());

describe('CreateRecordPanel', () => {
  it('creates with the typed values and the defaults, then opens the new record', async () => {
    let body: unknown;
    server.use(refresh, objects, http.post('/api/v1/records/company', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ data: { id: 'c-9' } }, { status: 201 });
    }));
    render({ object: 'company', defaults: { name: 'Prefilled' } });
    const employees = await screen.findByLabelText('Employees');
    await userEvent.type(employees, '12');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toMatchObject({ name: 'Prefilled', employees: 12 }));
    await waitFor(() => expect(getSidePanelStack().at(-1)).toMatchObject({ pageId: 'record.preview', props: { object: 'company', id: 'c-9' } }));
  });

  it('shows server-side field errors and keeps the form open', async () => {
    server.use(refresh, objects, http.post('/api/v1/records/company', () => HttpResponse.json({ type: 'about:blank', title: 'Validation failed', status: 422, errors: [{ field: 'name', message: 'Name is required' }] }, { status: 422, headers: { 'content-type': 'application/problem+json' } })));
    render({ object: 'company' });
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Name is required')).toBeInTheDocument();
    expect(getSidePanelStack()).toHaveLength(0);
  });
});
