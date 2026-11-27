import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import dataModel from '../../../messages/en/dataModel.json';
import filter from '../../../messages/en/filter.json';
import views from '../../../messages/en/views.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { optionsFromLines, relationsTo, reorderValues, toOptionValue, type AdminObject } from './admin-model';
import { cleanCriteria, criterionPaths, DuplicatesTab } from './duplicates-tab';
import { FieldEditDialog, FieldsTab } from './fields-tab';
import { OptionEditor } from './option-editor';
import { RelationshipsTab } from './relationships-tab';
import { rollupBody, RollupDialog } from './rollup-dialog';
import { TranslationsTab, translationChanges, translationRows } from './translations-tab';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, dataModel, filter, views };
const render = (ui: React.ReactElement) => renderApp(ui, { msgs });
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));
const base = { isActive: true, isCustom: true, settings: {} };

const deal: AdminObject = {
  id: 'o-deal', apiName: 'deal', labelSingular: 'Deal', labelPlural: 'Deals', isCustom: false, isActive: true, duplicateCriteria: [['name']],
  fields: [
    { ...base, id: 'f-name', apiName: 'name', label: 'Name', type: 'TEXT', isCustom: false },
    { ...base, id: 'f-stage', apiName: 'stage', label: 'Stage', type: 'SELECT', isNullable: false, options: [{ value: 'NEW', label: 'New', color: 'blue', position: 0 }, { value: 'WON', label: 'Won', color: 'green', position: 1 }, { value: 'LOST', label: 'Lost', position: 2 }] },
    { ...base, id: 'f-email', apiName: 'emails', label: 'Emails', type: 'EMAILS', isCustom: false },
  ],
};
const task: AdminObject = {
  id: 'o-task', apiName: 'task', labelSingular: 'Task', labelPlural: 'Tasks', isCustom: false, isActive: true,
  fields: [
    { ...base, id: 't-deal', apiName: 'dealId', label: 'Deal', type: 'RELATION', relation: { targetObject: 'deal' } },
    { ...base, id: 't-hours', apiName: 'hours', label: 'Hours', type: 'NUMBER' },
    { ...base, id: 't-title', apiName: 'title', label: 'Title', type: 'TEXT' },
  ],
};

