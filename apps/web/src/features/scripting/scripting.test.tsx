import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import scripting from '../../../messages/en/scripting.json';
import { server } from '@/test/msw';
import { messages, renderApp } from '@/test/render';
import { casesToText, fieldsToText, newNode, nextId, parseCases, parseFields, toGraph } from './graph-edit';
import { ScriptRunner } from './script-runner';

vi.mock('next/navigation', async () => {
  const m = await import('@/test/navigation-mock');
  return { useRouter: () => m.router, useSearchParams: () => m.search, usePathname: () => '/', useParams: () => ({ tenant: 'acme' }) };
});

const msgs = { ...messages, scripting };
const noRefresh = http.post('/api/v1/auth/refresh', () => new HttpResponse(null, { status: 401 }));

describe('graph edit helpers', () => {
  it('round-trips branch cases and form fields', () => {
    const cases = parseCases('equals:yes=>q2\nin:a|b=>q3\ngt:5=>q4\njunk');
    expect(cases).toEqual([{ equals: 'yes', next: 'q2' }, { in: ['a', 'b'], next: 'q3' }, { gt: 5, next: 'q4' }]);
    expect(parseCases(casesToText(cases))).toEqual(cases);
    const fields = parseFields('person.city|City|required\ncompany.name');
    expect(fields).toEqual([{ object: 'person', field: 'city', label: 'City', required: true }, { object: 'company', field: 'name', label: 'name', required: false }]);
    expect(parseFields(fieldsToText(fields))).toEqual(fields);
  });

  it('generates unique ids and strips empty values for the API', () => {
    const nodes = [newNode('say', 'say1'), newNode('say', 'say2')];
    expect(nextId(nodes, 'say')).toBe('say3');
    const g = toGraph({ start: 'say1', nodes: [{ ...newNode('branch', 'b1'), variable: 'x', default: '' }, newNode('end', 'e')] });
    expect(g.nodes[0]).not.toHaveProperty('default');
    expect(g.nodes[0]).toHaveProperty('variable', 'x');
  });
});

describe('ScriptRunner', () => {
  it('cannot continue past a compliance statement until it is acknowledged', async () => {
    const advanced: unknown[] = [];
    server.use(
      noRefresh,
      http.post('/api/v1/scripts/runs', () => HttpResponse.json({ data: { runId: 'r1', versionId: 'v1', completed: false, path: ['c1'], answers: {}, node: { id: 'c1', type: 'compliance', text: 'Calls are recorded', renderedText: 'Calls are recorded' } } })),
      http.post('/api/v1/scripts/runs/r1/advance', async ({ request }) => {
        advanced.push(await request.json());
        return HttpResponse.json({ data: { runId: 'r1', versionId: 'v1', completed: true, path: ['c1', 'e1'], answers: {}, node: { id: 'e1', type: 'end', text: 'Bye', renderedText: 'Bye' } } });
      }),
    );
    renderApp(<ScriptRunner callId="call1" />, { msgs });
    expect(await screen.findByText('Calls are recorded')).toBeTruthy();
    const next = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    await userEvent.click(screen.getByRole('checkbox'));
    expect(next.disabled).toBe(false);
    await userEvent.click(next);
    await waitFor(() => expect(advanced).toEqual([{ acknowledged: true, fields: {} }]));
    expect(await screen.findByText(/Script complete\./)).toBeTruthy();
  });

  it('asks a free-text question and sends the answer', async () => {
    const advanced: unknown[] = [];
    server.use(
      noRefresh,
      http.post('/api/v1/scripts/runs', () => HttpResponse.json({ data: { runId: 'r2', versionId: 'v1', completed: false, path: ['q1'], answers: {}, node: { id: 'q1', type: 'question', answerType: 'text', variable: 'need', required: true, renderedText: 'What do you need, Ada?' } } })),
      http.post('/api/v1/scripts/runs/r2/advance', async ({ request }) => { advanced.push(await request.json()); return HttpResponse.json({ data: { runId: 'r2', versionId: 'v1', completed: true, path: [], answers: { need: 'data' }, node: null } }); }),
    );
    renderApp(<ScriptRunner callId="call2" />, { msgs });
    const input = await screen.findByLabelText('What do you need, Ada?');
    const next = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    await userEvent.type(input, 'data');
    await userEvent.click(next);
    await waitFor(() => expect(advanced).toEqual([{ answer: 'data', fields: {} }]));
  });
});
