import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import home from '../../../messages/en/home.json';
import { BpoSetup } from './bpo-setup';
import { setupHref } from './setup-progress';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { server.resetHandlers(); localStorage.clear(); });
afterAll(() => server.close());

const ids = ['workspace', 'clients', 'people', 'channels', 'queues', 'skills', 'teams', 'wrapUp', 'scripts', 'leads'] as const;
const serve = (kind: string | null, doneIds: string[]) =>
  server.use(http.get('*/api/v1/setup/progress', () => HttpResponse.json({ data: { kind, steps: kind === 'bpo' ? ids.map((id) => ({ id, done: doneIds.includes(id), count: 0 })) : [] } })));
const ui = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <NextIntlClientProvider locale="en" messages={{ home }}><BpoSetup tenant="acme" /></NextIntlClientProvider>
  </QueryClientProvider>,
);

describe('contact-centre setup checklist', () => {
  it('shows the steps in order and points at the next one', async () => {
    serve('bpo', ['workspace']);
    ui();
    expect(await screen.findByText('Set up your contact centre')).toBeInTheDocument();
    expect(screen.getByText('1 of 10 done')).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(10);
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('link', { name: 'Add a client' })).toHaveAttribute('href', '/acme/settings/programmes');
  });

  it('can be put away, and stays away on this device', async () => {
    serve('bpo', ['workspace']);
    ui();
    await (await screen.findByRole('button', { name: 'Hide for now' })).click();
    expect(await screen.findByText('Set up your contact centre').catch(() => null)).toBeNull();
    expect(localStorage.getItem('kasuwa.bpo-setup-hidden.acme')).toBe('1');
  });

  it('is absent for other business types and once everything is done', async () => {
    serve('b2b', []);
    const a = ui();
    await new Promise((r) => setTimeout(r, 50));
    expect(a.container).toBeEmptyDOMElement();
    a.unmount();
    serve('bpo', [...ids]);
    const b = ui();
    await new Promise((r) => setTimeout(r, 50));
    expect(b.container).toBeEmptyDOMElement();
  });

  it('links every step to the screen where it is done', () => {
    expect(ids.filter((i) => i !== 'workspace').map((i) => setupHref('acme', i))).toEqual([
      '/acme/settings/programmes', '/acme/settings/members', '/acme/settings/channels', '/acme/settings/routing', '/acme/settings/routing',
      '/acme/settings/teams', '/acme/settings/dispositions', '/acme/settings/scripts', '/acme/objects/lead/import',
    ]);
  });
});