describe('data-model helpers', () => {
  it('derives unique option values from labels', () => {
    expect(toOptionValue('In progress', [])).toBe('IN_PROGRESS');
    expect(toOptionValue('Won', ['WON'])).toBe('WON_2');
    expect(toOptionValue('Prêt à partir', [])).toBe('PRET_A_PARTIR');
    expect(toOptionValue('???', [])).toBe('OPTION');
    expect(optionsFromLines('Hot\n\n Warm \nHot')).toEqual([{ value: 'HOT', label: 'Hot' }, { value: 'WARM', label: 'Warm' }, { value: 'HOT_2', label: 'Hot' }]);
  });
  it('reorders values and ignores moves off the ends', () => {
    expect(reorderValues(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(reorderValues(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
    expect(reorderValues(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
  });
  it('finds the relations that point at an object', () => {
    expect(relationsTo(task, 'deal').map((f) => f.apiName)).toEqual(['dealId']);
    expect(relationsTo(task, 'company')).toEqual([]);
  });
  it('builds the rollup body without a field for count', () => {
    expect(rollupBody({ apiName: 'n', label: 'N', childObject: 'task', relationField: 'dealId', op: 'count', field: 'hours', filter: {} }).rollup).toEqual({ childObject: 'task', relationField: 'dealId', op: 'count' });
    expect(rollupBody({ apiName: 'n', label: 'N', childObject: 'task', relationField: 'dealId', op: 'sum', field: 'hours', filter: { title: { contains: 'x' } } }).rollup).toEqual({ childObject: 'task', relationField: 'dealId', op: 'sum', field: 'hours', filter: { title: { contains: 'x' } } });
  });
  it('cleans duplicate criteria', () => {
    expect(cleanCriteria([['a', 'b'], [], ['b', 'a'], ['c', 'c']])).toEqual([['a', 'b'], ['c']]);
    expect(criterionPaths(deal).map((p) => p.value)).toEqual(['name', 'stage', 'emails.primaryEmail']);
  });
  it('computes translation changes', () => {
    const rows = translationRows(deal);
    expect(rows.find((r) => r.entityId === 'f-stage:WON')).toMatchObject({ entityType: 'option', key: 'label' });
    const stored = new Map([['f:f-name', 'Nom']]);
    const { put, remove } = translationChanges(rows, stored, { 'o:s': ' Affaire ', 'f:f-name': '', 'f:f-stage': '' });
    expect(put).toEqual([{ entityType: 'object', entityId: 'o-deal', key: 'labelSingular', value: 'Affaire' }]);
    expect(remove.map((r) => r.id)).toEqual(['f:f-name']);
  });
});

describe('OptionEditor', () => {
  const options = deal.fields[1]!.options!;

  it('adds an option with a derived value', async () => {
    let body: unknown;
    server.use(noRefresh, http.post('/api/v1/metadata/fields/f-stage/options', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    render(<OptionEditor fieldId="f-stage" options={options} isNullable={false} />);
    await userEvent.type(screen.getByLabelText('New option'), 'On hold');
    await userEvent.click(screen.getByRole('button', { name: 'Add option' }));
    await waitFor(() => expect(body).toMatchObject({ value: 'ON_HOLD', label: 'On hold' }));
  });

  it('renames an option on blur', async () => {
    let body: unknown;
    server.use(noRefresh, http.patch('/api/v1/metadata/fields/f-stage/options/NEW', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    render(<OptionEditor fieldId="f-stage" options={options} />);
    const input = screen.getByLabelText('Label of option NEW');
    await userEvent.clear(input);
    await userEvent.type(input, 'Fresh');
    await userEvent.tab();
    await waitFor(() => expect(body).toEqual({ label: 'Fresh' }));
  });

  it('recolours an option', async () => {
    let body: unknown;
    server.use(noRefresh, http.patch('/api/v1/metadata/fields/f-stage/options/NEW', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    render(<OptionEditor fieldId="f-stage" options={options} />);
    await userEvent.click(screen.getByRole('button', { name: 'Colour of New' }));
    await userEvent.click(await screen.findByRole('radio', { name: 'red' }));
    await waitFor(() => expect(body).toEqual({ color: 'red' }));
  });

  it('reorders by sending the full new order', async () => {
    let body: unknown;
    server.use(noRefresh, http.put('/api/v1/metadata/fields/f-stage/options-order', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    render(<OptionEditor fieldId="f-stage" options={options} />);
    await userEvent.click(screen.getByRole('button', { name: 'Move Won up' }));
    await waitFor(() => expect(body).toEqual({ values: ['WON', 'NEW', 'LOST'] }));
  });

  it('deletes an unused option without a remap', async () => {
    let url = '';
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/fields/f-stage/options/LOST/usage', () => HttpResponse.json({ data: { records: 0 } })),
      http.delete('/api/v1/metadata/fields/f-stage/options/LOST', ({ request }) => { url = request.url; return HttpResponse.json({ data: {} }); }),
    );
    render(<OptionEditor fieldId="f-stage" options={options} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete Lost' }));
    expect(await screen.findByText('No record uses this option.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Delete option' }));
    await waitFor(() => expect(url).toMatch(/options\/LOST$/));
  });

  it('requires a remap target for a required field whose option is in use', async () => {
    let url = '';
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/fields/f-stage/options/NEW/usage', () => HttpResponse.json({ data: { records: 12 } })),
      http.delete('/api/v1/metadata/fields/f-stage/options/NEW', ({ request }) => { url = request.url; return HttpResponse.json({ data: {} }); }),
    );
    render(<OptionEditor fieldId="f-stage" options={options} isNullable={false} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete New' }));
    expect(await screen.findByText(/12 records use this option/)).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Delete option' });
    expect(confirm).toBeDisabled();
    await userEvent.click(screen.getByRole('combobox', { name: 'Move those records to' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Won' }));
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await waitFor(() => expect(url).toMatch(/options\/NEW\?remapTo=WON$/));
  });
});

describe('FieldEditDialog', () => {
  it('saves label, description, required and active', async () => {
    let body: unknown;
    server.use(noRefresh, http.patch('/api/v1/metadata/fields/f-stage', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    render(<FieldEditDialog field={deal.fields[1]!} onClose={vi.fn()} />);
    const label = screen.getByLabelText('Label');
    await userEvent.clear(label);
    await userEvent.type(label, 'Pipeline stage');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ label: 'Pipeline stage', description: null, isActive: true, isNullable: false }));
    // The select-option editor is part of the dialog for select fields.
    expect(screen.getByTestId('option-editor')).toBeInTheDocument();
  });

  it('deletes a custom field after confirming; standard fields cannot be deleted', async () => {
    let deleted = false;
    server.use(noRefresh, http.delete('/api/v1/metadata/fields/f-stage', () => { deleted = true; return new HttpResponse(null, { status: 204 }); }));
    const { unmount } = render(<FieldEditDialog field={deal.fields[1]!} onClose={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('alertdialog');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted).toBe(true));
    unmount();
    render(<FieldEditDialog field={deal.fields[0]!} onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('option-editor')).not.toBeInTheDocument();
  });
});

describe('FieldsTab', () => {
  it('opens the editor from the list and creates a relation field', async () => {
    let body: unknown;
    server.use(noRefresh, http.post('/api/v1/metadata/objects/o-deal/fields', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    render(<FieldsTab object={deal} allObjects={[deal, task]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit field Stage' }));
    expect(await screen.findByRole('dialog', { name: /Edit field Stage/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await userEvent.type(screen.getByLabelText('API name'), 'ownerTask');
    await userEvent.type(screen.getByLabelText('Label'), 'Owner task');
    await userEvent.click(screen.getByRole('combobox', { name: 'Type' }));
    await userEvent.click(await screen.findByRole('option', { name: 'RELATION' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Points to' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Task' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Add field' }).at(-1)!);
    await waitFor(() => expect(body).toEqual({ apiName: 'ownerTask', label: 'Owner task', type: 'RELATION', relation: { kind: 'MANY_TO_ONE', targetObject: 'task' } }));
  });
});

describe('RollupDialog', () => {
  it('creates a sum rollup over a child relation', async () => {
    let body: unknown;
    server.use(noRefresh, http.post('/api/v1/metadata/objects/o-deal/rollup-fields', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    render(<RollupDialog object={deal} allObjects={[deal, task]} onClose={vi.fn()} />);
    await userEvent.type(screen.getByLabelText('Label'), 'Total hours');
    await userEvent.click(screen.getByRole('combobox', { name: 'Summarise records of' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Tasks' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Linked through' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Deal' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Calculation' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Sum' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Of field' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Hours' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create rollup' }));
    await waitFor(() => expect(body).toEqual({ apiName: 'totalHours', label: 'Total hours', stored: true, rollup: { childObject: 'task', relationField: 'dealId', op: 'sum', field: 'hours' } }));
  });

  it('explains when no object points here', () => {
    render(<RollupDialog object={task} allObjects={[deal, task]} onClose={vi.fn()} />);
    expect(screen.getByText(/No other object has a relation field/)).toBeInTheDocument();
  });
});

describe('RelationshipsTab', () => {
  it('lists existing links and creates a many-to-many', async () => {
    let body: unknown;
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/many-to-many', () => HttpResponse.json({ data: [{ junction: 'dealTaskLink', source: 'deal', target: 'task' }, { junction: 'other', source: 'a', target: 'b' }] })),
      http.post('/api/v1/metadata/many-to-many', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }),
    );
    render(<RelationshipsTab object={deal} allObjects={[deal, task]} />);
    expect(await screen.findByText('dealTaskLink')).toBeInTheDocument();
    expect(screen.queryByText('other')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'Other object' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Tasks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create relationship' }));
    await waitFor(() => expect(body).toEqual({ source: 'deal', target: 'task' }));
  });
});

describe('DuplicatesTab', () => {
  it('edits criteria and saves them on the object', async () => {
    let body: unknown;
    server.use(noRefresh, http.patch('/api/v1/metadata/objects/o-deal', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    render(<DuplicatesTab object={deal} />);
    expect(screen.getByRole('group', { name: 'Criterion 1' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add criterion' }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Criterion 2' })).getByRole('combobox'));
    await userEvent.click(await screen.findByRole('option', { name: 'Emails (primary)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ duplicateCriteria: [['name'], ['emails.primaryEmail']] }));
  });

  it('removes a criterion', async () => {
    let body: unknown;
    server.use(noRefresh, http.patch('/api/v1/metadata/objects/o-deal', async ({ request }) => { body = await request.json(); return HttpResponse.json({ data: {} }); }));
    render(<DuplicatesTab object={deal} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove criterion 1' }));
    expect(screen.getByText(/built-in defaults/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ duplicateCriteria: [] }));
  });
});

describe('TranslationsTab', () => {
  it('translates object, field and option labels and clears one', async () => {
    let put: { locale: string; entries: unknown[] } | undefined;
    let deleted = '';
    server.use(
      noRefresh,
      http.get('/api/v1/metadata/translations', () => HttpResponse.json({ data: [{ entityType: 'field', entityId: 'f-name', locale: 'fr', key: 'label', value: 'Nom' }] })),
      http.put('/api/v1/metadata/translations', async ({ request }) => { put = (await request.json()) as typeof put; return HttpResponse.json({ data: { saved: 2 } }); }),
      http.delete('/api/v1/metadata/translations', ({ request }) => { deleted = new URL(request.url).search; return new HttpResponse(null, { status: 204 }); }),
    );
    render(<TranslationsTab object={deal} />);
    expect(await screen.findByDisplayValue('Nom')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Translation of Deal'), 'Affaire');
    await userEvent.type(screen.getByLabelText('Translation of Won'), 'Gagnée');
    await userEvent.clear(screen.getByDisplayValue('Nom'));
    await userEvent.click(screen.getByRole('button', { name: 'Save translations' }));
    await waitFor(() => expect(put).toBeDefined());
    expect(put).toEqual({
      locale: 'fr',
      entries: [
        { entityType: 'object', entityId: 'o-deal', key: 'labelSingular', value: 'Affaire' },
        { entityType: 'option', entityId: 'f-stage:WON', key: 'label', value: 'Gagnée' },
      ],
    });
    await waitFor(() => expect(deleted).toContain('entityId=f-name'));
    expect(deleted).toContain('locale=fr');
  });
});
