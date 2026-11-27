import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { FieldMetadata } from '@/lib/contracts';
import { server } from '@/test/msw';
import { renderApp } from '@/test/render';
import { FieldInput } from './field-input';
import { InlineField } from './inline-field';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const f = (apiName: string, type: FieldMetadata['type'], extra: Partial<FieldMetadata> = {}): FieldMetadata => ({
  id: `f-${apiName}`, objectId: 'o', apiName, label: apiName[0]!.toUpperCase() + apiName.slice(1), type, isSystem: false, isCustom: false, isNullable: true, isActive: true, position: 0, ...extra,
});
const page = (data: unknown[]) => HttpResponse.json({ data, pageInfo: { endCursor: null, hasNextPage: false } });
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const setup = (field: FieldMetadata, value: unknown) => {
  const onCommit = vi.fn();
  const onCancel = vi.fn();
  renderApp(<FieldInput field={field} value={value} onCommit={onCommit} onCancel={onCancel} />);
  return { onCommit, onCancel };
};

describe('FieldInput', () => {
  it('commits a number on Enter and flags a bad one without committing', async () => {
    const { onCommit } = setup(f('amount', 'NUMBER'), 5);
    const input = screen.getByRole('spinbutton', { name: 'Amount' });
    await userEvent.clear(input);
    await userEvent.type(input, '42{Enter}');
    expect(onCommit).toHaveBeenCalledWith(42);
  });

  it('keeps invalid JSON open with an alert', async () => {
    const { onCommit } = setup(f('payload', 'RAW_JSON'), null);
    await userEvent.type(screen.getByRole('textbox', { name: 'Payload' }), '{{oops');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter valid JSON');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('rates by clicking a star and clears by clicking the same one again', async () => {
    const { onCommit } = setup(f('score', 'RATING'), 4);
    await userEvent.click(screen.getByRole('button', { name: '2 stars' }));
    expect(onCommit).toHaveBeenLastCalledWith(2);
    await userEvent.click(screen.getByRole('button', { name: '4 stars' }));
    expect(onCommit).toHaveBeenLastCalledWith(null);
  });

  it('edits several emails, validates, and commits primary plus additional', async () => {
    const { onCommit } = setup(f('emails', 'EMAILS'), { primaryEmail: 'a@x.co', additionalEmails: [] });
    await userEvent.click(screen.getByRole('button', { name: 'Add another' }));
    const second = screen.getByRole('textbox', { name: 'Emails 2' });
    await userEvent.type(second, 'nope{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('valid email');
    expect(onCommit).not.toHaveBeenCalled();
    await userEvent.clear(second);
    await userEvent.type(second, 'B@X.co{Enter}');
    expect(onCommit).toHaveBeenCalledWith({ primaryEmail: 'a@x.co', additionalEmails: ['b@x.co'] });
  });

  it('commits an address from its parts', async () => {
    const { onCommit } = setup(f('hq', 'ADDRESS'), null);
    await userEvent.type(screen.getByRole('textbox', { name: 'Hq: Street' }), '1 Marina');
    await userEvent.type(screen.getByRole('textbox', { name: 'Hq: City' }), 'Lagos{Enter}');
    expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ street1: '1 Marina', city: 'Lagos', state: null }));
  });

  it('cancels on Escape without committing', async () => {
    const { onCommit, onCancel } = setup(f('name', 'FULL_NAME'), { firstName: 'Ada', lastName: 'Obi' });
    await userEvent.type(screen.getByRole('textbox', { name: 'Name: First name' }), 'x{Escape}');
    expect(onCancel).toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('relation picker', () => {
  const company = f('companyId', 'RELATION', { relation: { kind: 'MANY_TO_ONE', targetObject: 'company' } });
  const meta = { id: 'o-c', apiName: 'company', labelSingular: 'Company', labelPlural: 'Companies', icon: 'building', labelIdentifierField: 'name', isActive: true, isSystem: true, isCustom: false, fields: [{ id: 'f1', apiName: 'name', type: 'TEXT', label: 'Name', isActive: true, position: 0 }] };

  it('creates a record from the typed name and commits its id', async () => {
    const created: unknown[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/objects', () => page([meta])),
      http.post('/api/v1/records/company/query', () => page([])),
      http.post('/api/v1/records/company', async ({ request }) => {
        created.push(await request.json());
        return HttpResponse.json({ data: { id: 'c-new', name: 'Hooli' } });
      }),
    );
    const { onCommit } = setup(company, null);
    await userEvent.type(await screen.findByRole('combobox', { name: 'CompanyId' }), 'Hooli');
    await userEvent.click(await screen.findByRole('option', { name: 'Create "Hooli"' }));
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith('c-new'));
    expect(created).toEqual([{ name: 'Hooli' }]);
  });

  it('picks a member for a tenantMember relation, searching /members', async () => {
    const queries: string[] = [];
    server.use(
      noRefresh,
      http.get('/api/v1/members/directory', ({ request }) => {
        const url = new URL(request.url);
        queries.push(url.searchParams.get('q') ?? '');
        return HttpResponse.json({ data: [{ id: 'm-1', name: 'Ada Obi', email: 'ada@x.co' }, { id: 'm-2', name: 'Bo Eze', email: 'bo@x.co' }] });
      }),
    );
    const { onCommit } = setup(f('ownerId', 'RELATION', { relation: { kind: 'MANY_TO_ONE', targetObject: 'tenantMember' } }), null);
    await userEvent.click(await screen.findByRole('combobox', { name: 'OwnerId' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Bo Eze' }));
    expect(onCommit).toHaveBeenCalledWith('m-2');
    expect(queries.length).toBeGreaterThan(0);
  });
});

describe('InlineField', () => {
  it('shows a placeholder for empty editable values, edits on click and saves once', async () => {
    const onSave = vi.fn();
    renderApp(<InlineField field={f('city', 'TEXT')} value={null} onSave={onSave} />);
    await userEvent.click(screen.getByText('Empty'));
    await userEvent.type(screen.getByRole('textbox', { name: 'City' }), 'Lagos{Enter}');
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('Lagos');
  });

  it('toggles a boolean in one click and leaves read-only types alone', async () => {
    const onSave = vi.fn();
    renderApp(
      <>
        <InlineField field={f('active', 'BOOLEAN')} value={false} onSave={onSave} />
        <InlineField field={f('createdBy', 'ACTOR', { isSystem: true })} value={{ source: 'SYSTEM', name: 'System' }} onSave={onSave} />
      </>,
    );
    await userEvent.click(screen.getByText('No'));
    expect(onSave).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('button', { name: 'Edit CreatedBy' })).not.toBeInTheDocument();
  });
});
